'use client';

import { CapacityBar, KindBadge, StatusBadge } from '@/components/ui';
import type { SlotKind } from '@/lib/database.types';
import { dayLabel, doublePeriodRange, formatDoublePeriodLabel } from '@/lib/schedule';
import type { SuggestedSlot } from '@/lib/services';

type Props = {
  slot: SuggestedSlot;
  kind?: SlotKind;
  subjectName?: string;
  pending?: boolean;
  disabled?: boolean;
  onEnroll?: (slot: SuggestedSlot) => void;
};

export default function SlotCard({ slot, kind, subjectName, pending = false, disabled = false, onEnroll }: Props) {
  const place =
    slot.section_number !== null ? `مجموعة ${slot.group_name} · سكشن ${slot.section_number}` : `مجموعة ${slot.group_name}`;
  const periodText = formatDoublePeriodLabel(slot.period_no);
  const timeText = doublePeriodRange(slot.period_no);

  return (
    <article className="slot-card" data-status={slot.status} data-kind={kind}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {subjectName ? <p className="truncate font-bold text-slate-100">{subjectName}</p> : null}
          <p className="font-bold tabular-nums text-slate-100">
            {dayLabel(slot.day_no)} · {periodText}
          </p>
          <p className="muted tabular-nums text-sm">{timeText}</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {kind ? <KindBadge kind={kind} /> : null}
          <StatusBadge status={slot.status} />
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        <div>
          <dt className="muted text-xs">المجموعة</dt>
          <dd className="tabular-nums">{place}</dd>
        </div>
        <div>
          <dt className="muted text-xs">القاعة</dt>
          <dd>{slot.room}</dd>
        </div>
        <div className="col-span-2">
          <dt className="muted text-xs">المسؤول</dt>
          <dd>{slot.staff_name}</dd>
        </div>
      </dl>

      <CapacityBar enrolled={slot.enrolled_count} capacity={slot.capacity} />

      {slot.status !== 'available' ? <p className="muted text-sm">{slot.reason}</p> : null}

      {slot.status === 'available' && onEnroll ? (
        <button type="button" className="btn btn-sm" disabled={pending || disabled} onClick={() => onEnroll(slot)}>
          {pending ? 'جارٍ التسكين…' : 'تسجيل في هذا الميعاد'}
        </button>
      ) : null}
    </article>
  );
}
