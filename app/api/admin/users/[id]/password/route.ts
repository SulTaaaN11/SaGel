import { NextResponse } from 'next/server';
import {
  dbErrorResponse,
  isSchemaFeatureMissing,
  migrationRequiredResponse,
  readJsonBody,
} from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import { UUID_RE } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';
import { generateOneTimeRecoveryCode, hashStudentPassword } from '@/lib/student-auth.server';
import { validateStudentCode, validateStudentPassword } from '@/lib/student-validation';
import { getAdminClient } from '@/lib/supabase/admin';

type Ctx = { params: Promise<{ id: string }> };

/**
 * تصفير كلمة سر الطالب أو تعيين كلمة سر مؤقتة جديدة (8 خانات إنجليزية) من طرف الأدمن،
 * مع زيادة session_version لإبطال جميع الجلسات القديمة لهذا الطالب فوراً.
 */
export async function POST(req: Request, ctx: Ctx) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ ok: false, message: 'معرّف الطالب غير صالح.' }, { status: 400 });
  }

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const body = json.body as Record<string, unknown> | null;
  const mode = body?.mode;
  if (mode !== 'reset' && mode !== 'set') {
    return NextResponse.json({ ok: false, message: 'حدد الإجراء المطلوب (تصفير أو تعيين).' }, { status: 400 });
  }

  let nextHash: string | null = null;
  let oneTimeResetCode: string | null = null;
  let resetTokenHash: string | null = null;
  let resetExpiresAt: string | null = null;

  if (mode === 'set') {
    const rawPass = typeof body?.password === 'string' ? body.password : '';
    const passCheck = validateStudentPassword(rawPass);
    if (!passCheck.ok) {
      return NextResponse.json({ ok: false, message: passCheck.message }, { status: 400 });
    }
    nextHash = await hashStudentPassword(passCheck.value);
  } else {
    oneTimeResetCode = generateOneTimeRecoveryCode();
    resetTokenHash = await hashStudentPassword(oneTimeResetCode);
    resetExpiresAt = new Date(Date.now() + 10 * 60 * 60 * 1000).toISOString();
  }

  const admin = getAdminClient();
  const stuRes = await admin
    .from('students')
    .select('id, full_name, university_code')
    .eq('id', id)
    .maybeSingle();

  if (stuRes.error) return dbErrorResponse(stuRes.error);
  if (!stuRes.data) {
    return NextResponse.json({ ok: false, message: 'الطالب غير موجود.' }, { status: 404 });
  }

  const codeCheck = validateStudentCode(stuRes.data.university_code);
  if (!codeCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        message: 'كود هذا الطالب لا يطابق صيغة الـ 9 أرقام الإنجليزية المطلوبة لجدول كلمات السر.',
      },
      { status: 400 },
    );
  }

  const existingCred = await admin
    .from('student_credentials')
    .select('student_id, password_hash, session_version')
    .eq('student_id', id)
    .maybeSingle();

  if (existingCred.error) {
    if (isSchemaFeatureMissing(existingCred.error)) {
      return migrationRequiredResponse('جدول كلمات سر الطلاب (student_credentials)');
    }
    return dbErrorResponse(existingCred.error);
  }

  const prevVersion = existingCred.data?.session_version ?? 1;
  const nextVersion = prevVersion + 1;
  const nowIso = new Date().toISOString();

  const upRes = await admin
    .from('student_credentials')
    .upsert(
      {
        student_id: id,
        university_code: stuRes.data.university_code,
        password_hash: nextHash,
        reset_token_hash: resetTokenHash,
        reset_token_expires_at: resetExpiresAt,
        session_version: nextVersion,
        failed_attempts: 0,
        first_failed_at: null,
        locked_until: null,
        password_updated_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: 'student_id' },
    );

  if (upRes.error) {
    if (isSchemaFeatureMissing(upRes.error)) {
      return migrationRequiredResponse('جدول كلمات سر الطلاب (student_credentials / migration-007)');
    }
    return dbErrorResponse(upRes.error);
  }

  await recordAdminAudit({
    req,
    action: mode === 'reset' ? 'STUDENT_PASSWORD_RESET' : 'STUDENT_PASSWORD_SET',
    entityType: 'student_credentials',
    entityId: id,
    summary:
      mode === 'reset'
        ? `تصفير كلمة سر الطالب ${stuRes.data.full_name} (${stuRes.data.university_code}) وإصدار كود استعادة لمرة واحدة (صالح 10 ساعات) مع إبطال الجلسات القديمة (v${nextVersion}).`
        : `تعيين كلمة سر مؤقتة جديدة للطالب ${stuRes.data.full_name} (${stuRes.data.university_code}) وإبطال الجلسات القديمة (v${nextVersion}).`,
    beforeData: {
      had_password: Boolean(existingCred.data?.password_hash),
      session_version: prevVersion,
    } as Json,
    afterData: {
      has_password: mode === 'set',
      recovery_code_issued: mode === 'reset',
      session_version: nextVersion,
    } as Json,
  });

  return NextResponse.json(
    {
      ok: true,
      has_password: mode === 'set',
      resetCode: oneTimeResetCode,
      resetExpiresAt,
      session_version: nextVersion,
      password_updated_at: nowIso,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
