import { NextResponse } from 'next/server';
import {
  attachDeviceCookieIfNeeded,
  attachSupabaseUserSession,
  clearStudentSessionCookie,
  clearSupabaseSessionOnResponse,
  fetchSafeStudentBundle,
  getVerifiedStudentSession,
  resolveDeviceContext,
} from '@/lib/student-auth.server';
import { INACTIVE_STUDENT_MESSAGE, RESTRICTED_STUDENT_MESSAGE } from '@/lib/student-validation';

/** التحقق من الجلسة المستمرة للطالب وتجديد ربط Supabase، أو إبطالها فوراً عند تصفير/تغيير كلمة السر أو التقييد. */
export async function GET(req?: Request) {
  const [session, deviceCtx] = await Promise.all([getVerifiedStudentSession(), resolveDeviceContext(req)]);

  if (!session.ok) {
    const blockedCode =
      session.blockedReason === 'restricted'
        ? 'ACCOUNT_RESTRICTED'
        : session.blockedReason === 'inactive'
          ? 'ACCOUNT_INACTIVE'
          : null;
    const message =
      session.blockedReason === 'restricted'
        ? RESTRICTED_STUDENT_MESSAGE
        : session.blockedReason === 'inactive'
          ? INACTIVE_STUDENT_MESSAGE
          : undefined;
    const res = NextResponse.json(
      {
        ok: true,
        authenticated: false,
        revoked: session.revoked,
        blockedReason: session.blockedReason ?? null,
        blockedCode,
        message,
        profile: null,
        schedule: [],
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
    clearStudentSessionCookie(res);
    await clearSupabaseSessionOnResponse(res);
    await attachDeviceCookieIfNeeded(res, deviceCtx);
    return res;
  }

  const bundle = await fetchSafeStudentBundle(session.studentId);
  if (!bundle.profile) {
    const res = NextResponse.json(
      { ok: true, authenticated: false, revoked: true, profile: null, schedule: [] },
      { headers: { 'Cache-Control': 'no-store' } },
    );
    clearStudentSessionCookie(res);
    await clearSupabaseSessionOnResponse(res);
    await attachDeviceCookieIfNeeded(res, deviceCtx);
    return res;
  }

  const res = NextResponse.json(
    { ok: true, authenticated: true, revoked: false, profile: bundle.profile, schedule: bundle.schedule },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  await attachSupabaseUserSession(res, session.studentId);
  await attachDeviceCookieIfNeeded(res, deviceCtx);
  return res;
}
