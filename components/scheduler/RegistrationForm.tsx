'use client';

import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { IconAcademicMark } from '@/components/Icons';
import { useToast } from '@/components/ToastProvider';
import { Field } from '@/components/ui';
import { normalizeCodeDigits, validateUniversityCode } from '@/lib/constants';
import type { StudentRow } from '@/lib/database.types';
import { registerStudent } from '@/lib/services';
import type { Catalog, DB } from '@/lib/services';

type Props = {
  db: DB;
  catalog: Catalog;
  initial: StudentRow | null;
  onDone: () => void | Promise<void>;
  onCancel?: () => void;
};

export default function RegistrationForm({ db, catalog, initial, onDone, onCancel }: Props) {
  const { push } = useToast();
  const [fullName, setFullName] = useState(initial?.full_name ?? '');
  const [code, setCode] = useState(initial?.university_code ?? '');
  const [groupId, setGroupId] = useState<string>(initial ? String(initial.group_id) : '');
  const [sectionId, setSectionId] = useState<string>(initial ? String(initial.section_id) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sections = useMemo(
    () => catalog.sections.filter((s) => String(s.group_id) === groupId),
    [catalog.sections, groupId],
  );

  const trimmedName = fullName.trim();
  const normalizedCode = normalizeCodeDigits(code);
  const codeCheck = validateUniversityCode(code);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (!codeCheck.ok) {
      setError(codeCheck.message);
      return;
    }
    if (trimmedName.length < 3) {
      setError('يرجى إدخال الاسم بالكامل (3 أحرف على الأقل).');
      return;
    }
    if (groupId === '' || sectionId === '') {
      setError('يرجى اختيار المجموعة والسكشن.');
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const result = await registerStudent(db, {
        fullName: trimmedName,
        universityCode: codeCheck.value,
        groupId: Number(groupId),
        sectionId: Number(sectionId),
      });

      if (result.ok) {
        push({ tone: 'success', title: 'تم حفظ بيانات الطالب' });
        await onDone();
      } else {
        setError(result.message);
        push({ tone: 'error', title: 'تعذّر حفظ البيانات', text: result.message });
      }
    } finally {
      setBusy(false);
    }
  }

  const noGroups = catalog.groups.length === 0;

  return (
    <section className="panel mx-auto max-w-2xl" aria-labelledby="reg-title">
      <div className="mb-5 flex items-start gap-3 border-b pb-4" style={{ borderColor: 'var(--line)' }}>
        <span className="brand-mark" aria-hidden="true">
          <IconAcademicMark />
        </span>
        <div>
          <h2 id="reg-title" className="panel-title !mb-1">
            {initial ? 'تحديث بيانات الطالب' : 'تسجيل دخول الطالب'}
          </h2>
          <p className="muted text-sm">
            أدخل بياناتك الأكاديمية لترتيب المواعيد المتاحة وفق مجموعتك وسكشنك دون تعارض.
          </p>
        </div>
      </div>

      {noGroups ? (
        <p className="problem" role="alert">
          لا توجد مجموعات مضافة في قاعدة البيانات حالياً. يرجى إعداد البيانات المرجعية في Supabase أولاً.
        </p>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="الكود الجامعي"
              hint={`9 أرقام بالضبط (مثال: 202600001)${normalizedCode.length > 0 ? ` — المُدخل: ${normalizedCode.length}/9` : ''}`}
            >
              <input
                className="input tabular-nums"
                dir="ltr"
                inputMode="numeric"
                pattern="\d{9}"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  setError(null);
                }}
                autoComplete="off"
                placeholder="202600001"
                minLength={9}
                maxLength={20}
                required
              />
            </Field>

            <Field label="الاسم بالكامل" hint="كما هو مسجل في الكشوف الرسمية.">
              <input
                className="input"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                autoComplete="name"
                placeholder="الاسم الثلاثي أو الرباعي"
                maxLength={120}
                required
              />
            </Field>

            <Field label="المجموعة">
              <select
                className="input"
                value={groupId}
                onChange={(e) => {
                  setGroupId(e.target.value);
                  setSectionId('');
                }}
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
              hint={
                !groupId
                  ? 'اختر المجموعة أولاً لعرض السكاشن.'
                  : sections.length === 0
                    ? 'لا توجد سكاشن مضافة لهذه المجموعة.'
                    : undefined
              }
            >
              <select
                className="input tabular-nums"
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                disabled={!groupId || sections.length === 0}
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
            {onCancel ? (
              <button type="button" className="btn btn-ghost flex-1 sm:flex-none" onClick={onCancel} disabled={busy}>
                إلغاء
              </button>
            ) : null}
            <button type="submit" className="btn flex-1" disabled={busy}>
              {busy ? 'جارٍ الحفظ…' : initial ? 'حفظ التعديلات' : 'دخول ومتابعة التسكين'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
