'use client';

import { useEffect, useMemo, useState } from 'react';
import { IconCheck } from '@/components/Icons';
import SmartSearchInput from '@/components/SmartSearchInput';
import { useToast } from '@/components/ToastProvider';
import { EmptyState, ErrorState, Skeleton, Spinner } from '@/components/ui';
import type { MyScheduleRow } from '@/lib/database.types';
import {
  DAYS,
  KIND_LABEL,
  TIER_LABEL,
  cellKey,
  dayLabel,
  doublePeriodRange,
  formatDoublePeriodLabel,
} from '@/lib/schedule';
import type { FreeTime } from '@/lib/schedule';
import { buildSearchSuggestions, scoreTextMatch } from '@/lib/search';
import type { SearchSuggestion } from '@/lib/search';
import { buildBusyMap, enrollInSlot, quickEnroll, resolveEnrollment } from '@/lib/services';
import type {
  Catalog,
  DB,
  EnrollOutcome,
  EnrollmentPlan,
  Resolution,
  ResolutionAction,
  SlotKind,
  SuggestedSlot,
  Tier,
} from '@/lib/services';
import AvailabilityGrid from './AvailabilityGrid';
import ProblemPanel from './ProblemPanel';
import SlotCard from './SlotCard';

type Props = {
  db: DB;
  catalog: Catalog;
  schedule: MyScheduleRow[];
  onChanged: () => Promise<void>;
  onOpenSchedule: () => void;
};

type Failure = { message: string; resolution: Resolution | null };

function parseCell(key: string): FreeTime {
  const [day, period] = key.split('-').map(Number);
  return { day, period };
}

function tierTitle(tier: Tier, kind: SlotKind): string {
  if (kind === 'lecture') return tier === 1 ? 'مجموعتك' : TIER_LABEL[tier];
  return TIER_LABEL[tier];
}

const PREVIEW_COUNT = 4;

export default function BookingPanel({ db, catalog, schedule, onChanged, onOpenSchedule }: Props) {
  const { push } = useToast();

  const [subjectId, setSubjectId] = useState<number | null>(null);
  const [subjectQuery, setSubjectQuery] = useState('');
  const [kind, setKind] = useState<SlotKind>('lecture');
  const [free, setFree] = useState<Set<string>>(() => new Set());
  const [plan, setPlan] = useState<EnrollmentPlan | null>(null);
  const [autoResolution, setAutoResolution] = useState<Resolution | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});

  const freeList = useMemo<FreeTime[]>(() => Array.from(free).map(parseCell), [free]);
  const busy = useMemo(() => buildBusyMap(schedule), [schedule]);

  const subjectSuggestions = useMemo(
    () => buildSearchSuggestions(subjectQuery, catalog, [], { includeRooms: false, includeStaff: false, limit: 6 }),
    [subjectQuery, catalog],
  );

  const visibleSubjects = useMemo(() => {
    const trimmed = subjectQuery.trim();
    if (!trimmed) return catalog.subjects;
    return catalog.subjects
      .map((s) => ({ subject: s, score: scoreTextMatch(trimmed, s.name) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.subject);
  }, [catalog.subjects, subjectQuery]);

  const subject = catalog.subjects.find((s) => s.id === subjectId) ?? null;
  const enrolledRow = subject
    ? (schedule.find((r) => r.subject_name === subject.name && r.kind === kind) ?? null)
    : null;
  const enrolledId = enrolledRow?.enrollment_id ?? null;

  // تحميل الاقتراحات عند تغيير المادة أو النوع أو أوقات الفراغ (مع تأخير بسيط)
  useEffect(() => {
    if (subjectId === null || enrolledId !== null) {
      setPlan(null);
      setAutoResolution(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    const timer = setTimeout(async () => {
      try {
        const result = await resolveEnrollment(db, { subjectId, kind, free: freeList });
        if (cancelled) return;
        setPlan(result.plan);
        setAutoResolution(result.resolution);
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'تعذّر تحميل المواعيد.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [db, subjectId, kind, freeList, enrolledId, reload]);

  function pickSubject(id: number) {
    setSubjectId(id);
    setFailure(null);
    setExpanded({});
  }

  function onSelectSubjectSuggestion(item: SearchSuggestion) {
    if (item.subjectId !== undefined) {
      pickSubject(item.subjectId);
      setSubjectQuery('');
    }
  }

  function pickKind(next: SlotKind) {
    setKind(next);
    setFailure(null);
    setExpanded({});
  }

  function changeFree(next: Set<string>) {
    setFree(next);
    setFailure(null);
  }

  async function afterOutcome(out: EnrollOutcome) {
    if (out.ok) {
      push({
        tone: 'success',
        title: 'تم تأكيد التسكين',
        text: subject ? `${subject.name} · ${KIND_LABEL[kind]}` : undefined,
      });
      setFailure(null);
      await onChanged();
    } else {
      const isRestricted = out.code === 'ACCOUNT_RESTRICTED' || out.code === 'ACCOUNT_INACTIVE';
      push({
        tone: out.code === 'NETWORK' || out.code === 'NOT_SIGNED_IN' || isRestricted ? 'error' : 'warn',
        title: out.code === 'ACCOUNT_RESTRICTED' ? 'الحساب مقيّد عن التسجيل' : 'تعذّر إتمام التسكين',
        text: out.message,
      });
      setFailure({ message: out.message, resolution: out.resolution });
      if (isRestricted) {
        await onChanged();
      } else {
        setReload((n) => n + 1);
      }
    }
    setPendingId(null);
  }

  async function doQuick() {
    if (subjectId === null || pendingId !== null) return;
    setPendingId('quick');
    await afterOutcome(await quickEnroll(db, { subjectId, kind, free: freeList }));
  }

  async function doEnroll(slot: SuggestedSlot) {
    if (subjectId === null || pendingId !== null) return;
    setPendingId(slot.slot_id);
    await afterOutcome(await enrollInSlot(db, { slotId: slot.slot_id, subjectId, kind, free: freeList }));
  }

  function onAction(action: ResolutionAction) {
    switch (action.type) {
      case 'enroll':
        void doEnroll(action.slot);
        break;
      case 'widen_free_time': {
        const next = new Set(free);
        for (const c of action.cells) next.add(cellKey(c));
        changeFree(next);
        break;
      }
      case 'resolve_conflict':
        onOpenSchedule();
        break;
      case 'contact_admin':
        push({ tone: 'info', title: 'تواصل مع الإدارة', text: action.label });
        break;
    }
  }

  const shownResolution = failure?.resolution ?? (autoResolution && autoResolution.kind !== 'ok' ? autoResolution : null);
  const nonAvailable = plan ? plan.rows.filter((r) => r.status !== 'available') : [];

  return (
    <div>
      {/* 1) المادة والنوع */}
      <section className="panel" aria-labelledby="pick-title">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 id="pick-title" className="panel-title !mb-0">
            <span className="tabular-nums">1.</span> اختيار المادة والنوع
          </h2>
          {catalog.subjects.length > 0 ? (
            <div className="w-full sm:w-72">
              <SmartSearchInput
                value={subjectQuery}
                onChange={setSubjectQuery}
                suggestions={subjectSuggestions}
                onSelectSuggestion={onSelectSubjectSuggestion}
                placeholder="بحث سريع في المواد..."
                ariaLabel="بحث ذكي في المواد"
              />
            </div>
          ) : null}
        </div>

        {catalog.subjects.length === 0 ? (
          <EmptyState title="لا توجد مواد مضافة حالياً" hint="يرجى إضافة المواد في قاعدة البيانات." />
        ) : visibleSubjects.length === 0 ? (
          <EmptyState
            title="لا توجد مادة مطابقة للبحث"
            action={
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSubjectQuery('')}>
                عرض كل المواد
              </button>
            }
          />
        ) : (
          <div className="subject-grid">
            {visibleSubjects.map((s) => {
              const lecture = schedule.some((r) => r.subject_name === s.name && r.kind === 'lecture');
              const section = schedule.some((r) => r.subject_name === s.name && r.kind === 'section');
              const selected = subjectId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  className="subject-card"
                  aria-pressed={selected}
                  onClick={() => pickSubject(s.id)}
                >
                  <div className="flex w-full items-start justify-between gap-2">
                    <span className="subject-card-title">{s.name}</span>
                    <span className="subject-card-dot" aria-hidden="true" />
                  </div>
                  <div className="subject-card-pills">
                    <span
                      className="subject-pill"
                      data-kind="lecture"
                      data-booked={lecture ? 'true' : 'false'}
                      data-focused={selected && kind === 'lecture' ? 'true' : 'false'}
                    >
                      {lecture ? <IconCheck className="h-3 w-3 shrink-0" /> : null}
                      <span>{KIND_LABEL.lecture}</span>
                    </span>
                    <span
                      className="subject-pill"
                      data-kind="section"
                      data-booked={section ? 'true' : 'false'}
                      data-focused={selected && kind === 'section' ? 'true' : 'false'}
                    >
                      {section ? <IconCheck className="h-3 w-3 shrink-0" /> : null}
                      <span>{KIND_LABEL.section}</span>
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-medium text-slate-200">نوع الحصة:</span>
            <div className="seg" role="group" aria-label="نوع الميعاد">
              {(['lecture', 'section'] as const).map((k) => (
                <button key={k} type="button" data-kind={k} aria-pressed={kind === k} onClick={() => pickKind(k)}>
                  {KIND_LABEL[k]}
                </button>
              ))}
            </div>
          </div>
          {subject ? (
            <p className="muted text-xs sm:text-sm">
              المحدد: <span className="font-semibold text-slate-100">{subject.name}</span> · {KIND_LABEL[kind]}
            </p>
          ) : null}
        </div>
      </section>

      {subject === null ? (
        <section className="panel">
          <EmptyState
            title="اختر مادة للبدء"
            hint="سيتم ترتيب المواعيد المقترحة تلقائياً حسب مجموعتك وسكشنك وأوقات فراغك."
          />
        </section>
      ) : enrolledRow ? (
        <section className="panel" aria-live="polite">
          <div className="problem" data-kind="ok">
            <p className="font-bold text-slate-100">
              {subject.name} ({KIND_LABEL[kind]}) مسجلة بالفعل في جدولك.
            </p>
            <p className="muted mt-1 text-sm tabular-nums">
              {dayLabel(enrolledRow.day_no)} · {formatDoublePeriodLabel(enrolledRow.period_no)} ({doublePeriodRange(enrolledRow.period_no)}) · {enrolledRow.staff_name} · {enrolledRow.room}
            </p>
            <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={onOpenSchedule}>
              عرض جدولي للتعديل
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* 2) أوقات الفراغ */}
          <section className="panel" aria-labelledby="free-title">
            <h2 id="free-title" className="panel-title">
              <span className="tabular-nums">2.</span> تحديد أوقات الفراغ
            </h2>
            <AvailabilityGrid value={free} busy={busy} onChange={changeFree} />
          </section>

          {/* 3) التسكين */}
          <section className="panel" aria-labelledby="result-title">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 id="result-title" className="panel-title !mb-0">
                <span className="tabular-nums">3.</span> المواعيد المقترحة
              </h2>
              <div className="flex items-center gap-3">
                {loading && plan ? <Spinner /> : null}
                <button
                  type="button"
                  className="btn btn-accent"
                  onClick={doQuick}
                  disabled={pendingId !== null || loading || (plan !== null && plan.available.length === 0)}
                >
                  {pendingId === 'quick' ? 'جارٍ التسكين…' : 'تسكين سريع بأقرب وقت متاح'}
                </button>
              </div>
            </div>

            {shownResolution || failure ? (
              <div className="mb-4">
                <ProblemPanel
                  resolution={shownResolution}
                  message={failure?.message ?? null}
                  pendingId={pendingId}
                  onAction={onAction}
                />
              </div>
            ) : null}

            {loadError ? (
              <ErrorState message={loadError} onRetry={() => setReload((n) => n + 1)} />
            ) : loading && !plan ? (
              <div className="grid gap-3 sm:grid-cols-2" aria-busy="true">
                <Skeleton className="h-44" />
                <Skeleton className="h-44" />
              </div>
            ) : plan === null ? null : !plan.hasSlots ? (
              <EmptyState title="لا توجد مواعيد مضافة لهذه المادة حالياً" hint="ستُضاف المواعيد من لوحة الإدارة قريباً." />
            ) : plan.available.length === 0 ? (
              <EmptyState
                title="لا توجد مواعيد متاحة بالشروط الحالية"
                hint="يمكنك توسيع أوقات الفراغ أو اختيار أحد البدائل المقترحة أعلاه."
              />
            ) : (
              <>
                {([1, 2, 3] as const).map((tier) => {
                  const list = plan.byTier[tier];
                  if (list.length === 0) return null;
                  const open = expanded[tier] === true;
                  const visible = open ? list : list.slice(0, PREVIEW_COUNT);
                  return (
                    <div key={tier} className="mb-5 last:mb-0">
                      <h3 className="tier-title">
                        <span>{tierTitle(tier, kind)}</span>
                        <span className="muted tabular-nums">({list.length})</span>
                      </h3>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {visible.map((s) => (
                          <SlotCard
                            key={s.slot_id}
                            slot={s}
                            kind={kind}
                            pending={pendingId === s.slot_id}
                            disabled={pendingId !== null}
                            onEnroll={doEnroll}
                          />
                        ))}
                      </div>
                      {list.length > PREVIEW_COUNT ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm mt-3"
                          onClick={() => setExpanded((prev) => ({ ...prev, [tier]: !open }))}
                        >
                          {open ? 'عرض أقل' : `عرض الكل (${list.length})`}
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </>
            )}

            {plan && nonAvailable.length > 0 ? (
              <details className="mt-3">
                <summary className="muted cursor-pointer text-sm">
                  مواعيد غير متاحة (<span className="tabular-nums">{nonAvailable.length}</span>) وأسباب عدم التوفر
                </summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {nonAvailable.slice(0, 12).map((s) => (
                    <SlotCard key={s.slot_id} slot={s} kind={kind} />
                  ))}
                </div>
              </details>
            ) : null}
          </section>
        </>
      )}
    </div>
  );
}
