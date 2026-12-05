import { NextResponse } from 'next/server';
import { isAdmin } from '@/lib/admin-guard';
import { getAdminLockStatus } from '@/lib/admin-security';

/** هل جلسة الإدارة الحالية صالحة؟ ويعيد حالة القفل المؤقت إن وجدت بحيث لا تتأثر بتحديث الصفحة. */
export async function GET(req: Request) {
  const [admin, lock] = await Promise.all([isAdmin(), getAdminLockStatus(req)]);
  return NextResponse.json(
    {
      ok: true,
      admin,
      locked: lock.locked,
      lockedUntil: lock.lockedUntilMs,
      remainingSeconds: lock.remainingSeconds,
      attemptsRemaining: lock.attemptsRemaining,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
