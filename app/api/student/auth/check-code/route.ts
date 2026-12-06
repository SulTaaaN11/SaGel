import { NextResponse } from 'next/server';
import { isSchemaFeatureMissing, readJsonBody } from '@/lib/admin-api-helpers';
import { isSameOriginRequest } from '@/lib/admin-guard';
import { checkCredentialCooldown } from '@/lib/student-auth.server';
import { INACTIVE_STUDENT_MESSAGE, RESTRICTED_STUDENT_MESSAGE, validateStudentCode } from '@/lib/student-validation';
import { getAdminClient } from '@/lib/supabase/admin';

/** فحص حالة الكود (هل يحتاج إنشاء كلمة سر جديدة أم تسجيل الدخول) دون كشف أي بيانات شخصية أو هاش. */
export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, message: 'مصدر الطلب غير مسموح به.' }, { status: 403 });
  }

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const body = json.body as Record<string, unknown> | null;
  const rawCode = typeof body?.universityCode === 'string' ? body.universityCode : '';
  const codeCheck = validateStudentCode(rawCode);
  if (!codeCheck.ok) {
    return NextResponse.json({ ok: false, message: codeCheck.message }, { status: 400 });
  }

  const db = getAdminClient();
  const [stuRes, credRes] = await Promise.all([
    db.from('students').select('id, is_active, access_role').eq('university_code', codeCheck.value).maybeSingle(),
    db
      .from('student_credentials')
      .select('student_id, password_hash, failed_attempts, first_failed_at, locked_until')
      .eq('university_code', codeCheck.value)
      .maybeSingle(),
  ]);

  if (credRes.error) {
    if (isSchemaFeatureMissing(credRes.error)) {
      return NextResponse.json(
        {
          ok: false,
          code: 'MIGRATION_REQUIRED',
          message: 'يتطلب نظام كلمات السر تشغيل ملف migration-003-student-auth.sql في Supabase أولاً.',
        },
        { status: 409 },
      );
    }
    return NextResponse.json({ ok: false, message: 'تعذّر التحقق من حالة الكود.' }, { status: 500 });
  }
  if (stuRes.error) {
    return NextResponse.json({ ok: false, message: 'تعذّر التحقق من حالة الكود.' }, { status: 500 });
  }

  const student = stuRes.data;
  const cred = credRes.data;

  if (!student) {
    return NextResponse.json(
      { ok: true, mode: 'setup', requiresProfileFields: true, resetByAdmin: false },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (student.access_role === 'restricted') {
    return NextResponse.json(
      { ok: false, code: 'ACCOUNT_RESTRICTED', message: RESTRICTED_STUDENT_MESSAGE },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (student.is_active === false) {
    return NextResponse.json(
      { ok: false, code: 'ACCOUNT_INACTIVE', message: INACTIVE_STUDENT_MESSAGE },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (!cred || !cred.password_hash) {
    return NextResponse.json(
      {
        ok: true,
        mode: 'setup',
        requiresProfileFields: false,
        resetByAdmin: Boolean(cred),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const rate = checkCredentialCooldown(codeCheck.value, cred);
  return NextResponse.json(
    {
      ok: true,
      mode: 'login',
      requiresProfileFields: false,
      locked: rate.locked,
      remainingSeconds: rate.remainingSeconds,
      attemptsRemaining: rate.attemptsRemaining,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
