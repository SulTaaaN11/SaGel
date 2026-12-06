import { NextResponse } from 'next/server';
import {
  dbErrorResponse,
  isSchemaFeatureMissing,
  migrationRequiredResponse,
  readJsonBody,
} from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import type { Json, StudentAccessRole } from '@/lib/database.types';
import { STUDENT_CODE_RE } from '@/lib/student-validation';
import { getAdminClient } from '@/lib/supabase/admin';
import { getCairoClock } from '@/lib/sultex-core';
import { SULTEX_DAILY_LIMIT, SULTEX_MAX_CUSTOM_LIMIT, type AdminSulTeXUserItem } from '@/lib/sultex-types';

type Ctx = { params: Promise<{ code: string }> };

/** إدارة حصة SulTeX لطالب محدد: تصفير عداد اليوم، تعيين حد مخصص، أو تفعيل/إيقاف No Limit. */
export async function PATCH(req: Request, ctx: Ctx) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const { code } = await ctx.params;
  if (!STUDENT_CODE_RE.test(code)) {
    return NextResponse.json({ ok: false, message: 'الكود الجامعي غير صالح (9 أرقام إنجليزية).' }, { status: 400 });
  }

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const body = json.body as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ ok: false, message: 'صيغة الطلب غير صالحة.' }, { status: 400 });
  }

  const action = typeof body.action === 'string' ? body.action : '';
  if (action !== 'reset_today' && action !== 'set_limit' && action !== 'set_no_limit') {
    return NextResponse.json({ ok: false, message: 'إجراء التحكم في SulTeX غير معروف.' }, { status: 400 });
  }

  const db = getAdminClient();
  const stuRes = await db
    .from('students')
    .select('id, full_name, university_code, group_id, section_id, is_active, access_role')
    .eq('university_code', code)
    .maybeSingle();

  if (stuRes.error) return dbErrorResponse(stuRes.error);
  if (!stuRes.data) return NextResponse.json({ ok: false, message: 'الطالب غير موجود.' }, { status: 404 });

  const clock = getCairoClock();
  const nowIso = new Date().toISOString();

  const [usageBeforeRes, quotaBeforeRes] = await Promise.all([
    db
      .from('sultex_daily_usage')
      .select('message_count')
      .eq('university_code', code)
      .eq('usage_date', clock.dateIso)
      .maybeSingle(),
    db.from('sultex_user_quotas').select('daily_limit, no_limit').eq('university_code', code).maybeSingle(),
  ]);

  if (usageBeforeRes.error) {
    if (isSchemaFeatureMissing(usageBeforeRes.error)) {
      return migrationRequiredResponse('عدّاد استخدام SulTeX (migration-004)');
    }
    return dbErrorResponse(usageBeforeRes.error);
  }
  if (quotaBeforeRes.error && !isSchemaFeatureMissing(quotaBeforeRes.error)) {
    return dbErrorResponse(quotaBeforeRes.error);
  }
  if (quotaBeforeRes.error && isSchemaFeatureMissing(quotaBeforeRes.error) && action !== 'reset_today') {
    return migrationRequiredResponse('إدارة حدود SulTeX وتفعيل No Limit (migration-006)');
  }

  let usedToday = Math.max(0, usageBeforeRes.data?.message_count ?? 0);
  let dailyLimit: number | null =
    typeof quotaBeforeRes.data?.daily_limit === 'number' ? quotaBeforeRes.data.daily_limit : null;
  let noLimit = Boolean(quotaBeforeRes.data?.no_limit);

  if (action === 'reset_today') {
    const prevCount = usedToday;
    const upRes = await db.from('sultex_daily_usage').upsert(
      {
        university_code: code,
        usage_date: clock.dateIso,
        message_count: 0,
        updated_at: nowIso,
      },
      { onConflict: 'university_code,usage_date' },
    );
    if (upRes.error) {
      if (isSchemaFeatureMissing(upRes.error)) {
        return migrationRequiredResponse('عدّاد استخدام SulTeX (migration-004)');
      }
      return dbErrorResponse(upRes.error);
    }

    usedToday = 0;
    await recordAdminAudit({
      req,
      action: 'SULTEX_QUOTA_RESET',
      entityType: 'sultex_daily_usage',
      entityId: stuRes.data.id,
      summary: `تصفير عداد SulTeX اليومي للطالب ${stuRes.data.full_name} (${code}) ليوم ${clock.dateIso}.`,
      beforeData: { usage_date: clock.dateIso, message_count: prevCount } as Json,
      afterData: { usage_date: clock.dateIso, message_count: 0 } as Json,
    });
  } else if (action === 'set_limit') {
    const rawLimit = body.dailyLimit;
    let nextCustomLimit: number | null = null;
    if (rawLimit !== null && rawLimit !== 'default') {
      const parsedLimit = typeof rawLimit === 'number' ? rawLimit : Number(rawLimit);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > SULTEX_MAX_CUSTOM_LIMIT) {
        return NextResponse.json(
          { ok: false, message: `الحد اليومي يجب أن يكون رقماً صحيحاً بين 1 و ${SULTEX_MAX_CUSTOM_LIMIT}.` },
          { status: 400 },
        );
      }
      nextCustomLimit = parsedLimit;
    }

    const prevLimit = dailyLimit;
    const prevNoLimit = noLimit;

    const upQuota = await db.from('sultex_user_quotas').upsert(
      {
        university_code: code,
        daily_limit: nextCustomLimit,
        no_limit: false,
        updated_at: nowIso,
      },
      { onConflict: 'university_code' },
    );
    if (upQuota.error) {
      if (isSchemaFeatureMissing(upQuota.error)) {
        return migrationRequiredResponse('إدارة حدود SulTeX (migration-006)');
      }
      return dbErrorResponse(upQuota.error);
    }

    dailyLimit = nextCustomLimit;
    noLimit = false;
    await recordAdminAudit({
      req,
      action: 'SULTEX_LIMIT_UPDATE',
      entityType: 'sultex_user_quotas',
      entityId: stuRes.data.id,
      summary: `تعديل حد SulTeX اليومي للطالب ${stuRes.data.full_name} (${code}) إلى ${dailyLimit ?? SULTEX_DAILY_LIMIT}.`,
      beforeData: { daily_limit: prevLimit ?? SULTEX_DAILY_LIMIT, no_limit: prevNoLimit } as Json,
      afterData: { daily_limit: dailyLimit ?? SULTEX_DAILY_LIMIT, no_limit: false } as Json,
    });
  } else {
    if (typeof body.noLimit !== 'boolean') {
      return NextResponse.json({ ok: false, message: 'قيمة وضع بلا حدود (No Limit) غير صالحة.' }, { status: 400 });
    }
    const prevNoLimit = noLimit;
    const nextNoLimit = body.noLimit;

    const upQuota = await db.from('sultex_user_quotas').upsert(
      {
        university_code: code,
        daily_limit: dailyLimit,
        no_limit: nextNoLimit,
        updated_at: nowIso,
      },
      { onConflict: 'university_code' },
    );
    if (upQuota.error) {
      if (isSchemaFeatureMissing(upQuota.error)) {
        return migrationRequiredResponse('تفعيل No Limit في SulTeX (migration-006)');
      }
      return dbErrorResponse(upQuota.error);
    }

    noLimit = nextNoLimit;
    await recordAdminAudit({
      req,
      action: 'SULTEX_NOLIMIT_TOGGLE',
      entityType: 'sultex_user_quotas',
      entityId: stuRes.data.id,
      summary: `${nextNoLimit ? 'تفعيل' : 'إيقاف'} وضع No Limit في SulTeX للطالب ${stuRes.data.full_name} (${code}).`,
      beforeData: { no_limit: prevNoLimit, daily_limit: dailyLimit ?? SULTEX_DAILY_LIMIT } as Json,
      afterData: { no_limit: nextNoLimit, daily_limit: dailyLimit ?? SULTEX_DAILY_LIMIT } as Json,
    });
  }

  const effectiveLimit = dailyLimit ?? SULTEX_DAILY_LIMIT;
  const item: AdminSulTeXUserItem = {
    studentId: stuRes.data.id,
    fullName: stuRes.data.full_name,
    universityCode: stuRes.data.university_code,
    groupId: stuRes.data.group_id,
    sectionId: stuRes.data.section_id,
    accessRole: (stuRes.data.access_role ?? 'student') as StudentAccessRole,
    isActive: stuRes.data.is_active ?? true,
    cairoDate: clock.dateIso,
    usedToday,
    dailyLimit,
    effectiveLimit,
    noLimit,
    remainingToday: noLimit ? null : Math.max(0, effectiveLimit - usedToday),
  };

  return NextResponse.json({ ok: true, data: item }, { headers: { 'Cache-Control': 'no-store' } });
}
