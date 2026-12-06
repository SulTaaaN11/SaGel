import { NextResponse } from 'next/server';
import { deriveClientKey } from '@/lib/admin-security';
import { consumeEndpointRateLimit, syncRestrictionCookieOnResponse } from '@/lib/student-auth.server';
import { getSulTeXStatusWithSession } from '@/lib/sultex-service.server';

/** جلب حالة جلسة الطالب والعدّاد اليومي في SulTeX بتوقيت القاهرة مع حماية من الإفراط في الطلبات. */
export async function GET(req: Request) {
  const rate = await consumeEndpointRateLimit({
    key: `sultex_status:ip:${deriveClientKey(req)}`,
    max: 60,
    windowSeconds: 60,
    lockSeconds: 60,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, code: 'RATE_LIMITED', message: 'طلبات كثيرة في وقت قصير. انتظر قليلاً ثم أعد المحاولة.' },
      { status: 429, headers: { 'Retry-After': String(Math.max(1, rate.retryAfter)), 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const { payload, session } = await getSulTeXStatusWithSession();
    const res = NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } });
    await syncRestrictionCookieOnResponse(res, session);
    return res;
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'MIGRATION_004_REQUIRED') {
      return NextResponse.json(
        {
          ok: false,
          code: 'MIGRATION_REQUIRED',
          message: 'يتطلب تشغيل ملف migration-004-sultex-usage.sql على Supabase.',
        },
        { status: 409, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return NextResponse.json(
      { ok: false, message: 'تعذّر قراءة حالة المساعد SulTeX حالياً.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
