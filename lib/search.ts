import { KIND_LABEL } from '@/lib/constants';
import type { Catalog } from '@/lib/services/catalog';
import type { SlotKind } from '@/lib/database.types';

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u0640]/g;
const ALEF_RE = /[أإآٱ]/g;
const TEH_MARBUTA_RE = /ة/g;
const YEH_RE = /[ىئ]/g;
const WAW_HAMZA_RE = /ؤ/g;
const NON_WORD_RE = /[^\p{L}\p{N}\s]+/gu;
const MULTI_SPACE_RE = /\s+/g;

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const EXTENDED_ARABIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

function normalizeDigits(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const idx1 = ARABIC_INDIC_DIGITS.indexOf(ch);
    if (idx1 !== -1) {
      out += String(idx1);
      continue;
    }
    const idx2 = EXTENDED_ARABIC_DIGITS.indexOf(ch);
    if (idx2 !== -1) {
      out += String(idx2);
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * تطبيع النص العربي للبحث الذكي:
 * توحيد (أ/إ/آ/ا)، و(ة/ه)، و(ى/ي)، وإزالة التشكيل والتطويل،
 * وتوحيد الأرقام العربية/الإنجليزية وتجاهل المسافات الزائدة.
 */
export function normalizeArabic(input: string): string {
  return normalizeDigits(input)
    .toLowerCase()
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(ALEF_RE, 'ا')
    .replace(TEH_MARBUTA_RE, 'ه')
    .replace(YEH_RE, 'ي')
    .replace(WAW_HAMZA_RE, 'و')
    .replace(NON_WORD_RE, ' ')
    .replace(MULTI_SPACE_RE, ' ')
    .trim();
}

export function tokenizeQuery(input: string): string[] {
  const norm = normalizeArabic(input);
  return norm ? norm.split(' ') : [];
}

/** مسافة Damerau-Levenshtein للتسامح مع الأخطاء الإملائية البسيطة وتبديل الحروف المتجاورة. */
export function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = best;
    }
  }
  return dp[m][n];
}

function maxFuzzyDistance(tokenLength: number): number {
  if (tokenLength <= 2) return 0;
  if (tokenLength <= 7) return 1;
  return 2;
}

function scoreSingleToken(qToken: string, targetNorm: string, targetTokens: readonly string[]): number {
  let best = 0;
  const maxDist = maxFuzzyDistance(qToken.length);

  for (const tToken of targetTokens) {
    if (tToken === qToken) return 240;
    if (tToken.startsWith(qToken)) {
      best = Math.max(best, 180);
      continue;
    }
    if (qToken.length >= 2 && tToken.includes(qToken)) {
      best = Math.max(best, 130);
      continue;
    }
    if (maxDist > 0 && Math.abs(tToken.length - qToken.length) <= maxDist) {
      const dist = damerauLevenshtein(qToken, tToken);
      if (dist <= maxDist) {
        best = Math.max(best, dist === 1 ? 85 : 55);
      }
    }
  }

  if (best === 0 && qToken.length >= 3 && targetNorm.includes(qToken)) {
    best = 100;
  }
  return best;
}

/** حساب درجة التطابق بين استعلام البحث وأي نص مرشّح (0 = لا يوجد تطابق). */
export function scoreTextMatch(query: string, candidate: string): number {
  const qNorm = normalizeArabic(query);
  if (!qNorm) return 1;

  const tNorm = normalizeArabic(candidate);
  if (!tNorm) return 0;

  if (tNorm === qNorm) return 1000;
  if (tNorm.startsWith(qNorm)) return 860;
  if (tNorm.includes(qNorm)) return 700;

  const qTokens = qNorm.split(' ');
  const tTokens = tNorm.split(' ');
  let total = 0;

  for (const qt of qTokens) {
    const tokenScore = scoreSingleToken(qt, tNorm, tTokens);
    if (tokenScore === 0) return 0;
    total += tokenScore;
  }
  return total;
}

/** فحص تطابق استعلام مع مجموعة حقول سجل واحد (مادة + دكتور + قاعة + مجموعة + نوع). */
export function matchesMultiFieldQuery(query: string, fields: readonly string[]): boolean {
  const qTokens = tokenizeQuery(query);
  if (qTokens.length === 0) return true;

  const normalizedFields = fields.map((f) => normalizeArabic(f)).filter(Boolean);
  if (normalizedFields.length === 0) return false;

  const combined = normalizedFields.join(' ');
  if (combined.includes(qTokens.join(' '))) return true;

  const allTokens = normalizedFields.flatMap((f) => f.split(' '));
  return qTokens.every((qt) => scoreSingleToken(qt, combined, allTokens) > 0);
}

export type SuggestionKind = 'subject' | 'staff' | 'room';

export type SearchSuggestion = {
  id: string;
  kind: SuggestionKind;
  label: string;
  meta: string;
  queryValue: string;
  score: number;
  subjectId?: number;
  staffId?: number;
  room?: string;
};

export const SUGGESTION_KIND_LABEL: Record<SuggestionKind, string> = {
  subject: 'مادة',
  staff: 'مسؤول',
  room: 'قاعة',
};

/** بناء قائمة اقتراحات فورية مرتبة من المواد والدكاترة/المعيدين والقاعات. */
export function buildSearchSuggestions(
  query: string,
  catalog: Pick<Catalog, 'subjects' | 'staff'>,
  rooms: readonly string[],
  options: { includeRooms?: boolean; includeStaff?: boolean; limit?: number } = {},
): SearchSuggestion[] {
  const qNorm = normalizeArabic(query);
  if (!qNorm) return [];

  const { includeRooms = true, includeStaff = true, limit = 8 } = options;
  const out: SearchSuggestion[] = [];

  for (const s of catalog.subjects) {
    const score = scoreTextMatch(qNorm, s.name);
    if (score > 0) {
      out.push({
        id: `sub-${s.id}`,
        kind: 'subject',
        label: s.name,
        meta: 'مادة دراسية',
        queryValue: s.name,
        score: score + 25,
        subjectId: s.id,
      });
    }
  }

  if (includeStaff) {
    for (const st of catalog.staff) {
      const score = scoreTextMatch(qNorm, st.full_name);
      if (score > 0) {
        out.push({
          id: `staff-${st.id}`,
          kind: 'staff',
          label: st.full_name,
          meta: st.role === 'doctor' ? 'دكتور مادة' : 'معيد سكشن',
          queryValue: st.full_name,
          score: score + 15,
          staffId: st.id,
        });
      }
    }
  }

  if (includeRooms) {
    const seenRooms = new Set<string>();
    for (const room of rooms) {
      const trimmed = room.trim();
      if (!trimmed || seenRooms.has(trimmed)) continue;
      seenRooms.add(trimmed);
      const score = scoreTextMatch(qNorm, trimmed);
      if (score > 0) {
        out.push({
          id: `room-${trimmed}`,
          kind: 'room',
          label: trimmed,
          meta: 'قاعة / مدرج',
          queryValue: trimmed,
          score,
          room: trimmed,
        });
      }
    }
  }

  out.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, 'ar'));
  return out.slice(0, limit);
}

export function slotSearchFields(params: {
  subjectName?: string;
  staffName?: string;
  room: string;
  groupName?: string;
  kind: SlotKind;
}): string[] {
  return [
    params.subjectName ?? '',
    params.staffName ?? '',
    params.room,
    params.groupName ? `مجموعة ${params.groupName}` : '',
    KIND_LABEL[params.kind],
  ];
}
