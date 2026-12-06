'use client';

import type { SlotRow, StudentAccessRole } from '@/lib/database.types';
import { KIND_LABEL, dayLabel, formatPeriodLabel, periodRange } from '@/lib/schedule';
import type { Catalog } from '@/lib/services';

export type AdminStudentItem = {
  id: string;
  full_name: string;
  university_code: string;
  group_id: number;
  section_id: number;
  created_at: string;
  is_active: boolean;
  access_role: StudentAccessRole;
  enrollments_count: number;
  has_password?: boolean;
  password_updated_at?: string | null;
  session_version?: number;
};

export type AdminDeviceItem = {
  rateKey: string;
  shortId: string;
  hwKey: string | null;
  linkedKeys: string[];
  usedCount: number;
  maxAccounts: number;
  isBlocked: boolean;
  accounts: Array<{ universityCode: string; fullName: string; registeredAt: string }>;
  updatedAt: string;
  lastResetAt: string | null;
};

export type AdminAuditItem = {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string;
  before_data: unknown;
  after_data: unknown;
  actor_label: string;
  client_hash: string | null;
  created_at: string;
};

export type MigrationSupportState = {
  loginAttemptsTable: boolean;
  auditLogsTable: boolean;
  groupActivationColumn: boolean;
  sectionActivationColumn: boolean;
  studentAccessColumns: boolean;
  studentCredentialsTable?: boolean;
  sultexUserQuotasTable?: boolean;
};

export type AdminDiffRow = {
  label: string;
  before: string;
  after: string;
};

export type AdminApiResult<T = unknown> =
  | { ok: true; data: T; extra?: Record<string, unknown> }
  | { ok: false; message: string; code?: string; status: number };

export async function adminFetch<T = unknown>(
  url: string,
  init: RequestInit = {},
  onUnauthorized?: () => void,
): Promise<AdminApiResult<T>> {
  try {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const res = await fetch(url, {
      ...init,
      headers,
      cache: 'no-store',
      credentials: 'same-origin',
    });

    const raw = await res.text();
    let body: Record<string, unknown> | null = null;
    if (raw) {
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        body = null;
      }
    }

    if (res.status === 401) {
      onUnauthorized?.();
      return {
        ok: false,
        status: 401,
        message: typeof body?.message === 'string' ? body.message : 'انتهت جلسة الإدارة. أعد تسجيل الدخول.',
      };
    }

    if (!res.ok || body?.ok === false) {
      return {
        ok: false,
        status: res.status,
        code: typeof body?.code === 'string' ? body.code : undefined,
        message: typeof body?.message === 'string' ? body.message : 'تعذّر تنفيذ الطلب حالياً.',
      };
    }

    const data = (body && 'data' in body ? body.data : body) as T;
    return { ok: true, data, extra: body ?? undefined };
  } catch {
    return { ok: false, status: 0, message: 'تعذّر الاتصال بالخادم.' };
  }
}

export function formatSlotShort(slot: SlotRow, catalog: Catalog): string {
  const subject = catalog.subjects.find((s) => s.id === slot.subject_id)?.name ?? `مادة #${slot.subject_id}`;
  const group = catalog.groups.find((g) => g.id === slot.group_id)?.name ?? `#${slot.group_id}`;
  const section =
    slot.kind === 'section' && slot.section_id
      ? catalog.sections.find((s) => s.id === slot.section_id)?.number
      : null;
  const secLabel = section ? ` · س ${section}` : '';
  return `${subject} (${KIND_LABEL[slot.kind]} · م ${group}${secLabel})`;
}

export function formatSlotTiming(slot: Pick<SlotRow, 'day' | 'period' | 'room'>): string {
  return `${dayLabel(slot.day)} · ${formatPeriodLabel(slot.period)} (${periodRange(slot.period)}) · ${slot.room}`;
}

export function formatArabicTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export const ACCESS_ROLE_LABEL: Record<StudentAccessRole, string> = {
  student: 'طالب عادي',
  delegate: 'ممثل دفعة',
  restricted: 'مقيّد عن التسجيل',
};
