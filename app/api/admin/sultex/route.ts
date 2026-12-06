import { NextResponse } from 'next/server';
import { dbErrorResponse, isSchemaFeatureMissing } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import type { StudentAccessRole } from '@/lib/database.types';
import { getAdminClient } from '@/lib/supabase/admin';
import { getCairoClock } from '@/lib/sultex-core';
import { SULTEX_DAILY_LIMIT, type AdminSulTeXUserItem } from '@/lib/sultex-types';

/** عرض قائمة الطلاب مع استهلاك SulTeX لليوم الحالي بتوقيت القاهرة وحدهم اليومي ووضع No Limit. */
export async function GET() {
  const denied = await requireAdminApi();
  if (denied) return denied;

  const clock = getCairoClock();
  const db = getAdminClient();

  const stuRes = await db
    .from('students')
    .select('id, full_name, university_code, group_id, section_id, is_active, access_role, created_at')
    .order('created_at', { ascending: false })
    .limit(500);

  if (stuRes.error) {
    return dbErrorResponse(stuRes.error);
  }

  const students = stuRes.data ?? [];
  const [usageRes, quotaRes] = await Promise.all([
    db.from('sultex_daily_usage').select('university_code, message_count').eq('usage_date', clock.dateIso),
    db.from('sultex_user_quotas').select('university_code, daily_limit, no_limit'),
  ]);

  let usageTableReady = true;
  if (usageRes.error) {
    if (isSchemaFeatureMissing(usageRes.error)) {
      usageTableReady = false;
    } else {
      return dbErrorResponse(usageRes.error);
    }
  }

  let quotaTableReady = true;
  if (quotaRes.error) {
    if (isSchemaFeatureMissing(quotaRes.error)) {
      quotaTableReady = false;
    } else {
      return dbErrorResponse(quotaRes.error);
    }
  }

  const usageMap = new Map<string, number>();
  for (const u of usageRes.data ?? []) {
    usageMap.set(u.university_code, Math.max(0, u.message_count ?? 0));
  }

  const quotaMap = new Map<string, { dailyLimit: number | null; noLimit: boolean }>();
  for (const q of quotaRes.data ?? []) {
    quotaMap.set(q.university_code, {
      dailyLimit: typeof q.daily_limit === 'number' ? q.daily_limit : null,
      noLimit: Boolean(q.no_limit),
    });
  }

  const items: AdminSulTeXUserItem[] = students.map((st) => {
    const usedToday = usageMap.get(st.university_code) ?? 0;
    const q = quotaMap.get(st.university_code);
    const noLimit = q?.noLimit ?? false;
    const dailyLimit = q?.dailyLimit ?? null;
    const effectiveLimit = dailyLimit ?? SULTEX_DAILY_LIMIT;
    const remainingToday = noLimit ? null : Math.max(0, effectiveLimit - usedToday);

    return {
      studentId: st.id,
      fullName: st.full_name,
      universityCode: st.university_code,
      groupId: st.group_id,
      sectionId: st.section_id,
      accessRole: (st.access_role ?? 'student') as StudentAccessRole,
      isActive: st.is_active ?? true,
      cairoDate: clock.dateIso,
      usedToday,
      dailyLimit,
      effectiveLimit,
      noLimit,
      remainingToday,
    };
  });

  return NextResponse.json(
    {
      ok: true,
      data: items,
      cairoDate: clock.dateIso,
      defaultLimit: SULTEX_DAILY_LIMIT,
      support: { usageTableReady, quotaTableReady },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
