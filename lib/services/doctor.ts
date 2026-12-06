import type { EnrollmentRow, RosterRow, SlotRow } from '@/lib/database.types';
import { ServiceError } from './errors';
import type { DB } from './types';

export type RosterFilters = { groupId?: number | null; sectionId?: number | null; query?: string | null };

/** كشف الطلاب المسكّنين في ميعاد عبر نقطة الخادم المحمية للأدمن/الدكتور بدلاً من استدعاء RPC العام. */
export async function fetchRoster(_db: DB, slotId: string, filters: RosterFilters = {}): Promise<RosterRow[]> {
  const params = new URLSearchParams({ slotId });
  if (typeof filters.groupId === 'number') params.set('groupId', String(filters.groupId));
  if (typeof filters.sectionId === 'number') params.set('sectionId', String(filters.sectionId));
  if (filters.query?.trim()) params.set('q', filters.query.trim());

  let res: Response;
  try {
    res = await fetch(`/api/admin/roster?${params.toString()}`, {
      cache: 'no-store',
      credentials: 'same-origin',
    });
  } catch (err) {
    throw new ServiceError('NETWORK', 'تعذّر الاتصال بالخادم لتحميل الكشف.', err);
  }

  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; data?: RosterRow[]; message?: string };
  if (res.status === 401 || res.status === 403) {
    throw new ServiceError('NOT_SIGNED_IN', body.message ?? 'غير مصرّح بعرض كشف الطلاب.');
  }
  if (!res.ok || body.ok === false) {
    throw new ServiceError('UNKNOWN', body.message ?? 'تعذّر تحميل كشف الطلاب.');
  }
  return Array.isArray(body.data) ? body.data : [];
}

/**
 * تحديث لحظي لعدّادات مواعيد دكتور/معيد معين (Realtime على جدول slots).
 * الأسماء لا تُبث مباشرة (خصوصية)، فالواجهة تعيد استدعاء fetchRoster عند وصول تحديث.
 * يرجع دالة لإلغاء الاشتراك.
 */
export function subscribeToStaffSlots(db: DB, staffId: number, onChange: (slot: SlotRow) => void): () => void {
  const channel = db
    .channel(`staff-slots-${staffId}`)
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'slots', filter: `staff_id=eq.${staffId}` },
      (payload) => onChange(payload.new as SlotRow),
    )
    .subscribe();
  return () => {
    void db.removeChannel(channel);
  };
}

/** تحديث لحظي لتسكين الطالب الحالي (يخضع لـ RLS: صفوفه فقط). */
export function subscribeToMyEnrollments(db: DB, userId: string, onChange: (row: EnrollmentRow | null) => void): () => void {
  const channel = db
    .channel(`my-enrollments-${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'enrollments', filter: `student_id=eq.${userId}` },
      (payload) => onChange((payload.new as EnrollmentRow | undefined) ?? null),
    )
    .subscribe();
  return () => {
    void db.removeChannel(channel);
  };
}
