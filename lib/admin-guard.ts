import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { NextResponse } from 'next/server';
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin-session';
import { getAdminEnv } from '@/lib/env.server';

export async function isAdmin(): Promise<boolean> {
  const env = getAdminEnv();
  if (!env) return false;
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  return verifyAdminToken(token, env.secret);
}

/** للصفحات/الـ layouts: يعيد التوجيه للرئيسية لو مش أدمن. */
export async function requireAdminPage(): Promise<void> {
  if (!(await isAdmin())) redirect('/');
}

/** التحقق من مطابقة Origin ومنع طلبات cross-site للتعديل (دفاع إضافي بجانب SameSite). */
export function isSameOriginRequest(req: Request): boolean {
  const secFetchSite = req.headers.get('sec-fetch-site')?.toLowerCase();
  if (secFetchSite === 'cross-site') return false;

  const origin = req.headers.get('origin');
  if (!origin) return true;
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** لـ Route Handlers: يرجع Response 401/403 لو غير مصرح، وإلا null. */
export async function requireAdminApi(req?: Request): Promise<NextResponse | null> {
  if (req && req.method !== 'GET' && req.method !== 'HEAD' && !isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, message: 'مصدر الطلب غير مسموح به.' }, { status: 403 });
  }
  if (await isAdmin()) return null;
  return NextResponse.json({ ok: false, message: 'غير مصرّح بالوصول.' }, { status: 401 });
}
