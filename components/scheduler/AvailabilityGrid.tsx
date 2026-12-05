'use client';

import { IconCheck } from '@/components/Icons';
import { DAYS, PERIOD_BLOCKS, cellKey, formatTime } from '@/lib/schedule';
import type { FreeTime, PeriodBlock } from '@/lib/schedule';

type Props = {
  value: Set<string>;
  /** الفترات المشغولة بمواد مسجلة: مفتاح "يوم-فترة" ← اسم المادة */
  busy: Map<string, string>;
  onChange: (next: Set<string>) => void;
};

export default function AvailabilityGrid({ value, busy, onChange }: Props) {
  const isPeriodBusy = (day: number, period: number) => busy.has(cellKey({ day, period }));

  function blockBusyName(day: number, block: PeriodBlock): string | undefined {
    for (const p of block.periods) {
      const name = busy.get(cellKey({ day, period: p }));
      if (name) return name;
    }
    return undefined;
  }

  function blockState(day: number, block: PeriodBlock): 'busy' | 'free' | 'idle' {
    if (blockBusyName(day, block)) return 'busy';
    const selected = block.periods.every((p) => value.has(cellKey({ day, period: p })));
    return selected ? 'free' : 'idle';
  }

  function blockCellsForDay(day: number, block: PeriodBlock): FreeTime[] {
    return block.periods.map((period) => ({ day, period }));
  }

  const dayCells = (day: number): FreeTime[] =>
    PERIOD_BLOCKS.flatMap((block) => blockCellsForDay(day, block));

  const blockRowCells = (block: PeriodBlock): FreeTime[] =>
    DAYS.flatMap((d) => blockCellsForDay(d.index, block));

  function toggleBlock(day: number, block: PeriodBlock) {
    if (blockBusyName(day, block)) return;
    const cells = blockCellsForDay(day, block);
    const allOn = cells.every((c) => value.has(cellKey(c)));
    const next = new Set(value);
    for (const c of cells) {
      const k = cellKey(c);
      if (allOn) next.delete(k);
      else next.add(k);
    }
    onChange(next);
  }

  function toggleMany(cells: FreeTime[]) {
    const usable = cells.filter((c) => !isPeriodBusy(c.day, c.period));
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
        if (!isPeriodBusy(d.index, p)) next.add(cellKey({ day: d.index, period: p }));
      }
    }
    onChange(next);
  }

  const isRowActive = (block: PeriodBlock) => {
    const usable = blockRowCells(block).filter((c) => !isPeriodBusy(c.day, c.period));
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

      {/* عرض الموبايل: بطاقات يومية مدمجة للفترات المزدوجة الـ 4 بدون تمرير أفقي */}
      <div className="avail-mobile sm:hidden">
        {DAYS.map((d) => {
          const activeCount = PERIOD_BLOCKS.filter((b) => blockState(d.index, b) === 'free').length;
          return (
            <section key={d.index} className="avail-day-card" aria-label={`أوقات فراغ يوم ${d.label}`}>
              <div className="avail-day-head">
                <span className="font-bold text-slate-100">{d.label}</span>
                <button
                  type="button"
                  className="avail-day-toggle tabular-nums"
                  onClick={() => toggleMany(dayCells(d.index))}
                >
                  {activeCount > 0 ? `محدد ${activeCount}/4` : 'تحديد اليوم'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {PERIOD_BLOCKS.map((block) => {
                  const busyName = blockBusyName(d.index, block);
                  const state = blockState(d.index, block);
                  return (
                    <button
                      key={block.id}
                      type="button"
                      className="avail-mobile-cell"
                      data-state={state}
                      aria-pressed={state === 'free'}
                      disabled={state === 'busy'}
                      aria-label={`${d.label} فترة ${block.label}${busyName ? ` (مشغولة: ${busyName})` : ''}`}
                      onClick={() => toggleBlock(d.index, block)}
                    >
                      <div className="flex w-full items-center justify-between gap-1.5">
                        <span className="font-bold tabular-nums">فترة {block.label}</span>
                        {state === 'free' ? <IconCheck /> : null}
                      </div>
                      <span className="avail-block-time tabular-nums">
                        {state === 'busy' ? `مشغول: ${busyName}` : `${formatTime(block.start)} - ${formatTime(block.end)}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {/* عرض الكمبيوتر والتابلت: جدول موحّد من 4 فترات مزدوجة × 6 أيام */}
      <div className="hidden overflow-x-auto sm:block">
        <table className="avail-table">
          <thead>
            <tr>
              <th scope="col" className="text-center">
                الفترة المزدوجة
              </th>
              {DAYS.map((d) => (
                <th key={d.index} scope="col">
                  <button
                    type="button"
                    className="avail-head"
                    onClick={() => toggleMany(dayCells(d.index))}
                    title={`تحديد أو إلغاء يوم ${d.label} بالكامل`}
                  >
                    {d.label}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PERIOD_BLOCKS.map((block) => {
              const rowActive = isRowActive(block);
              return (
                <tr key={block.id}>
                  <th scope="row" className="avail-block-cell">
                    <button
                      type="button"
                      className="avail-block-pill"
                      data-active={rowActive}
                      aria-pressed={rowActive}
                      onClick={() => toggleMany(blockRowCells(block))}
                      title={`تحديد أو إلغاء الفترة المزدوجة ${block.label} بالكامل`}
                    >
                      <span className="avail-block-label tabular-nums">{block.label}</span>
                      <span className="avail-block-time tabular-nums">
                        {formatTime(block.start)} - {formatTime(block.end)}
                      </span>
                    </button>
                  </th>

                  {DAYS.map((d) => {
                    const busyName = blockBusyName(d.index, block);
                    const state = blockState(d.index, block);
                    return (
                      <td key={d.index}>
                        <button
                          type="button"
                          className="cell"
                          data-state={state}
                          aria-pressed={state === 'free'}
                          disabled={state === 'busy'}
                          title={busyName ? `متعارض مع ${busyName}` : undefined}
                          aria-label={`${d.label} فترة ${block.label}${busyName ? ` (مشغولة: ${busyName})` : ''}`}
                          onClick={() => toggleBlock(d.index, block)}
                        >
                          {state === 'busy' ? 'مشغول' : state === 'free' ? <IconCheck /> : ''}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="field-hint mt-2.5">
        اختر أوقات فراغك بالفترات المزدوجة (1-2، 3-4، 5-6، 7-8). إذا لم تحدد أي وقت، ستُعامل جميع الأوقات كمتاحة.
      </p>
    </div>
  );
}
