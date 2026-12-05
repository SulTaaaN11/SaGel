import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/admin-guard';
import {
  ADMIN_MAX_FAILS,
  applyLockCookie,
  clearAdminFailures,
  clearLockCookie,
  createLockCookieValue,
  getAdminLockStatus,
  recordAdminAudit,
  recordAdminFailure,
} from '@/lib/admin-security';
import { ADMIN_COOKIE, ADMIN_SESSION_TTL, createAdminToken } from '@/lib/admin-session';
import { getAdminEnv } from '@/lib/env.server';

const digest = (v: string) => createHash('sha256').update(v).digest();
const safeEqual = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, message: 'مصدر الطلب غير مسموح به.' }, { status: 403 });
  }

  const env = getAdminEnv();
  if (!env) {
    return NextResponse.json({ ok: false, message: 'إعدادات الإدارة غير مكتملة على الخادم.' }, { status: 500 });
  }

  // فحص القفل على الخادم قبل أي تحقق من بيانات الدخول
  const currentLock = await getAdminLockStatus(req);
  if (currentLock.locked) {
    const res = NextResponse.json(
      {
        ok: false,
        code: 'RATE_LIMITED',
        lockedUntil: currentLock.lockedUntilMs,
        remainingSeconds: currentLock.remainingSeconds,
        attemptsRemaining: 0,
        message: 'تم تفعيل القفل المؤقت لمدة 60 دقيقة بعد 3 محاولات دخول غير صحيحة.',
      },
      {
        status: 429,
        headers: { 'Retry-After': String(currentLock.remainingSeconds), 'Cache-Control': 'no-store' },
      },
    );
    applyLockCookie(
      res,
      await createLockCookieValue(env.secret, currentLock.attempts, currentLock.lockedUntilMs),
      currentLock.remainingSeconds,
    );
    return res;
  }

  let username = '';
  let password = '';
  try {
    const body: unknown = await req.json();
    if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
      const b = body as Record<string, unknown>;
      if (typeof b.username === 'string') username = b.username.slice(0, 200);
      if (typeof b.password === 'string') password = b.password.slice(0, 200);
    }
  } catch {
    return NextResponse.json({ ok: false, message: 'طلب غير صالح.' }, { status: 400 });
  }

  // نفحص الحقلين دائماً (بدون short-circuit) وبمقارنة ثابتة الزمن دون تعديل كلمة المرور الحالية
  const userOk = safeEqual(username, env.username);
  const passOk = safeEqual(password, env.password);

  if (!(userOk && passOk)) {
    const nextLock = await recordAdminFailure(req);
    await sleep(400);

    if (nextLock.locked) {
      await recordAdminAudit({
        req,
        action: 'LOGIN_LOCKED',
        entityType: 'admin_session',
        summary: `تفعيل قفل الدخول لمدة 60 دقيقة بعد ${ADMIN_MAX_FAILS} محاولات غير صحيحة.`,
      });
      const res = NextResponse.json(
        {
          ok: false,
          code: 'RATE_LIMITED',
          lockedUntil: nextLock.lockedUntilMs,
          remainingSeconds: nextLock.remainingSeconds,
          attemptsRemaining: 0,
          message: 'تم استنفاد 3 محاولات خاطئة. الدخول مقفل لمدة 60 دقيقة.',
        },
        {
          status: 429,
          headers: { 'Retry-After': String(nextLock.remainingSeconds), 'Cache-Control': 'no-store' },
        },
      );
      applyLockCookie(
        res,
        await createLockCookieValue(env.secret, nextLock.attempts, nextLock.lockedUntilMs),
        nextLock.remainingSeconds,
      );
      return res;
    }

    const res = NextResponse.json(
      {
        ok: false,
        attemptsRemaining: nextLock.attemptsRemaining,
        message: `بيانات الدخول غير صحيحة. المتبقي ${nextLock.attemptsRemaining} من أصل ${ADMIN_MAX_FAILS} محاولات.`,
      },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
    applyLockCookie(res, await createLockCookieValue(env.secret, nextLock.attempts, null));
    return res;
  }

  await clearAdminFailures(req);
  await recordAdminAudit({
    req,
    action: 'LOGIN_SUCCESS',
    entityType: 'admin_session',
    summary: 'تسجيل دخول إداري ناجح.',
  });

  const res = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  clearLockCookie(res);
  res.cookies.set({
    name: ADMIN_COOKIE,
    value: await createAdminToken(env.secret),
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: ADMIN_SESSION_TTL,
  });
  return res;
}
