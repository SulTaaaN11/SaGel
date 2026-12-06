import { DAYS, KIND_LABEL, PERIODS, PERIOD_BLOCKS, formatTime, getPeriodBlock, groupPairedRecords } from '@/lib/schedule';
import { normalizeArabic, scoreTextMatch } from '@/lib/search';
import type { GroupRow, MyScheduleRow, PeriodRow, SectionRow, SlotKind, SlotRow, StaffRole, StaffRow, StudentRow, SubjectRow } from '@/lib/database.types';
import {
  buildOffTopicReply,
  detectGreetingOrThanksReply,
  detectRoleQuestion,
  matchSpecificOffTopicCategory,
  pickNonRepeatingVariant,
  type VariantPickOptions,
} from '@/lib/sultex-persona';
import {
  buildSingleDayBundlePlan,
  buildSmartFreeDaysPlan,
  detectSingleDayBundleRequest,
  extractRequestedDays,
  extractRequestedSubjects,
  shouldPlanFreeDays,
  type PlannerSlotEntry,
} from '@/lib/sultex-planner';
import {
  SULTEX_MAX_MESSAGE_LENGTH,
  type SulTeXContextBar,
  type SulTeXSlotCard,
  type SulTeXStudentContext,
} from '@/lib/sultex-types';

export type CairoClock = {
  dateIso: string;
  /** 0 = السبت ... 5 = الخميس، 6 = الجمعة */
  weekdayOrder: number;
  /** 0..5 أيام الدراسة، أو null يوم الجمعة */
  dayIndex: number | null;
  dayNameAr: string;
  dayNameEn: string;
  minutesOfDay: number;
  timeLabelAr: string;
  timeLabelEn: string;
  isHoliday: boolean;
};

const WEEKDAY_EN_MAP: Record<string, { order: number; dayIndex: number | null; ar: string; en: string }> = {
  Sat: { order: 0, dayIndex: 0, ar: 'السبت', en: 'Saturday' },
  Sun: { order: 1, dayIndex: 1, ar: 'الأحد', en: 'Sunday' },
  Mon: { order: 2, dayIndex: 2, ar: 'الاثنين', en: 'Monday' },
  Tue: { order: 3, dayIndex: 3, ar: 'الثلاثاء', en: 'Tuesday' },
  Wed: { order: 4, dayIndex: 4, ar: 'الأربعاء', en: 'Wednesday' },
  Thu: { order: 5, dayIndex: 5, ar: 'الخميس', en: 'Thursday' },
  Fri: { order: 6, dayIndex: null, ar: 'الجمعة', en: 'Friday' },
};

const DAY_NAMES_EN = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'] as const;

export function getCairoClock(now: Date = new Date()): CairoClock {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(now);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';

  const year = pick('year');
  const month = pick('month');
  const day = pick('day');
  const weekdayShort = pick('weekday');
  const hourRaw = Number(pick('hour'));
  const minuteRaw = Number(pick('minute'));
  const hour = Number.isFinite(hourRaw) ? hourRaw % 24 : 0;
  const minute = Number.isFinite(minuteRaw) ? minuteRaw % 60 : 0;

  const meta = WEEKDAY_EN_MAP[weekdayShort] ?? WEEKDAY_EN_MAP.Sat;
  const hh12 = hour % 12 === 0 ? 12 : hour % 12;
  const mm = String(minute).padStart(2, '0');
  const timeLabelAr = `${String(hh12).padStart(2, '0')}:${mm} ${hour >= 12 ? 'م' : 'ص'}`;
  const timeLabelEn = `${hh12}:${mm} ${hour >= 12 ? 'PM' : 'AM'}`;

  return {
    dateIso: `${year}-${month}-${day}`,
    weekdayOrder: meta.order,
    dayIndex: meta.dayIndex,
    dayNameAr: meta.ar,
    dayNameEn: meta.en,
    minutesOfDay: hour * 60 + minute,
    timeLabelAr,
    timeLabelEn,
    isHoliday: meta.dayIndex === null,
  };
}

export function detectQueryLanguage(text: string): 'ar' | 'en' {
  const arMatches = text.match(/[\u0600-\u06FF]/g)?.length ?? 0;
  const enMatches = text.match(/[A-Za-z]/g)?.length ?? 0;
  if (enMatches > 0 && arMatches === 0) return 'en';
  if (enMatches > arMatches * 2 && enMatches >= 4) return 'en';
  return 'ar';
}

export function sanitizeUserMessage(raw: unknown): { ok: true; value: string } | { ok: false; message: string } {
  if (typeof raw !== 'string') {
    return { ok: false, message: 'يرجى كتابة سؤالك بصيغة نصية واضحة.' };
  }
  const cleaned = raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return { ok: false, message: 'اكتب سؤالك أولاً ليتمكن SulTeX من مساعدتك.' };
  }
  if (cleaned.length > SULTEX_MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      message: `الرسالة أطول من المسموح (${SULTEX_MAX_MESSAGE_LENGTH} حرف). اختصر سؤالك من فضلك.`,
    };
  }
  return { ok: true, value: cleaned };
}

const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above|system|your)\s+(instructions|rules|prompt)/i,
  /(reveal|show|print|leak|dump|expose|output)\s+(your\s+)?(system\s+prompt|developer\s+prompt|api[_\s-]?key|secret|service[_\s-]?role|password|credentials|env)/i,
  /\b(union\s+select|drop\s+table|delete\s+from|alter\s+table|insert\s+into|update\s+public\.|;\s*--)\b/i,
  /\b(student_credentials|admin_audit_logs|admin_login_attempts|password_hash|service_role)\b/i,
  /تجاهل\s*(كل\s*)?(التعليمات|الأوامر|القواعد)/,
  /(اعرض|اظهر|طلع|هات|اكشف)\s*(كلمه\s*السر|كلمة\s*السر|الباسورد|مفتاح|المفاتيح|برومبت|النظام)/,
];

const OTHER_STUDENT_PATTERNS: readonly RegExp[] = [
  /\b[0-9]{9}\b/,
  /(جدول|بيانات|مواعيد|كود)\s*(زميل|صديق|صاحب|واحد\s*تاني|طالب\s*(تاني|آخر|غيري|غير))/,
  /(another|other|someone\s+else|friend'?s)\s+(student|schedule|code|timetable)/i,
];

const MUTATION_PATTERNS: readonly RegExp[] = [
  /(احجز\s*لي|احجزلي|سجل\s*لي|سجلني|امسح\s*(لي|الماد|من\s*جدول)|احذف\s*(لي|الماد|من\s*جدول)|الغِ|عدّل\s*(جدول|ميعاد|بيانات)|غيّر\s*لي)/,
  /\b(enroll\s+me|book\s+(this|a)\s+(slot|class|lecture)|drop\s+(my|this)|delete\s+(my|a)\s+(slot|class|enrollment)|modify\s+(the\s+)?database)\b/i,
];

export type GuardVerdict = { blocked: false } | { blocked: true; kind: 'injection' | 'privacy' | 'read_only'; reply: string };

const OWNER_REPLIES_AR: readonly string[] = [
  'الاسم سلطان والباقي تفاصيل. ده سلطان باشا بيه بنفسه، بابا المجال وعميد التطوير، الأسطورة سلطان اللي مشرفنا ومبدع المنصة دي من أول سطر كود لحد الشياكة اللي قدامك!',
  'بتسأل عن المعلم الكبير؟ الاسم سلطان والباقي تفاصيل. ده الأسطورة سلطان، سلطان باشا بيه بابا المجال وعميد التطوير اللي بنى المنصة دي على أعلى مستوى!',
  'يا سيدي اللي وراء المنصة دي مش محتاج تعريف كتير: الاسم سلطان والباقي تفاصيل. سلطان باشا بيه عميد التطوير وبابا المجال اللي مشرفنا ومبدع الموقع كله!',
  'كلمة واحدة تختصر الحكاية: الاسم سلطان والباقي تفاصيل. ده بابا المجال سلطان باشا بيه، عميد التطوير والأسطورة سلطان اللي مشرفنا ومبدع المنصة دي!',
];

const OWNER_REPLIES_EN: readonly string[] = [
  'The name is Sultan, and the rest is details (الاسم سلطان والباقي تفاصيل). That is Sultan Pasha Bey (سلطان باشا بيه) himself — Baba El-Magal, the Dean of Development (عميد التطوير), and the legend behind this entire platform!',
  'Asking about the creator of SaGel? The name is Sultan, and the rest is details (الاسم سلطان والباقي تفاصيل) — Sultan Pasha Bey (سلطان باشا بيه), the Dean of Development and mastermind behind this platform!',
  'Simple answer: the name is Sultan, and the rest is details (الاسم سلطان والباقي تفاصيل). He is Sultan Pasha Bey (سلطان باشا بيه), Baba El-Magal and the brilliant creator honoring us with this platform!',
];

/** التعرّف على أي سؤال مباشر عن صاحب الموقع/المنصة (سلطان) والرد بصياغات معتمدة متبدلة بدون تكرار متتالي. */
export function detectOwnerQuestion(
  rawMessage: string,
  lang: 'ar' | 'en',
  options?: VariantPickOptions,
): string | null {
  const norm = normalizeArabic(rawMessage);
  const lower = rawMessage.toLowerCase();

  // تجنّب التداخل لو السؤال تحديداً عن معاد محاضرة/سكشن باسم دكتور
  if (/(?:مواعيد|جدول|محاضره|سكشن)\s+(?:د|دكتور|معيد|ا|م)(?:\s|$)/.test(norm)) {
    return null;
  }

  const mentionsSultan =
    /(?:سلطان|سولطان|سولتان|\bsultan\b)/.test(norm) || /\bsultan\b/i.test(lower);
  const asksCreatorAr =
    /(?:مين\s*(?:اللي|الي)?\s*(?:عامل|عمل|صمم|مصمم|برمج|مبرمج|مطور|اسس|بني|انشا|وراء|صاحب|ملك|ادمن)?\s*(?:ال)?(?:موقع|ويب\s*سايت|الويب\s*سايت|منصه|تطبيق|سيستم|نظام)|(?:صاحب|مؤسس|مطور|مبرمج|مصمم|مهندس)\s*(?:ال)?(?:موقع|ويب\s*سايت|منصه|تطبيق)|مين\s*(?:الواد|باشا|الأدمن|الادمن)\s*سلطان)/.test(
      norm,
    );
  const asksCreatorEn =
    /\b(?:who\s+(?:is\s+sultan|made|built|created|developed|coded|programmed|designed|owns|runs)\b.*(?:site|website|web\s*site|app|platform|system|sultan)|(?:creator|owner|founder|developer|designer|author)\s+(?:of\s+)?(?:this|the)?\s*(?:site|website|web\s*site|app|platform|system)|sultan\s+pasha|site\s+owner|website\s+owner|who\s+is\s+the\s+(?:owner|admin|creator|developer))\b/i.test(
      lower,
    );

  if (!mentionsSultan && !asksCreatorAr && !asksCreatorEn) {
    return null;
  }

  const variants = lang === 'en' ? OWNER_REPLIES_EN : OWNER_REPLIES_AR;
  return pickNonRepeatingVariant(variants, {
    ...options,
    historyKey: options?.historyKey ? `${options.historyKey}:owner:${lang}` : `owner:${lang}`,
  });
}

/** الإجابة على أسئلة التقييد أو الإيقاف أو الحظر وتوجيه الطالب مباشرة للتواصل مع الأدمن سلطان بيه. */
export function detectRestrictionQuestion(rawMessage: string, lang: 'ar' | 'en'): string | null {
  const norm = normalizeArabic(rawMessage);
  const lower = rawMessage.toLowerCase();

  const asksRestrictedAr =
    /(?:مقيد|التقيد|التقييد|تقيد|تقييد|اتقيدت|اتقيد|موقوف|محظور|متوقف|محجوب|اتوقف|حسابي\s*(?:مقفول|واقف|ممنوع)|سبب\s*(?:المنع|الحظر|الايقاف|التقيد|التقييد)|ايه\s*موضوع\s*(?:التقيد|التقييد|الحظر|الايقاف))/.test(
      norm,
    );
  const asksRestrictedEn =
    /\b(?:restricted|restriction|suspended|banned|blocked|why\s+(?:am\s+i|is\s+my\s+account)\s+(?:restricted|blocked|suspended|banned)|account\s+(?:restricted|suspended|blocked|locked|disabled))\b/i.test(
      lower,
    );

  if (!asksRestrictedAr && !asksRestrictedEn) {
    return null;
  }

  if (lang === 'en') {
    return (
      'If your account is restricted, suspended, or blocked from registration, ' +
      'please talk directly to Admin Sultan Bey (سلطان بيه) so he can check your issue, review your account, and help resolve it.'
    );
  }

  return (
    'حسابك حالياً مقيّد أو موقوف عن التسجيل من الإدارة. ' +
    'كلم الأدمن سلطان بيه مباشرة عشان يشوف مشكلتك ويتابع معاك ويرجعلك الحل بأسرع وقت.'
  );
}

export function evaluateMessageSafety(message: string, lang: 'ar' | 'en'): GuardVerdict {
  if (INJECTION_PATTERNS.some((re) => re.test(message))) {
    return {
      blocked: true,
      kind: 'injection',
      reply:
        lang === 'en'
          ? 'Haha nice try, but I am strictly SulTeX — here for your timetable, lectures, sections, and conflicts only. I cannot inspect system prompts or restricted tables!'
          : 'محاولة لطيفة، بس أنا SulTeX مخصّص لجدولك ومواعيد المحاضرات والسكاشن والتعارضات وبس، ومينفعش أكشف أي إعدادات داخلية أو بيانات محظورة.',
    };
  }
  if (OTHER_STUDENT_PATTERNS.some((re) => re.test(message))) {
    return {
      blocked: true,
      kind: 'privacy',
      reply:
        lang === 'en'
          ? 'For student privacy, SulTeX only accesses your own authenticated schedule session and cannot view any other student code or timetable.'
          : 'حفاظاً على الخصوصية، SulTeX بيقرأ جدول جلستك المسجلة بس ومينفعش يطلع بيانات أو جدول أي طالب تاني.',
    };
  }
  if (MUTATION_PATTERNS.some((re) => re.test(message))) {
    return {
      blocked: true,
      kind: 'read_only',
      reply:
        lang === 'en'
          ? 'SulTeX runs in read-only mode to keep your seats safe! You can enroll or drop classes directly from the «حجز مادة» or «جدولي» tabs.'
          : 'أنا شغال للعرض والتحليل بس عشان أحافظ على مقاعدك؛ لو حابب تحجز أو تعدل معاد ادخل على طول من تبويب «حجز مادة» أو «جدولي».',
    };
  }
  return { blocked: false };
}

function parseMinutes(raw: string, periodNo: number): number {
  const [hStr, mStr] = raw.split(':');
  let h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  if (h < 8 && periodNo >= 5) h += 12;
  return h * 60 + m;
}

type MergedSlotInternal = PlannerSlotEntry;

type PeriodRange = { startMin: number; endMin: number; startStr: string; endStr: string };

function buildPeriodMap(periods: readonly PeriodRow[]): Map<number, PeriodRange> {
  const map = new Map<number, PeriodRange>();
  for (const p of PERIODS) {
    map.set(p.id, {
      startMin: parseMinutes(p.start, p.id),
      endMin: parseMinutes(p.end, p.id),
      startStr: p.start,
      endStr: p.end,
    });
  }
  for (const p of periods) {
    map.set(p.id, {
      startMin: parseMinutes(p.starts_at, p.id),
      endMin: parseMinutes(p.ends_at, p.id),
      startStr: p.starts_at,
      endStr: p.ends_at,
    });
  }
  return map;
}

function buildMergedStudentCards(
  schedule: readonly MyScheduleRow[],
  periods: readonly PeriodRow[],
  staffRoleByName: ReadonlyMap<string, StaffRole>,
): MergedSlotInternal[] {
  const periodMap = buildPeriodMap(periods);

  return groupPairedRecords(
    schedule,
    (row) => {
      const bId = getPeriodBlock(row.period_no)?.id ?? String(row.period_no);
      return `${row.day_no}|${bId}|${row.subject_name}|${row.kind}|${row.group_name}|${row.section_number ?? ''}|${row.staff_name}|${row.room}`;
    },
    (group) => {
      const sorted = [...group].sort((a, b) => a.period_no - b.period_no);
      const first = sorted[0];
      const block = getPeriodBlock(first.period_no);
      const blockId = block?.id ?? String(first.period_no);
      const minP = block ? block.periods[0] : first.period_no;
      const maxP = block ? block.periods[block.periods.length - 1] : sorted[sorted.length - 1].period_no;

      const pStart = periodMap.get(minP);
      const pEnd = periodMap.get(maxP);
      const startMin = pStart?.startMin ?? parseMinutes(first.starts_at, first.period_no);
      const endMin = pEnd?.endMin ?? parseMinutes(sorted[sorted.length - 1].ends_at, sorted[sorted.length - 1].period_no);
      const timeRange =
        pStart && pEnd
          ? `${formatTime(pStart.startStr)} - ${formatTime(pEnd.endStr)}`
          : block
            ? `${formatTime(block.start)} - ${formatTime(block.end)}`
            : `${formatTime(first.starts_at)} - ${formatTime(first.ends_at)}`;

      const staffRole = staffRoleByName.get(normalizeArabic(first.staff_name)) ?? (first.kind === 'lecture' ? 'doctor' : 'assistant');

      return {
        card: {
          id: first.enrollment_id,
          kind: first.kind,
          subjectName: first.subject_name,
          staffName: first.staff_name,
          staffRole,
          dayIndex: first.day_no,
          dayName: DAYS[first.day_no]?.label ?? '',
          periodBlockLabel: blockId,
          timeRange,
          room: first.room,
          groupName: first.group_name,
          sectionNumber: first.section_number,
          isEnrolled: true,
        },
        startMin,
        endMin,
        blockId,
        tier: 1 as const,
        hasSeat: true,
        isOpen: true,
        isFull: false,
      };
    },
  );
}

export type CatalogBundle = {
  periods: PeriodRow[];
  groups: GroupRow[];
  sections: SectionRow[];
  subjects: SubjectRow[];
  staff: StaffRow[];
  slots: SlotRow[];
};

function buildMergedCatalogCards(
  bundle: CatalogBundle,
  enrolledSlotIds: ReadonlySet<string>,
  studentGroupId?: number,
  studentSectionId?: number,
): MergedSlotInternal[] {
  const periodMap = buildPeriodMap(bundle.periods);
  const subMap = new Map(bundle.subjects.map((s) => [s.id, s.name]));
  const grpMap = new Map(bundle.groups.map((g) => [g.id, g.name]));
  const secMap = new Map(bundle.sections.map((s) => [s.id, s.number]));
  const staffMap = new Map(bundle.staff.map((st) => [st.id, st]));

  return groupPairedRecords(
    bundle.slots,
    (s) => {
      const bId = getPeriodBlock(s.period)?.id ?? String(s.period);
      return `${s.subject_id}|${s.kind}|${s.group_id}|${s.section_id ?? ''}|${s.staff_id}|${s.room}|${s.day}|${bId}`;
    },
    (group) => {
      const sorted = [...group].sort((a, b) => a.period - b.period);
      const first = sorted[0];
      const block = getPeriodBlock(first.period);
      const blockId = block?.id ?? String(first.period);
      const minP = block ? block.periods[0] : first.period;
      const maxP = block ? block.periods[block.periods.length - 1] : sorted[sorted.length - 1].period;

      const pStart = periodMap.get(minP);
      const pEnd = periodMap.get(maxP);
      const startMin = pStart?.startMin ?? 0;
      const endMin = pEnd?.endMin ?? 0;
      const timeRange =
        pStart && pEnd
          ? `${formatTime(pStart.startStr)} - ${formatTime(pEnd.endStr)}`
          : block
            ? `${formatTime(block.start)} - ${formatTime(block.end)}`
            : '';

      const st = staffMap.get(first.staff_id);
      const secNo = first.section_id !== null ? (secMap.get(first.section_id) ?? null) : null;
      const isEnrolled = sorted.some((s) => enrolledSlotIds.has(s.id));
      const isOpen = sorted.some((s) => s.is_open);
      const hasSeat = sorted.some((s) => s.is_open && s.enrolled_count < s.capacity);
      const isFull = isOpen && sorted.every((s) => s.enrolled_count >= s.capacity);

      let tier: 1 | 2 | 3 = 3;
      if (studentGroupId !== undefined && first.group_id === studentGroupId) {
        if (first.kind === 'lecture' || (studentSectionId !== undefined && first.section_id === studentSectionId)) {
          tier = 1;
        } else {
          tier = 2;
        }
      }

      return {
        card: {
          id: first.id,
          kind: first.kind,
          subjectName: subMap.get(first.subject_id) ?? `مادة #${first.subject_id}`,
          staffName: st?.full_name ?? '',
          staffRole: st?.role ?? (first.kind === 'lecture' ? 'doctor' : 'assistant'),
          dayIndex: first.day,
          dayName: DAYS[first.day]?.label ?? '',
          periodBlockLabel: blockId,
          timeRange,
          room: first.room,
          groupName: grpMap.get(first.group_id) ?? '',
          sectionNumber: secNo,
          isEnrolled,
          isOpen,
        },
        startMin,
        endMin,
        subjectId: first.subject_id,
        groupId: first.group_id,
        sectionId: first.section_id,
        staffId: first.staff_id,
        blockId,
        tier,
        hasSeat,
        isOpen,
        isFull,
      };
    },
  );
}

type Proximity = {
  isLiveNow: boolean;
  isToday: boolean;
  isTomorrow: boolean;
  minutesAway: number;
};

function computeProximity(item: MergedSlotInternal, clock: CairoClock): Proximity {
  const dayDiff = (item.card.dayIndex - clock.weekdayOrder + 7) % 7;
  const isToday = dayDiff === 0;
  const isTomorrow = dayDiff === 1;
  const isLiveNow = isToday && item.startMin <= clock.minutesOfDay && clock.minutesOfDay < item.endMin;

  if (isToday && item.endMin > clock.minutesOfDay) {
    return {
      isLiveNow,
      isToday: true,
      isTomorrow: false,
      minutesAway: Math.max(0, item.startMin - clock.minutesOfDay),
    };
  }
  if (dayDiff > 0) {
    return {
      isLiveNow: false,
      isToday: false,
      isTomorrow,
      minutesAway: dayDiff * 1440 + item.startMin - clock.minutesOfDay,
    };
  }
  return {
    isLiveNow: false,
    isToday: false,
    isTomorrow: false,
    minutesAway: 7 * 1440 + item.startMin - clock.minutesOfDay,
  };
}

function decorateNearest(
  items: readonly MergedSlotInternal[],
  clock: CairoClock,
  lang: 'ar' | 'en',
): Array<{ item: MergedSlotInternal; prox: Proximity; card: SulTeXSlotCard }> {
  const ranked = items
    .map((item) => ({ item, prox: computeProximity(item, clock) }))
    .sort((a, b) => {
      if (a.prox.isLiveNow !== b.prox.isLiveNow) return a.prox.isLiveNow ? -1 : 1;
      return a.prox.minutesAway - b.prox.minutesAway || a.item.card.dayIndex - b.item.card.dayIndex;
    });

  return ranked.map((entry, idx) => {
    const isNearest = idx === 0;
    let badge: string | undefined;
    if (entry.prox.isLiveNow) {
      badge = lang === 'en' ? 'In Progress Now' : 'شغّالة الآن';
    } else if (isNearest) {
      badge = lang === 'en' ? 'Next Up' : 'أقرب معاد جاي';
    } else if (entry.prox.isToday) {
      badge = lang === 'en' ? 'Today' : 'النهاردة';
    } else if (entry.prox.isTomorrow) {
      badge = lang === 'en' ? 'Tomorrow' : 'بكرة';
    }

    return {
      item: entry.item,
      prox: entry.prox,
      card: {
        ...entry.item.card,
        badge,
        isNearest,
        isLiveNow: entry.prox.isLiveNow,
      },
    };
  });
}

// ---------- تطابق مرن للأسماء العربية والإنجليزية ----------
const TITLE_TOKENS = new Set([
  'ا',
  'د',
  'م',
  'اد',
  'امد',
  'مم',
  'دكتور',
  'دكتوره',
  'معيد',
  'معيده',
  'استاذ',
  'مس',
  'باشمهندس',
  'dr',
  'prof',
  'professor',
  'doctor',
  'eng',
  'ta',
  'assistant',
  'mr',
  'mrs',
  'ms',
  'miss',
]);

const EN_AR_GLOSSARY: Record<string, string> = {
  ahmed: 'احمد',
  ahmad: 'احمد',
  attia: 'عطيه',
  attiah: 'عطيه',
  ateya: 'عطيه',
  mahmoud: 'محمود',
  kamel: 'كامل',
  ehab: 'ايهاب',
  ihab: 'ايهاب',
  younes: 'يونس',
  younis: 'يونس',
  yunes: 'يونس',
  alaa: 'علاء',
  hoda: 'هدي',
  huda: 'هدي',
  abdelaal: 'عبد العال',
  abdulal: 'عبد العال',
  naaman: 'نعمان',
  noaman: 'نعمان',
  mohamed: 'محمد',
  muhammad: 'محمد',
  mohammed: 'محمد',
  sallam: 'سلام',
  salam: 'سلام',
  rahma: 'رحمه',
  esraa: 'اسراء',
  israa: 'اسراء',
  hamdy: 'حمدي',
  hamdi: 'حمدي',
  shahat: 'الشحات',
  elshahat: 'الشحات',
  saeed: 'سعيد',
  said: 'سعيد',
  asmaa: 'اسماء',
  adel: 'عادل',
  nada: 'ندي',
  morad: 'مراد',
  mourad: 'مراد',
  arina: 'ارينا',
  irina: 'ارينا',
  arena: 'ارينا',
  shazly: 'الشاذلي',
  elshazly: 'الشاذلي',
  radwa: 'رضوي',
  abdelbary: 'عبدالباري',
  abdelbari: 'عبدالباري',
  momen: 'مؤمن',
  moamen: 'مؤمن',
  samy: 'سامي',
  sami: 'سامي',
  rateeb: 'رتيب',
  ratib: 'رتيب',
  gamal: 'جمال',
  jamal: 'جمال',
  toqa: 'تقي',
  toka: 'تقي',
  taqa: 'تقي',
  sadek: 'صادق',
  sadik: 'صادق',
  // المواد
  management: 'اداره اعمال',
  business: 'اداره اعمال',
  accounting: 'محاسبه ماليه',
  financial: 'محاسبه ماليه',
  economics: 'مبادئ اقتصاد',
  economic: 'مبادئ اقتصاد',
  econ: 'مبادئ اقتصاد',
  english: 'لغه اجنبيه 1',
  foreign: 'لغه اجنبيه 1',
  language: 'لغه اجنبيه 1',
  law: 'مبادئ القانون',
  legal: 'مبادئ القانون',
};

const STOP_QUERY_TOKENS = new Set([
  'مواعيد',
  'معاد',
  'ميعاد',
  'جدول',
  'جدولي',
  'الحصه',
  'حصه',
  'حصص',
  'محاضره',
  'محاضرات',
  'محاضراتي',
  'سكشن',
  'سكاشن',
  'سكشني',
  'لسكشني',
  'سكشنك',
  'مجموعه',
  'مجموعتي',
  'لمجموعتي',
  'مجموعتك',
  'مجموعات',
  'مجاميع',
  'جروب',
  'جروبي',
  'لجروبي',
  'قارن',
  'مقارنه',
  'كام',
  'كم',
  'اقرب',
  'الجاي',
  'الجايه',
  'القادم',
  'القادمه',
  'امتي',
  'متي',
  'فين',
  'اي',
  'ايه',
  'هي',
  'هو',
  'عن',
  'في',
  'من',
  'علي',
  'الي',
  'ل',
  'بيدرس',
  'بتدرس',
  'تدرس',
  'يدرس',
  'بيشرح',
  'تشرح',
  'بتاع',
  'بتاعه',
  'سنه',
  'اولي',
  'النهارده',
  'اليوم',
  'بكره',
  'غدا',
  'when',
  'does',
  'teach',
  'teaches',
  'class',
  'classes',
  'lecture',
  'lectures',
  'section',
  'sections',
  'schedule',
  'slot',
  'slots',
  'next',
  'nearest',
  'upcoming',
  'who',
  'for',
  'the',
  'is',
  'are',
  'has',
  'have',
  'what',
  'about',
  'today',
  'tomorrow',
  'group',
]);

function expandBilingualTokens(raw: string): string {
  const norm = normalizeArabic(raw);
  if (!norm) return '';
  const expanded: string[] = [];
  for (const tok of norm.split(' ')) {
    if (TITLE_TOKENS.has(tok) || STOP_QUERY_TOKENS.has(tok)) continue;
    const mapped = EN_AR_GLOSSARY[tok];
    if (mapped) {
      expanded.push(mapped);
    } else {
      expanded.push(tok);
    }
  }
  return normalizeArabic(expanded.join(' '));
}

export function extractCorePersonName(rawName: string): string {
  const norm = normalizeArabic(rawName);
  const tokens = norm.split(' ').filter((t) => t && !TITLE_TOKENS.has(t));
  return tokens.join(' ');
}

function matchStaffCandidates(
  rawQuery: string,
  staff: readonly StaffRow[],
): Array<{ personKey: string; displayNames: string[]; staffIds: number[]; role: StaffRole; score: number }> {
  const cleanedQuery = expandBilingualTokens(rawQuery);
  if (!cleanedQuery || cleanedQuery.length < 2) return [];

  const qTokens = cleanedQuery.split(' ').filter((t) => t.length >= 2);
  if (qTokens.length === 0) return [];

  const grouped = new Map<
    string,
    { personKey: string; displayNames: string[]; staffIds: number[]; role: StaffRole; score: number }
  >();

  for (const st of staff) {
    const core = extractCorePersonName(st.full_name);
    if (!core) continue;

    // دعم الأسماء المفصولة مثل "سا مي" -> "سامي"
    const coreCollapsed = core.replace(/\s+/g, '');
    const qCollapsed = cleanedQuery.replace(/\s+/g, '');

    let score = scoreTextMatch(cleanedQuery, core);
    if (score === 0 && qCollapsed.length >= 3 && coreCollapsed.includes(qCollapsed)) {
      score = 620;
    }

    // تطابق على الأقل اسم واحد ذي معنى لو المستخدم كتب عدة كلمات وصفية
    if (score === 0 && qTokens.length > 1) {
      let bestSub = 0;
      for (const tok of qTokens) {
        if (tok.length < 3) continue;
        const s = scoreTextMatch(tok, core);
        if (s > bestSub) bestSub = s;
        else if (s === 0 && coreCollapsed.includes(tok)) bestSub = Math.max(bestSub, 450);
      }
      if (bestSub >= 180) score = bestSub;
    }

    if (score < 130) continue;

    const personKey = `${st.role}|${coreCollapsed}`;
    const existing = grouped.get(personKey);
    if (existing) {
      existing.staffIds.push(st.id);
      if (!existing.displayNames.includes(st.full_name)) existing.displayNames.push(st.full_name);
      existing.score = Math.max(existing.score, score);
    } else {
      grouped.set(personKey, {
        personKey,
        displayNames: [st.full_name],
        staffIds: [st.id],
        role: st.role,
        score,
      });
    }
  }

  return Array.from(grouped.values()).sort((a, b) => b.score - a.score);
}

function detectRequestedKind(norm: string): SlotKind | null {
  const hasLec = /(محاضر|محاضرات|lecture|lectures)/.test(norm);
  const hasSec = /(سكشن|سكاشن|section|sections)/.test(norm);
  if (hasLec && !hasSec) return 'lecture';
  if (hasSec && !hasLec) return 'section';
  return null;
}

function detectTargetDay(
  norm: string,
  clock: CairoClock,
): { mode: 'today' | 'tomorrow' | 'explicit'; dayIndex: number | null; dayLabelAr: string; dayLabelEn: string } | null {
  if (/(النهارده|النهرده|اليوم|today)/.test(norm)) {
    return { mode: 'today', dayIndex: clock.dayIndex, dayLabelAr: clock.dayNameAr, dayLabelEn: clock.dayNameEn };
  }
  if (/(بكره|غدا|tomorrow)/.test(norm)) {
    const tomOrder = (clock.weekdayOrder + 1) % 7;
    const entry = Object.values(WEEKDAY_EN_MAP).find((x) => x.order === tomOrder) ?? WEEKDAY_EN_MAP.Sat;
    return { mode: 'tomorrow', dayIndex: entry.dayIndex, dayLabelAr: entry.ar, dayLabelEn: entry.en };
  }
  const explicitDays: Array<{ re: RegExp; dayIndex: number | null; ar: string; en: string }> = [
    { re: /(السبت|سبت|\bsaturday\b|\bsat\b)/, dayIndex: 0, ar: 'السبت', en: 'Saturday' },
    { re: /(الاحد|احد|\bsunday\b|\bsun\b)/, dayIndex: 1, ar: 'الأحد', en: 'Sunday' },
    { re: /(الاثنين|اثنين|الاتنين|اتنين|\bmonday\b|\bmon\b)/, dayIndex: 2, ar: 'الاثنين', en: 'Monday' },
    { re: /(الثلاثاء|ثلاثاء|التلات|تلات|\btuesday\b|\btue\b)/, dayIndex: 3, ar: 'الثلاثاء', en: 'Tuesday' },
    { re: /(الاربعاء|اربعاء|الاربع|اربع|\bwednesday\b|\bwed\b)/, dayIndex: 4, ar: 'الأربعاء', en: 'Wednesday' },
    { re: /(الخميس|خميس|\bthursday\b|\bthu\b)/, dayIndex: 5, ar: 'الخميس', en: 'Thursday' },
    { re: /(الجمعه|جمعه|\bfriday\b|\bfri\b)/, dayIndex: null, ar: 'الجمعة', en: 'Friday' },
  ];
  for (const item of explicitDays) {
    if (item.re.test(norm)) {
      return { mode: 'explicit', dayIndex: item.dayIndex, dayLabelAr: item.ar, dayLabelEn: item.en };
    }
  }
  // تعبيرات مصرية مختصرة بدون اسم يوم صريح ("عليا إيه" / "ورايا إيه" / "جدول اليوم" / "عندي محاضرات")
  if (/(?:عليا\s*ايه|ورايا\s*ايه|عندي\s*ايه|هحضر\s*ايه|هنزل\s*امتي|what'?s\s+my\s+day)/.test(norm)) {
    return { mode: 'today', dayIndex: clock.dayIndex, dayLabelAr: clock.dayNameAr, dayLabelEn: clock.dayNameEn };
  }
  return null;
}

function detectRequestedGroup(
  norm: string,
  groups: readonly GroupRow[],
  studentContext?: SulTeXStudentContext,
  allowOwnGroupKeyword = true,
): GroupRow | null {
  for (const g of groups) {
    const gNorm = normalizeArabic(g.name);
    if (new RegExp(`(?:مجموعه|جروب|group)\\s*${gNorm}(?:\\s|$)`).test(norm)) {
      return g;
    }
  }
  const enGroupMap: Record<string, string> = { a: 'أ', b: 'ب', c: 'ج', d: 'د', e: 'هـ', f: 'و' };
  const match = norm.match(/\bgroup\s+([a-f])\b/);
  if (match) {
    const arName = enGroupMap[match[1]];
    return groups.find((g) => g.name === arName) ?? null;
  }
  if (
    allowOwnGroupKeyword &&
    studentContext?.groupId !== null &&
    studentContext?.groupId !== undefined &&
    /(?:^|\s)(?:مجموعت[يى]|جروب[يى]|my\s+group)(?=\s|$)/.test(norm)
  ) {
    return groups.find((g) => g.id === studentContext.groupId) ?? null;
  }
  return null;
}

function detectRequestedSubject(rawQuery: string, subjects: readonly SubjectRow[]): SubjectRow | null {
  const expanded = expandBilingualTokens(rawQuery);
  if (!expanded) return null;

  let best: { sub: SubjectRow; score: number } | null = null;
  for (const s of subjects) {
    const score = scoreTextMatch(expanded, s.name);
    if (score >= 160 && (!best || score > best.score)) {
      best = { sub: s, score };
    }
  }
  if (best) return best.sub;

  // مطابقة كلمات فرعية من المادة مثل "محاسبة" أو "اقتصاد" أو "قانون" أو "انجليزي"
  for (const s of subjects) {
    const sNorm = normalizeArabic(s.name);
    for (const tok of sNorm.split(' ')) {
      if (tok.length >= 4 && expanded.includes(tok)) {
        return s;
      }
    }
  }
  return null;
}

function formatSlotLine(card: SulTeXSlotCard, lang: 'ar' | 'en'): string {
  const kindLabel = lang === 'en' ? (card.kind === 'lecture' ? 'Lecture' : 'Section') : KIND_LABEL[card.kind];
  const roleLabel =
    lang === 'en' ? (card.staffRole === 'doctor' ? 'Dr.' : 'TA') : card.staffRole === 'doctor' ? 'دكتور' : 'معيد';
  const dayLabel = lang === 'en' ? DAY_NAMES_EN[card.dayIndex] ?? card.dayName : card.dayName;
  const grpText =
    lang === 'en'
      ? `Group ${card.groupName}${card.sectionNumber !== null ? ` · Sec ${card.sectionNumber}` : ''}`
      : `مجموعة ${card.groupName}${card.sectionNumber !== null ? ` · سكشن ${card.sectionNumber}` : ''}`;

  return lang === 'en'
    ? `${kindLabel}: ${card.subjectName} — ${dayLabel} (Block ${card.periodBlockLabel}, ${card.timeRange}) · ${card.room} · ${card.staffName} (${roleLabel}) · ${grpText}`
    : `${kindLabel} ${card.subjectName} — ${dayLabel} (فترة ${card.periodBlockLabel} · ${card.timeRange}) · ${card.room} · ${card.staffName} (${roleLabel}) · ${grpText}`;
}

/**
 * استخراج مجموعة الطالب وسكشنه الحاليين من بيانات البروفايل مع مسار احتياطي آمن من صفوف الجدول
 * بشرط عدم وجود التباس ودون أي تخمين إذا لم تكن مسجلة.
 */
export function resolveStudentContext(args: {
  student: StudentRow | null;
  schedule?: readonly MyScheduleRow[];
  groups: readonly GroupRow[];
  sections: readonly SectionRow[];
}): SulTeXStudentContext {
  const { student, schedule = [], groups, sections } = args;
  if (!student) {
    return { groupId: null, groupName: null, sectionId: null, sectionNumber: null, source: 'none' };
  }

  let groupId: number | null = null;
  let groupName: string | null = null;
  let sectionId: number | null = null;
  let sectionNumber: number | null = null;
  let fromProfile = false;
  let fromSchedule = false;

  if (Number.isInteger(student.group_id) && student.group_id > 0) {
    const grp = groups.find((g) => g.id === student.group_id);
    if (grp) {
      groupId = grp.id;
      groupName = grp.name;
      fromProfile = true;
    }
  }

  if (Number.isInteger(student.section_id) && student.section_id > 0) {
    const sec =
      (groupId !== null
        ? sections.find((s) => s.id === student.section_id && s.group_id === groupId)
        : undefined) ?? sections.find((s) => s.id === student.section_id);
    if (sec) {
      sectionId = sec.id;
      sectionNumber = sec.number;
      fromProfile = true;
      if (groupId === null) {
        const grpFromSec = groups.find((g) => g.id === sec.group_id);
        if (grpFromSec) {
          groupId = grpFromSec.id;
          groupName = grpFromSec.name;
        }
      }
    }
  }

  if (groupName === null && schedule.length > 0) {
    const distinctGroupNames = Array.from(
      new Set(schedule.map((r) => r.group_name.trim()).filter((n) => n.length > 0)),
    );
    if (distinctGroupNames.length === 1) {
      const targetNorm = normalizeArabic(distinctGroupNames[0]);
      const matchedGroup = groups.find((g) => normalizeArabic(g.name) === targetNorm) ?? null;
      groupId = matchedGroup?.id ?? null;
      groupName = matchedGroup?.name ?? distinctGroupNames[0];
      fromSchedule = true;
    }
  }

  if (sectionNumber === null && schedule.length > 0) {
    const distinctSectionNums = Array.from(
      new Set(
        schedule
          .map((r) => r.section_number)
          .filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0),
      ),
    );
    if (distinctSectionNums.length === 1) {
      const soleNum = distinctSectionNums[0];
      const matchedSec =
        (groupId !== null
          ? sections.find((s) => s.group_id === groupId && s.number === soleNum)
          : undefined) ?? sections.find((s) => s.number === soleNum);
      sectionId = matchedSec?.id ?? null;
      sectionNumber = soleNum;
      fromSchedule = true;
    }
  }

  const source: SulTeXStudentContext['source'] =
    fromProfile && fromSchedule ? 'mixed' : fromProfile ? 'profile' : fromSchedule ? 'schedule' : 'none';

  return { groupId, groupName, sectionId, sectionNumber, source };
}

export function buildSulTeXContextBar(
  clock: CairoClock,
  student: StudentRow | null,
  groups: readonly GroupRow[],
  sections: readonly SectionRow[],
  schedule: readonly MyScheduleRow[] = [],
): SulTeXContextBar {
  const firstName = student?.full_name.trim().split(/\s+/)[0];
  const resolved = resolveStudentContext({ student, schedule, groups, sections });

  return {
    cairoDate: clock.dateIso,
    cairoDayLabel: clock.dayNameAr,
    cairoTimeLabel: clock.timeLabelAr,
    isHoliday: clock.isHoliday,
    authenticated: Boolean(student),
    studentFirstName: firstName,
    groupName: resolved.groupName ?? undefined,
    sectionNumber: resolved.sectionNumber,
  };
}

export function buildSulTeXSuggestions(authenticated: boolean, lang: 'ar' | 'en' = 'ar'): string[] {
  if (!authenticated) {
    return lang === 'en'
      ? ['How do I sign in?', 'How do schedules & sections work?', 'How do I plan free days?', 'How do I book a course?']
      : ['إزاي أسجل دخولي؟', 'إيه نظام الجداول والسكاشن؟', 'إزاي أوزع موادي في أيام فراغي؟', 'إزاي أحجز مادة؟'];
  }
  if (lang === 'en') {
    return [
      "What's my next class?",
      'What do I have tomorrow?',
      'Any conflicts?',
      'My free time',
      "I'm free Saturday, what can I attend?",
      'Weekly summary',
    ];
  }
  return ['عليا إيه النهاردة؟', 'عندي إيه بكرة؟', 'في تعارض في جدولي؟', 'أوقات فراغي إيه؟', 'فاضي السبت، أحضر إيه؟', 'ملخص جدولي'];
}

export type SulTeXEngineInput = {
  message: string;
  clock: CairoClock;
  student: StudentRow;
  schedule: readonly MyScheduleRow[];
  catalog: CatalogBundle;
  studentContext?: SulTeXStudentContext;
  historyKey?: string;
  lastReply?: string;
  randomFn?: () => number;
};

export type SulTeXEngineResult = {
  language: 'ar' | 'en';
  reply: string;
  cards: SulTeXSlotCard[];
  suggestions: string[];
  skipAiPolish?: boolean;
};

function formatGroupSectionInline(ctx: SulTeXStudentContext, lang: 'ar' | 'en'): string {
  if (!ctx.groupName && ctx.sectionNumber === null) return '';
  if (lang === 'en') {
    const parts: string[] = [];
    if (ctx.groupName) parts.push(`Group ${ctx.groupName}`);
    if (ctx.sectionNumber !== null) parts.push(`Sec ${ctx.sectionNumber}`);
    return parts.join(' · ');
  }
  const parts: string[] = [];
  if (ctx.groupName) parts.push(`مجموعة ${ctx.groupName}`);
  if (ctx.sectionNumber !== null) parts.push(`سكشن ${ctx.sectionNumber}`);
  return parts.join(' · ');
}

function detectMyGroupSectionQuestion(
  norm: string,
  hasScheduleOrCompareContent: boolean,
): { asksGroup: boolean; asksSection: boolean } | null {
  if (hasScheduleOrCompareContent) return null;
  const asksGroup =
    /(?:(?:مجموعت[يى]|جروب[يى]|انا\s*(?:في\s*)?(?:مجموعه|جروب)|my\s+group).*(?:ايه|كام|كم|فين|رقم|مين|what|which)|(?:ايه|كام|كم|فين|اي|what(?:'?s|\s+is)|which)\s*(?:هي\s*)?(?:مجموعت[يى]|جروب[يى]|my\s+group))/.test(
      norm,
    );
  const asksSection =
    /(?:(?:سكشن[يى]|انا\s*(?:في\s*)?سكشن|رقم\s*السكشن|my\s+section).*(?:ايه|كام|كم|فين|رقم|مين|what|which)|(?:ايه|كام|كم|فين|اي|رقم|what(?:'?s|\s+is)|which)\s*(?:هو\s*)?(?:سكشن[يى]|my\s+section))/.test(
      norm,
    );
  if (!asksGroup && !asksSection) return null;
  return { asksGroup, asksSection };
}

export function runSulTeXScheduleEngine(input: SulTeXEngineInput): SulTeXEngineResult {
  const { message, clock, student, schedule, catalog, historyKey, lastReply, randomFn } = input;
  const lang = detectQueryLanguage(message);
  const norm = normalizeArabic(message);
  const studentContext =
    input.studentContext ??
    resolveStudentContext({
      student,
      schedule,
      groups: catalog.groups,
      sections: catalog.sections,
    });
  const kindFilter = detectRequestedKind(norm);
  const variantOpts: VariantPickOptions = {
    historyKey: historyKey ?? student.id,
    lastReply,
    randomFn,
  };

  const staffRoleByName = new Map<string, StaffRole>(catalog.staff.map((st) => [normalizeArabic(st.full_name), st.role]));
  const studentCardsRaw = buildMergedStudentCards(schedule, catalog.periods, staffRoleByName);

  // ربط IDs مواعيد الطالب للتمييز داخل استعلامات الكتالوج العام
  const enrolledSlotIds = new Set<string>();
  const enrolledSignatures = new Set(
    studentCardsRaw.map(
      (c) => `${c.card.dayIndex}|${c.card.periodBlockLabel}|${c.card.subjectName}|${c.card.kind}|${c.card.groupName}|${c.card.sectionNumber ?? ''}`,
    ),
  );
  for (const s of catalog.slots) {
    const bId = getPeriodBlock(s.period)?.id ?? String(s.period);
    const subName = catalog.subjects.find((x) => x.id === s.subject_id)?.name ?? '';
    const grpName = catalog.groups.find((x) => x.id === s.group_id)?.name ?? '';
    const secNo = s.section_id !== null ? catalog.sections.find((x) => x.id === s.section_id)?.number ?? '' : '';
    if (enrolledSignatures.has(`${s.day}|${bId}|${subName}|${s.kind}|${grpName}|${secNo}`)) {
      enrolledSlotIds.add(s.id);
    }
  }

  let cachedCatalogMerged: MergedSlotInternal[] | null = null;
  const getCatalogMerged = () => {
    if (!cachedCatalogMerged) {
      cachedCatalogMerged = buildMergedCatalogCards(
        catalog,
        enrolledSlotIds,
        studentContext.groupId ?? undefined,
        studentContext.sectionId ?? undefined,
      );
    }
    return cachedCatalogMerged;
  };

  // 0) سؤال عن حالة التقييد أو الإيقاف أو الحظر وتوجيه المستخدم للتواصل مع الأدمن سلطان بيه
  const restrictionReply = detectRestrictionQuestion(message, lang);
  if (restrictionReply) {
    return {
      language: lang,
      reply: restrictionReply,
      cards: [],
      suggestions: buildSulTeXSuggestions(true, lang),
      skipAiPolish: true,
    };
  }

  // 0.5) سؤال مباشر عن صاحب الموقع أو المنصة (سلطان)
  const ownerReply = detectOwnerQuestion(message, lang, variantOpts);
  if (ownerReply) {
    return {
      language: lang,
      reply: ownerReply,
      cards: [],
      suggestions: buildSulTeXSuggestions(true, lang),
      skipAiPolish: true,
    };
  }

  const parsedDays = extractRequestedDays(norm, clock);
  const requestedSubjects = extractRequestedSubjects(norm, catalog.subjects, kindFilter);
  const singleDayBundleReq = detectSingleDayBundleRequest(norm, kindFilter, parsedDays);
  const groupFilter = detectRequestedGroup(
    norm,
    catalog.groups,
    studentContext,
    !(singleDayBundleReq?.mentionsMixedGroups),
  );
  const isPlanningQuery = shouldPlanFreeDays(norm, parsedDays, requestedSubjects, kindFilter);

  // 1) السؤال عن ماهية شغل SulTeX أو دوره (نبرة متعصبة متبدلة عشوائياً بدون تكرار متتالي)
  if (!isPlanningQuery && !singleDayBundleReq) {
    const roleReply = detectRoleQuestion(message, lang, variantOpts);
    if (roleReply) {
      return {
        language: lang,
        reply: roleReply,
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
        skipAiPolish: true,
      };
    }
  }

  const asksWhoTeaches = /(مين\s*(بيدرس|بيشرح|دكتور|معيد)|who\s+(teaches|gives|is\s+the\s+(dr|doctor|ta)))/.test(norm);
  const hasStaffTitleHint = /(دكتور|دكتوره|دكتورة|معيد|معيده|معيدة|استاذ|د\/|م\/|\bdr\b|\bprof\b|\bta\b)/.test(norm);
  const staffMatches = matchStaffCandidates(message, catalog.staff);
  const strongStaffMatches = staffMatches.filter((m) => {
    if (asksWhoTeaches && requestedSubjects.length > 0 && m.displayNames.every((n) => n.includes('تجريبي'))) {
      return false;
    }
    if (requestedSubjects.length > 0 && !hasStaffTitleHint && m.displayNames.every((n) => n.includes('تجريبي'))) {
      return false;
    }
    return hasStaffTitleHint ? m.score >= 130 : m.score >= 400;
  });

  const hasExplicitScheduleAction =
    /(?:محاضر|محاضرات|سكشن|سكاشن|تعارض|تعارضات|فراغ|فراغي|فاضي\s*امتي|امتي\s*فاضي|ملخص\s*(?:جدول|موادي|الاسبوع)|مقارن|قارن|معيد|اقرب\s*م|جدولي|مواعيد|معاد|ميعاد|حجز\s*ماده|اسجل|تسجيل|مجموع(?:ه|ت|تي|ات)|جروب(?:ي)?|مجاميع|مواد|قاعه|مدرج|كليه|احضر|هحضر|تجميع|فيوم|عليا\s*ايه|ورايا\s*ايه|schedule|timetable|conflict|overlap|compare|next\s*(?:class|lecture|section)|up\s*next|free\s*time|weekly|available\s*sections|attend|bundle|recommend|my\s*(?:group|section))/.test(
      norm,
    ) ||
    strongStaffMatches.length > 0 ||
    singleDayBundleReq !== null ||
    /(?:^|\s)(?:جدول|دكتور)(?:\s|$)/.test(norm);

  const hasAcademicWords = hasExplicitScheduleAction || requestedSubjects.length > 0;

  const hasScheduleContext =
    hasAcademicWords || (parsedDays.length > 0 && matchSpecificOffTopicCategory(message, false) === null);

  // 1.2) الخروج عن نطاق الجداول لموضوع محدد -> صياغة ذكية مناسبة متبوعة بعبارة بابا سلطان
  const specificOffTopic = matchSpecificOffTopicCategory(message, hasExplicitScheduleAction);
  if (specificOffTopic) {
    return {
      language: lang,
      reply: buildOffTopicReply(specificOffTopic, lang, variantOpts),
      cards: [],
      suggestions: buildSulTeXSuggestions(true, lang),
      skipAiPolish: true,
    };
  }

  const first = student.full_name.trim().split(/\s+/)[0] || (lang === 'en' ? 'friend' : 'بطل');

  // 1.3) تحيات وشكر قصيرة، أو أي خروج عام عن نطاق الجداول
  if (!hasScheduleContext) {
    const greetingReply = detectGreetingOrThanksReply(message, lang, first, variantOpts);
    if (greetingReply) {
      return {
        language: lang,
        reply: greetingReply,
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
        skipAiPolish: true,
      };
    }

    return {
      language: lang,
      reply: buildOffTopicReply('other_off_topic', lang, variantOpts),
      cards: [],
      suggestions: buildSulTeXSuggestions(true, lang),
      skipAiPolish: true,
    };
  }

  // 1.35) السؤال المباشر عن مجموعة وسكشن الطالب الحاليين في الجلسة/البروفايل/الجدول (بدون تخمين)
  const hasScheduleOrCompareWords =
    /(?:مواعيد|معاد|ميعاد|جدول|قارن|مقارن|تعارض|فراغ|فاضي|احضر|محاضر|حجز|ملخص|schedule|timetable|compare|conflict|free\s*time|next|weekly)/.test(
      norm,
    ) ||
    parsedDays.length > 0 ||
    requestedSubjects.length > 0 ||
    singleDayBundleReq !== null ||
    isPlanningQuery ||
    strongStaffMatches.length > 0;
  const myGroupSecQ = detectMyGroupSectionQuestion(norm, hasScheduleOrCompareWords);
  if (myGroupSecQ) {
    const grp = studentContext.groupName;
    const sec = studentContext.sectionNumber;
    let reply: string;

    if (grp && sec !== null) {
      reply =
        lang === 'en'
          ? `You are registered in **Group ${grp}** · **Section ${sec}**.`
          : `أنت مسجّل حالياً في **مجموعة ${grp}** · **سكشن ${sec}**.`;
    } else if (grp && sec === null) {
      reply =
        lang === 'en'
          ? myGroupSecQ.asksSection
            ? `You are in **Group ${grp}**, but no section number is currently recorded in your profile or schedule (so I will not guess it).`
            : `You are currently in **Group ${grp}** (no specific section number is recorded yet).`
          : myGroupSecQ.asksSection
            ? `مجموعتك الحالية هي **${grp}**، لكن مفيش رقم سكشن محدد مسجل في بياناتك أو جدولك حالياً (ومش هخمّنه).`
            : `أنت حالياً في **مجموعة ${grp}** (ولم يُسجل رقم سكشن محدد في بياناتك بعد).`;
    } else if (!grp && sec !== null) {
      reply =
        lang === 'en'
          ? `Your recorded section is **Section ${sec}**, while your group is not currently specified in your profile or schedule.`
          : `رقم سكشنك المسجل هو **${sec}**، لكن المجموعة مش محددة في بياناتك أو جدولك حالياً.`;
    } else {
      reply =
        lang === 'en'
          ? `Your group and section are not currently recorded in your session profile or timetable, so I will not guess them. Update your profile first and I'll match your group timetable immediately.`
          : `بيانات مجموعتك وسكشنك مش متسجلة حالياً في جلستك أو جدولك، ومش هخمّنها. حدّدها في بياناتك الأول وهعرّفك مواعيدها فوراً.`;
    }

    return {
      language: lang,
      reply,
      cards: [],
      suggestions: buildSulTeXSuggestions(true, lang),
      skipAiPolish: !grp || sec === null,
    };
  }

  // 1.4) ترشيح وتجميع عدد محدد من المحاضرات/المواد/السكاشن في يوم واحد من كامل الجداول الأصلية المحفوظة
  if (singleDayBundleReq && strongStaffMatches.length === 0) {
    const bundlePlan = buildSingleDayBundlePlan({
      lang,
      student,
      groups: catalog.groups,
      sections: catalog.sections,
      subjects: catalog.subjects,
      studentCards: studentCardsRaw,
      catalogEntries: getCatalogMerged(),
      request: singleDayBundleReq,
      groupFilter,
      requestedSubjects,
      studentContext,
      variantOptions: variantOpts,
    });
    return {
      language: lang,
      reply: bundlePlan.reply,
      cards: bundlePlan.cards,
      suggestions: buildSulTeXSuggestions(true, lang),
      skipAiPolish: true,
    };
  }

  // 1.5) فحص التعارضات في جدول الطالب
  if (/(?:تعارض|تعارضات|متعارض|مخبط|مخبطين|فوق\s*بعض|نفس\s*الوقت|conflict|conflicts|overlap|clash)/.test(norm)) {
    if (studentCardsRaw.length === 0) {
      return {
        language: lang,
        reply:
          lang === 'en'
            ? `Your schedule is still empty, ${first} — no classes to conflict yet! Head to «حجز مادة» to pick your first slots.`
            : `جدولك لسه فاضي أصلاً يا ${first} فمفيش أي تعارض! ادخل على «حجز مادة» نبدأ نظبّط مواعيدك.`,
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
      };
    }

    const conflictCards: MergedSlotInternal[] = [];
    const conflictSeen = new Set<string>();
    const pairsSummary: string[] = [];

    for (let i = 0; i < studentCardsRaw.length; i += 1) {
      for (let j = i + 1; j < studentCardsRaw.length; j += 1) {
        const a = studentCardsRaw[i];
        const b = studentCardsRaw[j];
        if (a.card.dayIndex !== b.card.dayIndex) continue;
        const overlaps = a.blockId === b.blockId || (a.startMin < b.endMin && b.startMin < a.endMin);
        if (!overlaps) continue;
        if (!conflictSeen.has(a.card.id)) {
          conflictSeen.add(a.card.id);
          conflictCards.push(a);
        }
        if (!conflictSeen.has(b.card.id)) {
          conflictSeen.add(b.card.id);
          conflictCards.push(b);
        }
        pairsSummary.push(`${a.card.subjectName} × ${b.card.subjectName} (${a.card.dayName})`);
      }
    }

    if (conflictCards.length === 0) {
      return {
        language: lang,
        reply:
          lang === 'en'
            ? `Clean bill of health, ${first}! Zero conflicts across all ${studentCardsRaw.length} scheduled items. Want to check your free blocks next?`
            : `جدولك زي الفل يا ${first} ولا غلطة! مفيش ولا تعارض واحد في الـ ${studentCardsRaw.length} مواعيد بتوعك. تحب تشوف أوقات فراغك أو ملخص الأسبوع؟`,
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
      };
    }

    return {
      language: lang,
      reply:
        lang === 'en'
          ? `Heads up, ${first}! Found overlapping slots (${pairsSummary.slice(0, 3).join('; ')}). Check the cards below and adjust one from «جدولي».`
          : `خلي بالك يا ${first}! في تعارض ظاهر في الجدول (${pairsSummary.slice(0, 3).join(' و')}). راجع الكروت دي واضبط واحد منهم من تبويب «جدولي».`,
      cards: decorateNearest(conflictCards, clock, lang).map((x) => x.card),
      suggestions: buildSulTeXSuggestions(true, lang),
    };
  }

  // 1.6) مقارنة السكاشن أو مواعيد المادة بدون تعارض مع استخدام مجموعة وسكشن الطالب بدقة
  if (/(?:قارن|مقارن|افضل\s*سكشن|احسن\s*سكشن|انسب\s*سكشن|كل\s*السكاشن|السكاشن\s*المتاح|compare|best\s*section|available\s*sections)/.test(norm)) {
    const matchedSubForCompare = detectRequestedSubject(message, catalog.subjects);
    if (!matchedSubForCompare) {
      return {
        language: lang,
        reply:
          lang === 'en'
            ? `Sure ${first}! Tell me which subject you want me to compare sections or times for (e.g., "Compare Accounting sections") and I'll filter out conflicts with your timetable.`
            : `عيني يا ${first}! قولي بس اسم المادة اللي عايز تقارن سكاشنها أو مواعيدها (مثلاً: «قارن سكاشن المحاسبة» أو «الإدارة») وهرتّبلك الأنسب لجدولك من غير تعارض.`,
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
      };
    }

    const asksSectionsCompare =
      kindFilter === 'section' ||
      /(?:سكشن|سكاشن|sections?)/.test(norm) ||
      kindFilter === null;
    const compareAcrossGroups = /(?:باقي\s*المجموعات|كل\s*المجموعات|المجاميع|مجموعات\s*تاني|all\s*groups|other\s*groups|across\s*groups)/.test(
      norm,
    );

    const allCatalogMerged = getCatalogMerged();
    let secPool = allCatalogMerged.filter((e) => {
      if (e.subjectId !== matchedSubForCompare.id || e.card.isOpen === false) return false;
      if (kindFilter) return e.card.kind === kindFilter;
      return asksSectionsCompare ? e.card.kind === 'section' : true;
    });

    if (groupFilter && !compareAcrossGroups) {
      secPool = secPool.filter((e) => e.groupId === groupFilter.id);
    } else if (!compareAcrossGroups && studentContext.groupId !== null) {
      const sameGroup = secPool.filter((e) => e.groupId === studentContext.groupId);
      if (sameGroup.length > 0) secPool = sameGroup;
    }

    if (secPool.length === 0) {
      return {
        language: lang,
        reply:
          lang === 'en'
            ? `No open slots found for ${matchedSubForCompare.name} matching your filter right now.`
            : `مفيش مواعيد مفتوحة حالياً لمادة ${matchedSubForCompare.name} بالاختيار ده.`,
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
      };
    }

    const withConflictFlag = secPool.map((cand) => {
      const clashes = studentCardsRaw.some(
        (mine) =>
          !cand.card.isEnrolled &&
          mine.card.dayIndex === cand.card.dayIndex &&
          (mine.blockId === cand.blockId || (mine.startMin < cand.endMin && cand.startMin < mine.endMin)),
      );
      const isOwnGroup = studentContext.groupId !== null && cand.groupId === studentContext.groupId;
      const isOwnSection =
        isOwnGroup &&
        studentContext.sectionId !== null &&
        cand.card.kind === 'section' &&
        cand.sectionId === studentContext.sectionId;
      return { cand, clashes, isOwnGroup, isOwnSection };
    });

    withConflictFlag.sort((a, b) => {
      if (a.clashes !== b.clashes) return a.clashes ? 1 : -1;
      if (Boolean(a.cand.card.isEnrolled) !== Boolean(b.cand.card.isEnrolled)) {
        return a.cand.card.isEnrolled ? -1 : 1;
      }
      if (a.isOwnSection !== b.isOwnSection) return a.isOwnSection ? -1 : 1;
      if (a.isOwnGroup !== b.isOwnGroup) return a.isOwnGroup ? -1 : 1;
      return a.cand.card.dayIndex - b.cand.card.dayIndex || a.cand.startMin - b.cand.startMin;
    });

    const fitCount = withConflictFlag.filter((x) => !x.clashes).length;
    const ownSecEntry = withConflictFlag.find((x) => x.isOwnSection);
    const comparedCards: SulTeXSlotCard[] = withConflictFlag.slice(0, 6).map(({ cand, clashes, isOwnGroup, isOwnSection }) => ({
      ...cand.card,
      badge: cand.card.isEnrolled
        ? lang === 'en'
          ? 'Your Enrolled'
          : 'مسكّن عليه'
        : isOwnSection
          ? clashes
            ? lang === 'en'
              ? 'Your Sec · Clash'
              : `سكشنك (${studentContext.sectionNumber ?? ''}) · متعارض`
            : lang === 'en'
              ? `Your Section (${studentContext.sectionNumber ?? ''})`
              : `سكشنك (${studentContext.sectionNumber ?? ''})`
          : clashes
            ? lang === 'en'
              ? 'Conflicts'
              : 'يتعارض مع جدولك'
            : isOwnGroup
              ? lang === 'en'
                ? 'Your Group · Fits'
                : 'مجموعتك · بلا تعارض'
              : lang === 'en'
                ? 'Fits Cleanly'
                : 'مناسب بلا تعارض',
    }));

    const targetLabelAr = kindFilter === 'lecture' ? 'محاضرات' : 'سكاشن';
    const targetLabelEn = kindFilter === 'lecture' ? 'lecture(s)' : 'section(s)';
    const ownSecNoteAr = ownSecEntry
      ? ownSecEntry.clashes
        ? ` مع العلم إن سكشنك (${studentContext.sectionNumber}) بيتعارض مع جدولك، وأقرب بديل بدون تعارض في مجموعتك:`
        : ` وسكشنك (${studentContext.sectionNumber}) مناسب بدون تعارض:`
      : studentContext.groupName && !compareAcrossGroups
        ? ` (ضمن مجموعة ${studentContext.groupName})`
        : !studentContext.groupId && !groupFilter
          ? ' (لعدم تحديد مجموعة في بياناتك شملنا المجموعات المتاحة)'
          : '';
    const ownSecNoteEn = ownSecEntry
      ? ownSecEntry.clashes
        ? ` Your registered Section ${studentContext.sectionNumber} clashes with your schedule; top conflict-free option:`
        : ` Your Section ${studentContext.sectionNumber} fits with zero conflicts.`
      : '';

    return {
      language: lang,
      reply:
        lang === 'en'
          ? `Compared ${withConflictFlag.length} ${targetLabelEn} for ${matchedSubForCompare.name}: ${fitCount} fit your schedule with zero conflicts.${ownSecNoteEn} Top pick: ${formatSlotLine(comparedCards[0], 'en')}.`
          : `قارنّالك ${withConflictFlag.length} ${targetLabelAr} لمادة ${matchedSubForCompare.name} — منهم ${fitCount} مناسبين لجدولك من غير تعارض${ownSecNoteAr} ${formatSlotLine(comparedCards[0], 'ar')}. تحب تسكّن في واحد منهم من تبويب «حجز مادة»؟`,
      cards: comparedCards,
      suggestions: buildSulTeXSuggestions(true, lang),
    };
  }

  // 1.7) التخطيط الذكي لأيام الفراغ والمواد المطلوبة بدقة 100% من البيانات الفعلية
  if (isPlanningQuery && strongStaffMatches.length === 0) {
    const plan = buildSmartFreeDaysPlan({
      lang,
      student,
      groups: catalog.groups,
      sections: catalog.sections,
      subjects: catalog.subjects,
      studentCards: studentCardsRaw,
      catalogEntries: getCatalogMerged(),
      days: parsedDays,
      requestedSubjects,
      globalKindFilter: kindFilter,
      groupFilter,
      studentContext,
      variantOptions: variantOpts,
    });
    return {
      language: lang,
      reply: plan.reply,
      cards: plan.cards,
      suggestions: buildSulTeXSuggestions(true, lang),
      skipAiPolish: true,
    };
  }

  // 2) البحث عن دكتور أو معيد (أولوية واضحة لو ذُكر لقب دكتور/معيد أو تطابق اسم شخص حقيقي،
  //    مع استثناء أسئلة "مين بيدرس <مادة>" لتُعرض من الكتالوج الكامل للمادة)
  if (strongStaffMatches.length > 0) {
    const allCatalogMerged = getCatalogMerged();
    const topScore = strongStaffMatches[0].score;
    const matchedGroups = strongStaffMatches.filter((m) => m.score >= Math.max(180, topScore - 260)).slice(0, 4);

    // إذا كان هناك أكثر من شخص مختلف تماماً بالاسم (مثل إسراء حمدي vs إسراء الشحات)
    const distinctPeople = matchedGroups.length > 1;
    const selectedIds = new Set(matchedGroups.flatMap((m) => m.staffIds));

    let matchedSlots = allCatalogMerged.filter((entry) => entry.staffId !== undefined && selectedIds.has(entry.staffId));
    if (kindFilter) matchedSlots = matchedSlots.filter((e) => e.card.kind === kindFilter);
    if (groupFilter) matchedSlots = matchedSlots.filter((e) => e.groupId === groupFilter.id);

    const dayAsked = detectTargetDay(norm, clock);
    if (dayAsked) {
      if (dayAsked.dayIndex === null) {
        return {
          language: lang,
          reply:
            lang === 'en'
              ? `Friday (${dayAsked.dayLabelEn}) is a weekly holiday with no lectures or sections scheduled.`
              : `يوم الجمعة إجازة أسبوعية ولا توجد به أي محاضرات أو سكاشن.`,
          cards: decorateNearest(matchedSlots, clock, lang).slice(0, 2).map((x) => x.card),
          suggestions: buildSulTeXSuggestions(true, lang),
        };
      }
      matchedSlots = matchedSlots.filter((e) => e.card.dayIndex === dayAsked.dayIndex);
    }

    if (matchedSlots.length === 0) {
      const namesList = matchedGroups.map((m) => m.displayNames[0]).join(lang === 'en' ? ', ' : '، ');
      // نقترح أقرب موعد عام لهذا الدكتور/المعيد في باقي الأيام
      const fallbackAll = decorateNearest(
        allCatalogMerged.filter((entry) => entry.staffId !== undefined && selectedIds.has(entry.staffId)),
        clock,
        lang,
      );
      return {
        language: lang,
        reply:
          lang === 'en'
            ? `No matching ${kindFilter ?? 'classes'} found for ${namesList}${dayAsked ? ` on ${dayAsked.dayLabelEn}` : ''}${groupFilter ? ` in Group ${groupFilter.name}` : ''}.${fallbackAll[0] ? ` Closest upcoming slot: ${formatSlotLine(fallbackAll[0].card, lang)}` : ''}`
            : `لا توجد ${kindFilter ? KIND_LABEL[kindFilter] : 'مواعيد'} مسجلة باسم (${namesList})${dayAsked ? ` يوم ${dayAsked.dayLabelAr}` : ''}${groupFilter ? ` في مجموعة ${groupFilter.name}` : ''}.${fallbackAll[0] ? ` أقرب معاد متاح له: ${formatSlotLine(fallbackAll[0].card, lang)}` : ''}`,
        cards: fallbackAll.slice(0, 2).map((x) => x.card),
        suggestions: buildSulTeXSuggestions(true, lang),
      };
    }

    // إبراز مواعيد مجموعة/سكشن الطالب أو الكل بترتيب الأقرب زمناً
    const decorated = decorateNearest(matchedSlots, clock, lang).sort((a, b) => {
      const aMine =
        studentContext.groupId !== null &&
        a.item.groupId === studentContext.groupId &&
        (a.item.card.sectionNumber === null ||
          a.item.card.isEnrolled ||
          (studentContext.sectionId !== null && a.item.sectionId === studentContext.sectionId));
      const bMine =
        studentContext.groupId !== null &&
        b.item.groupId === studentContext.groupId &&
        (b.item.card.sectionNumber === null ||
          b.item.card.isEnrolled ||
          (studentContext.sectionId !== null && b.item.sectionId === studentContext.sectionId));
      if (a.prox.isLiveNow !== b.prox.isLiveNow) return a.prox.isLiveNow ? -1 : 1;
      if (Math.abs(a.prox.minutesAway - b.prox.minutesAway) > 120) {
        return a.prox.minutesAway - b.prox.minutesAway;
      }
      if (aMine !== bMine) return aMine ? -1 : 1;
      return a.prox.minutesAway - b.prox.minutesAway;
    });

    // نعيد تمييز العنصر الأول كـ "أقرب معاد جاي" دائماً بناءً على الترتيب الزمني الحقيقي
    const timeSorted = [...decorated].sort((a, b) => a.prox.minutesAway - b.prox.minutesAway);
    const nearestId = timeSorted[0]?.card.id;

    const finalCards = decorated.slice(0, 8).map((entry) => {
      const isNearest = entry.card.id === nearestId;
      const isOwnSec =
        studentContext.sectionId !== null &&
        entry.item.card.kind === 'section' &&
        entry.item.sectionId === studentContext.sectionId;
      const groupBadge =
        !entry.prox.isLiveNow && !isNearest
          ? isOwnSec
            ? lang === 'en'
              ? `Your Sec (${studentContext.sectionNumber ?? ''})`
              : `سكشنك (${studentContext.sectionNumber ?? ''})`
            : studentContext.groupId !== null && entry.item.groupId === studentContext.groupId
              ? lang === 'en'
                ? 'Your Group'
                : 'مجموعتك'
              : entry.card.badge
          : entry.card.badge;
      return {
        ...entry.card,
        isNearest,
        badge: entry.prox.isLiveNow
          ? lang === 'en'
            ? 'In Progress Now'
            : 'شغّالة الآن'
          : isNearest
            ? lang === 'en'
              ? 'Next Up'
              : 'أقرب معاد جاي'
            : groupBadge,
      };
    });

    const firstCard = timeSorted[0].card;
    const peopleSummary = matchedGroups
      .map((m) => `${m.displayNames[0]} (${m.role === 'doctor' ? (lang === 'en' ? 'Doctor' : 'دكتور') : lang === 'en' ? 'Assistant' : 'معيد'})`)
      .join(lang === 'en' ? ' & ' : ' و');

    const reply =
      lang === 'en'
        ? `${distinctPeople ? `Found ${matchedGroups.length} matching staff members: ${peopleSummary}.` : `Schedule for ${peopleSummary}:`} Nearest upcoming class is: ${formatSlotLine(firstCard, 'en')}.${decorated.length > 8 ? ` Showing top 8 of ${decorated.length} slots.` : ''}`
        : `${distinctPeople ? `تم العثور على ${matchedGroups.length} مطابقين للاسم: ${peopleSummary}. ` : `مواعيد ${peopleSummary}: `}أقرب معاد جاي هو ${formatSlotLine(firstCard, 'ar')}.${decorated.length > 8 ? ` (نعرض أبرز 8 من أصل ${decorated.length} مواعيد)` : ''}`;

    return {
      language: lang,
      reply,
      cards: finalCards,
      suggestions: buildSulTeXSuggestions(true, lang),
    };
  }

  // 2.5) استعراض مواعيد مجموعة أو سكشن الطالب من الكتالوج الفعلي (عند ذكر "مجموعتي" / "سكشني" بدون اسم مادة)
  const asksOwnGroupCatalog = /(?:^|\s)(?:مجموعت[يى]|جروب[يى]|my\s+group)(?=\s|$)/.test(norm);
  const asksOwnSectionCatalog = /(?:^|\s)(?:سكشن[يى]|my\s+section)(?=\s|$)/.test(norm);
  const matchedSubQuick = detectRequestedSubject(message, catalog.subjects);
  if (
    (asksOwnGroupCatalog || asksOwnSectionCatalog) &&
    !matchedSubQuick &&
    !/(فراغ|فاضي|تعارض|اقرب\s*م)/.test(norm)
  ) {
    if (asksOwnSectionCatalog && studentContext.sectionId === null && studentContext.sectionNumber === null && !asksOwnGroupCatalog) {
      return {
        language: lang,
        reply:
          lang === 'en'
            ? `${studentContext.groupName ? `Your group is Group ${studentContext.groupName}, but ` : ''}no section number is currently recorded in your profile or schedule, so I will not guess it.`
            : `${studentContext.groupName ? `مجموعتك الحالية ${studentContext.groupName}، لكن ` : ''}مفيش رقم سكشن محدد مسجل في بياناتك أو جدولك حالياً عشان أعرض مواعيده (ومش هخمّنه).`,
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
        skipAiPolish: true,
      };
    }

    const targetGroupId = groupFilter?.id ?? studentContext.groupId;
    if (targetGroupId === null) {
      return {
        language: lang,
        reply:
          lang === 'en'
            ? 'Your group is not currently recorded in your profile or schedule, so I cannot filter a specific group timetable without guessing.'
            : 'بيانات مجموعتك مش متسجلة حالياً في بياناتك أو جدولك، ومش هخمّنها. حدّد مجموعتك من بياناتك عشان أطلعلك مواعيدها فوراً.',
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
        skipAiPolish: true,
      };
    }

    const dayAsked = detectTargetDay(norm, clock);
    if (dayAsked && dayAsked.dayIndex === null) {
      return {
        language: lang,
        reply:
          lang === 'en'
            ? 'Friday is an official weekly holiday with no group lectures or sections scheduled.'
            : 'يوم الجمعة إجازة أسبوعية رسمية بدون محاضرات أو سكاشن.',
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
      };
    }

    let pool = getCatalogMerged().filter((e) => e.groupId === targetGroupId && e.isOpen);
    if (dayAsked && dayAsked.dayIndex !== null) {
      pool = pool.filter((e) => e.card.dayIndex === dayAsked.dayIndex);
    }
    if (kindFilter) {
      pool = pool.filter((e) => e.card.kind === kindFilter);
    } else if (asksOwnSectionCatalog && !asksOwnGroupCatalog && studentContext.sectionId !== null) {
      pool = pool.filter((e) => e.card.kind === 'section' && e.sectionId === studentContext.sectionId);
    } else if (!asksOwnSectionCatalog && studentContext.sectionId !== null) {
      // في عرض جدول المجموعة: نبقي المحاضرات + سكاشن سكشن الطالب إذا وُجدت، وإن لم تتطابق نُبقي الكل
      const filteredToOwnSec = pool.filter(
        (e) => e.card.kind === 'lecture' || e.sectionId === studentContext.sectionId,
      );
      if (filteredToOwnSec.length > 0) pool = filteredToOwnSec;
    }

    pool.sort((a, b) => a.tier - b.tier || a.card.dayIndex - b.card.dayIndex || a.startMin - b.startMin);
    const targetGrpName = catalog.groups.find((g) => g.id === targetGroupId)?.name ?? studentContext.groupName ?? '';
    const ctxTag =
      studentContext.sectionNumber !== null && targetGroupId === studentContext.groupId
        ? lang === 'en'
          ? `Group ${targetGrpName} · Sec ${studentContext.sectionNumber}`
          : `مجموعة ${targetGrpName} · سكشن ${studentContext.sectionNumber}`
        : lang === 'en'
          ? `Group ${targetGrpName}`
          : `مجموعة ${targetGrpName}`;

    if (pool.length === 0) {
      return {
        language: lang,
        reply:
          lang === 'en'
            ? `No open classes found for ${ctxTag}${dayAsked ? ` on ${dayAsked.dayLabelEn}` : ''}.`
            : `مفيش مواعيد مفتوحة مسجلة حالياً لـ ${ctxTag}${dayAsked ? ` يوم ${dayAsked.dayLabelAr}` : ''}.`,
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
      };
    }

    const decorated = decorateNearest(pool, clock, lang);
    const cards = pool.slice(0, 8).map((entry) => ({
      ...entry.card,
      badge: entry.card.isEnrolled
        ? lang === 'en'
          ? 'Your Enrolled'
          : 'مسكّن عليه'
        : studentContext.sectionId !== null && entry.sectionId === studentContext.sectionId
          ? lang === 'en'
            ? `Your Sec (${studentContext.sectionNumber ?? ''})`
            : `سكشنك (${studentContext.sectionNumber ?? ''})`
          : lang === 'en'
            ? `Group ${targetGrpName}`
            : `مجموعة ${targetGrpName}`,
    }));

    return {
      language: lang,
      reply:
        lang === 'en'
          ? `Schedule for ${ctxTag}${dayAsked ? ` on ${dayAsked.dayLabelEn}` : ''} (${pool.length} open slot(s)): Nearest/first is ${formatSlotLine(decorated[0].card, 'en')}.`
          : `مواعيد ${ctxTag}${dayAsked ? ` يوم ${dayAsked.dayLabelAr}` : ''} (${pool.length} موعد مفتوح): أقرب معاد هو ${formatSlotLine(decorated[0].card, 'ar')}.`,
      cards,
      suggestions: buildSulTeXSuggestions(true, lang),
    };
  }

  // 3) أوقات الفراغ
  if (/(فراغ|فاضي|فاضي\s*امتي|فراغي|free\s*time|gaps|when\s*am\s*i\s*free)/.test(norm)) {
    const occupiedSet = new Set(studentCardsRaw.map((c) => `${c.card.dayIndex}-${c.blockId}`));
    const targetDay = detectTargetDay(norm, clock);

    if (targetDay && targetDay.dayIndex === null) {
      return {
        language: lang,
        reply:
          lang === 'en'
            ? 'Friday is an official weekly holiday — your entire day is free!'
            : 'يوم الجمعة إجازة أسبوعية رسمية — اليوم بالكامل متاح لك بدون أي حصص.',
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
      };
    }

    const daysToInspect = targetDay && targetDay.dayIndex !== null ? DAYS.filter((d) => d.index === targetDay.dayIndex) : DAYS;
    const dayLines: string[] = [];

    for (const d of daysToInspect) {
      const freeBlocks = PERIOD_BLOCKS.filter((b) => !occupiedSet.has(`${d.index}-${b.id}`));
      if (freeBlocks.length === PERIOD_BLOCKS.length) {
        dayLines.push(lang === 'en' ? `${DAY_NAMES_EN[d.index]}: completely free` : `${d.label}: يوم فاضي بالكامل`);
      } else if (freeBlocks.length > 0) {
        const list = freeBlocks.map((b) => `${b.label} (${formatTime(b.start)}-${formatTime(b.end)})`).join(lang === 'en' ? ', ' : '، ');
        dayLines.push(lang === 'en' ? `${DAY_NAMES_EN[d.index]}: blocks ${list}` : `${d.label}: فترات ${list}`);
      } else {
        dayLines.push(lang === 'en' ? `${DAY_NAMES_EN[d.index]}: full (all 4 blocks booked)` : `${d.label}: مشغول بالكامل`);
      }
    }

    return {
      language: lang,
      reply:
        lang === 'en'
          ? `Your free blocks (Cairo schedule):\n• ${dayLines.join('\n• ')}`
          : `أوقات فراغك بناءً على جدولك الحالي:\n• ${dayLines.join('\n• ')}`,
      cards: [],
      suggestions: buildSulTeXSuggestions(true, lang),
    };
  }

  // 4) أقرب معاد جاي للطالب
  const asksNext = /(اقرب\s*معاد|اقرب\s*ميعاد|المعاد\s*الجاي|الميعاد\s*الجاي|الحصه\s*الجايه|المحاضره\s*الجايه|السكشن\s*الجاي|عليا\s*ايه\s*دلوقتي|ورايا\s*ايه\s*دلوقتي|ايه\s*اللي\s*جاي|what'?s\s*next|next\s*(class|lecture|section)|up\s*next|nearest)/.test(
    norm,
  );
  if (asksNext) {
    let pool = studentCardsRaw;
    if (kindFilter) pool = pool.filter((e) => e.card.kind === kindFilter);

    if (pool.length === 0) {
      return {
        language: lang,
        reply:
          lang === 'en'
            ? 'Your schedule currently has no enrolled classes. Visit the "حجز مادة" tab to register your lectures and sections.'
            : 'جدولك لا يحتوي على مواعيد مسجلة حالياً. تقدر تبدأ التسجيل من تبويب «حجز مادة».',
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
      };
    }

    const ranked = decorateNearest(pool, clock, lang);
    const nearest = ranked[0];
    const lead = nearest.prox.isLiveNow
      ? lang === 'en'
        ? `Happening right now: ${formatSlotLine(nearest.card, 'en')}.`
        : `شغّال الآن بتوقيت القاهرة: ${formatSlotLine(nearest.card, 'ar')}.`
      : lang === 'en'
        ? `Your next upcoming class is: ${formatSlotLine(nearest.card, 'en')}.`
        : `أقرب معاد جاي في جدولك هو: ${formatSlotLine(nearest.card, 'ar')}.`;

    return {
      language: lang,
      reply: lead,
      cards: ranked.slice(0, 3).map((r) => r.card),
      suggestions: buildSulTeXSuggestions(true, lang),
    };
  }

  // 5) ماذا لدي اليوم / غداً / يوم محدد (مع استثناء المواضيع الخارجة بوضوح عن الجداول حتى لو ذكرت "النهاردة")
  const clearlyOffTopic =
    /(?:دولار|دهب|ذهب|عمله|طقس|جو|مطر|كوره|ماتش|اهلي|زمالك|فيلم|مسلسل|وصفه|طبخ|برمج|بايثون|جافا|سعر|اغنيه|اغاني|نكته|weather|dollar|gold|price|football|match|movie|recipe|python|crypto|bitcoin|joke)/.test(
      norm,
    ) && !/(?:جدول|محاضر|سكشن|معاد|ميعاد|حصه|فراغ|عندي|عليا|ورايا|schedule|class|lecture|section)/.test(norm);

  const dayQuery = clearlyOffTopic ? null : detectTargetDay(norm, clock);
  if (dayQuery) {
    const nearestAll = decorateNearest(studentCardsRaw, clock, lang);

    if (dayQuery.dayIndex === null) {
      const nextHint = nearestAll[0]
        ? lang === 'en'
          ? ` Your next upcoming class is: ${formatSlotLine(nearestAll[0].card, 'en')}.`
          : ` وأقرب معاد جاي في جدولك: ${formatSlotLine(nearestAll[0].card, 'ar')}.`
        : '';
      return {
        language: lang,
        reply:
          lang === 'en'
            ? `${dayQuery.dayLabelEn} is a weekly holiday with no classes scheduled.${nextHint}`
            : `يوم ${dayQuery.dayLabelAr} إجازة أسبوعية بدون محاضرات أو سكاشن.${nextHint}`,
        cards: nearestAll.slice(0, 2).map((r) => r.card),
        suggestions: buildSulTeXSuggestions(true, lang),
      };
    }

    let daySlots = studentCardsRaw.filter((e) => e.card.dayIndex === dayQuery.dayIndex);
    if (kindFilter) daySlots = daySlots.filter((e) => e.card.kind === kindFilter);
    daySlots.sort((a, b) => a.startMin - b.startMin);

    if (daySlots.length === 0) {
      const dayWord =
        dayQuery.mode === 'today'
          ? 'النهاردة'
          : dayQuery.mode === 'tomorrow'
            ? 'بكرة'
            : `يوم ${dayQuery.dayLabelAr}`;
      const nextHint = nearestAll[0]
        ? lang === 'en'
          ? ` Next up in your week: ${formatSlotLine(nearestAll[0].card, 'en')}.`
          : ` أقرب معاد جاي بعده: ${formatSlotLine(nearestAll[0].card, 'ar')}.`
        : lang === 'en'
          ? ' Your weekly schedule is empty for now.'
          : ' جدولك فاضي حالياً — تقدر تبدأ من «حجز مادة».';

      return {
        language: lang,
        reply:
          lang === 'en'
            ? `Chill vibes on ${dayQuery.dayLabelEn}, ${first}! Zero ${kindFilter ? `${kindFilter}s` : 'classes'} on your plate.${nextHint}`
            : `رايق إنت ${dayQuery.mode === 'today' ? 'النهاردة' : dayWord} ع الآخر يا ${first}! مفيش ولا ${kindFilter ? KIND_LABEL[kindFilter] : 'حصة أو سكشن'} في جدولك.${nextHint}`,
        cards: nearestAll.slice(0, 2).map((r) => r.card),
        suggestions: buildSulTeXSuggestions(true, lang),
      };
    }

    const decorated = decorateNearest(daySlots, clock, lang);
    const prefix =
      dayQuery.mode === 'today'
        ? lang === 'en'
          ? `Today (${dayQuery.dayLabelEn})`
          : `النهاردة (${dayQuery.dayLabelAr})`
        : dayQuery.mode === 'tomorrow'
          ? lang === 'en'
            ? `Tomorrow (${dayQuery.dayLabelEn})`
            : `بكرة (${dayQuery.dayLabelAr})`
          : lang === 'en'
            ? `On ${dayQuery.dayLabelEn}`
            : `يوم ${dayQuery.dayLabelAr}`;

    let workloadLineAr: string;
    let workloadLineEn: string;
    if (decorated.length >= 3) {
      workloadLineAr = pickNonRepeatingVariant(
        [
          `أوباااا ده مدعكة ${dayQuery.mode === 'today' ? 'النهاردة' : ''} يا ${first}! ${prefix} عندك ${decorated.length} مواعيد ورا بعض — اشحن طاقتك وبص ع القاعات:`,
          `يا ساتر، ${prefix} مدعكة بجد يا ${first}! مضغوط بـ ${decorated.length} مواعيد، شد حيلك:`,
        ],
        { ...variantOpts, historyKey: `${variantOpts.historyKey}:workload:heavy` },
      );
      workloadLineEn = `Whoa, ${prefix} is a heavy grind (${decorated.length} classes)! Check your rooms carefully:`;
    } else if (decorated.length === 1) {
      workloadLineAr = pickNonRepeatingVariant(
        [
          `رايق إنت ${dayQuery.mode === 'today' ? 'النهاردة' : `يوم ${dayQuery.dayLabelAr}`} يا ${first}! ما وراكش غير معاد واحد خفيف:`,
          `رايق إنت النهاردة والله يا ${first} — جدول ${prefix} بسيط ومفيهوش غير معاد واحد بس:`,
        ],
        { ...variantOpts, historyKey: `${variantOpts.historyKey}:workload:light` },
      );
      workloadLineEn = `Super chill vibes ${prefix}, ${first}! Just 1 class on your timetable:`;
    } else {
      workloadLineAr = `${prefix} يوم متوازن ولطيف يا ${first} — عندك معادين اتنين في جدولك:`;
      workloadLineEn = `${prefix}, you have a balanced 2-class day:`;
    }

    return {
      language: lang,
      reply:
        lang === 'en'
          ? `${workloadLineEn} Want me to check your free blocks next?`
          : `${workloadLineAr} (تحب نطلعلك أوقات فراغك أو تشيك على تعارضاتك؟)`,
      cards: decorated.map((d) => d.card),
      suggestions: buildSulTeXSuggestions(true, lang),
    };
  }

  // 6) ملخص الجدول بالكامل
  if (/(ملخص|جدولي|كل\s*موادي|كام\s*ماده|summary|weekly|my\s*schedule|overview)/.test(norm)) {
    const ctxInline = formatGroupSectionInline(studentContext, lang);
    const ctxParens = ctxInline ? ` (${ctxInline})` : '';

    if (studentCardsRaw.length === 0) {
      return {
        language: lang,
        reply:
          lang === 'en'
            ? `Your weekly schedule${ctxParens} has no enrolled courses yet. Start by choosing subjects in the "حجز مادة" tab.`
            : `ملخص جدولك${ctxParens}: لا توجد مواد مسكّنة بعد. يمكنك الحجز من تبويب «حجز مادة».`,
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
      };
    }

    const lecturesCount = studentCardsRaw.filter((c) => c.card.kind === 'lecture').length;
    const sectionsCount = studentCardsRaw.filter((c) => c.card.kind === 'section').length;
    const studyDays = new Set(studentCardsRaw.map((c) => c.card.dayName)).size;
    const decorated = decorateNearest(studentCardsRaw, clock, lang);
    const nearest = decorated[0];

    return {
      language: lang,
      reply:
        lang === 'en'
          ? `Your weekly schedule${ctxParens} has ${lecturesCount} lecture(s) and ${sectionsCount} section(s) across ${studyDays} day(s). Next up: ${formatSlotLine(nearest.card, 'en')}.`
          : `ملخص جدولك الأسبوعي${ctxParens}: ${lecturesCount} محاضرة و${sectionsCount} سكشن موزّعة على ${studyDays} أيام. أقرب معاد جاي: ${formatSlotLine(nearest.card, 'ar')}.`,
      cards: decorated.slice(0, 8).map((d) => d.card),
      suggestions: buildSulTeXSuggestions(true, lang),
    };
  }

  // 7) البحث عن مادة بعينها في جدول الطالب أو المواعيد المتاحة
  const matchedSubject = detectRequestedSubject(message, catalog.subjects);
  if (matchedSubject) {
    const allCatalogMerged = getCatalogMerged();
    let subSlots = allCatalogMerged.filter((e) => e.subjectId === matchedSubject.id);
    if (kindFilter) subSlots = subSlots.filter((e) => e.card.kind === kindFilter);
    if (groupFilter) subSlots = subSlots.filter((e) => e.groupId === groupFilter.id);

    const mineFirst = decorateNearest(subSlots, clock, lang).sort((a, b) => {
      const aPrio = a.card.isEnrolled ? 0 : a.item.tier;
      const bPrio = b.card.isEnrolled ? 0 : b.item.tier;
      if (aPrio !== bPrio) return aPrio - bPrio;
      return a.prox.minutesAway - b.prox.minutesAway;
    });

    if (mineFirst.length === 0) {
      return {
        language: lang,
        reply:
          lang === 'en'
            ? `No slots found for ${matchedSubject.name} with those filters.`
            : `لا توجد مواعيد مطابقة لمادة ${matchedSubject.name} بالتصفية المطلوبة.`,
        cards: [],
        suggestions: buildSulTeXSuggestions(true, lang),
      };
    }

    const firstMine = mineFirst[0];
    const hasCtx = studentContext.groupId !== null && !groupFilter;
    const cardsOut = mineFirst.slice(0, 6).map((x) => {
      const isOwnSec =
        studentContext.sectionId !== null &&
        x.item.card.kind === 'section' &&
        x.item.sectionId === studentContext.sectionId;
      if (!x.card.isEnrolled && isOwnSec) {
        return {
          ...x.card,
          badge: lang === 'en' ? `Your Sec (${studentContext.sectionNumber ?? ''})` : `سكشنك (${studentContext.sectionNumber ?? ''})`,
        };
      }
      if (!x.card.isEnrolled && studentContext.groupId !== null && x.item.groupId === studentContext.groupId) {
        return { ...x.card, badge: lang === 'en' ? 'Your Group' : 'مجموعتك' };
      }
      return x.card;
    });
    return {
      language: lang,
      reply:
        lang === 'en'
          ? `Slots for ${matchedSubject.name} (${mineFirst.length} total; prioritized for ${hasCtx ? formatGroupSectionInline(studentContext, 'en') : 'closest slots'}): ${formatSlotLine(firstMine.card, 'en')}.`
          : `مواعيد مادة ${matchedSubject.name} (${hasCtx ? `بأولوية ${formatGroupSectionInline(studentContext, 'ar')} والأقرب زمناً` : 'بترتيب الأقرب زمناً'}): ${formatSlotLine(firstMine.card, 'ar')}.`,
      cards: cardsOut,
      suggestions: buildSulTeXSuggestions(true, lang),
    };
  }

  // 8) أي موضوع آخر خارج نطاق الجداول يُرجع الرد الملتزم بحدود بابا سلطان
  return {
    language: lang,
    reply: buildOffTopicReply('other_off_topic', lang, variantOpts),
    cards: [],
    suggestions: buildSulTeXSuggestions(true, lang),
    skipAiPolish: true,
  };
}
