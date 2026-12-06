import { NextResponse } from 'next/server';
import {
  dbErrorResponse,
  isSchemaFeatureMissing,
  migrationRequiredResponse,
  readJsonBody,
} from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import { UUID_RE, parseStudentAdminPatch } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';
import { getAdminClient } from '@/lib/supabase/admin';

type Ctx = { params: Promise<{ id: string }> };

/** تعديل مجموعة/سكشن/صلاحية/حالة حساب طالب مع الحفاظ التام على تكامل المفاتيح. */
export async function PATCH(req: Request, ctx: Ctx) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return NextResponse.json({ ok: false, message: 'معرّف الطالب غير صالح.' }, { status: 400 });

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const parsed = parseStudentAdminPatch(json.body);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const db = getAdminClient();
  const existing = await db.from('students').select('*').eq('id', id).maybeSingle();
  if (existing.error) return dbErrorResponse(existing.error);
  if (!existing.data) return NextResponse.json({ ok: false, message: 'الطالب غير موجود.' }, { status: 404 });

  if (parsed.value.group_id !== undefined || parsed.value.section_id !== undefined) {
    const targetGroupId = parsed.value.group_id ?? existing.data.group_id;
    const targetSectionId = parsed.value.section_id ?? existing.data.section_id;
    const secCheck = await db
      .from('sections')
      .select('id, group_id')
      .eq('id', targetSectionId)
      .eq('group_id', targetGroupId)
      .maybeSingle();

    if (secCheck.error) return dbErrorResponse(secCheck.error);
    if (!secCheck.data) {
      return NextResponse.json(
        { ok: false, message: 'السكشن المختار لا يتبع المجموعة المحددة.' },
        { status: 400 },
      );
    }
  }

  const { data, error } = await db.from('students').update(parsed.value).eq('id', id).select().single();
  if (error) {
    if ((parsed.value.is_active !== undefined || parsed.value.access_role !== undefined) && isSchemaFeatureMissing(error)) {
      return migrationRequiredResponse('إدارة حالة الطالب ومستوى الصلاحية (students.is_active / access_role)');
    }
    return dbErrorResponse(error);
  }

  // إبطال الجلسات النشطة فوراً عند تقييد الطالب أو إيقاف حسابه
  if (parsed.value.access_role === 'restricted' || parsed.value.is_active === false) {
    try {
      const { data: cred } = await db
        .from('student_credentials')
        .select('session_version')
        .eq('student_id', id)
        .maybeSingle();
      if (cred) {
        await db
          .from('student_credentials')
          .update({
            session_version: (cred.session_version ?? 1) + 1,
            updated_at: new Date().toISOString(),
          })
          .eq('student_id', id);
      }
    } catch {
      // لا يُوقف التحديث الإداري إذا لم يكن جدول بيانات الدخول مهيأ بعد
    }
  }

  await recordAdminAudit({
    req,
    action: 'STUDENT_UPDATE',
    entityType: 'students',
    entityId: id,
    summary: `تحديث بيانات/صلاحيات الطالب: ${data.full_name} (${data.university_code}).`,
    beforeData: {
      full_name: existing.data.full_name,
      group_id: existing.data.group_id,
      section_id: existing.data.section_id,
      is_active: existing.data.is_active ?? true,
      access_role: existing.data.access_role ?? 'student',
    } as Json,
    afterData: {
      full_name: data.full_name,
      group_id: data.group_id,
      section_id: data.section_id,
      is_active: data.is_active ?? true,
      access_role: data.access_role ?? 'student',
    } as Json,
  });

  return NextResponse.json({ ok: true, data });
}
