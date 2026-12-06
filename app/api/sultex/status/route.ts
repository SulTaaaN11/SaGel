import { NextResponse } from 'next/server';
import { getSulTeXStatus } from '@/lib/sultex-service.server';

/** جلب حالة جلسة الطالب والعدّاد اليومي في SulTeX بتوقيت القاهرة. */
export async function GET() {
  try {
    const status = await getSulTeXStatus();
    return NextResponse.json(status, { headers: { 'Cache-Control': 'no-store' } });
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
