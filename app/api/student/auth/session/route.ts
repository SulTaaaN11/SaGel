import { NextResponse } from 'next/server';
import {
  attachSupabaseUserSession,
  clearStudentSessionCookie,
  clearSupabaseSessionOnResponse,
  fetchSafeStudentBundle,
  getVerifiedStudentSession,
} from '@/lib/student-auth.server';

/** التحقق من الجلسة المستمرة للطالب وتجديد ربط Supabase، أو إبطالها فوراً عند تصفير/تغيير كلمة السر. */
export async function GET() {
  const session = await getVerifiedStudentSession();

  if (!session.ok) {
    const res = NextResponse.json(
      { ok: true, authenticated: false, revoked: session.revoked, profile: null, schedule: [] },
      { headers: { 'Cache-Control': 'no-store' } },
    );
    clearStudentSessionCookie(res);
    await clearSupabaseSessionOnResponse(res);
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
    return res;
  }

  const res = NextResponse.json(
    { ok: true, authenticated: true, revoked: false, profile: bundle.profile, schedule: bundle.schedule },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  await attachSupabaseUserSession(res, session.studentId);
  return res;
}
