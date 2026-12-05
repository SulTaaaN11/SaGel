'use client';

import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { IconSearch, IconShield } from '@/components/Icons';
import { EmptyState, Field, Modal } from '@/components/ui';
import type { StudentAccessRole } from '@/lib/database.types';
import { matchesMultiFieldQuery } from '@/lib/search';
import type { Catalog } from '@/lib/services';
import type { PreviewConfirmState } from './PreviewConfirmModal';
import { ACCESS_ROLE_LABEL, adminFetch, formatArabicTimestamp } from './api-client';
import type { AdminDiffRow, AdminStudentItem, MigrationSupportState } from './api-client';

type Props = {
  catalog: Catalog;
  students: AdminStudentItem[];
  support: MigrationSupportState | null;
  busy: boolean;
  setBusy: (v: boolean) => void;
  onRequestPreview: (preview: PreviewConfirmState) => void;
  onRefresh: () => Promise<void>;
  onUnauthorized: () => void;
  notify: (tone: 'success' | 'error' | 'info' | 'warn', title: string, text?: string) => void;
};

export default function AdminUsersTab({
  catalog,
  students,
  support,
  busy,
  setBusy,
  onRequestPreview,
  onRefresh,
  onUnauthorized,
  notify,
}: Props) {
  const [studentQuery, setStudentQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | StudentAccessRole>('all');
  const [editing, setEditing] = useState<AdminStudentItem | null>(null);
  const [fullName, setFullName] = useState('');
  const [groupId, setGroupId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [accessRole, setAccessRole] = useState<StudentAccessRole>('student');
  const [isActive, setIsActive] = useState(true);

  const groupMap = useMemo(() => new Map(catalog.groups.map((g) => [g.id, g.name])), [catalog.groups]);
  const sectionMap = useMemo(() => new Map(catalog.sections.map((s) => [s.id, s.number])), [catalog.sections]);

  const sectionsForFormGroup = useMemo(
    () => catalog.sections.filter((s) => String(s.group_id) === groupId),
    [catalog.sections, groupId],
  );

  const filteredStudents = useMemo(() => {
    return students.filter((st) => {
      if (roleFilter !== 'all' && st.access_role !== roleFilter) return false;
      const gName = groupMap.get(st.group_id) ?? '';
      return matchesMultiFieldQuery(studentQuery, [st.full_name, st.university_code, `مجموعة ${gName}`]);
    });
  }, [students, roleFilter, studentQuery, groupMap]);

  function openEdit(st: AdminStudentItem) {
    setEditing(st);
    setFullName(st.full_name);
    setGroupId(String(st.group_id));
    setSectionId(String(st.section_id));
    setAccessRole(st.access_role);
    setIsActive(st.is_active);
  }

  function submitEdit(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const trimmedName = fullName.trim();
    const gId = Number(groupId);
    const sId = Number(sectionId);
    if (trimmedName.length < 3) return notify('warn', 'اسم الطالب يجب أن لا يقل عن 3 أحرف');
    if (!Number.isInteger(gId) || !Number.isInteger(sId) || sId < 1) return notify('warn', 'اختر المجموعة والسكشن');

    const payload: Record<string, unknown> = {};
    const diffs: AdminDiffRow[] = [];

    if (trimmedName !== editing.full_name) {
      payload.full_name = trimmedName;
      diffs.push({ label: 'الاسم الكامل', before: editing.full_name, after: trimmedName });
    }
    if (gId !== editing.group_id) {
      payload.group_id = gId;
      diffs.push({
        label: 'المجموعة',
        before: `مجموعة ${groupMap.get(editing.group_id) ?? editing.group_id}`,
        after: `مجموعة ${groupMap.get(gId) ?? gId}`,
      });
    }
    if (sId !== editing.section_id) {
      payload.section_id = sId;
      diffs.push({
        label: 'السكشن',
        before: `سكشن ${sectionMap.get(editing.section_id) ?? editing.section_id}`,
        after: `سكشن ${sectionMap.get(sId) ?? sId}`,
      });
    }
    if (accessRole !== editing.access_role) {
      payload.access_role = accessRole;
      diffs.push({
        label: 'مستوى الصلاحية',
        before: ACCESS_ROLE_LABEL[editing.access_role],
        after: ACCESS_ROLE_LABEL[accessRole],
      });
    }
    if (isActive !== editing.is_active) {
      payload.is_active = isActive;
      diffs.push({
        label: 'حالة الحساب',
        before: editing.is_active ? 'نشط' : 'موقوف',
        after: isActive ? 'نشط' : 'موقوف',
      });
    }

    if (diffs.length === 0) {
      setEditing(null);
      return;
    }

    const warnings: string[] = [];
    if ((payload.is_active !== undefined || payload.access_role !== undefined) && support && !support.studentAccessColumns) {
      warnings.push('تغيير حالة الحساب أو الصلاحية يتطلب مراجعة وتشغيل migration-002-admin-security.sql أولاً.');
    }

    onRequestPreview({
      title: 'معاينة تعديل بيانات وصلاحيات الطالب',
      subtitle: `${editing.full_name} (${editing.university_code})`,
      warnings,
      diffs,
      confirmLabel: 'اعتماد التعديل',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          `/api/admin/users/${editing.id}`,
          { method: 'PATCH', body: JSON.stringify(payload) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) return notify('error', 'تعذّر تحديث بيانات الطالب', res.message);
        setEditing(null);
        notify('success', 'تم تحديث بيانات الطالب بنجاح');
        await onRefresh();
      },
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3 rounded-xl border border-sky-500/30 bg-sky-950/20 p-3 text-xs text-slate-300">
        <span className="glass-badge-icon shrink-0">
          <IconShield />
        </span>
        <div>
          <p className="font-semibold text-slate-100">نطاق إدارة المستخدمين والصلاحيات</p>
          <p className="mt-0.5 text-slate-400">
            هذه اللوحة مخصّصة لمراجعة الطلاب المسجلين، تعديل المجموعة/السكشن أو الصلاحيات دون أي عرض أو تعديل لحساب وكلمة مرور الأدمن المحمية على الخادم.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="search-input-box min-w-[240px] flex-1">
          <span className="search-icon">
            <IconSearch />
          </span>
          <input
            type="search"
            className="input search-field text-sm"
            placeholder="ابحث بالاسم أو الكود الجامعي..."
            value={studentQuery}
            onChange={(e) => setStudentQuery(e.target.value)}
            aria-label="بحث في الطلاب"
          />
        </div>

        <select
          className="input w-44 text-sm"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value as 'all' | StudentAccessRole)}
          aria-label="تصفية حسب الصلاحية"
        >
          <option value="all">كل الصلاحيات ({students.length})</option>
          <option value="student">طالب عادي</option>
          <option value="delegate">ممثل دفعة</option>
          <option value="restricted">مقيّد</option>
        </select>
      </div>

      {filteredStudents.length === 0 ? (
        <EmptyState title="لا يوجد طلاب مطابقون للبحث" hint="تظهر هنا حسابات الطلاب بعد تسجيل دخولهم في الواجهة الرئيسية." />
      ) : (
        <div className="overflow-x-auto">
          <table className="table-std text-sm">
            <thead>
              <tr>
                <th>الاسم</th>
                <th>الكود الجامعي</th>
                <th>المجموعة والسكشن</th>
                <th>التسجيلات</th>
                <th>الصلاحية والحالة</th>
                <th>تاريخ التسجيل</th>
                <th>إجراء</th>
              </tr>
            </thead>
            <tbody>
              {filteredStudents.map((st) => (
                <tr key={st.id}>
                  <td className="font-semibold text-slate-100">{st.full_name}</td>
                  <td className="tabular-nums text-slate-300" dir="ltr">
                    {st.university_code}
                  </td>
                  <td className="tabular-nums">
                    مجموعة {groupMap.get(st.group_id) ?? st.group_id} · سكشن {sectionMap.get(st.section_id) ?? st.section_id}
                  </td>
                  <td className="tabular-nums">{st.enrollments_count}</td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="kind-pill" data-kind={st.access_role === 'delegate' ? 'lecture' : 'section'}>
                        {ACCESS_ROLE_LABEL[st.access_role]}
                      </span>
                      <span className="badge" data-status={st.is_active ? 'available' : 'closed'}>
                        {st.is_active ? 'نشط' : 'موقوف'}
                      </span>
                    </div>
                  </td>
                  <td className="text-xs text-slate-400 tabular-nums">{formatArabicTimestamp(st.created_at)}</td>
                  <td>
                    <button type="button" className="btn btn-ghost px-2.5 py-1 text-xs" onClick={() => openEdit(st)}>
                      إدارة
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={editing !== null} onClose={() => setEditing(null)} title="إدارة بيانات وصلاحية الطالب" busy={busy}>
        {editing ? (
          <form onSubmit={submitEdit} className="flex flex-col gap-4">
            <Field label="الاسم الكامل">
              <input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={120} data-autofocus />
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="المجموعة">
                <select
                  className="input"
                  value={groupId}
                  onChange={(e) => {
                    const nextG = e.target.value;
                    setGroupId(nextG);
                    const firstSec = catalog.sections.find((s) => String(s.group_id) === nextG);
                    setSectionId(firstSec ? String(firstSec.id) : '');
                  }}
                >
                  {catalog.groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      مجموعة {g.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="السكشن">
                <select className="input" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                  {sectionsForFormGroup.map((s) => (
                    <option key={s.id} value={s.id}>
                      سكشن {s.number}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="مستوى الصلاحية">
                <select className="input" value={accessRole} onChange={(e) => setAccessRole(e.target.value as StudentAccessRole)}>
                  <option value="student">طالب عادي</option>
                  <option value="delegate">ممثل دفعة</option>
                  <option value="restricted">مقيّد عن التسجيل</option>
                </select>
              </Field>
              <div className="flex items-end">
                <div className="seg w-full" role="group" aria-label="حالة حساب الطالب">
                  <button type="button" className="flex-1" aria-pressed={isActive} onClick={() => setIsActive(true)}>
                    نشط
                  </button>
                  <button type="button" className="flex-1" aria-pressed={!isActive} onClick={() => setIsActive(false)}>
                    موقوف
                  </button>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
                إلغاء
              </button>
              <button type="submit" className="btn btn-accent">
                معاينة التعديلات
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  );
}
