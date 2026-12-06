'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import AdminLogoutButton from '@/components/AdminLogoutButton';
import { IconBook, IconCalendar, IconHistory, IconLayers, IconSpark, IconUsers } from '@/components/Icons';
import SmartSearchInput from '@/components/SmartSearchInput';
import { useToast } from '@/components/ToastProvider';
import { ErrorState, Skeleton } from '@/components/ui';
import type { SlotKind, SlotRow, SlotStatus } from '@/lib/database.types';
import { DAYS, KIND_LABEL, PERIOD_BLOCKS, deriveSlotStatus, getPeriodBlock } from '@/lib/schedule';
import { buildSearchSuggestions, matchesMultiFieldQuery, slotSearchFields } from '@/lib/search';
import type { SearchSuggestion } from '@/lib/search';
import { fetchCatalog, fetchSlots } from '@/lib/services';
import type { Catalog } from '@/lib/services';
import { getBrowserClient } from '@/lib/supabase/client';
import type { AdminSulTeXUserItem } from '@/lib/sultex-types';
import AdminAuditTab from './AdminAuditTab';
import AdminCatalogTab from './AdminCatalogTab';
import AdminGroupsTab from './AdminGroupsTab';
import AdminSlotsTab from './AdminSlotsTab';
import AdminSulTeXTab from './AdminSulTeXTab';
import AdminUsersTab from './AdminUsersTab';
import PreviewConfirmModal from './PreviewConfirmModal';
import type { PreviewConfirmState } from './PreviewConfirmModal';
import { adminFetch } from './api-client';
import type { AdminAuditItem, AdminStudentItem, MigrationSupportState } from './api-client';

type TabId = 'slots' | 'catalog' | 'groups' | 'users' | 'sultex' | 'audit';

export default function AdminWorkspace({ onLoggedOut }: { onLoggedOut: () => void }) {
  const db = getBrowserClient();
  const { push } = useToast();

  const [tab, setTab] = useState<TabId>('slots');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [slots, setSlots] = useState<SlotRow[]>([]);
  const [students, setStudents] = useState<AdminStudentItem[]>([]);
  const [sultexUsers, setSultexUsers] = useState<AdminSulTeXUserItem[]>([]);
  const [sultexCairoDate, setSultexCairoDate] = useState('');
  const [sultexDefaultLimit, setSultexDefaultLimit] = useState(7);
  const [sultexSupport, setSultexSupport] = useState<{ usageTableReady: boolean; quotaTableReady: boolean } | null>(null);
  const [auditLogs, setAuditLogs] = useState<AdminAuditItem[]>([]);
  const [auditReady, setAuditReady] = useState(false);
  const [support, setSupport] = useState<MigrationSupportState | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterGroup, setFilterGroup] = useState('');
  const [filterSection, setFilterSection] = useState('');
  const [filterDay, setFilterDay] = useState('');
  const [filterKind, setFilterKind] = useState<'' | SlotKind>('');
  const [filterBlock, setFilterBlock] = useState('');
  const [filterStatus, setFilterStatus] = useState<'' | SlotStatus>('');

  const [previewState, setPreviewState] = useState<PreviewConfirmState | null>(null);

  const notify = useCallback(
    (tone: 'success' | 'error' | 'info' | 'warn', title: string, text?: string) => {
      push({ tone, title, text });
    },
    [push],
  );

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [cat, sl, usersRes, sultexRes, auditRes] = await Promise.all([
        fetchCatalog(db),
        fetchSlots(db),
        adminFetch<AdminStudentItem[]>('/api/admin/users', {}, onLoggedOut),
        adminFetch<AdminSulTeXUserItem[]>('/api/admin/sultex', {}, onLoggedOut),
        adminFetch<AdminAuditItem[]>('/api/admin/audit', {}, onLoggedOut),
      ]);

      setCatalog(cat);
      setSlots(sl);

      if (usersRes.ok) {
        setStudents(Array.isArray(usersRes.data) ? usersRes.data : []);
      } else if (usersRes.status !== 401) {
        notify('error', 'تعذّر تحميل قائمة المستخدمين', usersRes.message);
      }
      if (sultexRes.ok) {
        setSultexUsers(Array.isArray(sultexRes.data) ? sultexRes.data : []);
        const extra = sultexRes.extra;
        if (typeof extra?.cairoDate === 'string') setSultexCairoDate(extra.cairoDate);
        if (typeof extra?.defaultLimit === 'number') setSultexDefaultLimit(extra.defaultLimit);
        if (extra?.support && typeof extra.support === 'object') {
          setSultexSupport(extra.support as { usageTableReady: boolean; quotaTableReady: boolean });
        }
      } else if (sultexRes.status !== 401) {
        notify('error', 'تعذّر تحميل بيانات SulTeX', sultexRes.message);
      }
      if (auditRes.ok) {
        setAuditLogs(Array.isArray(auditRes.data) ? auditRes.data : []);
        const extra = auditRes.extra;
        setAuditReady(Boolean(extra?.auditTableReady));
        if (extra?.support && typeof extra.support === 'object') {
          setSupport(extra.support as MigrationSupportState);
        }
      } else if (auditRes.status !== 401) {
        notify('error', 'تعذّر تحميل سجل التدقيق', auditRes.message);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذّر تحميل بيانات لوحة التحكم.');
    } finally {
      setLoading(false);
    }
  }, [db, notify, onLoggedOut]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const subjectById = useMemo(() => new Map(catalog?.subjects.map((s) => [s.id, s.name]) ?? []), [catalog]);
  const staffById = useMemo(() => new Map(catalog?.staff.map((s) => [s.id, s.full_name]) ?? []), [catalog]);
  const groupById = useMemo(() => new Map(catalog?.groups.map((g) => [g.id, g.name]) ?? []), [catalog]);

  const uniqueRooms = useMemo(() => Array.from(new Set(slots.map((s) => s.room))), [slots]);

  const searchSuggestions = useMemo(() => {
    if (!catalog) return [];
    return buildSearchSuggestions(searchQuery, catalog, uniqueRooms, { limit: 8 });
  }, [catalog, searchQuery, uniqueRooms]);

  const sectionsForGroupFilter = useMemo(
    () => (catalog?.sections ?? []).filter((s) => !filterGroup || String(s.group_id) === filterGroup),
    [catalog, filterGroup],
  );

  const filteredSlots = useMemo(() => {
    return slots.filter((s) => {
      if (filterGroup && String(s.group_id) !== filterGroup) return false;
      if (filterSection && String(s.section_id ?? '') !== filterSection) return false;
      if (filterDay && String(s.day) !== filterDay) return false;
      if (filterKind && s.kind !== filterKind) return false;
      if (filterBlock && getPeriodBlock(s.period)?.id !== filterBlock) return false;
      if (filterStatus && deriveSlotStatus(s) !== filterStatus) return false;

      if (searchQuery.trim()) {
        const fields = slotSearchFields({
          subjectName: subjectById.get(s.subject_id),
          staffName: staffById.get(s.staff_id),
          room: s.room,
          groupName: groupById.get(s.group_id),
          kind: s.kind,
        });
        if (!matchesMultiFieldQuery(searchQuery, fields)) return false;
      }
      return true;
    });
  }, [
    slots,
    filterGroup,
    filterSection,
    filterDay,
    filterKind,
    filterBlock,
    filterStatus,
    searchQuery,
    subjectById,
    staffById,
    groupById,
  ]);

  const kpis = useMemo(() => {
    const totalSlots = slots.length;
    const openSlots = slots.filter((s) => s.is_open).length;
    const totalEnrolled = slots.reduce((sum, s) => sum + s.enrolled_count, 0);
    const totalCapacity = slots.reduce((sum, s) => sum + s.capacity, 0);
    const occupancyPct = totalCapacity > 0 ? Math.round((totalEnrolled / totalCapacity) * 100) : 0;
    return { totalSlots, openSlots, totalEnrolled, occupancyPct, studentsCount: students.length };
  }, [slots, students.length]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() || filterGroup || filterSection || filterDay || filterKind || filterBlock || filterStatus,
  );

  function resetFilters() {
    setSearchQuery('');
    setFilterGroup('');
    setFilterSection('');
    setFilterDay('');
    setFilterKind('');
    setFilterBlock('');
    setFilterStatus('');
  }

  function handleSuggestionSelect(item: SearchSuggestion) {
    setSearchQuery(item.queryValue);
  }

  async function executeConfirmedPreview() {
    if (!previewState) return;
    await previewState.onConfirm();
    setPreviewState(null);
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-24" />
        <Skeleton className="h-20" />
        <Skeleton className="h-80" />
      </div>
    );
  }

  if (error || !catalog) {
    return <ErrorState message={error ?? 'تعذّر تحميل بيانات الإدارة.'} onRetry={() => void loadAll()} />;
  }

  const tabs: { id: TabId; label: string; icon: typeof IconCalendar }[] = [
    { id: 'slots', label: 'المواعيد والفترات', icon: IconCalendar },
    { id: 'catalog', label: 'المواد والدكاترة', icon: IconBook },
    { id: 'groups', label: 'المجموعات والسكاشن والليمت', icon: IconLayers },
    { id: 'users', label: 'المستخدمون والصلاحيات', icon: IconUsers },
    { id: 'sultex', label: 'SulTeX', icon: IconSpark },
    { id: 'audit', label: 'سجل التغييرات والأمان', icon: IconHistory },
  ];

  return (
    <div className="flex flex-col gap-4">
      <header className="admin-glass-panel">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-100">لوحة التحكم والإدارة الأكاديمية</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              إدارة المواعيد والمواد والمجموعات وصلاحيات الطلاب مع معاينة قبل الحفظ وسجل تدقيق كامل.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/" className="btn btn-ghost text-xs">
              واجهة الطلاب
            </Link>
            <button type="button" className="btn btn-ghost text-xs" onClick={() => void loadAll()} disabled={busy}>
              تحديث البيانات
            </button>
            <AdminLogoutButton />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="kpi-card">
            <p className="text-xs text-slate-400">إجمالي المواعيد</p>
            <p className="mt-1 text-xl font-bold text-slate-100 tabular-nums">{kpis.totalSlots}</p>
            <p className="text-[11px] text-sky-300 tabular-nums">مفتوح: {kpis.openSlots}</p>
          </div>
          <div className="kpi-card">
            <p className="text-xs text-slate-400">إجمالي التسكين</p>
            <p className="mt-1 text-xl font-bold text-slate-100 tabular-nums">{kpis.totalEnrolled}</p>
            <p className="text-[11px] text-slate-400 tabular-nums">نسبة الإشغال: {kpis.occupancyPct}%</p>
          </div>
          <div className="kpi-card">
            <p className="text-xs text-slate-400">الطلاب المسجلون</p>
            <p className="mt-1 text-xl font-bold text-slate-100 tabular-nums">{kpis.studentsCount}</p>
            <p className="text-[11px] text-slate-400 tabular-nums">المجموعات: {catalog.groups.length}</p>
          </div>
          <div className="kpi-card">
            <p className="text-xs text-slate-400">المواد وهيئة التدريس</p>
            <p className="mt-1 text-xl font-bold text-slate-100 tabular-nums">
              {catalog.subjects.length} / {catalog.staff.length}
            </p>
            <p className="text-[11px] text-slate-400">مادة / مسؤول</p>
          </div>
        </div>
      </header>

      <section className="admin-glass-panel flex flex-col gap-3" aria-label="البحث الذكي والتصفية السريعة">
        <SmartSearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          suggestions={searchSuggestions}
          onSelectSuggestion={handleSuggestionSelect}
          placeholder="ابحث بذكاء في المواد، الدكاترة، المعيدين أو القاعات (يدعم تطبيع الهمزات والخطأ الإملائي البسيط)..."
          ariaLabel="بحث ذكي في لوحة التحكم"
        />

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-7">
          <select
            className="input py-2 text-xs"
            value={filterGroup}
            onChange={(e) => {
              setFilterGroup(e.target.value);
              setFilterSection('');
            }}
            aria-label="تصفية بالمجموعة"
          >
            <option value="">كل المجموعات</option>
            {catalog.groups.map((g) => (
              <option key={g.id} value={g.id}>
                مجموعة {g.name}
              </option>
            ))}
          </select>

          <select
            className="input py-2 text-xs"
            value={filterSection}
            onChange={(e) => setFilterSection(e.target.value)}
            aria-label="تصفية بالسكشن"
          >
            <option value="">كل السكاشن</option>
            {sectionsForGroupFilter.map((s) => (
              <option key={s.id} value={s.id}>
                سكشن {s.number}
              </option>
            ))}
          </select>

          <select
            className="input py-2 text-xs"
            value={filterDay}
            onChange={(e) => setFilterDay(e.target.value)}
            aria-label="تصفية باليوم"
          >
            <option value="">كل الأيام</option>
            {DAYS.map((d) => (
              <option key={d.index} value={d.index}>
                {d.label}
              </option>
            ))}
          </select>

          <select
            className="input py-2 text-xs"
            value={filterBlock}
            onChange={(e) => setFilterBlock(e.target.value)}
            aria-label="تصفية بالفترة المزدوجة"
          >
            <option value="">كل الفترات (1-8)</option>
            {PERIOD_BLOCKS.map((b) => (
              <option key={b.id} value={b.id}>
                فترة {b.label} ({b.start} - {b.end})
              </option>
            ))}
          </select>

          <select
            className="input py-2 text-xs"
            value={filterKind}
            onChange={(e) => setFilterKind(e.target.value as '' | SlotKind)}
            aria-label="تصفية بالنوع"
          >
            <option value="">الكل (محاضرة وسكشن)</option>
            <option value="lecture">{KIND_LABEL.lecture}</option>
            <option value="section">{KIND_LABEL.section}</option>
          </select>

          <select
            className="input py-2 text-xs"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as '' | SlotStatus)}
            aria-label="تصفية بالحالة"
          >
            <option value="">كل الحالات</option>
            <option value="available">متاح</option>
            <option value="full">ممتلئ</option>
            <option value="closed">مغلق</option>
          </select>

          <button type="button" className="btn btn-ghost py-2 text-xs" onClick={resetFilters} disabled={!hasActiveFilters}>
            إعادة ضبط الفلاتر
          </button>
        </div>
      </section>

      <nav className="tabs" role="tablist" aria-label="أقسام لوحة التحكم">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              className="tab inline-flex shrink-0 items-center gap-2 whitespace-nowrap"
              onClick={() => setTab(item.id)}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <section className="admin-glass-panel" role="tabpanel">
        {tab === 'slots' ? (
          <AdminSlotsTab
            catalog={catalog}
            allSlots={slots}
            filteredSlots={filteredSlots}
            busy={busy}
            setBusy={setBusy}
            onRequestPreview={setPreviewState}
            onRefresh={loadAll}
            onUnauthorized={onLoggedOut}
            notify={notify}
          />
        ) : null}

        {tab === 'catalog' ? (
          <AdminCatalogTab
            catalog={catalog}
            allSlots={slots}
            searchQuery={searchQuery}
            busy={busy}
            setBusy={setBusy}
            onRequestPreview={setPreviewState}
            onRefresh={loadAll}
            onUnauthorized={onLoggedOut}
            notify={notify}
          />
        ) : null}

        {tab === 'groups' ? (
          <AdminGroupsTab
            catalog={catalog}
            filteredSlots={filteredSlots}
            support={support}
            busy={busy}
            setBusy={setBusy}
            onRequestPreview={setPreviewState}
            onRefresh={loadAll}
            onUnauthorized={onLoggedOut}
            notify={notify}
          />
        ) : null}

        {tab === 'users' ? (
          <AdminUsersTab
            catalog={catalog}
            students={students}
            support={support}
            busy={busy}
            setBusy={setBusy}
            onRequestPreview={setPreviewState}
            onRefresh={loadAll}
            onUnauthorized={onLoggedOut}
            notify={notify}
          />
        ) : null}

        {tab === 'sultex' ? (
          <AdminSulTeXTab
            catalog={catalog}
            users={sultexUsers}
            cairoDate={sultexCairoDate}
            defaultLimit={sultexDefaultLimit}
            support={sultexSupport}
            busy={busy}
            setBusy={setBusy}
            onRequestPreview={setPreviewState}
            onRefresh={loadAll}
            onUnauthorized={onLoggedOut}
            notify={notify}
          />
        ) : null}

        {tab === 'audit' ? (
          <AdminAuditTab logs={auditLogs} auditTableReady={auditReady} support={support} onRefresh={loadAll} />
        ) : null}
      </section>

      <PreviewConfirmModal
        state={previewState}
        busy={busy}
        onClose={() => {
          if (!busy) setPreviewState(null);
        }}
      />
    </div>
  );
}
