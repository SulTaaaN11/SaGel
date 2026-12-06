'use client';

import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { IconAlert, IconSearch, IconSpark } from '@/components/Icons';
import { EmptyState, Field, Modal } from '@/components/ui';
import { matchesMultiFieldQuery } from '@/lib/search';
import type { Catalog } from '@/lib/services';
import { SULTEX_DAILY_LIMIT, SULTEX_MAX_CUSTOM_LIMIT, type AdminSulTeXUserItem } from '@/lib/sultex-types';
import type { PreviewConfirmState } from './PreviewConfirmModal';
import { ACCESS_ROLE_LABEL, adminFetch } from './api-client';

type Props = {
  catalog: Catalog;
  users: AdminSulTeXUserItem[];
  cairoDate: string;
  defaultLimit: number;
  support: { usageTableReady: boolean; quotaTableReady: boolean } | null;
  busy: boolean;
  setBusy: (v: boolean) => void;
  onRequestPreview: (preview: PreviewConfirmState) => void;
  onRefresh: () => Promise<void>;
  onUnauthorized: () => void;
  notify: (tone: 'success' | 'error' | 'info' | 'warn', title: string, text?: string) => void;
};

type UsageFilter = 'all' | 'used_today' | 'exhausted' | 'no_limit';

export default function AdminSulTeXTab({
  catalog,
  users,
  cairoDate,
  defaultLimit,
  support,
  busy,
  setBusy,
  onRequestPreview,
  onRefresh,
  onUnauthorized,
  notify,
}: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<UsageFilter>('all');

  const [limitTarget, setLimitTarget] = useState<AdminSulTeXUserItem | null>(null);
  const [limitInput, setLimitInput] = useState('');
  const [limitError, setLimitError] = useState<string | null>(null);

  const groupMap = useMemo(() => new Map(catalog.groups.map((g) => [g.id, g.name])), [catalog.groups]);
  const sectionMap = useMemo(() => new Map(catalog.sections.map((s) => [s.id, s.number])), [catalog.sections]);

  const stats = useMemo(() => {
    let totalUsedToday = 0;
    let exhaustedCount = 0;
    let noLimitCount = 0;
    for (const u of users) {
      totalUsedToday += u.usedToday;
      if (u.noLimit) {
        noLimitCount += 1;
      } else if (u.remainingToday === 0) {
        exhaustedCount += 1;
      }
    }
    return { totalUsedToday, exhaustedCount, noLimitCount };
  }, [users]);

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (filter === 'used_today' && u.usedToday === 0) return false;
      if (filter === 'exhausted' && (u.noLimit || u.remainingToday !== 0)) return false;
      if (filter === 'no_limit' && !u.noLimit) return false;
      const gName = groupMap.get(u.groupId) ?? '';
      return matchesMultiFieldQuery(query, [u.fullName, u.universityCode, `مجموعة ${gName}`]);
    });
  }, [users, filter, query, groupMap]);

  function openLimitModal(u: AdminSulTeXUserItem) {
    setLimitTarget(u);
    setLimitInput(String(u.dailyLimit ?? defaultLimit));
    setLimitError(null);
  }

  function requestResetToday(u: AdminSulTeXUserItem) {
    const activeLimit = u.noLimit ? 'بلا حدود (No Limit)' : String(u.effectiveLimit);
    onRequestPreview({
      title: 'تأكيد تصفير عداد SulTeX لليوم',
      subtitle: `${u.fullName} — كود ${u.universityCode}`,
      diffs: [
        {
          label: `استهلاك يوم ${cairoDate || u.cairoDate}`,
          before: `${u.usedToday} رسائل`,
          after: '0 رسائل',
        },
        {
          label: 'الحد المتاح بعد التصفير',
          before: u.noLimit ? 'بلا حدود' : `${u.remainingToday ?? 0} من ${activeLimit}`,
          after: u.noLimit ? 'بلا حدود' : `${activeLimit} من ${activeLimit}`,
        },
      ],
      warnings: ['سيتم تصفير عداد اليوم لهذا الطالب فقط دون التأثير على أي مستخدم آخر أو باقي السجلات.'],
      confirmLabel: 'تصفير عداد اليوم',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch<AdminSulTeXUserItem>(
          `/api/admin/sultex/${u.universityCode}`,
          { method: 'PATCH', body: JSON.stringify({ action: 'reset_today' }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) return notify('error', 'تعذّر تصفير عداد SulTeX', res.message);
        notify('success', 'تم تصفير عداد اليوم في SulTeX', `${u.fullName} (${u.universityCode})`);
        await onRefresh();
      },
    });
  }

  function submitLimitModal(e: FormEvent) {
    e.preventDefault();
    if (!limitTarget) return;

    const trimmed = limitInput.trim();
    const num = Number(trimmed);
    if (!trimmed || !Number.isInteger(num) || num < 1 || num > SULTEX_MAX_CUSTOM_LIMIT) {
      setLimitError(`أدخل رقماً صحيحاً بين 1 و ${SULTEX_MAX_CUSTOM_LIMIT}.`);
      return;
    }

    const target = limitTarget;
    const isDefaultVal = num === SULTEX_DAILY_LIMIT;
    const payloadLimit = isDefaultVal ? null : num;
    const warnings: string[] = [];
    if (target.noLimit) {
      warnings.push('تعيين حد يومي رقمي سيُوقف وضع No Limit تلقائياً لهذا الطالب ويطبّق الحد المحدد.');
    }

    setLimitTarget(null);
    onRequestPreview({
      title: 'معاينة تعديل الليمت اليومي في SulTeX',
      subtitle: `${target.fullName} — كود ${target.universityCode}`,
      diffs: [
        {
          label: 'الليمت اليومي في SulTeX',
          before: target.noLimit ? 'بلا حدود (No Limit)' : `${target.effectiveLimit} طلب/يوم`,
          after: `${num} طلب/يوم${isDefaultVal ? ' (الافتراضي)' : ' (مخصص)'}`,
        },
      ],
      warnings,
      confirmLabel: 'حفظ الليمت الجديد',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch<AdminSulTeXUserItem>(
          `/api/admin/sultex/${target.universityCode}`,
          { method: 'PATCH', body: JSON.stringify({ action: 'set_limit', dailyLimit: payloadLimit }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) return notify('error', 'تعذّر تعديل الليمت اليومي', res.message);
        notify('success', `تم تعيين حد SulTeX إلى ${num} طلب/يوم`, `${target.fullName} (${target.universityCode})`);
        await onRefresh();
      },
    });
  }

  function requestToggleNoLimit(u: AdminSulTeXUserItem) {
    const nextNoLimit = !u.noLimit;
    onRequestPreview({
      title: nextNoLimit ? 'تفعيل وضع بلا حدود (No Limit)' : 'إيقاف وضع بلا حدود (No Limit)',
      subtitle: `${u.fullName} — كود ${u.universityCode}`,
      diffs: [
        {
          label: 'وضع الحصة في SulTeX',
          before: u.noLimit ? 'بلا حدود (No Limit)' : `محدد (${u.effectiveLimit} طلب/يوم)`,
          after: nextNoLimit ? 'بلا حدود (No Limit)' : `محدد (${u.effectiveLimit} طلب/يوم)`,
        },
      ],
      warnings: nextNoLimit
        ? ['سيتمكن الطالب من استخدام SulTeX بعدد غير محدود من الطلبات مع استمرار تسجيل الإحصاء الفعلي للاستخدام.']
        : [`سيعود الطالب إلى الحد اليومي (${u.effectiveLimit} طلب/يوم).`],
      confirmLabel: nextNoLimit ? 'تفعيل No Limit' : 'إيقاف No Limit',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch<AdminSulTeXUserItem>(
          `/api/admin/sultex/${u.universityCode}`,
          { method: 'PATCH', body: JSON.stringify({ action: 'set_no_limit', noLimit: nextNoLimit }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) return notify('error', 'تعذّر تحديث وضع No Limit', res.message);
        notify(
          'success',
          nextNoLimit ? 'تم تفعيل وضع No Limit' : 'تم إيقاف وضع No Limit',
          `${u.fullName} (${u.universityCode})`,
        );
        await onRefresh();
      },
    });
  }

  const migrationMissing = support && (!support.usageTableReady || !support.quotaTableReady);

  return (
    <div className="flex flex-col gap-4">
      {migrationMissing ? (
        <div className="auth-status-banner items-start" data-tone="warn" role="alert">
          <IconAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="text-xs">
            <p className="font-bold">يتطلب تفعيل تحكم SulTeX الكامل تطبيق migration-006-sultex-admin-controls.sql على Supabase.</p>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="kpi-card">
          <p className="text-xs text-slate-400">تاريخ القاهرة الحالي</p>
          <p className="mt-1 text-base font-bold text-slate-100 tabular-nums" dir="ltr">
            {cairoDate || '—'}
          </p>
          <p className="text-[11px] text-slate-400">الليمت الافتراضي: {defaultLimit} طلب/يوم</p>
        </div>
        <div className="kpi-card">
          <p className="text-xs text-slate-400">إجمالي طلبات اليوم</p>
          <p className="mt-1 text-xl font-bold text-sky-300 tabular-nums">{stats.totalUsedToday}</p>
          <p className="text-[11px] text-slate-400">بين {users.length} طالب</p>
        </div>
        <div className="kpi-card">
          <p className="text-xs text-slate-400">استنفدوا حصة اليوم</p>
          <p className="mt-1 text-xl font-bold text-amber-300 tabular-nums">{stats.exhaustedCount}</p>
          <p className="text-[11px] text-slate-400">متبقي 0 اليوم</p>
        </div>
        <div className="kpi-card">
          <p className="text-xs text-slate-400">وضع No Limit</p>
          <p className="mt-1 text-xl font-bold text-emerald-300 tabular-nums">{stats.noLimitCount}</p>
          <p className="text-[11px] text-slate-400">مفعّل حالياً</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[230px] flex-1">
          <IconSearch className="pointer-events-none absolute inset-y-0 start-3 my-auto h-4 w-4 text-slate-400" />
          <input
            className="input ps-9 text-sm"
            placeholder="ابحث بالاسم أو الكود الجامعي (9 أرقام)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="بحث في استخدام SulTeX"
          />
        </div>

        <select
          className="input w-48 text-sm"
          value={filter}
          onChange={(e) => setFilter(e.target.value as UsageFilter)}
          aria-label="تصفية حسب استخدام SulTeX"
        >
          <option value="all">كل المستخدمين ({users.length})</option>
          <option value="used_today">استخدموا اليوم</option>
          <option value="exhausted">استنفدوا الحد اليومي</option>
          <option value="no_limit">بلا حدود (No Limit)</option>
        </select>
      </div>

      {filteredUsers.length === 0 ? (
        <EmptyState
          title="لا يوجد مستخدمون مطابقون للبحث"
          hint="يظهر هنا كل الطلاب المسجلين لمتابعة استهلاكهم اليومي في SulTeX والتحكم في حدودهم."
        />
      ) : (
        <div className="table-scroll">
          <table className="table-std text-sm">
            <thead>
              <tr>
                <th>الطالب والكود</th>
                <th>المجموعة / الحالة</th>
                <th>استهلاك اليوم</th>
                <th>الحد اليومي</th>
                <th>التحكم في الحصة (SulTeX)</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.map((u) => {
                const badgeTone = u.noLimit
                  ? 'available'
                  : u.remainingToday === 0
                    ? 'closed'
                    : (u.remainingToday ?? defaultLimit) <= 2
                      ? 'low'
                      : 'available';

                return (
                  <tr key={u.studentId}>
                    <td>
                      <p className="font-semibold text-slate-100">{u.fullName}</p>
                      <p className="tabular-nums text-xs text-slate-300" dir="ltr">
                        {u.universityCode}
                      </p>
                    </td>
                    <td>
                      <p className="tabular-nums text-xs text-slate-300">
                        مجموعة {groupMap.get(u.groupId) ?? u.groupId} · سكشن {sectionMap.get(u.sectionId) ?? u.sectionId}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {u.accessRole === 'restricted' ? (
                          <span className="badge" data-status="closed">
                            {ACCESS_ROLE_LABEL[u.accessRole]}
                          </span>
                        ) : (
                          <span className="kind-pill" data-kind={u.accessRole === 'delegate' ? 'lecture' : 'section'}>
                            {ACCESS_ROLE_LABEL[u.accessRole]}
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      <span className="tabular-nums text-base font-bold text-slate-100">{u.usedToday}</span>
                      <span className="ms-1 text-xs text-slate-400">طلب اليوم</span>
                    </td>
                    <td>
                      {u.noLimit ? (
                        <span className="badge" data-status="available">
                          بلا حدود (No Limit)
                        </span>
                      ) : (
                        <div className="flex flex-col gap-1">
                          <span className="badge w-fit tabular-nums" data-status={badgeTone}>
                            المتبقي {u.remainingToday}/{u.effectiveLimit}
                          </span>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            {u.dailyLimit !== null ? `حد مخصص: ${u.dailyLimit}` : `الحد الافتراضي: ${defaultLimit}`}
                          </span>
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          className="btn btn-ghost px-2.5 py-1 text-xs"
                          disabled={busy}
                          onClick={() => requestResetToday(u)}
                        >
                          تصفير عداد اليوم
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost px-2.5 py-1 text-xs"
                          disabled={busy}
                          onClick={() => openLimitModal(u)}
                        >
                          تعديل الليمت
                        </button>
                        <button
                          type="button"
                          className={u.noLimit ? 'btn btn-accent px-2.5 py-1 text-xs' : 'btn btn-ghost px-2.5 py-1 text-xs'}
                          disabled={busy}
                          onClick={() => requestToggleNoLimit(u)}
                        >
                          <IconSpark className="h-3.5 w-3.5" />
                          <span>{u.noLimit ? 'إيقاف No Limit' : 'تفعيل No Limit'}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={limitTarget !== null}
        onClose={() => setLimitTarget(null)}
        title={limitTarget ? `تعديل الليمت اليومي — ${limitTarget.fullName}` : 'تعديل الليمت اليومي'}
        busy={busy}
      >
        {limitTarget ? (
          <form onSubmit={submitLimitModal} className="flex flex-col gap-4">
            <div className="rounded-xl border border-slate-700/60 bg-slate-900/60 p-3 text-xs text-slate-300">
              <p className="tabular-nums">
                الكود الجامعي: <strong className="text-slate-100">{limitTarget.universityCode}</strong> · استهلاك اليوم:{' '}
                <strong className="text-sky-300">{limitTarget.usedToday}</strong>
              </p>
              <p className="mt-1 text-slate-400">
                أدخل الحد اليومي المسموح به لهذا الطالب في SulTeX (من 1 إلى {SULTEX_MAX_CUSTOM_LIMIT} طلب يومياً بتوقيت القاهرة).
              </p>
            </div>

            <Field label="الليمت اليومي المخصص" hint="أمثلة: 7 (الافتراضي)، 15، 30، أو حتى 500">
              <input
                type="number"
                min={1}
                max={SULTEX_MAX_CUSTOM_LIMIT}
                step={1}
                dir="ltr"
                className="input tabular-nums"
                value={limitInput}
                onChange={(e) => {
                  setLimitError(null);
                  setLimitInput(e.target.value);
                }}
                data-autofocus
                required
              />
            </Field>

            <div className="flex flex-wrap gap-1.5" aria-label="اختصارات سريعة للحد اليومي">
              {[SULTEX_DAILY_LIMIT, 15, 30, 50].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="btn btn-ghost px-2.5 py-1 text-xs tabular-nums"
                  onClick={() => {
                    setLimitError(null);
                    setLimitInput(String(preset));
                  }}
                >
                  {preset === SULTEX_DAILY_LIMIT ? `${preset} (الافتراضي)` : preset}
                </button>
              ))}
            </div>

            {limitError ? (
              <p role="alert" className="text-xs font-medium" style={{ color: 'var(--full)' }}>
                {limitError}
              </p>
            ) : null}

            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost" onClick={() => setLimitTarget(null)}>
                إلغاء
              </button>
              <button type="submit" className="btn btn-accent">
                معاينة وتأكيد الليمت
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  );
}
