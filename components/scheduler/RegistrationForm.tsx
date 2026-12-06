'use client';

import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { IconAcademicMark } from '@/components/Icons';
import { useToast } from '@/components/ToastProvider';
import { Field } from '@/components/ui';
import type { StudentRow } from '@/lib/database.types';
import type { Catalog } from '@/lib/services';
import { detectDisallowedNameReason, RESTRICTED_STUDENT_MESSAGE, validateStudentName } from '@/lib/student-validation';

type Props = {
  catalog: Catalog;
  initial: StudentRow;
  onDone: (updated: StudentRow) => void | Promise<void>;
  onRevoked: (reason?: 'restricted' | 'inactive' | 'revoked') => void;
  onCancel: () => void;
};

/** تعديل الاسم أو المجموعة أو السكشن للطالب المسجّل مع تثبيت الكود الجامعي الأساسي. */
export default function RegistrationForm({ catalog, initial, onDone, onRevoked, onCancel }: Props) {
  const { push } = useToast();
  const [fullName, setFullName] = useState(initial.full_name);
  const [nameWarning, setNameWarning] = useState<string | null>(null);
  const [groupId, setGroupId] = useState<string>(String(initial.group_id));
  const [sectionId, setSectionId] = useState<string>(String(initial.section_id));
  const [busy, setBusy] = useState(false);
  const [restrictedError, setRestrictedError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sections = useMemo(
    () => catalog.sections.filter((s) => String(s.group_id) === groupId),
    [catalog.sections, groupId],
  );

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;

    const nameCheck = validateStudentName(fullName);
    if (!nameCheck.ok) {
      setError(nameCheck.message);
      push({ tone: 'error', title: 'تحقق من الاسم', text: nameCheck.message });
      return;
    }
    const trimmedName = nameCheck.value;
    if (!groupId || !sectionId) {
      setError('يرجى اختيار المجموعة والسكشن.');
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const res = await fetch('/api/student/profile', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: trimmedName,
          groupId: Number(groupId),
          sectionId: Number(sectionId),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        message?: string;
        profile?: StudentRow;
      };

      if (res.status === 403 || data.code === 'ACCOUNT_RESTRICTED' || data.code === 'ACCOUNT_INACTIVE') {
        const isRestricted = data.code === 'ACCOUNT_RESTRICTED';
        const msg = data.message ?? (isRestricted ? RESTRICTED_STUDENT_MESSAGE : 'الحساب موقوف حالياً.');
        if (isRestricted) {
          setRestrictedError(msg);
          window.dispatchEvent(new CustomEvent('sagel:restriction', { detail: { restricted: true, message: msg } }));
        }
        setError(msg);
        push({ tone: 'error', title: isRestricted ? 'الحساب مقيّد عن التسجيل' : 'الحساب موقوف', text: msg });
        onRevoked(isRestricted ? 'restricted' : 'inactive');
        return;
      }

      if (res.status === 401 || data.code === 'SESSION_REVOKED') {
        push({ tone: 'warn', title: 'انتهت الجلسة', text: 'يرجى تسجيل الدخول مجدداً.' });
        onRevoked('revoked');
        return;
      }

      if (!res.ok || !data.ok || !data.profile) {
        setError(data.message ?? 'تعذّر حفظ البيانات.');
        push({ tone: 'error', title: 'تعذّر حفظ البيانات', text: data.message });
        return;
      }

      push({ tone: 'success', title: 'تم تحديث بيانات الطالب' });
      await onDone(data.profile);
    } catch {
      setError('تعذّر الاتصال بالخادم.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mx-auto max-w-2xl" aria-labelledby="reg-title">
      <div className="mb-5 flex items-start gap-3 border-b pb-4" style={{ borderColor: 'var(--line)' }}>
        <span className="brand-mark" aria-hidden="true">
          <IconAcademicMark />
        </span>
        <div>
          <h2 id="reg-title" className="panel-title !mb-1">
            تحديث بيانات الطالب
          </h2>
          <p className="muted text-sm">
            يمكنك تعديل الاسم أو المجموعة أو السكشن مع بقاء كودك الجامعي وكلمة السر كما هما.
          </p>
        </div>
      </div>

      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="الكود الجامعي" hint="معرّف الحساب الثابت.">
            <input className="input tabular-nums opacity-75" dir="ltr" value={initial.university_code} disabled readOnly />
          </Field>

          <div>
            <Field label="الاسم بالكامل">
              <input
                className="input"
                dir="auto"
                value={fullName}
                onChange={(e) => {
                  const next = e.target.value;
                  setError(null);
                  setFullName(next);
                  setNameWarning(detectDisallowedNameReason(next));
                }}
                autoComplete="off"
                placeholder=""
                maxLength={120}
                disabled={busy || restrictedError !== null}
                required
              />
            </Field>
            {nameWarning ? (
              <p className="mt-1 text-xs font-medium" style={{ color: 'var(--warn)' }} role="status">
                {nameWarning}
              </p>
            ) : null}
          </div>

          <Field label="المجموعة">
            <select
              className="input"
              value={groupId}
              onChange={(e) => {
                setGroupId(e.target.value);
                setSectionId('');
              }}
              disabled={busy || restrictedError !== null}
              required
            >
              <option value="">اختر المجموعة</option>
              {catalog.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  مجموعة {g.name}
                </option>
              ))}
            </select>
          </Field>

          <Field
            label="السكشن"
            hint={!groupId ? 'اختر المجموعة أولاً.' : sections.length === 0 ? 'لا توجد سكاشن.' : undefined}
          >
            <select
              className="input tabular-nums"
              value={sectionId}
              onChange={(e) => setSectionId(e.target.value)}
              disabled={!groupId || sections.length === 0 || busy || restrictedError !== null}
              required
            >
              <option value="">اختر السكشن</option>
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  سكشن {s.number}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <p role="alert" aria-live="polite" className="min-h-5 text-sm" style={{ color: 'var(--full)' }}>
          {error}
        </p>

        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn btn-ghost flex-1 sm:flex-none" onClick={onCancel} disabled={busy}>
            إلغاء
          </button>
          <button type="submit" className="btn flex-1" disabled={busy || restrictedError !== null}>
            {busy ? 'جارٍ الحفظ…' : 'حفظ التعديلات'}
          </button>
        </div>
      </form>
    </section>
  );
}
