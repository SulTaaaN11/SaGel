'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import SmartSearchInput from '@/components/SmartSearchInput';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui';
import type { SlotRow } from '@/lib/database.types';
import { DAYS, PERIOD_BLOCKS, deriveSlotStatus, getPeriodBlock, groupPairedRecords } from '@/lib/schedule';
import type { PeriodBlockId } from '@/lib/schedule';
import { buildSearchSuggestions, matchesMultiFieldQuery, slotSearchFields } from '@/lib/search';
import type { SearchSuggestion } from '@/lib/search';
import { fetchSlots } from '@/lib/services';
import type { Catalog, DB, SlotKind } from '@/lib/services';
import SlotCard from './SlotCard';

type Props = { db: DB; catalog: Catalog };

const PAGE_SIZE = 24;

export default function BrowsePanel({ db, catalog }: Props) {
  const [slots, setSlots] = useState<SlotRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [subjectId, setSubjectId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [kind, setKind] = useState<'' | SlotKind>('');
  const [blockId, setBlockId] = useState<'' | PeriodBlockId>('');
  const [day, setDay] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);

  const load = useCallback(async () => {
    setError(null);
    setSlots(null);
    try {
      setSlots(await fetchSlots(db));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تحميل المواعيد.');
    }
  }, [db]);

  useEffect(() => {
    void load();
  }, [load]);

  const lookups = useMemo(
    () => ({
      subjects: new Map(catalog.subjects.map((s) => [s.id, s.name])),
      groups: new Map(catalog.groups.map((g) => [g.id, g.name])),
      sections: new Map(catalog.sections.map((s) => [s.id, s.number])),
      staff: new Map(catalog.staff.map((s) => [s.id, s.full_name])),
    }),
    [catalog],
  );

  const rooms = useMemo(() => (slots ? slots.map((s) => s.room) : []), [slots]);

  const suggestions = useMemo(
    () => buildSearchSuggestions(query, catalog, rooms, { includeRooms: true, includeStaff: true, limit: 8 }),
    [query, catalog, rooms],
  );

  const mergedSlots = useMemo(() => {
    if (!slots) return [];
    const matched = slots.filter((s) => {
      if (subjectId && String(s.subject_id) !== subjectId) return false;
      if (groupId && String(s.group_id) !== groupId) return false;
      if (kind && s.kind !== kind) return false;
      if (day !== null && s.day !== day) return false;
      if (blockId) {
        const block = getPeriodBlock(s.period);
        if (!block || block.id !== blockId) return false;
      }
      if (query.trim()) {
        const fields = slotSearchFields({
          subjectName: lookups.subjects.get(s.subject_id),
          staffName: lookups.staff.get(s.staff_id),
          room: s.room,
          groupName: lookups.groups.get(s.group_id),
          kind: s.kind,
        });
        if (!matchesMultiFieldQuery(query, fields)) return false;
      }
      return true;
    });

    const rank = (s: SlotRow) => {
      const st = deriveSlotStatus(s);
      return st === 'available' ? 0 : st === 'full' ? 1 : 2;
    };

    return groupPairedRecords(
      matched,
      (s) => {
        const bId = getPeriodBlock(s.period)?.id ?? String(s.period);
        return `${s.subject_id}|${s.kind}|${s.group_id}|${s.section_id ?? ''}|${s.staff_id}|${s.room}|${s.day}|${bId}`;
      },
      (group) => {
        if (group.length === 1) return group[0];
        const sorted = [...group].sort(
          (a, b) => rank(a) - rank(b) || b.enrolled_count - a.enrolled_count || a.period - b.period,
        );
        const primary = sorted[0];
        const earliestPeriod = Math.min(...group.map((x) => x.period));
        return { ...primary, period: earliestPeriod };
      },
    );
  }, [slots, subjectId, groupId, kind, blockId, day, query, lookups]);

  const hasFilters = subjectId !== '' || groupId !== '' || kind !== '' || blockId !== '' || day !== null || query !== '';

  function clearFilters() {
    setSubjectId('');
    setGroupId('');
    setKind('');
    setBlockId('');
    setDay(null);
    setQuery('');
    setLimit(PAGE_SIZE);
  }

  function onSelectSuggestion(item: SearchSuggestion) {
    setLimit(PAGE_SIZE);
    if (item.kind === 'subject' && item.subjectId !== undefined) {
      setSubjectId(String(item.subjectId));
      setQuery('');
      return;
    }
    setQuery(item.queryValue);
  }

  return (
    <div>
      <section className="panel" aria-labelledby="browse-title">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="browse-title" className="panel-title !mb-0">
            كل المواعيد الدراسية
          </h2>
          {hasFilters ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>
              مسح الفلاتر
            </button>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="sm:col-span-2 lg:col-span-2">
            <SmartSearchInput
              value={query}
              onChange={(next) => {
                setQuery(next);
                setLimit(PAGE_SIZE);
              }}
              suggestions={suggestions}
              onSelectSuggestion={onSelectSuggestion}
              placeholder="بحث ذكي في المواد، الدكاترة، والمدرجات..."
              ariaLabel="بحث ذكي في المواعيد"
            />
          </div>

          <select
            className="input"
            value={subjectId}
            onChange={(e) => {
              setSubjectId(e.target.value);
              setLimit(PAGE_SIZE);
            }}
            aria-label="المادة"
          >
            <option value="">كل المواد</option>
            {catalog.subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            className="input"
            value={groupId}
            onChange={(e) => {
              setGroupId(e.target.value);
              setLimit(PAGE_SIZE);
            }}
            aria-label="المجموعة"
          >
            <option value="">كل المجموعات</option>
            {catalog.groups.map((g) => (
              <option key={g.id} value={g.id}>
                مجموعة {g.name}
              </option>
            ))}
          </select>

          <select
            className="input"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value === 'lecture' || e.target.value === 'section' ? e.target.value : '');
              setLimit(PAGE_SIZE);
            }}
            aria-label="النوع"
          >
            <option value="">محاضرات وسكاشن</option>
            <option value="lecture">محاضرات فقط</option>
            <option value="section">سكاشن فقط</option>
          </select>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="تصفية حسب اليوم">
          <button
            type="button"
            className="chip"
            aria-pressed={day === null}
            onClick={() => {
              setDay(null);
              setLimit(PAGE_SIZE);
            }}
          >
            كل الأيام
          </button>
          {DAYS.map((d) => (
            <button
              key={d.index}
              type="button"
              className="chip"
              aria-pressed={day === d.index}
              onClick={() => {
                setDay(d.index);
                setLimit(PAGE_SIZE);
              }}
            >
              {d.label}
            </button>
          ))}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2" role="group" aria-label="تصفية حسب الفترة المزدوجة">
          <button
            type="button"
            className="chip tabular-nums"
            aria-pressed={blockId === ''}
            onClick={() => {
              setBlockId('');
              setLimit(PAGE_SIZE);
            }}
          >
            كل الفترات
          </button>
          {PERIOD_BLOCKS.map((b) => (
            <button
              key={b.id}
              type="button"
              className="chip tabular-nums"
              aria-pressed={blockId === b.id}
              onClick={() => {
                setBlockId(b.id);
                setLimit(PAGE_SIZE);
              }}
            >
              فترة {b.label}
            </button>
          ))}
        </div>
      </section>

      <section className="panel" aria-live="polite">
        {error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : slots === null ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
            <Skeleton className="h-44" />
            <Skeleton className="h-44" />
            <Skeleton className="h-44" />
          </div>
        ) : slots.length === 0 ? (
          <EmptyState title="لا توجد مواعيد مضافة حالياً" hint="يرجى إضافة المواعيد من لوحة الإدارة." />
        ) : mergedSlots.length === 0 ? (
          <EmptyState
            title="لا توجد نتائج مطابقة للفلاتر الحالية"
            action={
              hasFilters ? (
                <button type="button" className="btn btn-ghost" onClick={clearFilters}>
                  مسح الفلاتر
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <p className="muted tabular-nums mb-3 text-sm">{mergedSlots.length} ميعاد</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {mergedSlots.slice(0, limit).map((s) => {
                const sectionNumber = s.section_id !== null ? lookups.sections.get(s.section_id) : undefined;
                const status = deriveSlotStatus(s);
                return (
                  <SlotCard
                    key={s.id}
                    kind={s.kind}
                    subjectName={lookups.subjects.get(s.subject_id) ?? 'مادة'}
                    slot={{
                      slot_id: s.id,
                      group_name: lookups.groups.get(s.group_id) ?? '',
                      section_number: sectionNumber ?? null,
                      staff_name: lookups.staff.get(s.staff_id) ?? '',
                      room: s.room,
                      day_no: s.day,
                      period_no: s.period,
                      starts_at: '',
                      ends_at: '',
                      enrolled_count: s.enrolled_count,
                      capacity: s.capacity,
                      tier: 1,
                      status,
                      reason: status === 'closed' ? 'التسجيل مغلق من الإدارة' : status === 'full' ? 'مكتمل العدد' : 'متاح',
                    }}
                  />
                );
              })}
            </div>
            {mergedSlots.length > limit ? (
              <div className="mt-4 text-center">
                <button type="button" className="btn btn-ghost" onClick={() => setLimit((n) => n + PAGE_SIZE)}>
                  عرض المزيد
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
