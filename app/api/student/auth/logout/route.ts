import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/admin-guard';
import { clearStudentSessionCookie, clearSupabaseSessionOnResponse } from '@/lib/student-auth.server';

/** تسجيل خروج الطالب وإنهاء الجلسة المستمرة بالكامل. */
export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, message: 'مصدر الطلب غير مسموح به.' }, { status: 403 });
  }

  const res = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  clearStudentSessionCookie(res);
  await clearSupabaseSessionOnResponse(res);
  return res;
}
