'use client';

import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { EmptyState, Field, Modal } from '@/components/ui';
import type { GroupRow, SectionRow, SlotRow } from '@/lib/database.types';
import { DEFAULT_CAPACITY } from '@/lib/schedule';
import type { Catalog } from '@/lib/services';
import type { PreviewConfirmState } from './PreviewConfirmModal';
import { adminFetch, formatSlotShort } from './api-client';
import type { MigrationSupportState } from './api-client';

type Props = {
  catalog: Catalog;
  filteredSlots: SlotRow[];
  support: MigrationSupportState | null;
  busy: boolean;
  setBusy: (v: boolean) => void;
  onRequestPreview: (preview: PreviewConfirmState) => void;
  onRefresh: () => Promise<void>;
  onUnauthorized: () => void;
  notify: (tone: 'success' | 'error' | 'info' | 'warn', title: string, text?: string) => void;
};

export default function AdminGroupsTab({
  catalog,
  filteredSlots,
  support,
  busy,
  setBusy,
  onRequestPreview,
  onRefresh,
  onUnauthorized,
  notify,
}: Props) {
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupOrder, setNewGroupOrder] = useState(String(catalog.groups.length + 1));
  const [editingGroup, setEditingGroup] = useState<GroupRow | null>(null);
  const [editGroupName, setEditGroupName] = useState('');
  const [editGroupOrder, setEditGroupOrder] = useState('1');

  const [selectedGroupId, setSelectedGroupId] = useState<string>(catalog.groups[0] ? String(catalog.groups[0].id) : '');
  const [newSectionNo, setNewSectionNo] = useState('');
  const [editingSection, setEditingSection] = useState<SectionRow | null>(null);
  const [editSectionNo, setEditSectionNo] = useState('1');

  const [bulkCapacity, setBulkCapacity] = useState(String(DEFAULT_CAPACITY));
  const [selectedSlotIds, setSelectedSlotIds] = useState<string[]>([]);

  const targetBulkSlots = useMemo(() => {
    if (selectedSlotIds.length > 0) {
      const wanted = new Set(selectedSlotIds);
      return filteredSlots.filter((s) => wanted.has(s.id));
    }
    return filteredSlots.slice(0, 200);
  }, [filteredSlots, selectedSlotIds]);

  const sectionsForSelectedGroup = useMemo(
    () => catalog.sections.filter((s) => !selectedGroupId || String(s.group_id) === selectedGroupId),
    [catalog.sections, selectedGroupId],
  );

  function toggleSlotSelection(id: string) {
    setSelectedSlotIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function submitAddGroup(e: FormEvent) {
    e.preventDefault();
    const name = newGroupName.trim();
    const order = Number(newGroupOrder);
    if (!name) return notify('warn', 'اكتب اسم المجموعة');
    if (!Number.isInteger(order) || order < 0) return notify('warn', 'ترتيب العرض غير صالح');

    onRequestPreview({
      title: 'معاينة إضافة مجموعة جديدة',
      subtitle: `مجموعة ${name}`,
      diffs: [
        { label: 'اسم المجموعة', before: '—', after: name },
        { label: 'ترتيب العرض', before: '—', after: String(order) },
      ],
      confirmLabel: 'إضافة المجموعة',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          '/api/admin/groups',
          { method: 'POST', body: JSON.stringify({ name, sort_order: order }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) return notify('error', 'تعذّر إضافة المجموعة', res.message);
        setNewGroupName('');
        notify('success', 'تمت إضافة المجموعة');
        await onRefresh();
      },
    });
  }

  function submitEditGroup(e: FormEvent) {
    e.preventDefault();
    if (!editingGroup) return;
    const name = editGroupName.trim();
    const order = Number(editGroupOrder);
    if (!name || !Number.isInteger(order) || order < 0) return notify('warn', 'راجع الاسم والترتيب');

    onRequestPreview({
      title: 'معاينة تعديل المجموعة',
      subtitle: `مجموعة ${editingGroup.name}`,
      diffs: [
        { label: 'الاسم', before: editingGroup.name, after: name },
        { label: 'الترتيب', before: String(editingGroup.sort_order), after: String(order) },
      ],
      confirmLabel: 'اعتماد التعديل',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          `/api/admin/groups/${editingGroup.id}`,
          { method: 'PATCH', body: JSON.stringify({ name, sort_order: order }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) return notify('error', 'تعذّر تعديل المجموعة', res.message);
        setEditingGroup(null);
        notify('success', 'تم تحديث المجموعة');
        await onRefresh();
      },
    });
  }

  function previewToggleGroupActive(g: GroupRow) {
    const current = g.is_active ?? true;
    const next = !current;
    onRequestPreview({
      title: next ? 'معاينة تفعيل المجموعة' : 'معاينة إيقاف المجموعة',
      subtitle: `مجموعة ${g.name}`,
      warnings:
        support && !support.groupActivationColumn
          ? ['تتطلب هذه الخاصية مراجعة وتشغيل migration-002-admin-security.sql أولاً (عمود groups.is_active).']
          : [],
      diffs: [{ label: 'حالة المجموعة', before: current ? 'نشطة' : 'موقوفة', after: next ? 'نشطة' : 'موقوفة' }],
      confirmLabel: next ? 'تفعيل المجموعة' : 'إيقاف المجموعة',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          `/api/admin/groups/${g.id}`,
          { method: 'PATCH', body: JSON.stringify({ is_active: next }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) return notify('error', 'تعذّر التحديث', res.message);
        notify('success', next ? 'تم تفعيل المجموعة' : 'تم إيقاف المجموعة');
        await onRefresh();
      },
    });
  }

  function submitAddSection(e: FormEvent) {
    e.preventDefault();
    const gId = Number(selectedGroupId);
    const num = Number(newSectionNo);
    if (!Number.isInteger(gId) || gId < 1) return notify('warn', 'اختر المجموعة أولاً');
    if (!Number.isInteger(num) || num < 1) return notify('warn', 'رقم السكشن يجب أن يكون أكبر من صفر');
    const gName = catalog.groups.find((g) => g.id === gId)?.name ?? `#${gId}`;

    onRequestPreview({
      title: 'معاينة إضافة سكشن جديد',
      subtitle: `مجموعة ${gName} — سكشن ${num}`,
      diffs: [
        { label: 'المجموعة', before: '—', after: gName },
        { label: 'رقم السكشن', before: '—', after: String(num) },
      ],
      confirmLabel: 'إضافة السكشن',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          '/api/admin/sections',
          { method: 'POST', body: JSON.stringify({ group_id: gId, number: num }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) return notify('error', 'تعذّر إضافة السكشن', res.message);
        setNewSectionNo('');
        notify('success', 'تمت إضافة السكشن');
        await onRefresh();
      },
    });
  }

  function submitEditSection(e: FormEvent) {
    e.preventDefault();
    if (!editingSection) return;
    const num = Number(editSectionNo);
    if (!Number.isInteger(num) || num < 1) return notify('warn', 'رقم السكشن غير صالح');

    onRequestPreview({
      title: 'معاينة تعديل رقم السكشن',
      subtitle: `سكشن #${editingSection.number}`,
      diffs: [{ label: 'رقم السكشن', before: String(editingSection.number), after: String(num) }],
      confirmLabel: 'اعتماد التعديل',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          `/api/admin/sections/${editingSection.id}`,
          { method: 'PATCH', body: JSON.stringify({ number: num }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) return notify('error', 'تعذّر تعديل السكشن', res.message);
        setEditingSection(null);
        notify('success', 'تم تحديث رقم السكشن');
        await onRefresh();
      },
    });
  }

  function previewToggleSectionActive(s: SectionRow) {
    const current = s.is_active ?? true;
    const next = !current;
    onRequestPreview({
      title: next ? 'معاينة تفعيل السكشن' : 'معاينة إيقاف السكشن',
      subtitle: `سكشن ${s.number}`,
      warnings:
        support && !support.sectionActivationColumn
          ? ['تتطلب هذه الخاصية مراجعة وتشغيل migration-002-admin-security.sql أولاً (عمود sections.is_active).']
          : [],
      diffs: [{ label: 'حالة السكشن', before: current ? 'نشط' : 'موقوف', after: next ? 'نشط' : 'موقوف' }],
      confirmLabel: next ? 'تفعيل السكشن' : 'إيقاف السكشن',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          `/api/admin/sections/${s.id}`,
          { method: 'PATCH', body: JSON.stringify({ is_active: next }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) return notify('error', 'تعذّر التحديث', res.message);
        notify('success', next ? 'تم تفعيل السكشن' : 'تم إيقاف السكشن');
        await onRefresh();
      },
    });
  }

  function previewBulkLimit() {
    const cap = Number(bulkCapacity);
    if (!Number.isInteger(cap) || cap < 1 || cap > 5000) {
      return notify('warn', 'السعة يجب أن تكون رقماً من 1 إلى 5000');
    }
    if (targetBulkSlots.length === 0) {
      return notify('warn', 'لا توجد مواعيد محددة أو مطابقة للفلاتر');
    }

    const overCap = targetBulkSlots.filter((s) => s.enrolled_count > cap);
    const warnings: string[] = [];
    if (overCap.length > 0) {
      warnings.push(
        `يوجد ${overCap.length} ميعاد مسكّن به طلاب أكثر من السعة الجديدة (${cap}): ${overCap
          .slice(0, 3)
          .map((s) => `${formatSlotShort(s, catalog)} (${s.enrolled_count})`)
          .join('، ')}. سيرفض الخادم التنفيذ ما لم تستثنِ هذه المواعيد أو ترفع الليمت.`,
      );
    }

    onRequestPreview({
      title: 'معاينة تحديث الليمت (السعة) الجماعي',
      subtitle: `سيشمل التحديث ${targetBulkSlots.length} ميعاد`,
      warnings,
      diffs: [
        { label: 'عدد المواعيد المتأثرة', before: `${targetBulkSlots.length} ميعاد`, after: `${targetBulkSlots.length} ميعاد` },
        { label: 'السعة الجديدة الموحدة', before: 'متفاوتة حسب الميعاد', after: `${cap} طالب` },
      ],
      confirmLabel: 'اعتماد تحديث الليمت',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          '/api/admin/slots/bulk-limit',
          { method: 'POST', body: JSON.stringify({ slot_ids: targetBulkSlots.map((s) => s.id), capacity: cap }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) return notify('error', 'تعذّر تحديث السعة الجماعي', res.message);
        setSelectedSlotIds([]);
        notify('success', `تم تحديث سعة ${targetBulkSlots.length} ميعاد إلى ${cap}`);
        await onRefresh();
      },
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-700/60 bg-slate-900/50 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-base font-bold text-slate-100">المجموعات الدراسية</h3>
            <span className="muted text-xs tabular-nums">{catalog.groups.length} مجموعة</span>
          </div>

          <form onSubmit={submitAddGroup} className="mb-4 flex flex-wrap gap-2">
            <input
              className="input min-w-[140px] flex-1 text-sm"
              placeholder="اسم المجموعة (مثال: ز)"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              maxLength={30}
            />
            <input
              className="input w-24 text-sm tabular-nums"
              dir="ltr"
              inputMode="numeric"
              placeholder="الترتيب"
              value={newGroupOrder}
              onChange={(e) => setNewGroupOrder(e.target.value.replace(/[^0-9]/g, ''))}
            />
            <button type="submit" className="btn btn-accent text-xs" disabled={busy}>
              إضافة
            </button>
          </form>

          <ul className="flex flex-col gap-2">
            {catalog.groups.map((g) => {
              const active = g.is_active ?? true;
              const secCount = catalog.sections.filter((s) => s.group_id === g.id).length;
              return (
                <li
                  key={g.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2.5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-100">مجموعة {g.name}</span>
                      <span className="badge" data-status={active ? 'available' : 'closed'}>
                        {active ? 'نشطة' : 'موقوفة'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 tabular-nums">
                      الترتيب: {g.sort_order} · السكاشن: {secCount}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      className="btn btn-ghost px-2.5 py-1 text-xs"
                      onClick={() => previewToggleGroupActive(g)}
                      disabled={busy}
                    >
                      {active ? 'إيقاف' : 'تفعيل'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost px-2.5 py-1 text-xs"
                      onClick={() => {
                        setEditingGroup(g);
                        setEditGroupName(g.name);
                        setEditGroupOrder(String(g.sort_order));
                      }}
                    >
                      تعديل
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="rounded-xl border border-slate-700/60 bg-slate-900/50 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-slate-100">السكاشن الفرعية</h3>
            <select
              className="input w-40 py-1.5 text-xs"
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              aria-label="تصفية السكاشن حسب المجموعة"
            >
              <option value="">كل المجموعات</option>
              {catalog.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  مجموعة {g.name}
                </option>
              ))}
            </select>
          </div>

          <form onSubmit={submitAddSection} className="mb-4 flex flex-wrap gap-2">
            <input
              className="input flex-1 text-sm tabular-nums"
              dir="ltr"
              inputMode="numeric"
              placeholder="رقم السكشن الجديد..."
              value={newSectionNo}
              onChange={(e) => setNewSectionNo(e.target.value.replace(/[^0-9]/g, ''))}
            />
            <button type="submit" className="btn btn-accent text-xs" disabled={busy || !selectedGroupId}>
              إضافة للمجموعة المختارة
            </button>
          </form>

          {sectionsForSelectedGroup.length === 0 ? (
            <EmptyState title="لا توجد سكاشن في هذا العرض" />
          ) : (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {sectionsForSelectedGroup.map((sec) => {
                const active = sec.is_active ?? true;
                const gName = catalog.groups.find((g) => g.id === sec.group_id)?.name ?? `#${sec.group_id}`;
                return (
                  <li
                    key={sec.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-100 tabular-nums">
                        مجموعة {gName} · سكشن {sec.number}
                      </p>
                      <span className="text-[11px]" style={{ color: active ? 'var(--ok)' : 'var(--muted)' }}>
                        {active ? 'مفعّل' : 'موقوف'}
                      </span>
                    </div>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        className="btn btn-ghost px-2 py-1 text-xs"
                        onClick={() => previewToggleSectionActive(sec)}
                        disabled={busy}
                      >
                        {active ? 'إيقاف' : 'تفعيل'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost px-2 py-1 text-xs"
                        onClick={() => {
                          setEditingSection(sec);
                          setEditSectionNo(String(sec.number));
                        }}
                      >
                        تعديل
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="rounded-xl border border-sky-500/30 bg-sky-950/20 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-100">تحديث الليمت (السعة) الجماعي</h3>
            <p className="text-xs text-slate-400">
              {selectedSlotIds.length > 0
                ? `المحدد يدوياً: ${selectedSlotIds.length} ميعاد.`
                : `سيطبّق على المواعيد الظاهرة بالفلاتر الحالية (${Math.min(filteredSlots.length, 200)} ميعاد) أو حدّد مواعيد بعينها أدناه.`}
            </p>
          </div>
          {selectedSlotIds.length > 0 ? (
            <button type="button" className="btn btn-ghost px-2.5 py-1 text-xs" onClick={() => setSelectedSlotIds([])}>
              إلغاء التحديد ({selectedSlotIds.length})
            </button>
          ) : null}
        </div>

        <div className="mb-3 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-semibold text-slate-300">السعة الجديدة</span>
            <input
              className="input w-36 tabular-nums"
              dir="ltr"
              inputMode="numeric"
              value={bulkCapacity}
              onChange={(e) => setBulkCapacity(e.target.value.replace(/[^0-9]/g, ''))}
            />
          </label>
          <button type="button" className="btn btn-accent" onClick={previewBulkLimit} disabled={busy || targetBulkSlots.length === 0}>
            معاينة تطبيق الليمت على {targetBulkSlots.length} ميعاد
          </button>
        </div>

        <div className="flex max-h-48 flex-wrap gap-2 overflow-y-auto pt-1">
          {filteredSlots.slice(0, 60).map((s) => {
            const checked = selectedSlotIds.includes(s.id);
            return (
              <label
                key={s.id}
                className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700/70 bg-slate-900/70 px-2.5 py-1.5 text-xs text-slate-200"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleSlotSelection(s.id)}
                />
                <span className="tabular-nums">
                  {formatSlotShort(s, catalog)} ({s.enrolled_count}/{s.capacity})
                </span>
              </label>
            );
          })}
        </div>
      </section>

      <Modal open={editingGroup !== null} onClose={() => setEditingGroup(null)} title="تعديل مجموعة" busy={busy}>
        <form onSubmit={submitEditGroup} className="flex flex-col gap-4">
          <Field label="اسم المجموعة">
            <input className="input" value={editGroupName} onChange={(e) => setEditGroupName(e.target.value)} maxLength={30} data-autofocus />
          </Field>
          <Field label="ترتيب العرض">
            <input
              className="input tabular-nums"
              dir="ltr"
              inputMode="numeric"
              value={editGroupOrder}
              onChange={(e) => setEditGroupOrder(e.target.value.replace(/[^0-9]/g, ''))}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost" onClick={() => setEditingGroup(null)}>
              إلغاء
            </button>
            <button type="submit" className="btn btn-accent">
              معاينة التعديل
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={editingSection !== null} onClose={() => setEditingSection(null)} title="تعديل السكشن" busy={busy}>
        <form onSubmit={submitEditSection} className="flex flex-col gap-4">
          <Field label="رقم السكشن">
            <input
              className="input tabular-nums"
              dir="ltr"
              inputMode="numeric"
              value={editSectionNo}
              onChange={(e) => setEditSectionNo(e.target.value.replace(/[^0-9]/g, ''))}
              data-autofocus
            />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost" onClick={() => setEditingSection(null)}>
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
