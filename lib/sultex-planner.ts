import { DAYS, KIND_LABEL, formatTime } from '@/lib/schedule';
import { normalizeArabic, scoreTextMatch } from '@/lib/search';
import type { GroupRow, SectionRow, SlotKind, StudentRow, SubjectRow } from '@/lib/database.types';
import { pickNonRepeatingVariant, type VariantPickOptions } from '@/lib/sultex-persona';
import type { SulTeXSlotCard, SulTeXStudentContext } from '@/lib/sultex-types';

export type PlannerClock = {
  weekdayOrder: number;
  dayIndex: number | null;
  dayNameAr: string;
  dayNameEn: string;
};

export type PlannerSlotEntry = {
  card: SulTeXSlotCard;
  startMin: number;
  endMin: number;
  subjectId?: number;
  groupId?: number;
  sectionId?: number | null;
  staffId?: number;
  blockId: string;
  tier: 1 | 2 | 3;
  hasSeat: boolean;
  isOpen: boolean;
  isFull: boolean;
};

export type ParsedDayMention = {
  mode: 'today' | 'tomorrow' | 'explicit';
  dayIndex: number | null;
  dayLabelAr: string;
  dayLabelEn: string;
  position: number;
};

export type RequestedSubjectItem = {
  subject: SubjectRow;
  kind: SlotKind | null;
  position: number;
};

const WEEKDAY_LIST: ReadonlyArray<{
  dayIndex: number | null;
  order: number;
  ar: string;
  en: string;
  re: RegExp;
}> = [
  {
    dayIndex: 0,
    order: 0,
    ar: 'السبت',
    en: 'Saturday',
    re: /(?:^|\s)(?:[وبف]?(?:السبت|سبت)|للسبت|saturday|sat)(?=\s|$)/g,
  },
  {
    dayIndex: 1,
    order: 1,
    ar: 'الأحد',
    en: 'Sunday',
    re: /(?:^|\s)(?:[وبف]?(?:الاحد|الحد)|للاحد|للحد|يوم\s+احد|sunday|sun)(?=\s|$)/g,
  },
  {
    dayIndex: 2,
    order: 2,
    ar: 'الاثنين',
    en: 'Monday',
    re: /(?:^|\s)(?:[وبف]?(?:الاثنين|الاتنين)|للاثنين|للاتنين|يوم\s+(?:اثنين|اتنين)|monday|mon)(?=\s|$)/g,
  },
  {
    dayIndex: 3,
    order: 3,
    ar: 'الثلاثاء',
    en: 'Tuesday',
    re: /(?:^|\s)(?:[وبف]?(?:الثلاثاء|التلات)|للثلاثاء|للتلات|ثلاثاء|تلات|tuesday|tue)(?=\s|$)/g,
  },
  {
    dayIndex: 4,
    order: 4,
    ar: 'الأربعاء',
    en: 'Wednesday',
    re: /(?:^|\s)(?:[وبف]?(?:الاربعاء|الاربع)|للاربعاء|للاربع|اربعاء|يوم\s+اربع|wednesday|wed)(?=\s|$)/g,
  },
  {
    dayIndex: 5,
    order: 5,
    ar: 'الخميس',
    en: 'Thursday',
    re: /(?:^|\s)(?:[وبف]?(?:الخميس)|للخميس|خميس|thursday|thu)(?=\s|$)/g,
  },
  {
    dayIndex: null,
    order: 6,
    ar: 'الجمعة',
    en: 'Friday',
    re: /(?:^|\s)(?:[وبف]?(?:الجمعه)|للجمعه|جمعه|friday|fri)(?=\s|$)/g,
  },
];

const GENERIC_SUBJECT_TOKENS = new Set(['مبادئ', 'اساسيات', 'مقدمه', 'عامه', 'مدخل', 'نظم', 'ماده']);

const SUBJECT_ALIAS_RULES: ReadonlyArray<{ subjectHintRe: RegExp; queryHintRe: RegExp }> = [
  { subjectHintRe: /محاسب/, queryHintRe: /(?:محاسب|محاسبه|accounting|financial)/g },
  { subjectHintRe: /اقتصاد/, queryHintRe: /(?:اقتصاد|اقتصادية|economic|economics|econ)/g },
  { subjectHintRe: /قانون/, queryHintRe: /(?:قانون|تشريع|law|legal)/g },
  { subjectHintRe: /(?:ادار|اعمال)/, queryHintRe: /(?:اداره|اعمال|management|business)/g },
  { subjectHintRe: /(?:لغ|اجنبي)/, queryHintRe: /(?:لغه|اجنبيه|اجنبي|انجليزي|انجلش|english|foreign|language)/g },
];

function matchSingleDayToken(token: string): (typeof WEEKDAY_LIST)[number] | undefined {
  const padded = ` ${token} `;
  return WEEKDAY_LIST.find((w) => {
    w.re.lastIndex = 0;
    return w.re.test(padded);
  });
}

/**
 * استخراج جميع الأيام المذكورة في الرسالة بالترتيب بدون تكرار (شاملاً النهاردة/بكرة ونطاق من يوم ليوم).
 */
export function extractRequestedDays(norm: string, clock: PlannerClock): ParsedDayMention[] {
  const found: ParsedDayMention[] = [];

  const todayRe = /(?:^|\s)(?:[وبف]?(?:النهارده|النهرده|اليوم)|لليوم|today)(?=\s|$)/g;
  let m: RegExpExecArray | null;
  while ((m = todayRe.exec(norm)) !== null) {
    const matchedToken = m[0].trim();
    if (/^[وبف]?اليوم$/.test(matchedToken)) {
      const tokenStart = m.index + (m[0].length - m[0].trimStart().length);
      const tokenEnd = tokenStart + matchedToken.length;
      const before = norm.slice(Math.max(0, tokenStart - 10), tokenStart);
      const after = norm.slice(tokenEnd, Math.min(norm.length, tokenEnd + 14));
      if (/(?:^|\s)(?:نفس|في|ذات)\s*$/.test(before) || /^\s*(?:الواحد|واحد|نفسه|كله)(?=\s|$)/.test(after)) {
        continue;
      }
    }
    found.push({
      mode: 'today',
      dayIndex: clock.dayIndex,
      dayLabelAr: clock.dayNameAr,
      dayLabelEn: clock.dayNameEn,
      position: m.index,
    });
  }

  const tomorrowRe = /(?:^|\s)(?:[وبف]?(?:بكره|غدا)|لبكره|tomorrow)(?=\s|$)/g;
  while ((m = tomorrowRe.exec(norm)) !== null) {
    const tomOrder = (clock.weekdayOrder + 1) % 7;
    const meta = WEEKDAY_LIST.find((w) => w.order === tomOrder) ?? WEEKDAY_LIST[0];
    found.push({
      mode: 'tomorrow',
      dayIndex: meta.dayIndex,
      dayLabelAr: meta.ar,
      dayLabelEn: meta.en,
      position: m.index,
    });
  }

  for (const w of WEEKDAY_LIST) {
    w.re.lastIndex = 0;
    while ((m = w.re.exec(norm)) !== null) {
      found.push({
        mode: 'explicit',
        dayIndex: w.dayIndex,
        dayLabelAr: w.ar,
        dayLabelEn: w.en,
        position: m.index,
      });
    }
  }

  const rangeRe = /(?:^|\s)من\s+(?:يوم\s+)?(\S+)\s+(?:ل|ليوم|الي|لحد|حتي)\s+(?:يوم\s+)?(\S+)(?=\s|$)/g;
  while ((m = rangeRe.exec(norm)) !== null) {
    const startDay = matchSingleDayToken(m[1]);
    const endDay = matchSingleDayToken(m[2]);
    if (
      startDay &&
      endDay &&
      startDay.dayIndex !== null &&
      endDay.dayIndex !== null &&
      startDay.dayIndex <= endDay.dayIndex
    ) {
      for (let d = startDay.dayIndex; d <= endDay.dayIndex; d += 1) {
        const meta = WEEKDAY_LIST.find((w) => w.dayIndex === d);
        if (meta) {
          found.push({
            mode: 'explicit',
            dayIndex: meta.dayIndex,
            dayLabelAr: meta.ar,
            dayLabelEn: meta.en,
            position: m.index + d,
          });
        }
      }
    }
  }

  found.sort((a, b) => a.position - b.position);

  const unique: ParsedDayMention[] = [];
  const seen = new Set<string>();
  for (const item of found) {
    const key = item.dayIndex === null ? 'fri' : String(item.dayIndex);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique;
}

function detectLocalKindBefore(norm: string, matchIndex: number): SlotKind | null {
  const start = Math.max(0, matchIndex - 28);
  const windowText = norm.slice(start, matchIndex);
  const hasLec = /(?:محاضر|محاضرات|lecture|lectures)/.test(windowText);
  const hasSec = /(?:سكشن|سكاشن|section|sections)/.test(windowText);
  if (hasLec && !hasSec) return 'lecture';
  if (hasSec && !hasLec) return 'section';
  return null;
}

/**
 * استخراج جميع المواد المذكورة في رسالة الطالب مع تمييز نوع الحصة المطلوبة لكل مادة إن وُجد.
 */
export function extractRequestedSubjects(
  norm: string,
  subjects: readonly SubjectRow[],
  globalKindFilter: SlotKind | null,
): RequestedSubjectItem[] {
  if (!norm) return [];
  const matched: RequestedSubjectItem[] = [];

  for (const sub of subjects) {
    const subNorm = normalizeArabic(sub.name);
    let earliestPos: number | null = null;

    const fullIdx = norm.indexOf(subNorm);
    if (fullIdx !== -1) {
      earliestPos = fullIdx;
    }

    for (const alias of SUBJECT_ALIAS_RULES) {
      if (!alias.subjectHintRe.test(subNorm)) continue;
      alias.queryHintRe.lastIndex = 0;
      const m = alias.queryHintRe.exec(norm);
      if (m && (earliestPos === null || m.index < earliestPos)) {
        earliestPos = m.index;
      }
    }

    if (earliestPos === null) {
      for (const tok of subNorm.split(' ')) {
        if (tok.length < 4 || GENERIC_SUBJECT_TOKENS.has(tok)) continue;
        const idx = norm.indexOf(tok);
        if (idx !== -1 && (earliestPos === null || idx < earliestPos)) {
          earliestPos = idx;
        }
      }
    }

    if (earliestPos === null) {
      const score = scoreTextMatch(norm, sub.name);
      if (score >= 400) earliestPos = 0;
    }

    if (earliestPos !== null) {
      const localKind = detectLocalKindBefore(norm, earliestPos);
      matched.push({
        subject: sub,
        kind: localKind ?? globalKindFilter,
        position: earliestPos,
      });
    }
  }

  matched.sort((a, b) => a.position - b.position);
  return matched;
}

/**
 * تحديد ما إذا كان السؤال يطلب تخطيط أو فحص حضور مواد في أيام فراغ يحددها الطالب.
 */
export function shouldPlanFreeDays(
  norm: string,
  days: readonly ParsedDayMention[],
  subjects: readonly RequestedSubjectItem[],
  globalKindFilter: SlotKind | null,
): boolean {
  if (days.length === 0) return false;

  const asksWhenFree =
    /(?:امتي\s*(?:انا\s*)?فاضي|انا\s*فاضي\s*امتي|اوقات\s*فراغ|فراغي\s*(?:امتي|ايه)|when\s+am\s+i\s+free|my\s+free\s+(?:time|blocks|gaps))/.test(
      norm,
    );
  if (asksWhenFree && subjects.length === 0) return false;

  const declaresFreeDays =
    /(?:^|\s)(?:فاضي|متاح|متفرغ|فراغي|يومي\s*فاضي|هفضي|اقدر\s*(?:احضر|انزل|اجي)|ينفع\s*(?:احضر|انزل|اجي)|عايز\s*(?:احضر|انزل|اسكن|اسجل|احجز|اظبط|ارتب)|عاوز\s*(?:احضر|انزل|اسكن|اسجل|احجز|اظبط|ارتب)|محتاج\s*(?:احضر|انزل|اظبط|ارتب)|احضر\s*(?:فيهم|ايه|ماده|مواد|محاضر|سكشن)|خطط|رتبلي|ظبطلي|free\s*(?:on|days?)|available\s*(?:on|days?)|want\s+to\s+(?:attend|take)|can\s+i\s+(?:attend|take)|plan\s+my)(?:\s|$)/.test(
      norm,
    );

  if (declaresFreeDays) return true;
  if (subjects.length >= 1) return true;
  if (days.length >= 2 && (globalKindFilter !== null || /(?:ماده|موادي|مواد|محاضر|سكشن|classes|courses|subjects)/.test(norm))) {
    return true;
  }
  return false;
}

function findEnrolledConflict(
  candidate: PlannerSlotEntry,
  studentCards: readonly PlannerSlotEntry[],
): PlannerSlotEntry | null {
  for (const mine of studentCards) {
    if (mine.card.dayIndex !== candidate.card.dayIndex) continue;
    if (mine.card.subjectName === candidate.card.subjectName && mine.card.kind === candidate.card.kind) {
      continue;
    }
    const overlaps =
      mine.blockId === candidate.blockId || (mine.startMin < candidate.endMin && candidate.startMin < mine.endMin);
    if (overlaps) return mine;
  }
  return null;
}

function slotsConflict(a: PlannerSlotEntry, b: PlannerSlotEntry): boolean {
  if (a.card.dayIndex !== b.card.dayIndex) return false;
  return a.blockId === b.blockId || (a.startMin < b.endMin && b.startMin < a.endMin);
}

function formatCompactSlotDetail(entry: PlannerSlotEntry, lang: 'ar' | 'en', includeGroup = true): string {
  const c = entry.card;
  const kindLabel = lang === 'en' ? (c.kind === 'lecture' ? 'Lecture' : 'Section') : KIND_LABEL[c.kind];
  const dayLabel = c.dayName;
  const timeText = lang === 'en' ? `Block ${c.periodBlockLabel} (${c.timeRange})` : `فترة ${c.periodBlockLabel} (${c.timeRange})`;
  const roomText = c.room.trim() ? ` · ${c.room.trim()}` : '';
  const grpText = includeGroup
    ? lang === 'en'
      ? ` · Group ${c.groupName}${c.sectionNumber !== null ? ` · Sec ${c.sectionNumber}` : ''}`
      : ` · مجموعة ${c.groupName}${c.sectionNumber !== null ? ` · سكشن ${c.sectionNumber}` : ''}`
    : '';
  const staffText = c.staffName ? ` · ${c.staffName}` : '';
  return `${dayLabel} — ${kindLabel} ${c.subjectName} — ${timeText}${roomText}${grpText}${staffText}`;
}

type TargetAssessment = {
  subject: SubjectRow;
  kind: SlotKind;
  openOnFreeDays: PlannerSlotEntry[];
  closedOrFullOnFreeDays: PlannerSlotEntry[];
  otherGroupOpenOnFreeDays: PlannerSlotEntry[];
  myGroupOtherDaysOpen: PlannerSlotEntry[];
  enrolledEntry: PlannerSlotEntry | null;
};

/**
 * البحث عن أفضل توزيع خالٍ من التعارض بين المواد المطلوبة عبر الأيام المتاحة للطالب.
 */
function pickConflictFreeCombination(
  targetsWithOpen: readonly TargetAssessment[],
  studentCards: readonly PlannerSlotEntry[],
  dayOrderMap: ReadonlyMap<number, number>,
): { chosenByTargetIndex: Map<number, PlannerSlotEntry>; hasIntraConflict: boolean } {
  const ordered = targetsWithOpen.map((t, idx) => {
    const sorted = [...t.openOnFreeDays].sort((a, b) => {
      const aMineConflict = findEnrolledConflict(a, studentCards) ? 1 : 0;
      const bMineConflict = findEnrolledConflict(b, studentCards) ? 1 : 0;
      if (aMineConflict !== bMineConflict) return aMineConflict - bMineConflict;
      if (a.tier !== b.tier) return a.tier - b.tier;
      const aDayOrd = dayOrderMap.get(a.card.dayIndex) ?? 99;
      const bDayOrd = dayOrderMap.get(b.card.dayIndex) ?? 99;
      if (aDayOrd !== bDayOrd) return aDayOrd - bDayOrd;
      return a.startMin - b.startMin;
    });
    return { idx, candidates: sorted.slice(0, 10) };
  });

  let bestAssignment: Map<number, PlannerSlotEntry> | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  const current = new Map<number, PlannerSlotEntry>();
  const pickedList: PlannerSlotEntry[] = [];

  function backtrack(pos: number, scoreSoFar: number) {
    if (scoreSoFar >= bestScore) return;
    if (pos >= ordered.length) {
      bestScore = scoreSoFar;
      bestAssignment = new Map(current);
      return;
    }

    const { idx, candidates } = ordered[pos];
    for (const cand of candidates) {
      if (pickedList.some((p) => slotsConflict(p, cand))) continue;
      const conflictPenalty = findEnrolledConflict(cand, studentCards) ? 1000 : 0;
      const tierPenalty = (cand.tier - 1) * 20;
      const dayPenalty = (dayOrderMap.get(cand.card.dayIndex) ?? 0) * 2;
      current.set(idx, cand);
      pickedList.push(cand);
      backtrack(pos + 1, scoreSoFar + conflictPenalty + tierPenalty + dayPenalty);
      pickedList.pop();
      current.delete(idx);
    }
  }

  if (ordered.length <= 10) {
    backtrack(0, 0);
  }

  if (bestAssignment) {
    return { chosenByTargetIndex: bestAssignment, hasIntraConflict: false };
  }

  // لا يوجد توزيع خالٍ تماماً من التعارض بين المواد المطلوبة -> نختار الأقرب وننبّه للتعارض
  const fallback = new Map<number, PlannerSlotEntry>();
  for (const { idx, candidates } of ordered) {
    if (candidates[0]) fallback.set(idx, candidates[0]);
  }
  return { chosenByTargetIndex: fallback, hasIntraConflict: true };
}

export type SmartPlanResult = {
  reply: string;
  cards: SulTeXSlotCard[];
};

/**
 * محرك التخطيط الذكي للجداول بالاعتماد 100% على بيانات الكتالوج وجدول الطالب الفعلي.
 */
export function buildSmartFreeDaysPlan(args: {
  lang: 'ar' | 'en';
  student: StudentRow;
  groups: readonly GroupRow[];
  sections?: readonly SectionRow[];
  subjects: readonly SubjectRow[];
  studentCards: readonly PlannerSlotEntry[];
  catalogEntries: readonly PlannerSlotEntry[];
  days: readonly ParsedDayMention[];
  requestedSubjects: readonly RequestedSubjectItem[];
  globalKindFilter: SlotKind | null;
  groupFilter: GroupRow | null;
  studentContext?: SulTeXStudentContext;
  variantOptions?: VariantPickOptions;
}): SmartPlanResult {
  const {
    lang,
    student,
    groups,
    sections = [],
    subjects,
    studentCards,
    catalogEntries,
    days,
    requestedSubjects,
    globalKindFilter,
    groupFilter,
    studentContext,
    variantOptions,
  } = args;

  const effectiveGroupId =
    studentContext?.groupId ?? (Number.isInteger(student.group_id) && student.group_id > 0 ? student.group_id : null);
  const myGroupName =
    studentContext?.groupName ??
    (effectiveGroupId !== null ? groups.find((g) => g.id === effectiveGroupId)?.name ?? null : null);
  const effectiveSectionId =
    studentContext?.sectionId ??
    (Number.isInteger(student.section_id) && student.section_id > 0 ? student.section_id : null);
  const mySectionNumber =
    studentContext?.sectionNumber ??
    (effectiveSectionId !== null ? sections.find((s) => s.id === effectiveSectionId)?.number ?? null : null);
  const studyDays = days.filter((d): d is ParsedDayMention & { dayIndex: number } => d.dayIndex !== null);
  const includesFriday = days.some((d) => d.dayIndex === null);
  const freeDaySet = new Set(studyDays.map((d) => d.dayIndex));
  const dayOrderMap = new Map<number, number>(studyDays.map((d, idx) => [d.dayIndex, idx]));
  const freeDaysLabel = studyDays
    .map((d) => (lang === 'en' ? d.dayLabelEn : d.dayLabelAr))
    .join(lang === 'en' ? ', ' : '، ');

  if (studyDays.length === 0) {
    const fridayMsg =
      lang === 'en'
        ? 'Friday is an official weekly holiday with no lectures or sections scheduled. Tell me which study days (Saturday–Thursday) you are free so I can plan your exact classes!'
        : 'يوم الجمعة إجازة أسبوعية رسمية ومفيش فيه أي محاضرات أو سكاشن في الجداول. قولي الأيام اللي إنت فاضي فيها (من السبت للخميس) والمواد اللي عايز تحضرها وأنا أطابقها لك بالثانية!';
    return { reply: fridayMsg, cards: [] };
  }

  // بناء قائمة الأهداف المطلوبة (مادة + نوع)
  const targets: Array<{ subject: SubjectRow; kind: SlotKind }> = [];
  const sourceSubjects =
    requestedSubjects.length > 0
      ? requestedSubjects
      : subjects.map((subject, idx) => ({ subject, kind: globalKindFilter, position: idx }));

  for (const req of sourceSubjects) {
    if (req.kind !== null) {
      targets.push({ subject: req.subject, kind: req.kind });
      continue;
    }
    const hasLec = catalogEntries.some((e) => e.subjectId === req.subject.id && e.card.kind === 'lecture');
    const hasSec = catalogEntries.some((e) => e.subjectId === req.subject.id && e.card.kind === 'section');
    if (hasLec) targets.push({ subject: req.subject, kind: 'lecture' });
    if (hasSec) targets.push({ subject: req.subject, kind: 'section' });
    if (!hasLec && !hasSec) targets.push({ subject: req.subject, kind: 'lecture' });
  }

  const assessments: TargetAssessment[] = targets.map(({ subject, kind }) => {
    let pool = catalogEntries.filter((e) => e.subjectId === subject.id && e.card.kind === kind);
    if (groupFilter) pool = pool.filter((e) => e.groupId === groupFilter.id);

    const primaryPool = groupFilter
      ? pool
      : effectiveGroupId !== null
        ? pool.filter((e) => e.groupId === effectiveGroupId)
        : pool;
    const otherPool =
      groupFilter || effectiveGroupId === null ? [] : pool.filter((e) => e.groupId !== effectiveGroupId);

    const sortSlots = (list: PlannerSlotEntry[]) =>
      [...list].sort((a, b) => {
        if (a.tier !== b.tier) return a.tier - b.tier;
        const aOrd = dayOrderMap.get(a.card.dayIndex) ?? a.card.dayIndex;
        const bOrd = dayOrderMap.get(b.card.dayIndex) ?? b.card.dayIndex;
        return aOrd - bOrd || a.startMin - b.startMin;
      });

    const openOnFreeDays = sortSlots(primaryPool.filter((e) => freeDaySet.has(e.card.dayIndex) && e.hasSeat));
    const closedOrFullOnFreeDays = sortSlots(primaryPool.filter((e) => freeDaySet.has(e.card.dayIndex) && !e.hasSeat));
    const otherGroupOpenOnFreeDays = sortSlots(otherPool.filter((e) => freeDaySet.has(e.card.dayIndex) && e.hasSeat));
    const myGroupOtherDaysOpen = sortSlots(primaryPool.filter((e) => !freeDaySet.has(e.card.dayIndex) && e.hasSeat));

    const enrolledEntry =
      studentCards.find((m) => m.card.subjectName === subject.name && m.card.kind === kind) ?? null;

    return {
      subject,
      kind,
      openOnFreeDays,
      closedOrFullOnFreeDays,
      otherGroupOpenOnFreeDays,
      myGroupOtherDaysOpen,
      enrolledEntry,
    };
  });

  const openAssessments = assessments.filter((a) => a.openOnFreeDays.length > 0);
  const { chosenByTargetIndex, hasIntraConflict } = pickConflictFreeCombination(
    openAssessments,
    studentCards,
    dayOrderMap,
  );

  // ربط المؤشر المختار بكل تقييم مفتوح
  const chosenForAssessment = new Map<TargetAssessment, PlannerSlotEntry>();
  openAssessments.forEach((a, idx) => {
    const pick = chosenByTargetIndex.get(idx);
    if (pick) chosenForAssessment.set(a, pick);
  });

  // كشف التعارضات بين العناصر المختارة نفسها (إن وجدت)
  const intraConflictWarnings: string[] = [];
  if (hasIntraConflict) {
    const pickedEntries = Array.from(chosenForAssessment.entries());
    for (let i = 0; i < pickedEntries.length; i += 1) {
      for (let j = i + 1; j < pickedEntries.length; j += 1) {
        const [aMeta, aSlot] = pickedEntries[i];
        const [bMeta, bSlot] = pickedEntries[j];
        if (slotsConflict(aSlot, bSlot)) {
          intraConflictWarnings.push(
            lang === 'en'
              ? `${KIND_LABEL[aMeta.kind]} ${aMeta.subject.name} & ${KIND_LABEL[bMeta.kind]} ${bMeta.subject.name} clash on ${aSlot.card.dayName} (${aSlot.card.timeRange}).`
              : `تعارض بين ${KIND_LABEL[aMeta.kind]} ${aMeta.subject.name} و${KIND_LABEL[bMeta.kind]} ${bMeta.subject.name} يوم ${aSlot.card.dayName} (${aSlot.card.timeRange}).`,
          );
        }
      }
    }
  }

  const lines: string[] = [];
  const cardsOut: SulTeXSlotCard[] = [];
  const seenCardIds = new Set<string>();
  const pushCard = (entry: PlannerSlotEntry, badge: string, isNearest = false) => {
    if (cardsOut.length >= 10 || seenCardIds.has(entry.card.id)) return;
    seenCardIds.add(entry.card.id);
    cardsOut.push({ ...entry.card, badge, isNearest });
  };

  const first = student.full_name.trim().split(/\s+/)[0] || (lang === 'en' ? 'friend' : 'بطل');
  const introOpts: VariantPickOptions = {
    ...variantOptions,
    historyKey: variantOptions?.historyKey ? `${variantOptions.historyKey}:planner:intro:${lang}` : undefined,
  };
  const outroOpts: VariantPickOptions = {
    ...variantOptions,
    historyKey: variantOptions?.historyKey ? `${variantOptions.historyKey}:planner:outro:${lang}` : undefined,
  };
  const activeGroupLabel = groupFilter?.name ?? myGroupName;
  const activeGroupTextAr = activeGroupLabel
    ? `مجموعتك (${activeGroupLabel}${!groupFilter && mySectionNumber ? ` · سكشن ${mySectionNumber}` : ''})`
    : 'الجداول المتاحة';
  const activeGroupTextEn = activeGroupLabel
    ? `Group ${activeGroupLabel}${!groupFilter && mySectionNumber ? ` · Sec ${mySectionNumber}` : ''}`
    : 'the available schedules';

  const intro =
    lang === 'en'
      ? pickNonRepeatingVariant(
          [
            `Checked the live schedule for your free day(s) (${freeDaysLabel}) — ${activeGroupTextEn}:`,
            `Here is the exact timetable match for your free day(s) (${freeDaysLabel}), ${first}:`,
          ],
          introOpts,
        )
      : pickNonRepeatingVariant(
          [
            `طابقتلك أيام فراغك (${freeDaysLabel}) مع جدولك الفعلي و${activeGroupTextAr} بالثانية يا ${first}:`,
            `بص يا ${first}، راجعت بيانات القاعات والمجموعات والسكاشن الفعلية لأيام فراغك (${freeDaysLabel}) والنتيجة الدقيقة قدامك:`,
            `تمام يا ${first}، ده الفحص الكامل لمواعيد ${activeGroupTextAr} في أيام (${freeDaysLabel}) من قاعدة البيانات:`,
          ],
          introOpts,
        );
  lines.push(intro);

  if (includesFriday) {
    lines.push(
      lang === 'en'
        ? '• Note: Friday is a weekly holiday (no classes scheduled).'
        : '• ملاحظة: يوم الجمعة إجازة أسبوعية رسمية بدون محاضرات أو سكاشن.',
    );
  }

  const firstMentionedDay = studyDays[0];

  for (const item of assessments) {
    const kindAr = KIND_LABEL[item.kind];
    const kindEn = item.kind === 'lecture' ? 'Lecture' : 'Section';
    const targetTitle = lang === 'en' ? `${kindEn} — ${item.subject.name}` : `${kindAr} ${item.subject.name}`;

    if (item.openOnFreeDays.length > 0) {
      const primaryPick = chosenForAssessment.get(item) ?? item.openOnFreeDays[0];
      const existingConflict = findEnrolledConflict(primaryPick, studentCards);
      const otherFreeDayEntries = item.openOnFreeDays.filter((e) => e.card.id !== primaryPick.card.id);

      const missingOnFirstDay =
        studyDays.length > 1 && !item.openOnFreeDays.some((e) => e.card.dayIndex === firstMentionedDay.dayIndex);

      const enrolledNote = item.enrolledEntry
        ? lang === 'en'
          ? ` [Already enrolled on ${item.enrolledEntry.card.dayName} ${item.enrolledEntry.card.timeRange}]`
          : ` [مسكّن عليها حالياً يوم ${item.enrolledEntry.card.dayName} · ${item.enrolledEntry.card.timeRange}]`
        : '';

      const missingFirstNote = missingOnFirstDay
        ? lang === 'en'
          ? ` (Not available on ${firstMentionedDay.dayLabelEn}, available on ${primaryPick.card.dayName})`
          : ` (غير متاحة يوم ${firstMentionedDay.dayLabelAr}، لكن متاحة في يوم آخر من أيام فراغك)`
        : '';

      const conflictNote = existingConflict
        ? lang === 'en'
          ? ` ⚠️ Conflicts with your booked ${existingConflict.card.subjectName} (${existingConflict.card.timeRange})`
          : ` ⚠️ تعارض فعلي مع جدولك: ${existingConflict.card.subjectName} (${existingConflict.card.timeRange}${existingConflict.card.room ? ` · ${existingConflict.card.room}` : ''})`
        : '';

      lines.push(`• ✅ ${formatCompactSlotDetail(primaryPick, lang)}${missingFirstNote}${enrolledNote}${conflictNote}`);
      pushCard(
        primaryPick,
        existingConflict
          ? lang === 'en'
            ? 'Conflicts'
            : 'يتعارض مع جدولك'
          : primaryPick.card.isEnrolled
            ? lang === 'en'
              ? 'Your Enrolled'
              : 'مسكّن عليه'
            : primaryPick.card.kind === 'section' &&
                effectiveSectionId !== null &&
                primaryPick.sectionId === effectiveSectionId
              ? lang === 'en'
                ? `Your Section (${mySectionNumber ?? primaryPick.card.sectionNumber ?? ''})`
                : `سكشنك (${mySectionNumber ?? primaryPick.card.sectionNumber ?? ''})`
              : lang === 'en'
                ? 'Fits Free Day'
                : 'متاح بيوم فراغك',
        !existingConflict && cardsOut.length === 0,
      );

      // لو في خيار تاني بدون تعارض أو بيوم فاضي تاني نعرضه بإيجاز
      const cleanAlt = otherFreeDayEntries.find((e) => !findEnrolledConflict(e, studentCards));
      const altToShow = existingConflict && cleanAlt ? cleanAlt : otherFreeDayEntries[0];
      if (altToShow && otherFreeDayEntries.length > 0 && requestedSubjects.length > 0) {
        const altConflict = findEnrolledConflict(altToShow, studentCards);
        const altBadge = altConflict
          ? lang === 'en'
            ? 'Conflicts'
            : 'يتعارض مع جدولك'
          : lang === 'en'
            ? 'Free-Day Alt'
            : 'خيار بديل بفراغك';
        lines.push(`   ↳ ${lang === 'en' ? 'Alternative on free days' : 'ميعاد آخر بأيام فراغك'}: ${formatCompactSlotDetail(altToShow, lang)}`);
        pushCard(altToShow, altBadge);
      }
      continue;
    }

    // غير متاح في مجموعة الطالب بأيام الفراغ المحددة (أو إذا لم يُحدد مواد بعينها فنتجاهل المواد غير الموجودة ما لم تطلب صراحةً)
    if (requestedSubjects.length === 0 && item.otherGroupOpenOnFreeDays.length === 0) {
      continue;
    }

    if (item.closedOrFullOnFreeDays.length > 0) {
      const sample = item.closedOrFullOnFreeDays[0];
      const reason = !sample.isOpen
        ? lang === 'en'
          ? 'closed by admin'
          : 'مغلق حالياً من الإدارة'
        : lang === 'en'
          ? 'full capacity'
          : 'مكتمل العدد';
      lines.push(
        lang === 'en'
          ? `• ❌ ${targetTitle}: listed on ${formatCompactSlotDetail(sample, 'en')} but currently ${reason}.`
          : `• ❌ ${targetTitle}: يوجد ميعاد (${formatCompactSlotDetail(sample, 'ar')}) لكنه ${reason}.`,
      );
      pushCard(sample, !sample.isOpen ? 'مغلق' : 'مكتمل');
    } else {
      lines.push(
        lang === 'en'
          ? `• ❌ ${targetTitle}: NOT available in ${activeGroupLabel ? `Group ${activeGroupLabel}` : 'the open schedule'} on ${freeDaysLabel}.`
          : `• ❌ ${targetTitle}: غير متاحة في ${activeGroupLabel ? `مجموعتك (${activeGroupLabel})` : 'الجداول المفتوحة'} خلال (${freeDaysLabel}).`,
      );
    }

    if (item.otherGroupOpenOnFreeDays.length > 0) {
      const tier3 = item.otherGroupOpenOnFreeDays[0];
      const tier3Conflict = findEnrolledConflict(tier3, studentCards);
      lines.push(
        `   ↳ ${lang === 'en' ? 'Available in another group on your free day(s)' : 'متاحة في مجموعة تانية بأيام فراغك'}: ${formatCompactSlotDetail(tier3, lang)}${
          tier3Conflict
            ? lang === 'en'
              ? ` ⚠️ (Conflicts with ${tier3Conflict.card.subjectName})`
              : ` ⚠️ (يتعارض مع ${tier3Conflict.card.subjectName})`
            : ''
        }`,
      );
      pushCard(tier3, lang === 'en' ? 'Other Group' : 'مجموعة أخرى');
    }

    if (item.myGroupOtherDaysOpen.length > 0) {
      const altOptions = item.myGroupOtherDaysOpen.slice(0, 2);
      for (const altDay of altOptions) {
        lines.push(
          `   ↳ ${lang === 'en' ? 'Actual available day in your group' : 'متاحة بمجموعتك في يوم تاني'}: ${formatCompactSlotDetail(altDay, lang)}`,
        );
      }
      if (item.otherGroupOpenOnFreeDays.length === 0) {
        pushCard(altOptions[0], lang === 'en' ? 'Other Day' : 'يوم بديل');
      }
    }
  }

  if (intraConflictWarnings.length > 0) {
    lines.push(
      lang === 'en'
        ? `⚠️ Conflict Alert between requested subjects: ${intraConflictWarnings.join(' | ')}`
        : `⚠️ تنبيه تعارض فعلي بين المواد المطلوبة: ${intraConflictWarnings.join(' | ')}`,
    );
  }

  if (lines.length === 1 || (includesFriday && lines.length === 2)) {
    lines.push(
      lang === 'en'
        ? `No open classes found${myGroupName ? ` for your group (${myGroupName})` : ''} on ${freeDaysLabel}. Check «حجز مادة» for full weekly options.`
        : `مفيش محاضرات أو سكاشن متاحة${myGroupName ? ` لمجموعتك (${myGroupName})` : ''} في أيام (${freeDaysLabel}). تقدر تراجع باقي الأيام من تبويب «حجز مادة».`,
    );
  } else {
    const outro =
      lang === 'en'
        ? pickNonRepeatingVariant(
            [
              'Want me to check another day or inspect a specific section?',
              'Head to «حجز مادة» to lock in any conflict-free slot shown above.',
            ],
            outroOpts,
          )
        : pickNonRepeatingVariant(
            [
              'تحب نجرب يوم تاني معاهم ولا تراجع تفاصيل دكتور أو سكشن محدد؟',
              'أي ميعاد عجبك ومن غير تعارض تقدر تسكّنه فوراً من تبويب «حجز مادة».',
            ],
            outroOpts,
          );
    lines.push(outro);
  }

  return {
    reply: lines.join('\n'),
    cards: cardsOut,
  };
}

export function describeDayIndexAr(dayIndex: number): string {
  return DAYS[dayIndex]?.label ?? '';
}

export function formatSlotWindow(start: string, end: string): string {
  return `${formatTime(start)} - ${formatTime(end)}`;
}

// ============================================================================
//  ترشيح وتجميع عدد محدد من المحاضرات / السكاشن / المواد في يوم واحد
// ============================================================================

export type SingleDayBundleRequest = {
  targetCount: number;
  explicitCount: number | null;
  targetKind: SlotKind | null;
  explicitDayIndexes: number[];
  includesFridayOnly: boolean;
  mentionsMixedGroups: boolean;
};

const WORD_COUNT_MAP: Record<string, number> = {
  اتنين: 2,
  اثنين: 2,
  تلات: 3,
  تلاته: 3,
  ثلاث: 3,
  ثلاثه: 3,
  اربع: 4,
  اربعه: 4,
  خمس: 5,
  خمسه: 5,
  ست: 6,
  سته: 6,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

const COUNT_CLASS_NOUN_SOURCE =
  '(?:محاضرات|محاضره|محاضرتين|سكاشن|سكشن|مواد|ماده|مادتين|حصص|حصه|مواعيد|كلاسات|كلاس|lectures?|sections?|classes|courses?|subjects?)';

function parseBundleCountToken(norm: string): number | null {
  // 1) صيغة رقم + اسم مادة/محاضرة/سكشن (مثل: "3 محاضرات" أو "3 مواد")
  const digitBeforeNoun = norm.match(new RegExp(`(?:^|\\s)([2-8])\\s+${COUNT_CLASS_NOUN_SOURCE}(?=\\s|$)`));
  if (digitBeforeNoun) {
    return Number(digitBeforeNoun[1]);
  }

  // 2) صيغة عدد لفظي + اسم مادة/محاضرة/سكشن (مثل: "تلات محاضرات") مع تجنب أسماء الأيام ("يوم التلات")
  const wordAlternation = Object.keys(WORD_COUNT_MAP).join('|');
  const wordBeforeNoun = norm.match(
    new RegExp(`(?:^|\\s)(${wordAlternation})\\s+${COUNT_CLASS_NOUN_SOURCE}(?=\\s|$)`),
  );
  if (wordBeforeNoun) {
    const val = WORD_COUNT_MAP[wordBeforeNoun[1]];
    if (val) return val;
  }

  // 3) صيغة فعل تجميع/ترشيح + مفعول اختياري + رقم (مثل: "عاوز أخلي محاضراتي 3 فيوم")
  const verbFollowedByDigit =
    /(?:^|\s)(?:اخلي|اخليهم|نخلي|نخليهم|اجعل|اجمع|نجمع|تجميع|اضم|نضم|عايز|عاوز|رشح|رشحلي|اقترح|هاتلي|محتاج|انزل|ننزل|اخد|ناخد|make|have|fit|pack|bundle|get)\s+(?:محاضراتي|سكاشني|موادي|المواد|المحاضرات|السكاشن|حصصي|مع\s*بعض|كلهم\s*)?(?:يبقوا\s+|يكونوا\s+|تكون\s+)?([2-8])(?!\s*[-–]\s*\d)(?!\s*(?:صباحا|مساء|pm|am|دقايق|دقيقه|ساعات|ساعه))(?=\s|$)/;
  const verbMatch = norm.match(verbFollowedByDigit);
  if (verbMatch) {
    return Number(verbMatch[1]);
  }

  // 4) صيغة فعل تجميع + عدد لفظي (مثل: "اخلي محاضراتي تلاته في يوم") بدون التباس مع "يوم التلات"
  const verbFollowedByWord = norm.match(
    new RegExp(
      `(?:^|\\s)(?:اخلي|اخليهم|نخلي|نخليهم|اجمع|نجمع|عايزهم|عاوزهم)\\s+(?:محاضراتي|سكاشني|موادي|المواد|المحاضرات|السكاشن)?\\s*(?:يبقوا\\s+|يكونوا\\s+)?(${wordAlternation})(?=\\s|$)`,
    ),
  );
  if (verbFollowedByWord) {
    const matchIdx = verbFollowedByWord.index ?? 0;
    const snippetBeforeWord = norm.slice(matchIdx, matchIdx + verbFollowedByWord[0].length - verbFollowedByWord[1].length);
    if (!/(?:يوم|ال)\s*$/.test(snippetBeforeWord)) {
      const val = WORD_COUNT_MAP[verbFollowedByWord[1]];
      if (val) return val;
    }
  }

  if (/(?:^|\s)(?:محاضرتين|مادتين|سكشنين|حصتين)(?=\s|$)/.test(norm)) {
    return 2;
  }

  return null;
}

/**
 * كشف أسئلة تجميع أو ترشيح عدد محدد من المحاضرات/السكاشن/المواد في يوم واحد عبر جميع الأيام والمجموعات.
 */
export function detectSingleDayBundleRequest(
  norm: string,
  globalKindFilter: SlotKind | null,
  days: readonly ParsedDayMention[],
): SingleDayBundleRequest | null {
  const explicitCount = parseBundleCountToken(norm);

  const hasSingleDayCue =
    /(?:^|\s)(?:فيوم(?:\s*واحد)?|ف\s*يوم(?:\s*واحد)?|في\s*يوم(?:\s*واحد)?|بيوم(?:\s*واحد)?|يوم\s*واحد(?:\s*بس)?|فنفس\s*اليوم|في\s*نفس\s*اليوم|نفس\s*اليوم|كله\s*في\s*يوم|كلهم\s*في\s*يوم|في\s*قعده\s*واحده|مشوار\s*واحد|(?:\bin\s+)?(?:one|a\s+single|the\s+same)\s+day)(?=\s|$)/.test(
      norm,
    );

  const hasBundleVerb =
    /(?:رشح|رشحلي|اقترح|هاتلي|جمعلي|تجميع|اجمع|نجمع|اخلي|اخليهم|نخلي|اضم|نضم|اركب|ازبط|اظبط|رتب|رتبلي|حط|ينفع\s*احضر|عايز\s*(?:اخلي|اجمع|احضر|اخد)|عاوز\s*(?:اخلي|اجمع|احضر|اخد)|قولي\s*اعمل\s*ايه|recommend|suggest|bundle|pack|combine|fit|put\s+together|concentrate)/.test(
      norm,
    );

  const hasClassTarget =
    globalKindFilter !== null ||
    /(?:محاضر|محاضرات|سكشن|سكاشن|ماد|مواد|حصه|حصص|lectures?|sections?|classes|courses?|subjects?)/.test(norm);

  const mentionsMixedGroups =
    /(?:مجاميع|مجموعات|مجموعه\s*تاني|اي\s*مجموع|حتي\s*لو\s*(?:مجموع|مجاميع)|مش\s*مهم\s*المجموع|مختلف|different\s*groups?|mixed\s*groups?|any\s*group)/.test(
      norm,
    );

  const explicitDayIndexes = Array.from(
    new Set(days.map((d) => d.dayIndex).filter((idx): idx is number => idx !== null)),
  );
  const includesFridayOnly = days.length > 0 && explicitDayIndexes.length === 0;

  // استبعاد الأسئلة الاستكشافية مثل "أوقات فراغي يوم واحد" أو "كم محاضرة في اليوم" بدون طلب ترشيح/تجميع
  const asksScheduleCountOnly = /^(?:كم|كام)\s+/.test(norm.trim()) && !hasBundleVerb;
  if (asksScheduleCountOnly) return null;

  const matchesSingleDayCountIntent =
    hasSingleDayCue && (explicitCount !== null || (hasBundleVerb && hasClassTarget));

  const matchesNamedDayCountBundle =
    explicitCount !== null &&
    explicitCount >= 2 &&
    explicitDayIndexes.length > 0 &&
    hasClassTarget &&
    hasBundleVerb &&
    (mentionsMixedGroups || /(?:رشح|رشحلي|اقترح|تجميع|اجمع|نجمع|اخلي|اخليهم|جمعلي|recommend|bundle|pack)/.test(norm));

  if (!matchesSingleDayCountIntent && !matchesNamedDayCountBundle) {
    return null;
  }

  return {
    targetCount: Math.min(8, Math.max(2, explicitCount ?? 3)),
    explicitCount,
    targetKind: globalKindFilter,
    explicitDayIndexes,
    includesFridayOnly,
    mentionsMixedGroups,
  };
}

type BundleComboScore = {
  count: number;
  matchesPreferredDay: number;
  externalConflictCount: number;
  enrolledExactMatchCount: number;
  ownGroupCount: number;
  distinctGroupCount: number;
  alreadyEnrolledHereCount: number;
  totalTier: number;
  spanMinutes: number;
  totalStartMin: number;
};

type DayBundleEvaluation = {
  dayIndex: number;
  entries: PlannerSlotEntry[];
  score: BundleComboScore;
  allDayPool: PlannerSlotEntry[];
  usablePool: PlannerSlotEntry[];
};

function compareBundleScores(a: BundleComboScore, b: BundleComboScore): number {
  if (a.count !== b.count) return b.count - a.count;
  if (a.matchesPreferredDay !== b.matchesPreferredDay) return b.matchesPreferredDay - a.matchesPreferredDay;
  if (a.externalConflictCount !== b.externalConflictCount) return a.externalConflictCount - b.externalConflictCount;
  if (a.enrolledExactMatchCount !== b.enrolledExactMatchCount) return b.enrolledExactMatchCount - a.enrolledExactMatchCount;
  if (a.ownGroupCount !== b.ownGroupCount) return b.ownGroupCount - a.ownGroupCount;
  if (a.distinctGroupCount !== b.distinctGroupCount) return a.distinctGroupCount - b.distinctGroupCount;
  if (a.alreadyEnrolledHereCount !== b.alreadyEnrolledHereCount) return b.alreadyEnrolledHereCount - a.alreadyEnrolledHereCount;
  if (a.totalTier !== b.totalTier) return a.totalTier - b.totalTier;
  if (a.spanMinutes !== b.spanMinutes) return a.spanMinutes - b.spanMinutes;
  return a.totalStartMin - b.totalStartMin;
}

function getBundleSubjectKey(entry: PlannerSlotEntry): string {
  return entry.subjectId !== undefined ? `id:${entry.subjectId}` : `name:${entry.card.subjectName}`;
}

function solveBestDayBundle(
  dayIndex: number,
  usablePool: readonly PlannerSlotEntry[],
  allDayPool: readonly PlannerSlotEntry[],
  request: SingleDayBundleRequest,
  studentGroupId: number | undefined,
  studentCards: readonly PlannerSlotEntry[],
  enrolledSubjectKinds: ReadonlySet<string>,
  preferredDaySet: ReadonlySet<number> | null,
): DayBundleEvaluation {
  const emptyScore: BundleComboScore = {
    count: 0,
    matchesPreferredDay: preferredDaySet?.has(dayIndex) ? 1 : 0,
    externalConflictCount: 0,
    enrolledExactMatchCount: 0,
    ownGroupCount: 0,
    distinctGroupCount: 0,
    alreadyEnrolledHereCount: 0,
    totalTier: 0,
    spanMinutes: 0,
    totalStartMin: 0,
  };

  if (usablePool.length === 0) {
    return { dayIndex, entries: [], score: emptyScore, allDayPool: [...allDayPool], usablePool: [] };
  }

  // تجميع الفترات الزمنية على نفس اليوم (كل فترة blockId يختار منها عنصر واحد بحد أقصى لتفادي التعارض)
  const blockMap = new Map<string, PlannerSlotEntry[]>();
  for (const entry of usablePool) {
    const arr = blockMap.get(entry.blockId);
    if (arr) arr.push(entry);
    else blockMap.set(entry.blockId, [entry]);
  }

  const blockBuckets: PlannerSlotEntry[][] = Array.from(blockMap.values())
    .sort((a, b) => a[0].startMin - b[0].startMin)
    .map((entriesInBlock) => {
      // الاحتفاظ بأفضل تمثيل لكل (مادة، مجموعة) داخل الفترة مع بقاء كل مادة ممثلة بالكامل
      const bySubGroup = new Map<string, PlannerSlotEntry>();
      const sorted = [...entriesInBlock].sort((a, b) => {
        const aEnrolled = a.card.isEnrolled ? 0 : 1;
        const bEnrolled = b.card.isEnrolled ? 0 : 1;
        if (aEnrolled !== bEnrolled) return aEnrolled - bEnrolled;
        const aOwn = studentGroupId !== undefined && a.groupId === studentGroupId ? 0 : 1;
        const bOwn = studentGroupId !== undefined && b.groupId === studentGroupId ? 0 : 1;
        if (aOwn !== bOwn) return aOwn - bOwn;
        if (a.tier !== b.tier) return a.tier - b.tier;
        return (a.groupId ?? 0) - (b.groupId ?? 0) || (a.sectionId ?? 0) - (b.sectionId ?? 0);
      });

      for (const e of sorted) {
        const sgKey = `${getBundleSubjectKey(e)}|${e.groupId ?? e.card.groupName}|${e.card.kind}`;
        if (!bySubGroup.has(sgKey)) bySubGroup.set(sgKey, e);
      }

      // ضمان وجود أفضل خيار لكل مادة متاحة في الفترة ثم إضافة خيارات المجموعات البديلة حتى حد عملي
      const seenSubjects = new Set<string>();
      const primaryPerSubject: PlannerSlotEntry[] = [];
      const extraGroupChoices: PlannerSlotEntry[] = [];
      for (const e of bySubGroup.values()) {
        const sk = getBundleSubjectKey(e);
        if (!seenSubjects.has(sk)) {
          seenSubjects.add(sk);
          primaryPerSubject.push(e);
        } else {
          extraGroupChoices.push(e);
        }
      }
      const cap = Math.max(primaryPerSubject.length, 16);
      return [...primaryPerSubject, ...extraGroupChoices].slice(0, cap);
    });

  const scoreCombo = (combo: readonly PlannerSlotEntry[]): BundleComboScore => {
    const groupsSeen = new Set<string>();
    let externalConflictCount = 0;
    let enrolledExactMatchCount = 0;
    let ownGroupCount = 0;
    let alreadyEnrolledHereCount = 0;
    let totalTier = 0;
    let minStart = Infinity;
    let maxEnd = 0;
    let totalStartMin = 0;

    for (const e of combo) {
      groupsSeen.add(String(e.groupId ?? e.card.groupName));
      if (findEnrolledConflict(e, studentCards)) externalConflictCount += 1;
      if (enrolledSubjectKinds.has(`${getBundleSubjectKey(e)}|${e.card.kind}`)) enrolledExactMatchCount += 1;
      if (studentGroupId !== undefined && e.groupId === studentGroupId) ownGroupCount += 1;
      if (e.card.isEnrolled) alreadyEnrolledHereCount += 1;
      totalTier += e.tier;
      minStart = Math.min(minStart, e.startMin);
      maxEnd = Math.max(maxEnd, e.endMin);
      totalStartMin += e.startMin;
    }

    return {
      count: combo.length,
      matchesPreferredDay: preferredDaySet?.has(dayIndex) ? 1 : 0,
      externalConflictCount,
      enrolledExactMatchCount,
      ownGroupCount,
      distinctGroupCount: groupsSeen.size,
      alreadyEnrolledHereCount,
      totalTier,
      spanMinutes: combo.length > 0 ? Math.max(0, maxEnd - minStart) : 0,
      totalStartMin,
    };
  };

  let bestCombo: PlannerSlotEntry[] = [];
  let bestScore: BundleComboScore = emptyScore;
  let visited = 0;
  const MAX_NODES = 6000;

  const picked: PlannerSlotEntry[] = [];
  const usedSubjects = new Set<string>();

  const dfs = (blockIdx: number) => {
    if (visited >= MAX_NODES) return;
    visited += 1;

    if (picked.length > 0) {
      const sc = scoreCombo(picked);
      if (compareBundleScores(sc, bestScore) < 0) {
        bestScore = sc;
        bestCombo = [...picked];
      }
    }

    if (picked.length >= request.targetCount || blockIdx >= blockBuckets.length) {
      return;
    }

    if (picked.length + (blockBuckets.length - blockIdx) < bestScore.count) {
      return;
    }

    for (const cand of blockBuckets[blockIdx]) {
      const sk = getBundleSubjectKey(cand);
      if (usedSubjects.has(sk)) continue;
      if (picked.some((p) => slotsConflict(p, cand))) continue;

      usedSubjects.add(sk);
      picked.push(cand);
      dfs(blockIdx + 1);
      picked.pop();
      usedSubjects.delete(sk);
    }

    dfs(blockIdx + 1);
  };

  dfs(0);
  bestCombo.sort((a, b) => a.startMin - b.startMin);

  return {
    dayIndex,
    entries: bestCombo,
    score: bestScore,
    allDayPool: [...allDayPool],
    usablePool: [...usablePool],
  };
}

/**
 * بناء ترشيح عملي وواقعي لتجميع العدد المطلوب من المحاضرات/السكاشن/المواد في يوم واحد
 * بقراءة كاملة من الجداول الأصلية المحفوظة عبر كل الأيام (السبت..الخميس) وكل المجموعات.
 */
export function buildSingleDayBundlePlan(params: {
  lang: 'ar' | 'en';
  student: StudentRow;
  groups: readonly GroupRow[];
  sections?: readonly SectionRow[];
  subjects: readonly SubjectRow[];
  studentCards: readonly PlannerSlotEntry[];
  catalogEntries: readonly PlannerSlotEntry[];
  request: SingleDayBundleRequest;
  groupFilter: GroupRow | null;
  requestedSubjects?: readonly RequestedSubjectItem[];
  studentContext?: SulTeXStudentContext;
  variantOptions?: VariantPickOptions;
}): { reply: string; cards: SulTeXSlotCard[] } {
  const {
    lang,
    student,
    groups,
    sections = [],
    studentCards,
    catalogEntries,
    request,
    groupFilter,
    requestedSubjects = [],
    studentContext,
    variantOptions,
  } = params;

  const effectiveGroupId =
    studentContext?.groupId ?? (Number.isInteger(student.group_id) && student.group_id > 0 ? student.group_id : null);
  const myGroupName =
    studentContext?.groupName ??
    (effectiveGroupId !== null ? groups.find((g) => g.id === effectiveGroupId)?.name ?? null : null);
  const effectiveSectionId =
    studentContext?.sectionId ??
    (Number.isInteger(student.section_id) && student.section_id > 0 ? student.section_id : null);
  const mySectionNumber =
    studentContext?.sectionNumber ??
    (effectiveSectionId !== null ? sections.find((s) => s.id === effectiveSectionId)?.number ?? null : null);
  const kindWordAr =
    request.targetKind === 'lecture'
      ? 'محاضرات'
      : request.targetKind === 'section'
        ? 'سكاشن'
        : 'مواد';
  const kindWordEn =
    request.targetKind === 'lecture'
      ? 'lectures'
      : request.targetKind === 'section'
        ? 'sections'
        : 'classes';

  const preferredSubIds =
    requestedSubjects.length >= 2 ? new Set(requestedSubjects.map((s) => s.subject.id)) : null;

  const filteredCatalog = catalogEntries.filter((e) => {
    if (request.targetKind && e.card.kind !== request.targetKind) return false;
    if (groupFilter && e.groupId !== groupFilter.id) return false;
    if (preferredSubIds && e.subjectId !== undefined && !preferredSubIds.has(e.subjectId)) return false;
    return true;
  });

  const enrolledSubjectKinds = new Set<string>();
  const enrolledBySubKind = new Map<string, PlannerSlotEntry>();
  for (const mine of studentCards) {
    const key = `${getBundleSubjectKey(mine)}|${mine.card.kind}`;
    enrolledSubjectKinds.add(key);
    if (!enrolledBySubKind.has(key)) enrolledBySubKind.set(key, mine);
  }

  const preferredDaySet =
    request.explicitDayIndexes.length > 0 ? new Set(request.explicitDayIndexes) : null;

  const dayEvaluations: DayBundleEvaluation[] = [];
  for (let dayIndex = 0; dayIndex < DAYS.length; dayIndex += 1) {
    const dayPool = filteredCatalog.filter((e) => e.card.dayIndex === dayIndex);
    const usablePool = dayPool.filter((e) => (e.isOpen && e.hasSeat) || Boolean(e.card.isEnrolled));
    dayEvaluations.push(
      solveBestDayBundle(
        dayIndex,
        usablePool,
        dayPool,
        request,
        effectiveGroupId ?? undefined,
        studentCards,
        enrolledSubjectKinds,
        preferredDaySet,
      ),
    );
  }

  const rankedDays = [...dayEvaluations].sort((a, b) => {
    const sc = compareBundleScores(a.score, b.score);
    return sc !== 0 ? sc : a.dayIndex - b.dayIndex;
  });

  const bestDay = rankedDays[0];
  const cardsOut: SulTeXSlotCard[] = [];
  const seenCardIds = new Set<string>();
  const pushCard = (entry: PlannerSlotEntry, badge: string, isNearest = false) => {
    if (cardsOut.length >= 10 || seenCardIds.has(entry.card.id)) return;
    seenCardIds.add(entry.card.id);
    cardsOut.push({ ...entry.card, badge, isNearest });
  };

  const first = student.full_name.trim().split(/\s+/)[0] || (lang === 'en' ? 'friend' : 'بطل');
  const introOpts: VariantPickOptions = {
    ...variantOptions,
    historyKey: variantOptions?.historyKey ? `${variantOptions.historyKey}:bundle-intro:${lang}` : undefined,
  };
  const outroOpts: VariantPickOptions = {
    ...variantOptions,
    historyKey: variantOptions?.historyKey ? `${variantOptions.historyKey}:bundle-outro:${lang}` : undefined,
  };

  const lines: string[] = [];
  if (request.includesFridayOnly) {
    lines.push(
      lang === 'en'
        ? 'Note: Friday is an official weekly holiday, so I scanned the actual study days (Sat–Thu) instead.'
        : 'ملاحظة: يوم الجمعة إجازة رسمية، فدورتلك في باقي أيام الدراسة الأصلية (السبت إلى الخميس):',
    );
  }

  const formatEntryLine = (entry: PlannerSlotEntry, indexNum: number): string => {
    const c = entry.card;
    const baseDetail = formatCompactSlotDetail(entry, lang, true);
    const enrolledMatch = enrolledBySubKind.get(`${getBundleSubjectKey(entry)}|${c.kind}`);
    const extConflict = findEnrolledConflict(entry, studentCards);

    const tags: string[] = [];
    if (c.isEnrolled) {
      tags.push(lang === 'en' ? '✅ Already in your schedule' : '✅ مسكّن عليها بالفعل');
    } else if (enrolledMatch) {
      tags.push(
        lang === 'en'
          ? `🔄 Swap from ${enrolledMatch.card.dayName} (${enrolledMatch.card.timeRange})`
          : `🔄 مسجلها حالياً يوم ${enrolledMatch.card.dayName} (${enrolledMatch.card.timeRange}) — تتحول لليوم ده`,
      );
    } else {
      tags.push(lang === 'en' ? '🆕 Open for booking' : '🆕 متاحة للحجز مباشرة');
    }

    if (effectiveGroupId !== null && entry.groupId !== effectiveGroupId && c.groupName) {
      tags.push(
        lang === 'en' ? `Other group (${c.groupName})` : `مجموعة مختلفة (${c.groupName})`,
      );
    } else if (
      c.kind === 'section' &&
      effectiveSectionId !== null &&
      entry.sectionId === effectiveSectionId
    ) {
      tags.push(
        lang === 'en'
          ? `Your Section (${mySectionNumber ?? c.sectionNumber ?? ''})`
          : `سكشنك المسجل (${mySectionNumber ?? c.sectionNumber ?? ''})`,
      );
    }

    if (extConflict) {
      tags.push(
        lang === 'en'
          ? `⚠️ Conflicts with your ${extConflict.card.subjectName} (${extConflict.card.timeRange})`
          : `⚠️ يتعارض مع ${KIND_LABEL[extConflict.card.kind]} ${extConflict.card.subjectName} الموجودة عندك (${extConflict.card.timeRange})`,
      );
    }

    return `${indexNum}) ${baseDetail}\n   ↳ ${tags.join(' | ')}`;
  };

  // الحالة 1: يوجد يوم واحد يحقق العدد المطلوب كاملاً بدون تعارض بين المواد المختارة
  if (bestDay && bestDay.entries.length >= request.targetCount) {
    const picked = bestDay.entries.slice(0, request.targetCount);
    const dayName = DAYS[bestDay.dayIndex]?.label ?? '';
    const distinctGroupNames = Array.from(new Set(picked.map((e) => e.card.groupName).filter(Boolean)));
    const usesMixedGroups =
      distinctGroupNames.length > 1 ||
      (distinctGroupNames.length === 1 &&
        effectiveGroupId !== null &&
        picked.some((e) => e.groupId !== effectiveGroupId));
    const singleGroupTextAr = myGroupName ? ` (من مجموعتك ${myGroupName} بالكامل)` : '';
    const singleGroupTextEn = myGroupName ? ` in Group ${myGroupName} only` : '';

    if (preferredDaySet && !preferredDaySet.has(bestDay.dayIndex)) {
      const askedDaysStr = request.explicitDayIndexes.map((idx) => DAYS[idx]?.label ?? '').filter(Boolean).join(' / ');
      const askedBest = dayEvaluations.find((d) => preferredDaySet.has(d.dayIndex));
      lines.push(
        lang === 'en'
          ? `In the saved schedules, ${askedDaysStr} only supports ${askedBest?.entries.length ?? 0} conflict-free open ${kindWordEn}. Closest full match is on ${dayName}:`
          : `في الجداول الأصلية، يوم (${askedDaysStr}) أقصى عدد متاح فيه بدون تعارض هو ${askedBest?.entries.length ?? 0} فقط. لكن أنسب يوم يحقق لك ${request.targetCount} ${kindWordAr} كاملة هو **${dayName}**:`,
      );
    } else {
      const intro =
        lang === 'en'
          ? pickNonRepeatingVariant(
              [
                `Checked all days and groups in the saved timetable, ${first} — **${dayName}** gives you ${request.targetCount} conflict-free ${kindWordEn}${usesMixedGroups ? ` (across groups ${distinctGroupNames.join(', ')})` : singleGroupTextEn}:`,
                `Best single-day match from the original schedule is **${dayName}** with ${request.targetCount} non-overlapping ${kindWordEn}${usesMixedGroups ? ` (across groups ${distinctGroupNames.join(', ')})` : singleGroupTextEn ? ` (${singleGroupTextEn.trim()})` : ''}:`,
              ],
              introOpts,
            )
          : pickNonRepeatingVariant(
              [
                `راجعتلك الجداول الأصلية بكل الأيام والمجموعات يا ${first} — أنسب يوم يجمّعلك **${request.targetCount} ${kindWordAr}** بدون تعارض هو **يوم ${dayName}**${usesMixedGroups ? ` (من مجاميع: ${distinctGroupNames.join('، ')})` : singleGroupTextAr}:`,
                `من واقع الجداول المحفوظة عبر كل المجموعات، لقيتلك أحسن تجميعة لـ **${request.targetCount} ${kindWordAr}** في يوم واحد على **يوم ${dayName}**${usesMixedGroups ? ` (من مجاميع: ${distinctGroupNames.join('، ')})` : singleGroupTextAr} بدون أي تعارض في المواعيد:`,
              ],
              introOpts,
            );
      lines.push(intro);
    }

    picked.forEach((entry, i) => {
      lines.push(formatEntryLine(entry, i + 1));
      const badge = entry.card.isEnrolled
        ? lang === 'en'
          ? 'Enrolled'
          : 'مسكّن عليها'
        : effectiveGroupId !== null && entry.groupId === effectiveGroupId
          ? lang === 'en'
            ? `Your Group (${entry.card.groupName})`
            : `مجموعتك (${entry.card.groupName})`
          : lang === 'en'
            ? `Group ${entry.card.groupName}`
            : `مجموعة ${entry.card.groupName}`;
      pushCard(entry, badge, i === 0);
    });

    const runnerUpDay = rankedDays.find(
      (d) => d.dayIndex !== bestDay.dayIndex && d.entries.length >= request.targetCount,
    );
    if (runnerUpDay) {
      const rName = DAYS[runnerUpDay.dayIndex]?.label ?? '';
      const rSummary = runnerUpDay.entries
        .slice(0, request.targetCount)
        .map((e) => `${e.card.subjectName} (${e.card.timeRange} · م.${e.card.groupName})`)
        .join(' + ');
      lines.push(
        lang === 'en'
          ? `💡 Alternative full day: **${rName}** -> ${rSummary}.`
          : `💡 بديل تاني متاح بنفس العدد: **يوم ${rName}** ← ${rSummary}.`,
      );
      runnerUpDay.entries.slice(0, 2).forEach((entry) => {
        pushCard(entry, lang === 'en' ? `Alt: ${rName}` : `بديل ${rName}`);
      });
    }

    const needsSwap = picked.some(
      (e) => !e.card.isEnrolled && enrolledBySubKind.has(`${getBundleSubjectKey(e)}|${e.card.kind}`),
    );
    const hasExtConflict = picked.some((e) => findEnrolledConflict(e, studentCards) !== null);
    const stepText =
      lang === 'en'
        ? `What to do now: Open «حجز مادة» and pick each non-enrolled class shown above${needsSwap || hasExtConflict ? ' (if swapping an existing class or resolving a clash on that day, remove/switch the old slot from «جدولي» first)' : ''}.`
        : `تعمل إيه دلوقتي:\n• ادخل على تبويب «حجز مادة»${usesMixedGroups ? ' وغيّر الفلتر على اسم كل مجموعة ظاهرة قدامك' : ''} وثبّت المواعيد الجديدة دي.${needsSwap || hasExtConflict ? '\n• أي مادة متسجلة عندك في يوم تاني أو بتتعارض مع ميعاد تاني على نفس اليوم، بدّلها أو احذفها الأول من تبويب «جدولي» قبل الحجز.' : ''}`;
    lines.push(stepText);

    const outro =
      lang === 'en'
        ? pickNonRepeatingVariant(
            ['Need me to compare sections around this day too?', 'Ask anytime if you want sections on the same day.'],
            outroOpts,
          )
        : pickNonRepeatingVariant(
            ['تحب كمان نظبّطلك السكاشن في نفس اليوم ولا نشوف يوم بديل؟', 'لو حابب أراجعلك سكاشن المواد دي على نفس اليوم قولي بس.'],
            outroOpts,
          );
    lines.push(outro);

    return { reply: lines.join('\n'), cards: cardsOut };
  }

  // الحالة 2: لا يوجد أي يوم يحقق العدد المطلوب بالكامل حتى مع تعدد المجموعات -> شرح صريح + أقرب تجميعة واقعية
  if (!bestDay || bestDay.entries.length === 0) {
    const blockedCount = filteredCatalog.length;
    lines.push(
      lang === 'en'
        ? `Checked the entire original catalog across all days and groups — there are currently 0 open ${kindWordEn} with available seats (${blockedCount} closed/full slot(s) recorded). Check «حجز مادة» later if seats reopen.`
        : `راجعت الجداول الأصلية بالكامل عبر كل الأيام والمجموعات — مفيش أي ${kindWordAr} مفتوحة بمقاعد فاضية حالياً (${blockedCount > 0 ? `يوجد ${blockedCount} موعد مغلق أو مكتمل` : 'الجدول خالي لهذا النوع'}). تقدر تتابع تبويب «حجز مادة» لو اتفتحت مقاعد جديدة.`,
    );
    filteredCatalog.slice(0, 4).forEach((entry) => {
      pushCard(entry, !entry.isOpen ? 'مغلق' : 'مكتمل');
    });
    return { reply: lines.join('\n'), cards: cardsOut };
  }

  const maxFound = bestDay.entries.length;
  const bestDayName = DAYS[bestDay.dayIndex]?.label ?? '';
  lines.push(
    lang === 'en'
      ? `Checked the full saved catalog across ALL days and groups, ${first}: NO single day currently has ${request.targetCount} conflict-free open ${kindWordEn}. The maximum realistic fit in one day is **${maxFound} ${kindWordEn}** on **${bestDayName}**:`
      : `راجعتلك الجداول الأصلية بالكامل عبر كل الأيام والمجموعات يا ${first} — بصراحة مفيش أي يوم واحد فيه **${request.targetCount} ${kindWordAr}** متاحة بمقاعد فاضية من غير تعارض. أقصى عدد فعلي يتجمع في يوم واحد بدون تعارض هو **${maxFound}** فقط على **يوم ${bestDayName}**:`,
  );

  bestDay.entries.forEach((entry, i) => {
    lines.push(formatEntryLine(entry, i + 1));
    pushCard(
      entry,
      entry.card.isEnrolled
        ? lang === 'en'
          ? 'Enrolled'
          : 'مسكّن عليها'
        : `${lang === 'en' ? 'Group' : 'مجموعة'} ${entry.card.groupName}`,
      i === 0,
    );
  });

  // تشخيص سبب تعذّر الوصول للعدد المطلوب في أفضل يوم (مكتمل / مغلق / تعارض وقت)
  const pickedSubKeys = new Set(bestDay.entries.map((e) => getBundleSubjectKey(e)));
  const blockedOtherSubs = bestDay.allDayPool.filter(
    (e) => !pickedSubKeys.has(getBundleSubjectKey(e)) && (!e.isOpen || !e.hasSeat) && !e.card.isEnrolled,
  );
  const overlappingOtherOpenSubs = bestDay.usablePool.filter((e) => !pickedSubKeys.has(getBundleSubjectKey(e)));

  const reasons: string[] = [];
  if (overlappingOtherOpenSubs.length > 0) {
    const sample = overlappingOtherOpenSubs[0];
    reasons.push(
      lang === 'en'
        ? `${sample.card.subjectName} (Group ${sample.card.groupName}) runs in overlapping time (${sample.card.timeRange})`
        : `مادة ${sample.card.subjectName} (مجموعة ${sample.card.groupName}) متاحة بس في نفس توقيت (${sample.card.timeRange}) فبتتعارض`,
    );
  }
  if (blockedOtherSubs.length > 0) {
    const sample = blockedOtherSubs[0];
    const st = !sample.isOpen ? (lang === 'en' ? 'closed' : 'مغلقة') : lang === 'en' ? 'full' : 'مكتملة العدد';
    reasons.push(
      lang === 'en'
        ? `${sample.card.subjectName} (Group ${sample.card.groupName}, ${sample.card.timeRange}) is ${st}`
        : `مادة ${sample.card.subjectName} (مجموعة ${sample.card.groupName} · ${sample.card.timeRange}) حالتها ${st}`,
    );
  }
  if (reasons.length === 0) {
    reasons.push(
      lang === 'en'
        ? `only ${pickedSubKeys.size} distinct open subject(s) are scheduled on ${bestDayName} in the database`
        : `الجدول الأصلي ليوم ${bestDayName} مفيهوش أكتر من ${pickedSubKeys.size} مواد متاحة أصلاً`,
    );
  }

  lines.push(
    lang === 'en'
      ? `Why not ${request.targetCount} on ${bestDayName}: ${reasons.join('; ')}.`
      : `سبب عدم اكتمال ${request.targetCount} في يوم ${bestDayName}: ${reasons.join('، و')}.`,
  );

  // أقرب تجميعة واقعية: استكمال العدد المتبقي من أقرب يوم تاني مفتوح في الجداول الأصلية
  const remainingNeeded = request.targetCount - maxFound;
  const complementCandidates = filteredCatalog
    .filter(
      (e) =>
        e.card.dayIndex !== bestDay.dayIndex &&
        ((e.isOpen && e.hasSeat) || Boolean(e.card.isEnrolled)) &&
        !pickedSubKeys.has(getBundleSubjectKey(e)),
    )
    .sort((a, b) => {
      const aEnr = enrolledSubjectKinds.has(`${getBundleSubjectKey(a)}|${a.card.kind}`) ? 0 : 1;
      const bEnr = enrolledSubjectKinds.has(`${getBundleSubjectKey(b)}|${b.card.kind}`) ? 0 : 1;
      if (aEnr !== bEnr) return aEnr - bEnr;
      const aOwn = effectiveGroupId !== null && a.groupId === effectiveGroupId ? 0 : 1;
      const bOwn = effectiveGroupId !== null && b.groupId === effectiveGroupId ? 0 : 1;
      if (aOwn !== bOwn) return aOwn - bOwn;
      const aConf = findEnrolledConflict(a, studentCards) ? 1 : 0;
      const bConf = findEnrolledConflict(b, studentCards) ? 1 : 0;
      if (aConf !== bConf) return aConf - bConf;
      return a.card.dayIndex - b.card.dayIndex || a.startMin - b.startMin;
    });

  const extraPicked: PlannerSlotEntry[] = [];
  const usedExtraSubs = new Set(pickedSubKeys);
  for (const cand of complementCandidates) {
    const sk = getBundleSubjectKey(cand);
    if (usedExtraSubs.has(sk)) continue;
    if (extraPicked.some((p) => slotsConflict(p, cand))) continue;
    usedExtraSubs.add(sk);
    extraPicked.push(cand);
    if (extraPicked.length >= remainingNeeded) break;
  }

  if (extraPicked.length > 0) {
    lines.push(
      lang === 'en'
        ? `Closest realistic plan (split across ${1 + new Set(extraPicked.map((e) => e.card.dayIndex)).size} day(s)) — complete the remaining ${extraPicked.length} from the saved catalog:`
        : `أقرب تجميعة واقعية متاحة في النظام (موزعة على أقل عدد أيام) — كمّل الباقي كالتالي:`,
    );
    extraPicked.forEach((entry, idx) => {
      lines.push(formatEntryLine(entry, maxFound + idx + 1));
      pushCard(entry, lang === 'en' ? 'Nearest Completion' : `استكمال ${entry.card.dayName}`);
    });
  }

  lines.push(
    lang === 'en'
      ? `Next step: Lock in these real slots from «حجز مادة» (or adjust existing days first in «جدولي»).`
      : `تعمل إيه دلوقتي: نفّذ التبديل أو الحجز من تبويب «حجز مادة» (ولو في مادة متسجلة قبل كده فكّها الأول من «جدولي»).`,
  );

  return { reply: lines.join('\n'), cards: cardsOut };
}
