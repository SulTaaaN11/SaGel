import type { SlotKind, SlotStatus, Tier } from '@/lib/database.types';

/**
 * ثوابت مركزية. المصدر الفعلي للمجموعات والسكاشن والمواد هو قاعدة البيانات
 * (جداول groups / sections / subjects)، وهذه الثوابت للقيم الافتراضية والتسميات والتحقق.
 */

export const DEFAULT_CAPACITY = 250;

export const UNIVERSITY_CODE_LENGTH = 9;
export const UNIVERSITY_CODE_RE = /^\d{9}$/;

export function normalizeCodeDigits(input: string): string {
  const arabicIndic = '٠١٢٣٤٥٦٧٨٩';
  const extended = '۰۱۲۳۴۵۶۷۸۹';
  return Array.from(input.trim(), (ch) => {
    const i1 = arabicIndic.indexOf(ch);
    if (i1 !== -1) return String(i1);
    const i2 = extended.indexOf(ch);
    if (i2 !== -1) return String(i2);
    return ch;
  }).join('');
}

export function validateUniversityCode(
  raw: string,
): { ok: true; value: string } | { ok: false; message: string } {
  const value = normalizeCodeDigits(raw);
  if (!value) {
    return { ok: false, message: 'يرجى إدخال الكود الجامعي المكون من 9 أرقام.' };
  }
  if (!/^\d+$/.test(value)) {
    return { ok: false, message: 'الكود الجامعي يجب أن يحتوي على أرقام فقط دون حروف أو مسافات.' };
  }
  if (value.length !== UNIVERSITY_CODE_LENGTH) {
    return { ok: false, message: 'الكود الجامعي يجب أن يتكون من 9 أرقام بالضبط (لا أقل ولا أكثر).' };
  }
  return { ok: true, value };
}

// ---------- الأيام (0=السبت ... 5=الخميس، مطابق لعمود slots.day) ----------
export const DAYS = [
  { index: 0, label: 'السبت', short: 'سبت' },
  { index: 1, label: 'الأحد', short: 'أحد' },
  { index: 2, label: 'الاثنين', short: 'اثنين' },
  { index: 3, label: 'الثلاثاء', short: 'ثلاثاء' },
  { index: 4, label: 'الأربعاء', short: 'أربعاء' },
  { index: 5, label: 'الخميس', short: 'خميس' },
] as const;

// ---------- الفترات الفردية (1..8، مطابقة لجدول periods وعمود slots.period) ----------
export const PERIODS = [
  { id: 1, start: '09:15', end: '10:00' },
  { id: 2, start: '10:00', end: '10:45' },
  { id: 3, start: '10:55', end: '11:40' },
  { id: 4, start: '11:40', end: '12:25' },
  { id: 5, start: '12:45', end: '01:30' },
  { id: 6, start: '01:30', end: '02:10' },
  { id: 7, start: '02:20', end: '03:00' },
  { id: 8, start: '03:00', end: '03:45' },
] as const;

// ---------- الفترات المزدوجة للعرض والتجميع المنطقي دون تغيير تخزين slots.period ----------
export const PERIOD_BLOCKS = [
  { id: '1-2', label: '1-2', title: 'الفترة الأولى', periods: [1, 2] as const, start: '09:15', end: '10:45' },
  { id: '3-4', label: '3-4', title: 'الفترة الثانية', periods: [3, 4] as const, start: '10:55', end: '12:25' },
  { id: '5-6', label: '5-6', title: 'الفترة الثالثة', periods: [5, 6] as const, start: '12:45', end: '02:10' },
  { id: '7-8', label: '7-8', title: 'الفترة الرابعة', periods: [7, 8] as const, start: '02:20', end: '03:45' },
] as const;

export type PeriodBlock = (typeof PERIOD_BLOCKS)[number];
export type PeriodBlockId = PeriodBlock['id'];

// ---------- المجموعات والسكاشن ----------
export const GROUP_NAMES = ['أ', 'ب', 'ج', 'د', 'هـ', 'و'] as const;
export type GroupName = (typeof GROUP_NAMES)[number];

/** عدد السكاشن الافتراضي لكل مجموعة (مطابق لملف seed.sql). الإدارة تعدّله من /admin. */
export const DEFAULT_SECTIONS_PER_GROUP = 4;

export const GROUPS = GROUP_NAMES.map((name, i) => ({
  name,
  sortOrder: i + 1,
  sections: Array.from({ length: DEFAULT_SECTIONS_PER_GROUP }, (_, k) => k + 1),
}));

// ---------- المواد الأساسية ----------
export const SUBJECT_NAMES = [
  'إدارة أعمال',
  'محاسبة مالية',
  'مبادئ اقتصاد',
  'لغة أجنبية 1',
  'مبادئ القانون',
] as const;
export type SubjectName = (typeof SUBJECT_NAMES)[number];

// ---------- تسميات العرض ----------
export const KIND_LABEL: Record<SlotKind, string> = {
  lecture: 'محاضرة',
  section: 'سكشن',
};

/** أولوية التسكين: 1) نفس المجموعة والسكشن  2) باقي سكاشن المجموعة  3) باقي المجاميع */
export const TIER_LABEL: Record<Tier, string> = {
  1: 'نفس المجموعة والسكشن',
  2: 'سكاشن أخرى في مجموعتك',
  3: 'مجموعات أخرى',
};

export const STATUS_LABEL: Record<SlotStatus, string> = {
  available: 'متاح',
  full: 'مكتمل العدد',
  closed: 'مغلق',
  conflict: 'تعارض مع جدولك',
  not_free: 'خارج أوقات فراغك',
  already_enrolled: 'مسجل بالفعل',
};
