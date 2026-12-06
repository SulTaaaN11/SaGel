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

/** حذف حساب الطالب نهائياً مع تحرير مقاعده المسجلة وتنظيف بيانات المصادقة وSulTeX الخاصة به فقط. */
export async function DELETE(req: Request, ctx: Ctx) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return NextResponse.json({ ok: false, message: 'معرّف الطالب غير صالح.' }, { status: 400 });

  const db = getAdminClient();
  const [existing, enrCountRes] = await Promise.all([
    db.from('students').select('*').eq('id', id).maybeSingle(),
    db.from('enrollments').select('id', { count: 'exact', head: true }).eq('student_id', id),
  ]);

  if (existing.error) return dbErrorResponse(existing.error);
  if (!existing.data) return NextResponse.json({ ok: false, message: 'الطالب غير موجود.' }, { status: 404 });

  const student = existing.data;
  const enrollmentsCount = enrCountRes.count ?? 0;

  // تنظيف سجلات SulTeX المرتبطة بكود الطالب فقط دون التأثير على أي مستخدم آخر
  try {
    await Promise.all([
      db.from('sultex_daily_usage').delete().eq('university_code', student.university_code),
      db.from('sultex_user_quotas').delete().eq('university_code', student.university_code),
    ]);
  } catch {
    // تجاهل آمن إذا لم تكن جداول SulTeX منشأة في بيئة قديمة
  }

  // حذف صف الطالب يُطلق CASCADE على enrollments (ويعيد حساب enrolled_count تلقائياً) وعلى student_credentials
  const delRes = await db.from('students').delete().eq('id', id);
  if (delRes.error) return dbErrorResponse(delRes.error);

  try {
    await db.auth.admin.deleteUser(id);
  } catch {
    // في حال عدم وجود سجل في auth.users يُعتبر الحذف مكتملاً بعد مسح public.students
  }

  await recordAdminAudit({
    req,
    action: 'STUDENT_DELETE',
    entityType: 'students',
    entityId: id,
    summary: `حذف نهائي لحساب الطالب: ${student.full_name} (${student.university_code}) مع ${enrollmentsCount} تسجيل.`,
    beforeData: {
      full_name: student.full_name,
      university_code: student.university_code,
      group_id: student.group_id,
      section_id: student.section_id,
      is_active: student.is_active ?? true,
      access_role: student.access_role ?? 'student',
      enrollments_count: enrollmentsCount,
    } as Json,
    afterData: null,
  });

  return NextResponse.json({ ok: true, deletedId: id });
}
