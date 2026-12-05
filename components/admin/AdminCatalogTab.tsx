'use client';

import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { EmptyState, Field, Modal } from '@/components/ui';
import type { SlotRow, StaffRole, StaffRow, SubjectRow } from '@/lib/database.types';
import { matchesMultiFieldQuery } from '@/lib/search';
import type { Catalog } from '@/lib/services';
import type { PreviewConfirmState } from './PreviewConfirmModal';
import { adminFetch } from './api-client';

type Props = {
  catalog: Catalog;
  allSlots: SlotRow[];
  searchQuery: string;
  busy: boolean;
  setBusy: (v: boolean) => void;
  onRequestPreview: (preview: PreviewConfirmState) => void;
  onRefresh: () => Promise<void>;
  onUnauthorized: () => void;
  notify: (tone: 'success' | 'error' | 'info' | 'warn', title: string, text?: string) => void;
};

export default function AdminCatalogTab({
  catalog,
  allSlots,
  searchQuery,
  busy,
  setBusy,
  onRequestPreview,
  onRefresh,
  onUnauthorized,
  notify,
}: Props) {
  const [newSubjectName, setNewSubjectName] = useState('');
  const [editingSubject, setEditingSubject] = useState<SubjectRow | null>(null);
  const [editSubjectName, setEditSubjectName] = useState('');

  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffRole, setNewStaffRole] = useState<StaffRole>('doctor');
  const [editingStaff, setEditingStaff] = useState<StaffRow | null>(null);
  const [editStaffName, setEditStaffName] = useState('');
  const [editStaffRole, setEditStaffRole] = useState<StaffRole>('doctor');

  const slotsBySubject = useMemo(() => {
    const map = new Map<number, number>();
    for (const s of allSlots) map.set(s.subject_id, (map.get(s.subject_id) ?? 0) + 1);
    return map;
  }, [allSlots]);

  const slotsByStaff = useMemo(() => {
    const map = new Map<number, number>();
    for (const s of allSlots) map.set(s.staff_id, (map.get(s.staff_id) ?? 0) + 1);
    return map;
  }, [allSlots]);

  const filteredSubjects = useMemo(
    () => catalog.subjects.filter((s) => matchesMultiFieldQuery(searchQuery, [s.name])),
    [catalog.subjects, searchQuery],
  );

  const filteredStaff = useMemo(
    () =>
      catalog.staff.filter((st) =>
        matchesMultiFieldQuery(searchQuery, [st.full_name, st.role === 'doctor' ? 'دكتور' : 'معيد']),
      ),
    [catalog.staff, searchQuery],
  );

  function submitAddSubject(e: FormEvent) {
    e.preventDefault();
    const trimmed = newSubjectName.trim();
    if (trimmed.length < 2) {
      notify('warn', 'اسم المادة قصير جداً');
      return;
    }
    onRequestPreview({
      title: 'معاينة إضافة مادة دراسية',
      subtitle: trimmed,
      diffs: [{ label: 'اسم المادة الجديدة', before: 'غير موجودة', after: trimmed }],
      confirmLabel: 'إضافة المادة',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          '/api/admin/subjects',
          { method: 'POST', body: JSON.stringify({ name: trimmed }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) {
          notify('error', 'تعذّر إضافة المادة', res.message);
          return;
        }
        setNewSubjectName('');
        notify('success', 'تمت إضافة المادة بنجاح');
        await onRefresh();
      },
    });
  }

  function submitEditSubject(e: FormEvent) {
    e.preventDefault();
    if (!editingSubject) return;
    const trimmed = editSubjectName.trim();
    if (trimmed.length < 2) {
      notify('warn', 'اسم المادة يجب ألا يقل عن حرفين');
      return;
    }
    const linked = slotsBySubject.get(editingSubject.id) ?? 0;
    onRequestPreview({
      title: 'معاينة تعديل اسم المادة',
      subtitle: editingSubject.name,
      warnings: linked > 0 ? [`تعديل اسم المادة سينعكس تلقائياً على ${linked} ميعاد في الجدول.`] : [],
      diffs: [{ label: 'اسم المادة', before: editingSubject.name, after: trimmed }],
      confirmLabel: 'اعتماد التعديل',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          `/api/admin/subjects/${editingSubject.id}`,
          { method: 'PATCH', body: JSON.stringify({ name: trimmed }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) {
          notify('error', 'تعذّر تعديل المادة', res.message);
          return;
        }
        setEditingSubject(null);
        notify('success', 'تم تعديل اسم المادة');
        await onRefresh();
      },
    });
  }

  function previewDeleteSubject(subject: SubjectRow) {
    const linked = slotsBySubject.get(subject.id) ?? 0;
    onRequestPreview({
      title: 'معاينة حذف مادة',
      subtitle: subject.name,
      warnings:
        linked > 0
          ? [`المادة مرتبطة حالياً بـ ${linked} ميعاد، ولن يسمح الخادم بحذفها قبل حذف المواعيد المرتبطة.`]
          : [],
      diffs: [{ label: 'المادة', before: subject.name, after: 'محذوفة نهائياً' }],
      confirmLabel: 'حذف المادة',
      danger: true,
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(`/api/admin/subjects/${subject.id}`, { method: 'DELETE' }, onUnauthorized);
        setBusy(false);
        if (!res.ok) {
          notify('error', 'تعذّر حذف المادة', res.message);
          return;
        }
        notify('success', 'تم حذف المادة');
        await onRefresh();
      },
    });
  }

  function submitAddStaff(e: FormEvent) {
    e.preventDefault();
    const trimmed = newStaffName.trim();
    if (trimmed.length < 3) {
      notify('warn', 'اكتب الاسم الثلاثي أو ما لا يقل عن 3 أحرف');
      return;
    }
    const roleLabel = newStaffRole === 'doctor' ? 'دكتور' : 'معيد';
    onRequestPreview({
      title: 'معاينة إضافة عضو هيئة تدريس',
      subtitle: `${trimmed} (${roleLabel})`,
      diffs: [
        { label: 'الاسم الكامل', before: '—', after: trimmed },
        { label: 'الصفة', before: '—', after: roleLabel },
      ],
      confirmLabel: 'إضافة العضو',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          '/api/admin/staff',
          { method: 'POST', body: JSON.stringify({ full_name: trimmed, role: newStaffRole }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) {
          notify('error', 'تعذّر إضافة العضو', res.message);
          return;
        }
        setNewStaffName('');
        notify('success', 'تمت إضافة عضو هيئة التدريس');
        await onRefresh();
      },
    });
  }

  function submitEditStaff(e: FormEvent) {
    e.preventDefault();
    if (!editingStaff) return;
    const trimmed = editStaffName.trim();
    if (trimmed.length < 3) {
      notify('warn', 'الاسم يجب ألا يقل عن 3 أحرف');
      return;
    }
    const linked = slotsByStaff.get(editingStaff.id) ?? 0;
    onRequestPreview({
      title: 'معاينة تعديل بيانات عضو هيئة التدريس',
      subtitle: editingStaff.full_name,
      warnings: linked > 0 ? [`التعديل سينعكس على ${linked} ميعاد مسند لهذا العضو في الجدول.`] : [],
      diffs: [
        { label: 'الاسم', before: editingStaff.full_name, after: trimmed },
        {
          label: 'الصفة',
          before: editingStaff.role === 'doctor' ? 'دكتور' : 'معيد',
          after: editStaffRole === 'doctor' ? 'دكتور' : 'معيد',
        },
      ],
      confirmLabel: 'اعتماد التعديل',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          `/api/admin/staff/${editingStaff.id}`,
          { method: 'PATCH', body: JSON.stringify({ full_name: trimmed, role: editStaffRole }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) {
          notify('error', 'تعذّر تعديل البيانات', res.message);
          return;
        }
        setEditingStaff(null);
        notify('success', 'تم تحديث بيانات العضو');
        await onRefresh();
      },
    });
  }

  function previewDeleteStaff(st: StaffRow) {
    const linked = slotsByStaff.get(st.id) ?? 0;
    onRequestPreview({
      title: 'معاينة حذف عضو هيئة تدريس',
      subtitle: st.full_name,
      warnings:
        linked > 0
          ? [`العضو مسند إليه ${linked} ميعاد حالياً، ولن يسمح الخادم بالحذف قبل إعادة إسناد مواعيده.`]
          : [],
      diffs: [{ label: 'الاسم', before: st.full_name, after: 'محذوف نهائياً' }],
      confirmLabel: 'حذف العضو',
      danger: true,
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(`/api/admin/staff/${st.id}`, { method: 'DELETE' }, onUnauthorized);
        setBusy(false);
        if (!res.ok) {
          notify('error', 'تعذّر حذف العضو', res.message);
          return;
        }
        notify('success', 'تم حذف العضو');
        await onRefresh();
      },
    });
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <section className="rounded-xl border border-slate-700/60 bg-slate-900/50 p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-base font-bold text-slate-100">المواد الدراسية</h3>
          <span className="muted text-xs tabular-nums">{filteredSubjects.length} مادة</span>
        </div>

        <form onSubmit={submitAddSubject} className="mb-4 flex flex-wrap gap-2">
          <input
            type="text"
            className="input flex-1 text-sm"
            placeholder="اسم المادة الجديدة..."
            value={newSubjectName}
            onChange={(e) => setNewSubjectName(e.target.value)}
            maxLength={100}
            aria-label="اسم المادة الجديدة"
          />
          <button type="submit" className="btn btn-accent text-xs" disabled={busy}>
            إضافة مادة
          </button>
        </form>

        {filteredSubjects.length === 0 ? (
          <EmptyState title="لا توجد مواد مطابقة" />
        ) : (
          <ul className="flex flex-col gap-2">
            {filteredSubjects.map((s) => {
              const linked = slotsBySubject.get(s.id) ?? 0;
              return (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2.5"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-100">{s.name}</p>
                    <p className="text-xs text-slate-400 tabular-nums">مرتبطة بـ {linked} ميعاد</p>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      className="btn btn-ghost px-2.5 py-1 text-xs"
                      onClick={() => {
                        setEditingSubject(s);
                        setEditSubjectName(s.name);
                      }}
                    >
                      تعديل
                    </button>
                    <button type="button" className="btn btn-danger px-2.5 py-1 text-xs" onClick={() => previewDeleteSubject(s)}>
                      حذف
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-slate-700/60 bg-slate-900/50 p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-base font-bold text-slate-100">الدكاترة والمعيدون</h3>
          <span className="muted text-xs tabular-nums">{filteredStaff.length} عضو</span>
        </div>

        <form onSubmit={submitAddStaff} className="mb-4 flex flex-wrap gap-2">
          <input
            type="text"
            className="input min-w-[180px] flex-1 text-sm"
            placeholder="الاسم الكامل (د. / أ.)..."
            value={newStaffName}
            onChange={(e) => setNewStaffName(e.target.value)}
            maxLength={100}
            aria-label="اسم عضو هيئة التدريس الجديد"
          />
          <select
            className="input w-28 text-sm"
            value={newStaffRole}
            onChange={(e) => setNewStaffRole(e.target.value as StaffRole)}
            aria-label="الصفة الوظيفية"
          >
            <option value="doctor">دكتور</option>
            <option value="assistant">معيد</option>
          </select>
          <button type="submit" className="btn btn-accent text-xs" disabled={busy}>
            إضافة عضو
          </button>
        </form>

        {filteredStaff.length === 0 ? (
          <EmptyState title="لا يوجد أعضاء مطابقون" />
        ) : (
          <ul className="flex flex-col gap-2">
            {filteredStaff.map((st) => {
              const linked = slotsByStaff.get(st.id) ?? 0;
              return (
                <li
                  key={st.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2.5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-slate-100">{st.full_name}</p>
                      <span className="kind-pill" data-kind={st.role === 'doctor' ? 'lecture' : 'section'}>
                        {st.role === 'doctor' ? 'دكتور' : 'معيد'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 tabular-nums">مسند إليه {linked} ميعاد</p>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      className="btn btn-ghost px-2.5 py-1 text-xs"
                      onClick={() => {
                        setEditingStaff(st);
                        setEditStaffName(st.full_name);
                        setEditStaffRole(st.role);
                      }}
                    >
                      تعديل
                    </button>
                    <button type="button" className="btn btn-danger px-2.5 py-1 text-xs" onClick={() => previewDeleteStaff(st)}>
                      حذف
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Modal open={editingSubject !== null} onClose={() => setEditingSubject(null)} title="تعديل اسم المادة" busy={busy}>
        <form onSubmit={submitEditSubject} className="flex flex-col gap-4">
          <Field label="اسم المادة">
            <input
              className="input"
              value={editSubjectName}
              onChange={(e) => setEditSubjectName(e.target.value)}
              maxLength={100}
              data-autofocus
            />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost" onClick={() => setEditingSubject(null)}>
              إلغاء
            </button>
            <button type="submit" className="btn btn-accent">
              معاينة التعديل
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={editingStaff !== null} onClose={() => setEditingStaff(null)} title="تعديل بيانات عضو هيئة التدريس" busy={busy}>
        <form onSubmit={submitEditStaff} className="flex flex-col gap-4">
          <Field label="الاسم الكامل">
            <input
              className="input"
              value={editStaffName}
              onChange={(e) => setEditStaffName(e.target.value)}
              maxLength={100}
              data-autofocus
            />
          </Field>
          <Field label="الصفة الوظيفية">
            <select className="input" value={editStaffRole} onChange={(e) => setEditStaffRole(e.target.value as StaffRole)}>
              <option value="doctor">دكتور</option>
              <option value="assistant">معيد</option>
            </select>
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost" onClick={() => setEditingStaff(null)}>
              إلغاء
            </button>
            <button type="submit" className="btn btn-accent">
              معاينة التعديل
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
