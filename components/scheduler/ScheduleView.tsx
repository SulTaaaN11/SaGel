'use client';

import { useMemo, useState } from 'react';
import { IconPrint } from '@/components/Icons';
import { useToast } from '@/components/ToastProvider';
import { EmptyState, KindBadge, Modal } from '@/components/ui';
import type { MyScheduleRow } from '@/lib/database.types';
import {
  DAYS,
  KIND_LABEL,
  PERIOD_BLOCKS,
  dayLabel,
  formatPeriodLabel,
  formatTime,
  getPeriodBlock,
  periodRange,
} from '@/lib/schedule';
import { dropEnrollment } from '@/lib/services';
import type { DB } from '@/lib/services';

type Props = {
  db: DB;
  schedule: MyScheduleRow[];
  totalSubjects: number;
  onChanged: () => Promise<void>;
  onGoBook: () => void;
};

export default function ScheduleView({ db, schedule, totalSubjects, onChanged, onGoBook }: Props) {
  const { push } = useToast();
  const [target, setTarget] = useState<MyScheduleRow | null>(null);
  const [busy, setBusy] = useState(false);

  const byBlockDay = useMemo(() => {
    const map = new Map<string, MyScheduleRow[]>();
    for (const row of schedule) {
      const block = getPeriodBlock(row.period_no);
      const blockId = block?.id ?? String(row.period_no);
      const key = `${row.day_no}-${blockId}`;
      const list = map.get(key);
      if (list) list.push(row);
      else map.set(key, [row]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.period_no - b.period_no);
    }
    return map;
  }, [schedule]);

  if (schedule.length === 0) {
    return (
      <section className="panel">
        <EmptyState
          title="جدولك الأسبوعي فارغ حالياً"
          hint="انتقل إلى تبويب حجز مادة لاختيار المواد وتسجيل المواعيد المناسبة."
          action={
            <button type="button" className="btn" onClick={onGoBook}>
              البدء في الحجز
            </button>
          }
        />
      </section>
    );
  }

  async function confirmDrop() {
    if (!target) return;
    setBusy(true);
    try {
      const result = await dropEnrollment(db, target.enrollment_id);
      if (result.ok) {
        push({ tone: 'success', title: 'تم حذف المادة من جدولك', text: `${target.subject_name} · ${KIND_LABEL[target.kind]}` });
        await onChanged();
      } else {
        push({ tone: 'error', title: 'تعذّر الحذف', text: result.message });
      }
    } finally {
      setBusy(false);
      setTarget(null);
    }
  }

  const totalSlots = totalSubjects * 2;

  return (
    <div className="print-area">
      <section className="panel">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="panel-title !mb-0">جدولي الأسبوعي</h2>
            <p className="muted tabular-nums text-sm">
              مسجل في {schedule.length} من {totalSlots} (محاضرات وسكاشن)
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm no-print" onClick={() => window.print()}>
            <IconPrint />
            <span>حفظ / طباعة الجدول</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="week-table">
            <thead>
              <tr>
                <th scope="col" className="min-w-28 text-center">
                  الفترة المزدوجة
                </th>
                {DAYS.map((d) => (
                  <th key={d.index} scope="col" className="text-center">
                    {d.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PERIOD_BLOCKS.map((block) => (
                <tr key={block.id}>
                  <th scope="row" className="px-2 text-center align-middle">
                    <div className="font-bold text-slate-100 tabular-nums">{block.label}</div>
                    <div className="avail-time tabular-nums">
                      {formatTime(block.start)} - {formatTime(block.end)}
                    </div>
                  </th>
                  {DAYS.map((d) => {
                    const rows = byBlockDay.get(`${d.index}-${block.id}`) ?? [];
                    return (
                      <td key={d.index} data-filled={rows.length > 0 ? 'true' : 'false'}>
                        {rows.map((row) => (
                          <div key={row.enrollment_id} className="week-entry" data-kind={row.kind}>
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="truncate font-bold text-slate-100">{row.subject_name}</span>
                              <span className="kind-pill" data-kind={row.kind}>
                                {KIND_LABEL[row.kind]}
                              </span>
                            </div>
                            <small className="tabular-nums">
                              حصة {row.period_no} · {row.room}
                            </small>
                          </div>
                        ))}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <h2 className="panel-title">تفاصيل المواد المسجلة</h2>
        <ul className="flex flex-col gap-2.5">
          {schedule.map((row) => (
            <li
              key={row.enrollment_id}
              className="row-interactive flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5"
              style={{ borderColor: 'var(--line)' }}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-bold text-slate-100">{row.subject_name}</p>
                  <KindBadge kind={row.kind} />
                </div>
                <p className="muted tabular-nums mt-1 text-sm">
                  {dayLabel(row.day_no)} · {formatPeriodLabel(row.period_no)} ({periodRange(row.period_no)}) · {row.staff_name} · {row.room}
                </p>
                <p className="muted tabular-nums text-sm">
                  مجموعة {row.group_name}
                  {row.section_number !== null ? ` · سكشن ${row.section_number}` : ''}
                </p>
              </div>
              <button type="button" className="btn btn-danger btn-sm no-print" onClick={() => setTarget(row)}>
                حذف
              </button>
            </li>
          ))}
        </ul>
      </section>

      <Modal open={target !== null} onClose={() => setTarget(null)} title="حذف المادة من جدولك؟" busy={busy}>
        {target ? (
          <>
            <p className="mb-4 text-sm text-slate-200">
              سيتم إلغاء تسجيلك في <strong>{target.subject_name}</strong> ({KIND_LABEL[target.kind]}) من جدولك، ويمكنك إعادة حجزها في أي وقت.
            </p>
            <div className="flex gap-3">
              <button type="button" className="btn btn-ghost flex-1" onClick={() => setTarget(null)} disabled={busy}>
                رجوع
              </button>
              <button type="button" className="btn btn-danger flex-1" onClick={confirmDrop} disabled={busy} data-autofocus>
                {busy ? 'جارٍ الحذف…' : 'تأكيد الحذف'}
              </button>
            </div>
          </>
        ) : null}
      </Modal>
    </div>
  );
}
