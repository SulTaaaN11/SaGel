export const STUDENT_CODE_LENGTH = 9;
export const STUDENT_PASSWORD_LENGTH = 8;
export const STUDENT_NAME_MIN = 3;
export const STUDENT_NAME_MAX = 120;
export const RESTRICTED_STUDENT_MESSAGE = 'مقيّد عن التسجيل، تواصل مع الأدمن سلطان باشا';
export const INACTIVE_STUDENT_MESSAGE = 'تم إيقاف هذا الحساب مؤقتاً. تواصل مع الإدارة.';

export const STUDENT_CODE_RE = /^[0-9]{9}$/;
export const STUDENT_PASSWORD_RE = /^[\x21-\x7E]{8}$/;
export const STUDENT_NAME_RE = /^[A-Za-z\u0621-\u064A\u0671-\u06D3\u06FA-\u06FF\u064B-\u065F\u0670 ]+$/;

const ARABIC_CHARS_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const ARABIC_DIGITS_RE = /[\u0660-\u0669\u06F0-\u06F9]/;
const WHITESPACE_RE = /\s/;
const NON_ENGLISH_PRINTABLE_RE = /[^\x21-\x7E]/;

export type ValidationOutcome = { ok: true; value: string } | { ok: false; message: string };

export function detectDisallowedNameReason(raw: string): string | null {
  if (!raw) return null;
  if (/[0-9\u0660-\u0669\u06F0-\u06F9]/.test(raw)) {
    return 'اسم الطالب يقبل حروفاً عربية أو إنجليزية ومسافات فقط دون أرقام.';
  }
  const normalized = raw.replace(/\s+/g, ' ');
  if (normalized.trim() && !STUDENT_NAME_RE.test(normalized.trim())) {
    return 'اسم الطالب يقبل حروفاً عربية أو إنجليزية ومسافات طبيعية فقط دون رموز خاصة.';
  }
  return null;
}

export function validateStudentName(raw: string): ValidationOutcome {
  if (typeof raw !== 'string') {
    return { ok: false, message: 'صيغة اسم الطالب غير صالحة.' };
  }
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return { ok: false, message: 'يرجى إدخال اسم الطالب بالكامل.' };
  }
  if (cleaned.length < STUDENT_NAME_MIN || cleaned.length > STUDENT_NAME_MAX) {
    return { ok: false, message: `اسم الطالب يجب أن يكون بين ${STUDENT_NAME_MIN} و${STUDENT_NAME_MAX} حرفاً.` };
  }
  const disallowed = detectDisallowedNameReason(cleaned);
  if (disallowed) {
    return { ok: false, message: disallowed };
  }
  if (!STUDENT_NAME_RE.test(cleaned)) {
    return { ok: false, message: 'اسم الطالب يقبل حروفاً عربية أو إنجليزية ومسافات طبيعية فقط.' };
  }
  return { ok: true, value: cleaned };
}

export function detectDisallowedCodeReason(raw: string): string | null {
  if (!raw) return null;
  if (ARABIC_DIGITS_RE.test(raw) || ARABIC_CHARS_RE.test(raw)) {
    return 'الكود الجامعي يقبل أرقاماً إنجليزية فقط (0-9)؛ يُمنع إدخال الأرقام أو الحروف العربية.';
  }
  if (WHITESPACE_RE.test(raw)) {
    return 'يُمنع وجود مسافات داخل الكود الجامعي.';
  }
  if (/[^0-9]/.test(raw)) {
    return 'الكود الجامعي يقبل أرقاماً إنجليزية فقط (0-9) بدون حروف أو رموز.';
  }
  return null;
}

export function validateStudentCode(raw: string): ValidationOutcome {
  if (typeof raw !== 'string') {
    return { ok: false, message: 'الكود الجامعي غير صالح.' };
  }
  if (!raw) {
    return { ok: false, message: 'يرجى إدخال الكود الجامعي المكون من 9 أرقام إنجليزية.' };
  }
  const disallowed = detectDisallowedCodeReason(raw);
  if (disallowed) {
    return { ok: false, message: disallowed };
  }
  if (!STUDENT_CODE_RE.test(raw)) {
    return { ok: false, message: 'الكود الجامعي يجب أن يتكون من 9 أرقام إنجليزية بالضبط (لا أقل ولا أكثر).' };
  }
  return { ok: true, value: raw };
}

export function detectDisallowedPasswordReason(raw: string): string | null {
  if (!raw) return null;
  if (WHITESPACE_RE.test(raw)) {
    return 'لا يُسمح بوجود مسافات داخل كلمة السر.';
  }
  if (ARABIC_CHARS_RE.test(raw)) {
    return 'كلمة السر يجب أن تكون باللغة الإنجليزية فقط (حروف وأرقام ورموز إنجليزية دون حروف أو أرقام عربية).';
  }
  if (NON_ENGLISH_PRINTABLE_RE.test(raw)) {
    return 'استخدم حروفاً وأرقاماً ورموزاً إنجليزية قياسية فقط.';
  }
  return null;
}

export function validateStudentPassword(raw: string): ValidationOutcome {
  if (typeof raw !== 'string') {
    return { ok: false, message: 'كلمة السر غير صالحة.' };
  }
  if (!raw) {
    return { ok: false, message: 'يرجى إدخال كلمة سر من 8 خانات إنجليزية.' };
  }
  const disallowed = detectDisallowedPasswordReason(raw);
  if (disallowed) {
    return { ok: false, message: disallowed };
  }
  if (raw.length !== STUDENT_PASSWORD_LENGTH) {
    return { ok: false, message: 'كلمة السر يجب أن تتكون من 8 خانات بالضبط (لا أقل ولا أكثر).' };
  }
  return { ok: true, value: raw };
}

export type PasswordStrengthLevel = 'weak' | 'medium' | 'strong';
export type PasswordStrengthTone = 'red' | 'yellow' | 'green';

export type PasswordStrength = {
  level: PasswordStrengthLevel;
  tone: PasswordStrengthTone;
  label: string;
  hint: string;
  charCount: number;
  validForSubmit: boolean;
};

const TRIVIAL_SEQUENCES = [
  '0123456789',
  '9876543210',
  'abcdefghijklmnopqrstuvwxyz',
  'zyxwvutsrqponmlkjihgfedcba',
  'qwertyuiopasdfghjklzxcvbnm',
];

function isPrimitivePattern(pwd: string): boolean {
  const unique = new Set(pwd).size;
  if (unique <= 2) return true;
  if (/(.)\1{3,}/.test(pwd)) return true;

  const lower = pwd.toLowerCase();
  for (let i = 0; i <= lower.length - 5; i += 1) {
    const slice = lower.slice(i, i + 5);
    if (TRIVIAL_SEQUENCES.some((seq) => seq.includes(slice))) {
      return true;
    }
  }

  // تكرار نصف الكلمة مثل abcdabcd أو 12341234
  if (lower.slice(0, 4) === lower.slice(4, 8)) return true;
  return false;
}

export function evaluatePasswordStrength(raw: string): PasswordStrength {
  const charCount = raw.length;
  const disallowed = detectDisallowedPasswordReason(raw);

  if (disallowed) {
    return {
      level: 'weak',
      tone: 'red',
      label: 'ضعيفة',
      hint: disallowed,
      charCount,
      validForSubmit: false,
    };
  }

  if (charCount === 0) {
    return {
      level: 'weak',
      tone: 'red',
      label: 'ضعيفة',
      hint: 'أدخل 8 خانات إنجليزية (أحرف، أرقام، أو رموز).',
      charCount: 0,
      validForSubmit: false,
    };
  }

  if (charCount !== STUDENT_PASSWORD_LENGTH) {
    return {
      level: 'weak',
      tone: 'red',
      label: 'ضعيفة',
      hint:
        charCount < STUDENT_PASSWORD_LENGTH
          ? `متبقي ${STUDENT_PASSWORD_LENGTH - charCount} خانات للوصول إلى 8 خانات.`
          : 'تجاوزت الحد المطلوب (8 خانات بالضبط).',
      charCount,
      validForSubmit: false,
    };
  }

  if (isPrimitivePattern(raw)) {
    return {
      level: 'weak',
      tone: 'red',
      label: 'ضعيفة',
      hint: 'نمط مكرر أو متسلسل واضح؛ يُفضّل مزج أحرف وأرقام أكثر تنوعاً.',
      charCount,
      validForSubmit: true,
    };
  }

  let classes = 0;
  if (/[a-z]/.test(raw)) classes += 1;
  if (/[A-Z]/.test(raw)) classes += 1;
  if (/[0-9]/.test(raw)) classes += 1;
  if (/[^a-zA-Z0-9]/.test(raw)) classes += 1;
  const unique = new Set(raw).size;

  if (classes >= 3 && unique >= 5) {
    return {
      level: 'strong',
      tone: 'green',
      label: 'قوية',
      hint: 'كلمة سر قوية ومتنوعة وتستوفي الـ 8 خانات.',
      charCount,
      validForSubmit: true,
    };
  }

  return {
    level: 'medium',
    tone: 'yellow',
    label: 'متوسطة',
    hint: 'مقبولة؛ إضافة حرف كبير أو رمز إنجليزي يجعلها أقوى.',
    charCount,
    validForSubmit: true,
  };
}
