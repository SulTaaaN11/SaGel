import { NextResponse } from 'next/server';
import { isSchemaFeatureMissing, readJsonBody } from '@/lib/admin-api-helpers';
import { isSameOriginRequest } from '@/lib/admin-guard';
import { deriveClientKey } from '@/lib/admin-security';
import { getStudentSessionSecret } from '@/lib/env.server';
import {
  attachDeviceCookieIfNeeded,
  attachSupabaseUserSession,
  checkCredentialCooldown,
  clearStudentFailures,
  consumeEndpointRateLimit,
  fetchSafeStudentBundle,
  issueStudentSessionCookie,
  recordStudentFailure,
  resolveDeviceContext,
  verifyStudentPassword,
} from '@/lib/student-auth.server';
import {
  INACTIVE_STUDENT_MESSAGE,
  RESTRICTED_STUDENT_MESSAGE,
  validateStudentCode,
  validateStudentPassword,
} from '@/lib/student-validation';
import { getAdminClient } from '@/lib/supabase/admin';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** تسجيل دخول الطالب بكوده الجامعي (9 أرقام) وكلمة السر (8 خانات إنجليزية). */
export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, message: 'مصدر الطلب غير مسموح به.' }, { status: 403 });
  }

  const secret = getStudentSessionSecret();
  if (!secret) {
    return NextResponse.json({ ok: false, message: 'إعدادات أمان الجلسة على الخادم غير مكتملة.' }, { status: 500 });
  }

  const ipRate = await consumeEndpointRateLimit({
    key: `login:ip:${deriveClientKey(req)}`,
    max: 20,
    windowSeconds: 60,
    lockSeconds: 5 * 60,
  });
  if (!ipRate.allowed) {
    return NextResponse.json(
      {
        ok: false,
        code: 'RATE_LIMITED',
        remainingSeconds: ipRate.retryAfter,
        message: 'تم تقييد محاولات الدخول مؤقتاً لكثرة الطلبات. انتظر قليلاً ثم حاول مجدداً.',
      },
      { status: 429, headers: { 'Retry-After': String(Math.max(1, ipRate.retryAfter)), 'Cache-Control': 'no-store' } },
    );
  }

  const deviceCtx = await resolveDeviceContext(req);

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const body = json.body as Record<string, unknown> | null;
  const rawCode = typeof body?.universityCode === 'string' ? body.universityCode : '';
  const rawPass = typeof body?.password === 'string' ? body.password : '';

  const codeCheck = validateStudentCode(rawCode);
  if (!codeCheck.ok) {
    return NextResponse.json({ ok: false, message: codeCheck.message }, { status: 400 });
  }

  const passCheck = validateStudentPassword(rawPass);
  if (!passCheck.ok) {
    return NextResponse.json({ ok: false, message: passCheck.message }, { status: 400 });
  }

  const admin = getAdminClient();
  const [stuRes, credRes] = await Promise.all([
    admin.from('students').select('id, is_active, access_role').eq('university_code', codeCheck.value).maybeSingle(),
    admin
      .from('student_credentials')
      .select('student_id, password_hash, session_version, failed_attempts, first_failed_at, locked_until')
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
    return NextResponse.json({ ok: false, message: 'تعذّر التحقق من بيانات الدخول.' }, { status: 500 });
  }

  const rate = checkCredentialCooldown(codeCheck.value, credRes.data);
  if (rate.locked) {
    return NextResponse.json(
      {
        ok: false,
        code: 'RATE_LIMITED',
        remainingSeconds: rate.remainingSeconds,
        attemptsRemaining: 0,
        message: 'تم تقييد محاولات الدخول مؤقتاً بسبب تكرار كلمات سر خاطئة. انتظر قليلاً ثم حاول مجدداً.',
      },
      { status: 429, headers: { 'Retry-After': String(rate.remainingSeconds), 'Cache-Control': 'no-store' } },
    );
  }

  if (stuRes.error) {
    return NextResponse.json({ ok: false, message: 'تعذّر التحقق من بيانات الدخول.' }, { status: 500 });
  }

  const student = stuRes.data;
  const cred = credRes.data;

  if (!student) {
    await recordStudentFailure(codeCheck.value, null);
    await sleep(250);
    return NextResponse.json(
      { ok: false, message: 'الكود الجامعي أو كلمة السر غير صحيحة.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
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
        ok: false,
        code: 'PASSWORD_SETUP_REQUIRED',
        requiresResetCode: Boolean(cred),
        message: Boolean(cred)
          ? 'تم تصفير كلمة السر من الإدارة. أدخل كود الاستعادة المؤقت (10 ساعات) وكلمة السر الجديدة.'
          : 'لم تُنشأ كلمة سر لهذا الحساب بعد. أنشئ كلمة سر جديدة للمتابعة.',
      },
      { status: 409, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const matched = await verifyStudentPassword(passCheck.value, cred.password_hash);
  if (!matched) {
    const nextRate = await recordStudentFailure(codeCheck.value, {
      student_id: cred.student_id,
      failed_attempts: cred.failed_attempts,
      first_failed_at: cred.first_failed_at,
    });
    await sleep(280);

    if (nextRate.locked) {
      return NextResponse.json(
        {
          ok: false,
          code: 'RATE_LIMITED',
          remainingSeconds: nextRate.remainingSeconds,
          attemptsRemaining: 0,
          message: 'تجاوزت الحد المسموح من المحاولات الخاطئة. يرجى الانتظار 5 دقائق قبل المحاولة مجدداً.',
        },
        { status: 429, headers: { 'Retry-After': String(nextRate.remainingSeconds), 'Cache-Control': 'no-store' } },
      );
    }

    return NextResponse.json(
      {
        ok: false,
        code: 'INVALID_CREDENTIALS',
        attemptsRemaining: nextRate.attemptsRemaining,
        message: `كلمة السر غير صحيحة. متبقي ${nextRate.attemptsRemaining} محاولات.`,
      },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await clearStudentFailures(codeCheck.value, student.id);
  const bundle = await fetchSafeStudentBundle(student.id);

  const res = NextResponse.json(
    { ok: true, profile: bundle.profile, schedule: bundle.schedule },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  await issueStudentSessionCookie(res, student.id, cred.session_version);
  await attachSupabaseUserSession(res, student.id);
  await attachDeviceCookieIfNeeded(res, deviceCtx);
  return res;
}
