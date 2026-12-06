import { NextResponse } from 'next/server';
import { isSchemaFeatureMissing, readJsonBody } from '@/lib/admin-api-helpers';
import { isSameOriginRequest } from '@/lib/admin-guard';
import { deriveClientKey } from '@/lib/admin-security';
import {
  buildRestrictedLockedResponse,
  checkActiveDeviceRestriction,
  clearStudentRestrictionCookie,
  consumeEndpointRateLimit,
} from '@/lib/student-auth.server';
import { INACTIVE_STUDENT_MESSAGE, validateStudentCode } from '@/lib/student-validation';
import { getAdminClient } from '@/lib/supabase/admin';

/** فحص حالة الكود بمحدّد معدل طلبات وتقليص التفاصيل المكشوفة للمجهولين ضد التخمين أو الاستيلاء. */
export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, message: 'مصدر الطلب غير مسموح به.' }, { status: 403 });
  }

  const rate = await consumeEndpointRateLimit({
    key: `check-code:ip:${deriveClientKey(req)}`,
    max: 15,
    windowSeconds: 60,
    lockSeconds: 5 * 60,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      {
        ok: false,
        code: 'RATE_LIMITED',
        remainingSeconds: rate.retryAfter,
        message: 'تم إرسال طلبات فحص كثيرة بسرعة. انتظر قليلاً ثم حاول مجدداً.',
      },
      { status: 429, headers: { 'Retry-After': String(Math.max(1, rate.retryAfter)), 'Cache-Control': 'no-store' } },
    );
  }

  const deviceLock = await checkActiveDeviceRestriction();
  if (deviceLock.restricted) {
    return buildRestrictedLockedResponse(deviceLock.studentId);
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
      .select('student_id, password_hash')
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

  const respondOk = (payload: Record<string, unknown>) => {
    const res = NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } });
    if (deviceLock.hadCookie) clearStudentRestrictionCookie(res);
    return res;
  };

  if (!student) {
    return respondOk({ ok: true, mode: 'setup', requiresProfileFields: true, requiresResetCode: false });
  }

  if (student.access_role === 'restricted') {
    return buildRestrictedLockedResponse(student.id);
  }

  if (student.is_active === false) {
    return NextResponse.json(
      { ok: false, code: 'ACCOUNT_INACTIVE', message: INACTIVE_STUDENT_MESSAGE },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // الحسابات القديمة التي لم تنشئ سجل كلمة سر بعد لا تكشف وجودها مسبقاً وتتطابق مع الحساب الجديد في الواجهة
  if (!cred) {
    return respondOk({
      ok: true,
      mode: 'setup',
      requiresProfileFields: true,
      requiresResetCode: false,
    });
  }

  // الحساب المصفّر من الأدمن يشترط كود استعادة مؤقت
  if (!cred.password_hash) {
    return respondOk({
      ok: true,
      mode: 'setup',
      requiresProfileFields: false,
      requiresResetCode: true,
    });
  }

  return respondOk({
    ok: true,
    mode: 'login',
    requiresProfileFields: false,
    requiresResetCode: false,
  });
}
