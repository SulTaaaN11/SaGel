import type { SlotKind, StaffRole, StudentAccessRole } from '@/lib/database.types';
import { validateStudentName } from '@/lib/student-validation';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SlotCreateInput = {
  subject_id: number;
  kind: SlotKind;
  group_id: number;
  section_id: number | null;
  staff_id: number;
  room: string;
  day: number;
  period: number;
  capacity: number;
  is_open: boolean;
};

export type SlotPatchInput = Partial<Pick<SlotCreateInput, 'staff_id' | 'room' | 'day' | 'period' | 'capacity' | 'is_open'>>;

export type SlotSwapInput = { slot_a: string; slot_b: string };

export type SubjectInput = { name: string };
export type StaffInput = { full_name: string; role: StaffRole };
export type StaffPatchInput = Partial<StaffInput>;

export type GroupCreateInput = { name: string; sort_order: number; is_active?: boolean };
export type GroupPatchInput = Partial<GroupCreateInput>;

export type SectionCreateInput = { group_id: number; number: number; is_active?: boolean };
export type SectionPatchInput = { number?: number; is_active?: boolean };

export type BulkLimitInput = { slot_ids: string[]; capacity: number };

export type StudentAdminPatchInput = {
  full_name?: string;
  group_id?: number;
  section_id?: number;
  is_active?: boolean;
  access_role?: StudentAccessRole;
};

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function int(v: unknown, min: number, max: number): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null;
}

function text(v: unknown, min: number, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length >= min && t.length <= max ? t : null;
}

export function parseCreate(body: unknown): Parsed<SlotCreateInput> {
  if (!isRecord(body)) return { ok: false, message: 'طلب غير صالح.' };

  const subject_id = int(body.subject_id, 1, 32767);
  const group_id = int(body.group_id, 1, 32767);
  const staff_id = int(body.staff_id, 1, 2147483647);
  const day = int(body.day, 0, 5);
  const period = int(body.period, 1, 8);
  const room = text(body.room, 1, 60);
  const kind: SlotKind | null = body.kind === 'lecture' || body.kind === 'section' ? body.kind : null;
  const capacity = body.capacity === undefined ? 250 : int(body.capacity, 1, 5000);
  const is_open = body.is_open === undefined ? true : typeof body.is_open === 'boolean' ? body.is_open : null;

  if (subject_id === null) return { ok: false, message: 'اختر المادة.' };
  if (kind === null) return { ok: false, message: 'اختر نوع الميعاد (محاضرة أو سكشن).' };
  if (group_id === null) return { ok: false, message: 'اختر المجموعة.' };
  if (staff_id === null) return { ok: false, message: 'اختر الدكتور أو المعيد.' };
  if (room === null) return { ok: false, message: 'اكتب اسم القاعة أو المدرج (حتى 60 حرفاً).' };
  if (day === null) return { ok: false, message: 'اختر اليوم.' };
  if (period === null) return { ok: false, message: 'اختر الحصة (1 إلى 8).' };
  if (capacity === null) return { ok: false, message: 'السعة يجب أن تكون رقماً من 1 إلى 5000.' };
  if (is_open === null) return { ok: false, message: 'قيمة الحالة غير صالحة.' };

  let section_id: number | null = null;
  if (kind === 'section') {
    section_id = int(body.section_id, 1, 2147483647);
    if (section_id === null) return { ok: false, message: 'اختر السكشن.' };
  }

  return { ok: true, value: { subject_id, kind, group_id, section_id, staff_id, room, day, period, capacity, is_open } };
}

export function parsePatch(body: unknown): Parsed<SlotPatchInput> {
  if (!isRecord(body)) return { ok: false, message: 'طلب غير صالح.' };
  const out: SlotPatchInput = {};

  if (body.staff_id !== undefined) {
    const v = int(body.staff_id, 1, 2147483647);
    if (v === null) return { ok: false, message: 'الدكتور أو المعيد غير صالح.' };
    out.staff_id = v;
  }
  if (body.room !== undefined) {
    const v = text(body.room, 1, 60);
    if (v === null) return { ok: false, message: 'اكتب اسم القاعة أو المدرج (حتى 60 حرفاً).' };
    out.room = v;
  }
  if (body.day !== undefined) {
    const v = int(body.day, 0, 5);
    if (v === null) return { ok: false, message: 'اليوم غير صالح.' };
    out.day = v;
  }
  if (body.period !== undefined) {
    const v = int(body.period, 1, 8);
    if (v === null) return { ok: false, message: 'الحصة غير صالحة (1 إلى 8).' };
    out.period = v;
  }
  if (body.capacity !== undefined) {
    const v = int(body.capacity, 1, 5000);
    if (v === null) return { ok: false, message: 'السعة يجب أن تكون رقماً من 1 إلى 5000.' };
    out.capacity = v;
  }
  if (body.is_open !== undefined) {
    if (typeof body.is_open !== 'boolean') return { ok: false, message: 'قيمة الحالة غير صالحة.' };
    out.is_open = body.is_open;
  }

  if (Object.keys(out).length === 0) return { ok: false, message: 'لا توجد تغييرات للحفظ.' };
  return { ok: true, value: out };
}

export function parseSwapSlots(body: unknown): Parsed<SlotSwapInput> {
  if (!isRecord(body)) return { ok: false, message: 'طلب غير صالح.' };
  const slot_a = typeof body.slot_a === 'string' && UUID_RE.test(body.slot_a) ? body.slot_a : null;
  const slot_b = typeof body.slot_b === 'string' && UUID_RE.test(body.slot_b) ? body.slot_b : null;
  if (!slot_a || !slot_b) return { ok: false, message: 'يرجى تحديد ميعادين صالحين للتبديل.' };
  if (slot_a === slot_b) return { ok: false, message: 'اختر ميعادين مختلفين لإجراء التبديل.' };
  return { ok: true, value: { slot_a, slot_b } };
}

export function parseSubjectInput(body: unknown): Parsed<SubjectInput> {
  if (!isRecord(body)) return { ok: false, message: 'طلب غير صالح.' };
  const name = text(body.name, 2, 100);
  if (name === null) return { ok: false, message: 'اسم المادة يجب أن يكون بين 2 و100 حرف.' };
  return { ok: true, value: { name } };
}

export function parseStaffCreate(body: unknown): Parsed<StaffInput> {
  if (!isRecord(body)) return { ok: false, message: 'طلب غير صالح.' };
  const full_name = text(body.full_name, 3, 100);
  const role: StaffRole | null = body.role === 'doctor' || body.role === 'assistant' ? body.role : null;
  if (full_name === null) return { ok: false, message: 'الاسم يجب أن يكون بين 3 و100 حرف.' };
  if (role === null) return { ok: false, message: 'اختر الصفة الوظيفية (دكتور أو معيد).' };
  return { ok: true, value: { full_name, role } };
}

export function parseStaffPatch(body: unknown): Parsed<StaffPatchInput> {
  if (!isRecord(body)) return { ok: false, message: 'طلب غير صالح.' };
  const out: StaffPatchInput = {};
  if (body.full_name !== undefined) {
    const v = text(body.full_name, 3, 100);
    if (v === null) return { ok: false, message: 'الاسم يجب أن يكون بين 3 و100 حرف.' };
    out.full_name = v;
  }
  if (body.role !== undefined) {
    if (body.role !== 'doctor' && body.role !== 'assistant') {
      return { ok: false, message: 'الصفة الوظيفية غير صالحة.' };
    }
    out.role = body.role;
  }
  if (Object.keys(out).length === 0) return { ok: false, message: 'لا توجد تغييرات للحفظ.' };
  return { ok: true, value: out };
}

export function parseGroupCreate(body: unknown): Parsed<GroupCreateInput> {
  if (!isRecord(body)) return { ok: false, message: 'طلب غير صالح.' };
  const name = text(body.name, 1, 30);
  const sort_order = body.sort_order === undefined ? 0 : int(body.sort_order, 0, 32767);
  if (name === null) return { ok: false, message: 'اسم المجموعة يجب أن يكون بين 1 و30 حرفاً.' };
  if (sort_order === null) return { ok: false, message: 'ترتيب العرض غير صالح.' };
  const out: GroupCreateInput = { name, sort_order };
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') return { ok: false, message: 'قيمة التفعيل غير صالحة.' };
    out.is_active = body.is_active;
  }
  return { ok: true, value: out };
}

export function parseGroupPatch(body: unknown): Parsed<GroupPatchInput> {
  if (!isRecord(body)) return { ok: false, message: 'طلب غير صالح.' };
  const out: GroupPatchInput = {};
  if (body.name !== undefined) {
    const v = text(body.name, 1, 30);
    if (v === null) return { ok: false, message: 'اسم المجموعة غير صالح.' };
    out.name = v;
  }
  if (body.sort_order !== undefined) {
    const v = int(body.sort_order, 0, 32767);
    if (v === null) return { ok: false, message: 'ترتيب العرض غير صالح.' };
    out.sort_order = v;
  }
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') return { ok: false, message: 'قيمة التفعيل غير صالحة.' };
    out.is_active = body.is_active;
  }
  if (Object.keys(out).length === 0) return { ok: false, message: 'لا توجد تغييرات للحفظ.' };
  return { ok: true, value: out };
}

export function parseSectionCreate(body: unknown): Parsed<SectionCreateInput> {
  if (!isRecord(body)) return { ok: false, message: 'طلب غير صالح.' };
  const group_id = int(body.group_id, 1, 32767);
  const number = int(body.number, 1, 32767);
  if (group_id === null) return { ok: false, message: 'اختر المجموعة.' };
  if (number === null) return { ok: false, message: 'رقم السكشن يجب أن يكون أكبر من صفر.' };
  const out: SectionCreateInput = { group_id, number };
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') return { ok: false, message: 'قيمة التفعيل غير صالحة.' };
    out.is_active = body.is_active;
  }
  return { ok: true, value: out };
}

export function parseSectionPatch(body: unknown): Parsed<SectionPatchInput> {
  if (!isRecord(body)) return { ok: false, message: 'طلب غير صالح.' };
  const out: SectionPatchInput = {};
  if (body.number !== undefined) {
    const v = int(body.number, 1, 32767);
    if (v === null) return { ok: false, message: 'رقم السكشن يجب أن يكون أكبر من صفر.' };
    out.number = v;
  }
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') return { ok: false, message: 'قيمة التفعيل غير صالحة.' };
    out.is_active = body.is_active;
  }
  if (Object.keys(out).length === 0) return { ok: false, message: 'لا توجد تغييرات للحفظ.' };
  return { ok: true, value: out };
}

export function parseBulkLimit(body: unknown): Parsed<BulkLimitInput> {
  if (!isRecord(body)) return { ok: false, message: 'طلب غير صالح.' };
  const capacity = int(body.capacity, 1, 5000);
  if (capacity === null) return { ok: false, message: 'السعة الجديدة يجب أن تكون بين 1 و5000.' };
  if (!Array.isArray(body.slot_ids) || body.slot_ids.length === 0 || body.slot_ids.length > 200) {
    return { ok: false, message: 'اختر ما بين 1 و200 ميعاد لتحديث السعة.' };
  }
  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const item of body.slot_ids) {
    if (typeof item !== 'string' || !UUID_RE.test(item)) {
      return { ok: false, message: 'توجد معرّفات مواعيد غير صالحة.' };
    }
    if (!seen.has(item)) {
      seen.add(item);
      uniqueIds.push(item);
    }
  }
  return { ok: true, value: { slot_ids: uniqueIds, capacity } };
}

export function parseStudentAdminPatch(body: unknown): Parsed<StudentAdminPatchInput> {
  if (!isRecord(body)) return { ok: false, message: 'طلب غير صالح.' };
  const out: StudentAdminPatchInput = {};
  if (body.full_name !== undefined) {
    if (typeof body.full_name !== 'string') {
      return { ok: false, message: 'صيغة اسم الطالب غير صالحة.' };
    }
    const nameCheck = validateStudentName(body.full_name);
    if (!nameCheck.ok) return { ok: false, message: nameCheck.message };
    out.full_name = nameCheck.value;
  }
  if (body.group_id !== undefined) {
    const v = int(body.group_id, 1, 32767);
    if (v === null) return { ok: false, message: 'المجموعة غير صالحة.' };
    out.group_id = v;
  }
  if (body.section_id !== undefined) {
    const v = int(body.section_id, 1, 2147483647);
    if (v === null) return { ok: false, message: 'السكشن غير صالح.' };
    out.section_id = v;
  }
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') return { ok: false, message: 'قيمة حالة الطالب غير صالحة.' };
    out.is_active = body.is_active;
  }
  if (body.access_role !== undefined) {
    if (body.access_role !== 'student' && body.access_role !== 'delegate' && body.access_role !== 'restricted') {
      return { ok: false, message: 'مستوى الصلاحية غير صالح.' };
    }
    out.access_role = body.access_role;
  }
  if (Object.keys(out).length === 0) return { ok: false, message: 'لا توجد تغييرات للحفظ.' };
  return { ok: true, value: out };
}
