'use client';

import { Fragment } from 'react';
import { IconCheck } from '@/components/Icons';
import { DAYS, PERIODS, PERIOD_BLOCKS, cellKey, formatTime } from '@/lib/schedule';
import type { FreeTime, PeriodBlock } from '@/lib/schedule';

type Props = {
  value: Set<string>;
  /** الفترات المشغولة بمواد مسجلة: مفتاح "يوم-فترة" ← اسم المادة */
  busy: Map<string, string>;
  onChange: (next: Set<string>) => void;
};

export default function AvailabilityGrid({ value, busy, onChange }: Props) {
  const isBusy = (day: number, period: number) => busy.has(cellKey({ day, period }));

  function toggleCell(day: number, period: number) {
    if (isBusy(day, period)) return;
    const key = cellKey({ day, period });
    const next = new Set(value);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onChange(next);
  }

  function toggleMany(cells: FreeTime[]) {
    const usable = cells.filter((c) => !isBusy(c.day, c.period));
    if (usable.length === 0) return;
    const allOn = usable.every((c) => value.has(cellKey(c)));
    const next = new Set(value);
    for (const c of usable) {
      if (allOn) next.delete(cellKey(c));
      else next.add(cellKey(c));
    }
    onChange(next);
  }

  function preset(periods: readonly number[] | null) {
    if (periods === null) {
      onChange(new Set());
      return;
    }
    const next = new Set<string>();
    for (const d of DAYS) {
      for (const p of periods) {
        if (!isBusy(d.index, p)) next.add(cellKey({ day: d.index, period: p }));
      }
    }
    onChange(next);
  }

  const dayCells = (day: number): FreeTime[] => PERIODS.map((p) => ({ day, period: p.id }));
  const periodCells = (period: number): FreeTime[] => DAYS.map((d) => ({ day: d.index, period }));
  const blockCells = (block: PeriodBlock): FreeTime[] =>
    DAYS.flatMap((d) => block.periods.map((period) => ({ day: d.index, period })));

  const isBlockActive = (block: PeriodBlock) => {
    const usable = blockCells(block).filter((c) => !isBusy(c.day, c.period));
    return usable.length > 0 && usable.every((c) => value.has(cellKey(c)));
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="تعبئة سريعة لأوقات الفراغ">
        <button type="button" className="chip" onClick={() => preset([1, 2, 3, 4, 5, 6, 7, 8])}>
          كل الفترات
        </button>
        <button type="button" className="chip" onClick={() => preset([1, 2, 3, 4])}>
          الصباحية (1-2 و 3-4)
        </button>
        <button type="button" className="chip" onClick={() => preset([5, 6, 7, 8])}>
          المسائية (5-6 و 7-8)
        </button>
        <button type="button" className="chip" onClick={() => preset(null)}>
          مسح التحديد
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="avail-table">
          <thead>
            <tr>
              <th scope="col" className="text-center">
                الفترة
              </th>
              <th scope="col" className="text-center">
                الحصة
              </th>
              {DAYS.map((d) => (
                <th key={d.index} scope="col">
                  <button
                    type="button"
                    className="avail-head"
                    onClick={() => toggleMany(dayCells(d.index))}
                    title={`تحديد أو إلغاء يوم ${d.label} بالكامل`}
                  >
                    {d.short}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PERIOD_BLOCKS.map((block) => {
              const blockRows = block.periods
                .map((pid) => PERIODS.find((p) => p.id === pid))
                .filter((p): p is (typeof PERIODS)[number] => p !== undefined);
              const active = isBlockActive(block);

              return (
                <Fragment key={block.id}>
                  {blockRows.map((p, idx) => (
                    <tr key={p.id} className={idx === 0 ? 'is-block-start' : 'is-block-end'}>
                      {idx === 0 ? (
                        <th scope="rowgroup" rowSpan={blockRows.length} className="avail-block-cell">
                          <button
                            type="button"
                            className="avail-block-pill"
                            data-active={active}
                            aria-pressed={active}
                            onClick={() => toggleMany(blockCells(block))}
                            title={`تحديد أو إلغاء الفترة المزدوجة ${block.label} بالكامل`}
                          >
                            <span className="avail-block-label tabular-nums">{block.label}</span>
                            <span className="avail-block-time tabular-nums">
                              {formatTime(block.start)} - {formatTime(block.end)}
                            </span>
                          </button>
                        </th>
                      ) : null}

                      <th scope="row">
                        <button
                          type="button"
                          className="avail-head"
                          onClick={() => toggleMany(periodCells(p.id))}
                          title={`تحديد أو إلغاء الحصة ${p.id} في كل الأيام`}
                        >
                          <span className="font-bold tabular-nums">{p.id}</span>
                          <span className="avail-time tabular-nums">{formatTime(p.start)}</span>
                        </button>
                      </th>

                      {DAYS.map((d) => {
                        const key = cellKey({ day: d.index, period: p.id });
                        const busyName = busy.get(key);
                        const state = busyName ? 'busy' : value.has(key) ? 'free' : 'idle';
                        return (
                          <td key={d.index}>
                            <button
                              type="button"
                              className="cell"
                              data-state={state}
                              aria-pressed={state === 'free'}
                              disabled={state === 'busy'}
                              title={busyName ? `متعارض مع ${busyName}` : undefined}
                              aria-label={`${d.label} فترة ${block.label} حصة ${p.id}${busyName ? ` (مشغولة: ${busyName})` : ''}`}
                              onClick={() => toggleCell(d.index, p.id)}
                            >
                              {state === 'busy' ? 'مشغول' : state === 'free' ? <IconCheck /> : ''}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="field-hint mt-2">
        يمكنك الضغط على الفترة المزدوجة (1-2، 3-4، 5-6، 7-8) لتحديد الحصتين معاً، أو اختيار يوم أو حصة منفردة. إذا لم تحدد أي وقت، ستُعامل جميع الأوقات كمتاحة.
      </p>
    </div>
  );
}
