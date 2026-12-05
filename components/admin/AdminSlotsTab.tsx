'use client';

import { useMemo, useState } from 'react';
import { IconSwap } from '@/components/Icons';
import { CapacityBar, EmptyState, KindBadge, Modal, StatusBadge } from '@/components/ui';
import type { SlotRow } from '@/lib/database.types';
import { KIND_LABEL, dayLabel, deriveSlotStatus, formatPeriodLabel, periodRange } from '@/lib/schedule';
import type { Catalog } from '@/lib/services';
import AdminSlotForm from './AdminSlotForm';
import type { SlotFormValues } from './AdminSlotForm';
import type { PreviewConfirmState } from './PreviewConfirmModal';
import { adminFetch, formatSlotShort, formatSlotTiming } from './api-client';
import type { AdminDiffRow } from './api-client';

type Props = {
  catalog: Catalog;
  allSlots: SlotRow[];
  filteredSlots: SlotRow[];
  busy: boolean;
  setBusy: (v: boolean) => void;
  onRequestPreview: (preview: PreviewConfirmState) => void;
  onRefresh: () => Promise<void>;
  onUnauthorized: () => void;
  notify: (tone: 'success' | 'error' | 'info' | 'warn', title: string, text?: string) => void;
};

export default function AdminSlotsTab({
  catalog,
  allSlots,
  filteredSlots,
  busy,
  setBusy,
  onRequestPreview,
  onRefresh,
  onUnauthorized,
  notify,
}: Props) {
  const [formTarget, setFormTarget] = useState<SlotRow | 'new' | null>(null);
  const [showSwap, setShowSwap] = useState(false);
  const [swapA, setSwapA] = useState('');
  const [swapB, setSwapB] = useState('');

  const subjectById = useMemo(() => new Map(catalog.subjects.map((s) => [s.id, s.name])), [catalog.subjects]);
  const staffById = useMemo(() => new Map(catalog.staff.map((s) => [s.id, s.full_name])), [catalog.staff]);
  const groupById = useMemo(() => new Map(catalog.groups.map((g) => [g.id, g.name])), [catalog.groups]);
  const sectionById = useMemo(() => new Map(catalog.sections.map((s) => [s.id, s.number])), [catalog.sections]);

  function openTogglePreview(slot: SlotRow) {
    const nextOpen = !slot.is_open;
    const warnings: string[] = [];
    if (!nextOpen && slot.enrolled_count > 0) {
      warnings.push(`يوجد حالياً ${slot.enrolled_count} طالب مسكّن في هذا الميعاد؛ لن تتأثر تسجيلاتهم الحالية ولكن سيُمنع أي تسكين جديد.`);
    }
    onRequestPreview({
      title: nextOpen ? 'معاينة فتح التسجيل للميعاد' : 'معاينة إغلاق التسجيل للميعاد',
      subtitle: formatSlotShort(slot, catalog),
      warnings,
      diffs: [
        { label: 'الميعاد والقاعة', before: formatSlotTiming(slot), after: formatSlotTiming(slot) },
        { label: 'حالة التسجيل', before: slot.is_open ? 'مفتوح' : 'مغلق', after: nextOpen ? 'مفتوح' : 'مغلق' },
      ],
      confirmLabel: nextOpen ? 'اعتماد الفتح' : 'اعتماد الإغلاق',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          `/api/admin/slots/${slot.id}`,
          { method: 'PATCH', body: JSON.stringify({ is_open: nextOpen }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) {
          notify('error', 'تعذّر تحديث الحالة', res.message);
          return;
        }
        notify('success', nextOpen ? 'تم فتح الميعاد للتسجيل' : 'تم إغلاق الميعاد');
        await onRefresh();
      },
    });
  }

  function openDeletePreview(slot: SlotRow) {
    const warnings: string[] = [];
    if (slot.enrolled_count > 0) {
      warnings.push(`تحذير: الميعاد عليه ${slot.enrolled_count} طالب مسكّن، وسيرفض الخادم الحذف حفاظاً على تسجيلات الطلاب.`);
    }
    onRequestPreview({
      title: 'معاينة حذف ميعاد',
      subtitle: formatSlotShort(slot, catalog),
      warnings,
      diffs: [
        { label: 'التوقيت والقاعة', before: formatSlotTiming(slot), after: 'سيتم الحذف نهائياً' },
        { label: 'المسكّنون / السعة', before: `${slot.enrolled_count} / ${slot.capacity}`, after: 'محذوف' },
      ],
      confirmLabel: 'تأكيد الحذف النهائي',
      danger: true,
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(`/api/admin/slots/${slot.id}`, { method: 'DELETE' }, onUnauthorized);
        setBusy(false);
        if (!res.ok) {
          notify('error', 'تعذّر حذف الميعاد', res.message);
          return;
        }
        notify('success', 'تم حذف الميعاد بنجاح');
        await onRefresh();
      },
    });
  }

  function handleSlotFormSubmit(values: SlotFormValues) {
    const editing = formTarget !== null && formTarget !== 'new' ? formTarget : null;
    const targetSubject = subjectById.get(values.subjectId) ?? `#${values.subjectId}`;
    const targetStaff = staffById.get(values.staffId) ?? `#${values.staffId}`;
    const targetGroup = groupById.get(values.groupId) ?? `#${values.groupId}`;
    const targetSec = values.sectionId ? sectionById.get(values.sectionId) : null;

    const warnings: string[] = [];
    const sameTime = allSlots.filter((s) => s.id !== editing?.id && s.day === values.day && s.period === values.period);
    if (sameTime.some((s) => s.staff_id === values.staffId)) {
      warnings.push('عضو هيئة التدريس لديه ميعاد آخر في نفس اليوم والحصة.');
    }
    if (sameTime.some((s) => s.room.trim() === values.room.trim())) {
      warnings.push(`القاعة "${values.room}" مشغولة بميعاد آخر في نفس الوقت.`);
    }
    if (editing && values.capacity < editing.enrolled_count) {
      warnings.push(`السعة المطلوبة (${values.capacity}) أقل من المسكّنين حالياً (${editing.enrolled_count}) — سيرفض الخادم التخفيض.`);
    }

    const afterTiming = `${dayLabel(values.day)} · ${formatPeriodLabel(values.period)} (${periodRange(values.period)})`;
    const diffs: AdminDiffRow[] = editing
      ? [
          {
            label: 'المسؤول',
            before: staffById.get(editing.staff_id) ?? `#${editing.staff_id}`,
            after: targetStaff,
          },
          {
            label: 'اليوم والفترة',
            before: `${dayLabel(editing.day)} · ${formatPeriodLabel(editing.period)} (${periodRange(editing.period)})`,
            after: afterTiming,
          },
          { label: 'القاعة / المدرج', before: editing.room, after: values.room },
          { label: 'السعة', before: String(editing.capacity), after: String(values.capacity) },
          { label: 'الحالة', before: editing.is_open ? 'مفتوح' : 'مغلق', after: values.isOpen ? 'مفتوح' : 'مغلق' },
        ]
      : [
          {
            label: 'المادة والنوع',
            before: '—',
            after: `${targetSubject} · ${KIND_LABEL[values.kind]}`,
          },
          {
            label: 'المجموعة والسكشن',
            before: '—',
            after: `مجموعة ${targetGroup}${targetSec ? ` · سكشن ${targetSec}` : ''}`,
          },
          { label: 'المسؤول', before: '—', after: targetStaff },
          { label: 'اليوم والفترة والقاعة', before: '—', after: `${afterTiming} · ${values.room}` },
          {
            label: 'السعة والحالة',
            before: '—',
            after: `${values.capacity} (${values.isOpen ? 'مفتوح' : 'مغلق'})`,
          },
        ];

    onRequestPreview({
      title: editing ? 'معاينة تعديل الميعاد' : 'معاينة إضافة ميعاد جديد',
      subtitle: `${targetSubject} — مجموعة ${targetGroup}${targetSec ? ` / سكشن ${targetSec}` : ''}`,
      warnings,
      diffs,
      confirmLabel: editing ? 'اعتماد التعديل' : 'إضافة الميعاد',
      onConfirm: async () => {
        setBusy(true);
        const url = editing ? `/api/admin/slots/${editing.id}` : '/api/admin/slots';
        const method = editing ? 'PATCH' : 'POST';
        const payload = editing
          ? {
              staff_id: values.staffId,
              room: values.room,
              day: values.day,
              period: values.period,
              capacity: values.capacity,
              is_open: values.isOpen,
            }
          : {
              subject_id: values.subjectId,
              kind: values.kind,
              group_id: values.groupId,
              section_id: values.sectionId,
              staff_id: values.staffId,
              room: values.room,
              day: values.day,
              period: values.period,
              capacity: values.capacity,
              is_open: values.isOpen,
            };

        const res = await adminFetch(url, { method, body: JSON.stringify(payload) }, onUnauthorized);
        setBusy(false);
        if (!res.ok) {
          notify('error', editing ? 'تعذّر حفظ التعديل' : 'تعذّر إضافة الميعاد', res.message);
          return;
        }
        setFormTarget(null);
        notify('success', editing ? 'تم تعديل الميعاد بنجاح' : 'تمت إضافة الميعاد بنجاح');
        await onRefresh();
      },
    });
  }

  function handleSwapPreview() {
    if (!swapA || !swapB) {
      notify('warn', 'حدّد ميعادين أولاً');
      return;
    }
    if (swapA === swapB) {
      notify('warn', 'اختر ميعادين مختلفين لإجراء التبديل');
      return;
    }
    const slotObjA = allSlots.find((s) => s.id === swapA);
    const slotObjB = allSlots.find((s) => s.id === swapB);
    if (!slotObjA || !slotObjB) return;

    const warnings: string[] = [];
    if (slotObjA.enrolled_count > 0 || slotObjB.enrolled_count > 0) {
      warnings.push(
        `يوجد طلاب مسجلون (${slotObjA.enrolled_count} في الميعاد الأول، و${slotObjB.enrolled_count} في الثاني). يتطلب التبديل الذري تفعيل دالة admin_swap_slots في migration-002 وفحص عدم وجود تعارض زمني للطلاب.`,
      );
    }

    onRequestPreview({
      title: 'معاينة تبديل ميعادين (Swap)',
      subtitle: `${formatSlotShort(slotObjA, catalog)} ⇄ ${formatSlotShort(slotObjB, catalog)}`,
      warnings,
      diffs: [
        {
          label: formatSlotShort(slotObjA, catalog),
          before: formatSlotTiming(slotObjA),
          after: formatSlotTiming(slotObjB),
        },
        {
          label: formatSlotShort(slotObjB, catalog),
          before: formatSlotTiming(slotObjB),
          after: formatSlotTiming(slotObjA),
        },
      ],
      confirmLabel: 'تنفيذ التبديل الآمن',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          '/api/admin/slots/swap',
          { method: 'POST', body: JSON.stringify({ slot_a: slotObjA.id, slot_b: slotObjB.id }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) {
          notify('error', 'تعذّر تبديل الميعادين', res.message);
          return;
        }
        setSwapA('');
        setSwapB('');
        notify('success', 'تم تبديل الميعادين بنجاح');
        await onRefresh();
      },
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="muted text-sm tabular-nums">المعروض حالياً: {filteredSlots.length} ميعاد من أصل {allSlots.length}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-ghost text-xs"
            onClick={() => setShowSwap((v) => !v)}
            aria-expanded={showSwap}
          >
            <IconSwap />
            <span>{showSwap ? 'إخفاء أداة التبديل' : 'تبديل ميعادين (Swap)'}</span>
          </button>
          <button type="button" className="btn btn-accent" onClick={() => setFormTarget('new')}>
            إضافة ميعاد جديد
          </button>
        </div>
      </div>

      {showSwap ? (
        <section className="rounded-xl border border-sky-500/30 bg-sky-950/20 p-4" aria-label="تبديل ميعادين">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-100">تبديل وقت وقاعة ميعادين مكان بعضهما</h3>
              <p className="text-xs text-slate-400">يتبدّل اليوم والفترة والقاعة للميعادين مع حماية قيود التعارض للطلاب المسكّنين.</p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-semibold text-slate-300">الميعاد الأول</span>
              <select className="input text-xs" value={swapA} onChange={(e) => setSwapA(e.target.value)}>
                <option value="">اختر الميعاد الأول</option>
                {allSlots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {formatSlotShort(s, catalog)} — {dayLabel(s.day)} ({formatPeriodLabel(s.period)})
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-semibold text-slate-300">الميعاد الثاني</span>
              <select className="input text-xs" value={swapB} onChange={(e) => setSwapB(e.target.value)}>
                <option value="">اختر الميعاد الثاني</option>
                {allSlots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {formatSlotShort(s, catalog)} — {dayLabel(s.day)} ({formatPeriodLabel(s.period)})
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-end">
              <button type="button" className="btn btn-accent w-full" onClick={handleSwapPreview} disabled={busy || !swapA || !swapB}>
                <IconSwap />
                <span>معاينة التبديل قبل الحفظ</span>
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {filteredSlots.length === 0 ? (
        <EmptyState title="لا توجد مواعيد مطابقة للبحث والفلاتر الحالية" hint="جرّب تغيير نص البحث أو إعادة ضبط فلاتر المجموعة واليوم والفترة." />
      ) : (
        <>
          <div className="hidden overflow-x-auto lg:block">
            <table className="table-std text-sm">
              <thead>
                <tr>
                  <th>المادة والنوع</th>
                  <th>المجموعة / السكشن</th>
                  <th>المسؤول والقاعة</th>
                  <th>اليوم والفترة</th>
                  <th>السعة</th>
                  <th>الحالة</th>
                  <th>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {filteredSlots.map((s) => {
                  const status = deriveSlotStatus(s);
                  const groupName = groupById.get(s.group_id) ?? '—';
                  const sectionNo = s.section_id ? sectionById.get(s.section_id) : undefined;
                  return (
                    <tr key={s.id}>
                      <td>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-100">{subjectById.get(s.subject_id) ?? '—'}</span>
                          <KindBadge kind={s.kind} />
                        </div>
                      </td>
                      <td className="tabular-nums">
                        مجموعة {groupName}
                        {s.kind === 'section' ? ` · س ${sectionNo ?? '—'}` : ''}
                      </td>
                      <td>
                        <div className="text-slate-100">{staffById.get(s.staff_id) ?? '—'}</div>
                        <div className="text-xs text-slate-400">{s.room}</div>
                      </td>
                      <td className="tabular-nums">
                        <div className="text-slate-100">{dayLabel(s.day)}</div>
                        <div className="text-xs text-slate-400">
                          {formatPeriodLabel(s.period)} ({periodRange(s.period)})
                        </div>
                      </td>
                      <td className="min-w-[140px]">
                        <CapacityBar enrolled={s.enrolled_count} capacity={s.capacity} />
                      </td>
                      <td>
                        <StatusBadge status={status} />
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-1.5">
                          <button type="button" className="btn btn-ghost px-2.5 py-1 text-xs" onClick={() => openTogglePreview(s)} disabled={busy}>
                            {s.is_open ? 'إغلاق' : 'فتح'}
                          </button>
                          <button type="button" className="btn btn-ghost px-2.5 py-1 text-xs" onClick={() => setFormTarget(s)} disabled={busy}>
                            تعديل
                          </button>
                          <button type="button" className="btn btn-danger px-2.5 py-1 text-xs" onClick={() => openDeletePreview(s)} disabled={busy}>
                            حذف
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <ul className="grid grid-cols-1 gap-3 lg:hidden">
            {filteredSlots.map((s) => {
              const status = deriveSlotStatus(s);
              const groupName = groupById.get(s.group_id) ?? '—';
              const sectionNo = s.section_id ? sectionById.get(s.section_id) : undefined;
              return (
                <li key={s.id} className="slot-card">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-100">{subjectById.get(s.subject_id) ?? '—'}</span>
                        <KindBadge kind={s.kind} />
                      </div>
                      <p className="mt-1 text-xs text-slate-400 tabular-nums">
                        مجموعة {groupName}
                        {s.kind === 'section' ? ` · سكشن ${sectionNo ?? '—'}` : ''} · {s.room}
                      </p>
                    </div>
                    <StatusBadge status={status} />
                  </div>
                  <p className="text-xs text-slate-300 tabular-nums">
                    {staffById.get(s.staff_id) ?? '—'} · {dayLabel(s.day)} · {formatPeriodLabel(s.period)} ({periodRange(s.period)})
                  </p>
                  <CapacityBar enrolled={s.enrolled_count} capacity={s.capacity} />
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="btn btn-ghost flex-1 py-1.5 text-xs" onClick={() => openTogglePreview(s)} disabled={busy}>
                      {s.is_open ? 'إغلاق التسجيل' : 'فتح التسجيل'}
                    </button>
                    <button type="button" className="btn btn-ghost flex-1 py-1.5 text-xs" onClick={() => setFormTarget(s)} disabled={busy}>
                      تعديل
                    </button>
                    <button type="button" className="btn btn-danger py-1.5 text-xs" onClick={() => openDeletePreview(s)} disabled={busy}>
                      حذف
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <Modal
        open={formTarget !== null}
        onClose={() => {
          if (!busy) setFormTarget(null);
        }}
        title={formTarget === 'new' ? 'إضافة ميعاد جديد' : 'تعديل بيانات ميعاد'}
        wide
        busy={busy}
      >
        {formTarget !== null ? (
          <AdminSlotForm
            catalog={catalog}
            slots={allSlots}
            initial={formTarget === 'new' ? null : formTarget}
            busy={busy}
            onSubmit={handleSlotFormSubmit}
            onCancel={() => setFormTarget(null)}
          />
        ) : null}
      </Modal>
    </div>
  );
}
