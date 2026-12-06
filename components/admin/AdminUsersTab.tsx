'use client';

import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  IconAlert,
  IconCheck,
  IconCopy,
  IconDevice,
  IconEye,
  IconEyeOff,
  IconLock,
  IconSearch,
  IconShield,
  IconTrash,
} from '@/components/Icons';
import PasswordStrengthMeter from '@/components/scheduler/PasswordStrengthMeter';
import { EmptyState, Field, Modal } from '@/components/ui';
import type { StudentAccessRole } from '@/lib/database.types';
import { matchesMultiFieldQuery } from '@/lib/search';
import type { Catalog } from '@/lib/services';
import {
  detectDisallowedCodeReason,
  detectDisallowedPasswordReason,
  RESTRICTED_STUDENT_MESSAGE,
  STUDENT_CODE_LENGTH,
  STUDENT_PASSWORD_LENGTH,
  validateStudentCode,
  validateStudentPassword,
} from '@/lib/student-validation';
import type { PreviewConfirmState } from './PreviewConfirmModal';
import { ACCESS_ROLE_LABEL, adminFetch, formatArabicTimestamp } from './api-client';
import type { AdminDeviceItem, AdminDiffRow, AdminStudentItem, MigrationSupportState } from './api-client';

type Props = {
  catalog: Catalog;
  students: AdminStudentItem[];
  devices: AdminDeviceItem[];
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
  devices,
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

  const [quickCodeInput, setQuickCodeInput] = useState('');
  const [quickCodeNotice, setQuickCodeNotice] = useState<string | null>(null);
  const [passwordTarget, setPasswordTarget] = useState<AdminStudentItem | null>(null);
  const [passwordMode, setPasswordMode] = useState<'reset' | 'set'>('reset');
  const [tempPassword, setTempPassword] = useState('');
  const [tempPasswordWarning, setTempPasswordWarning] = useState<string | null>(null);
  const [showTempPassword, setShowTempPassword] = useState(false);
  const [revealedReset, setRevealedReset] = useState<{
    fullName: string;
    universityCode: string;
    resetCode: string;
    expiresAt: string | null;
  } | null>(null);
  const [copiedReset, setCopiedReset] = useState(false);
  const [deviceFilter, setDeviceFilter] = useState<'all' | 'blocked'>('all');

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

  const filteredDevices = useMemo(() => {
    if (deviceFilter === 'blocked') return devices.filter((d) => d.isBlocked);
    return devices;
  }, [devices, deviceFilter]);

  async function copyRecoveryCode(text: string) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedReset(true);
      notify('success', 'تم نسخ كود الاستعادة المؤقت');
    } else {
      notify('warn', 'حدّد الكود وانسخه يدوياً');
    }
  }

  function requestResetDevice(dev: AdminDeviceItem) {
    onRequestPreview({
      title: 'معاينة تصفير عداد تسجيلات الجهاز',
      subtitle: `جهاز #${dev.shortId} (${dev.usedCount}/${dev.maxAccounts} حسابات مسجلة)`,
      diffs: [
        {
          label: 'عداد الحسابات المسموحة للجهاز',
          before: `${dev.usedCount} من ${dev.maxAccounts}`,
          after: `0 من ${dev.maxAccounts} (إعادة إتاحة التسجيل)`,
        },
        {
          label: 'بيانات الطلاب والجداول الحالية',
          before: 'محفوظة بالكامل',
          after: 'تبقى كما هي دون حذف أو تعطيل أي حساب',
        },
      ],
      warnings: [
        'سيتم تصفير عداد الجهاز وتسجيل العملية في admin_audit_logs فقط دون مسح أو تعطيل أي بيانات طلاب أو جداول.',
      ],
      confirmLabel: 'تصفير عداد الجهاز',
      danger: false,
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          '/api/admin/devices/reset',
          { method: 'POST', body: JSON.stringify({ rateKey: dev.rateKey, linkedKeys: dev.linkedKeys }) },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) return notify('error', 'تعذّر تصفير عداد الجهاز', res.message);
        notify('success', 'تم تصفير عداد الجهاز بنجاح', `جهاز #${dev.shortId}`);
        await onRefresh();
      },
    });
  }

  function openEdit(st: AdminStudentItem) {
    setEditing(st);
    setFullName(st.full_name);
    setGroupId(String(st.group_id));
    setSectionId(String(st.section_id));
    setAccessRole(st.access_role);
    setIsActive(st.is_active);
  }

  function openPasswordModal(st: AdminStudentItem) {
    setPasswordTarget(st);
    setPasswordMode('reset');
    setTempPassword('');
    setTempPasswordWarning(null);
    setShowTempPassword(false);
  }

  function requestDeleteStudent(st: AdminStudentItem) {
    const gName = groupMap.get(st.group_id) ?? st.group_id;
    const sNum = sectionMap.get(st.section_id) ?? st.section_id;
    onRequestPreview({
      title: 'حذف حساب الطالب نهائياً',
      subtitle: `${st.full_name} — كود ${st.university_code}`,
      diffs: [
        { label: 'حساب الطالب', before: `مجموعة ${gName} · سكشن ${sNum}`, after: 'محذوف نهائياً من النظام' },
        { label: 'التسجيلات والمواد المرتبطة', before: `${st.enrollments_count} مادة مسجلة`, after: 'تُحذف وتتحرر مقاعدها تلقائياً' },
      ],
      warnings: [
        'هذا الإجراء نهائي ولا يمكن التراجع عنه: سيتم حذف حساب الطالب وكلمة سره وجميع تسجيلاته وحصة SulTeX الخاصة به فقط دون المساس بأي طالب آخر.',
      ],
      confirmLabel: 'تأكيد الحذف النهائي',
      danger: true,
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(`/api/admin/users/${st.id}`, { method: 'DELETE' }, onUnauthorized);
        setBusy(false);
        if (!res.ok) return notify('error', 'تعذّر حذف حساب الطالب', res.message);
        notify('success', 'تم حذف حساب الطالب نهائياً', `${st.full_name} (${st.university_code})`);
        await onRefresh();
      },
    });
  }

  async function handleQuickCodeLookup(e: FormEvent) {
    e.preventDefault();
    const check = validateStudentCode(quickCodeInput);
    if (!check.ok) {
      setQuickCodeNotice(check.message);
      return;
    }
    setQuickCodeNotice(null);

    const localMatch = students.find((s) => s.university_code === check.value);
    if (localMatch) {
      openPasswordModal(localMatch);
      return;
    }

    setBusy(true);
    const res = await adminFetch<AdminStudentItem[]>(`/api/admin/users?code=${check.value}`, {}, onUnauthorized);
    setBusy(false);
    if (!res.ok) {
      notify('error', 'تعذّر البحث عن الكود', res.message);
      return;
    }
    const found = Array.isArray(res.data) ? res.data[0] : undefined;
    if (!found) {
      setQuickCodeNotice(`لا يوجد طالب مسجل حالياً بالكود ${check.value}.`);
      return;
    }
    openPasswordModal(found);
  }

  function submitPasswordAction(e: FormEvent) {
    e.preventDefault();
    if (!passwordTarget) return;

    if (passwordMode === 'set') {
      const check = validateStudentPassword(tempPassword);
      if (!check.ok) {
        setTempPasswordWarning(check.message);
        return;
      }
    }

    const warnings: string[] = [
      'سيتم زيادة session_version وإبطال جميع جلسات الدخول القديمة المفتوحة لهذا الطالب فوراً.',
    ];
    if (support && !support.studentCredentialsTable) {
      warnings.unshift('يتطلب الحفظ الفعلي تشغيل ملف migration-003-student-auth.sql في Supabase أولاً.');
    }

    const prevStatus = passwordTarget.has_password ? 'كلمة سر مفعّلة' : 'غير مفعّلة / مصفرّة';
    const nextStatus =
      passwordMode === 'reset'
        ? 'مصفرّة (سيصدر كود استعادة مؤقت من 8 خانات صالح 10 ساعات لمرة واحدة)'
        : 'كلمة سر مؤقتة جديدة (مشفّرة بـ scrypt)';

    const currentTarget = passwordTarget;
    const chosenMode = passwordMode;
    const chosenPassword = tempPassword;

    onRequestPreview({
      title: chosenMode === 'reset' ? 'معاينة تصفير كلمة سر الطالب' : 'معاينة تعيين كلمة سر مؤقتة للطالب',
      subtitle: `${currentTarget.full_name} (${currentTarget.university_code})`,
      warnings,
      diffs: [
        { label: 'حالة كلمة السر', before: prevStatus, after: nextStatus },
        {
          label: 'إصدار الجلسة (session_version)',
          before: `v${currentTarget.session_version ?? 1}`,
          after: `v${(currentTarget.session_version ?? 1) + 1} (إبطال فوري للجلسات القديمة)`,
        },
      ],
      confirmLabel: chosenMode === 'reset' ? 'اعتماد التصفير وإصدار كود الاستعادة' : 'اعتماد التعيين وإبطال الجلسات',
      danger: chosenMode === 'reset',
      onConfirm: async () => {
        setBusy(true);
        const res = await adminFetch(
          `/api/admin/users/${currentTarget.id}/password`,
          {
            method: 'POST',
            body: JSON.stringify(
              chosenMode === 'reset' ? { mode: 'reset' } : { mode: 'set', password: chosenPassword },
            ),
          },
          onUnauthorized,
        );
        setBusy(false);
        if (!res.ok) {
          notify('error', 'تعذّر تحديث كلمة السر', res.message);
          return;
        }
        const extraCode = typeof res.extra?.resetCode === 'string' ? res.extra.resetCode : null;
        const extraExp = typeof res.extra?.resetExpiresAt === 'string' ? res.extra.resetExpiresAt : null;

        setPasswordTarget(null);
        setTempPassword('');
        setQuickCodeInput('');
        if (chosenMode === 'reset' && extraCode) {
          setCopiedReset(false);
          setRevealedReset({
            fullName: currentTarget.full_name,
            universityCode: currentTarget.university_code,
            resetCode: extraCode,
            expiresAt: extraExp,
          });
        }
        notify(
          'success',
          chosenMode === 'reset' ? 'تم تصفير كلمة السر وإصدار كود الاستعادة المؤقت' : 'تم تعيين كلمة السر الجديدة وإبطال الجلسات',
        );
        await onRefresh();
      },
    });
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
            هذه اللوحة مخصّصة لمراجعة الطلاب المسجلين، تعديل المجموعة/السكشن أو الصلاحيات، وتصفير/تعيين كلمات السر المنسية مع إبطال الجلسات القديمة تلقائياً دون عرض أو استرجاع كلمة السر المشفّرة أو لمس حساب الأدمن.
          </p>
        </div>
      </div>

      {/* أداة الوصول السريع لإدارة كلمة سر كود محدد (9 أرقام) */}
      <section className="rounded-xl border border-slate-700/60 bg-slate-900/50 p-3.5" aria-label="إدارة كلمة سر طالب بالكود">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <IconLock className="h-4 w-4 text-sky-400" />
            <h3 className="text-sm font-bold text-slate-100">تصفير أو تعيين كلمة سر طالب بكود التسجيل (9 أرقام)</h3>
          </div>
          {support && !support.studentCredentialsTable ? (
            <span className="badge" data-status="closed">
              بانتظار migration-003
            </span>
          ) : null}
        </div>
        <form onSubmit={handleQuickCodeLookup} className="flex flex-wrap items-end gap-2">
          <div className="min-w-[210px] flex-1">
            <input
              type="text"
              className="input tabular-nums text-sm"
              dir="ltr"
              inputMode="numeric"
              placeholder="أدخل كود الطالب (9 أرقام إنجليزية)..."
              value={quickCodeInput}
              onChange={(e) => {
                const raw = e.target.value;
                const disallowed = detectDisallowedCodeReason(raw);
                setQuickCodeInput(raw.replace(/[^0-9]/g, '').slice(0, STUDENT_CODE_LENGTH));
                setQuickCodeNotice(disallowed);
              }}
              maxLength={STUDENT_CODE_LENGTH}
              aria-label="كود الطالب لإدارة كلمة السر"
            />
          </div>
          <button type="submit" className="btn btn-accent text-xs" disabled={busy || quickCodeInput.length !== STUDENT_CODE_LENGTH}>
            فتح إدارة كلمة السر
          </button>
        </form>
        {quickCodeNotice ? (
          <p className="mt-2 text-xs font-medium" style={{ color: 'var(--warn)' }} role="status">
            {quickCodeNotice}
          </p>
        ) : null}
      </section>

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
          <option value="restricted">مقيّد عن التسجيل</option>
        </select>
      </div>

      {filteredStudents.length === 0 ? (
        <EmptyState title="لا يوجد طلاب مطابقون للبحث" hint="تظهر هنا حسابات الطلاب بعد تسجيل دخولهم في الواجهة الرئيسية." />
      ) : (
        <div className="table-scroll">
          <table className="table-std text-sm">
            <thead>
              <tr>
                <th>الاسم</th>
                <th>الكود الجامعي</th>
                <th>المجموعة والسكشن</th>
                <th>التسجيلات</th>
                <th>كلمة السر والجلسة</th>
                <th>الصلاحية والحالة</th>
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
                    <div className="flex flex-col gap-1">
                      <span className="badge w-fit" data-status={st.has_password ? 'available' : 'closed'}>
                        {st.has_password ? 'مفعّلة (مشفّرة)' : 'مصفرّة / غير مفعّلة'}
                      </span>
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        إصدار الجلسة: v{st.session_version ?? 1}
                        {st.password_updated_at ? ` · ${formatArabicTimestamp(st.password_updated_at)}` : ''}
                      </span>
                    </div>
                  </td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {st.access_role === 'restricted' ? (
                        <span className="badge" data-status="closed">
                          {ACCESS_ROLE_LABEL[st.access_role]}
                        </span>
                      ) : (
                        <span className="kind-pill" data-kind={st.access_role === 'delegate' ? 'lecture' : 'section'}>
                          {ACCESS_ROLE_LABEL[st.access_role]}
                        </span>
                      )}
                      <span className="badge" data-status={st.is_active ? 'available' : 'closed'}>
                        {st.is_active ? 'نشط' : 'موقوف'}
                      </span>
                    </div>
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" className="btn btn-ghost px-2.5 py-1 text-xs" onClick={() => openPasswordModal(st)}>
                        كلمة السر
                      </button>
                      <button type="button" className="btn btn-ghost px-2.5 py-1 text-xs" onClick={() => openEdit(st)}>
                        إدارة
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost px-2.5 py-1 text-xs text-rose-300 hover:border-rose-400/50 hover:text-rose-200"
                        onClick={() => requestDeleteStudent(st)}
                        title="حذف الحساب نهائياً"
                      >
                        <IconTrash className="h-3.5 w-3.5" />
                        <span>حذف نهائي</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* نافذة تصفير أو تعيين كلمة السر مع إبطال الجلسات القديمة */}
      <Modal
        open={passwordTarget !== null}
        onClose={() => setPasswordTarget(null)}
        title={passwordTarget ? `كلمة السر — ${passwordTarget.full_name}` : 'إدارة كلمة السر'}
        busy={busy}
      >
        {passwordTarget ? (
          <form onSubmit={submitPasswordAction} className="flex flex-col gap-4">
            <div className="rounded-xl border border-slate-700/60 bg-slate-900/60 p-3 text-xs text-slate-300">
              <p className="tabular-nums">
                الكود الجامعي: <strong className="text-slate-100">{passwordTarget.university_code}</strong> · إصدار الجلسة الحالي:{' '}
                <strong className="text-sky-300">v{passwordTarget.session_version ?? 1}</strong>
              </p>
              <p className="mt-1 text-slate-400">
                تُحفظ كلمات السر بتشفير أحادي الاتجاه (scrypt) ولا يمكن استرجاعها؛ أي تصفير أو تعيين جديد يبطل الجلسات القديمة تلقائياً.
              </p>
            </div>

            <div className="seg w-full" role="group" aria-label="وضع إدارة كلمة السر">
              <button
                type="button"
                className="flex-1"
                aria-pressed={passwordMode === 'reset'}
                onClick={() => setPasswordMode('reset')}
              >
                تصفير كلمة السر
              </button>
              <button
                type="button"
                className="flex-1"
                aria-pressed={passwordMode === 'set'}
                onClick={() => setPasswordMode('set')}
              >
                تعيين كلمة سر مؤقتة
              </button>
            </div>

            {passwordMode === 'reset' ? (
              <p className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-200">
                سيتم مسح كلمة السر المشفّرة الحالية وإلغاء كل الجلسات المفتوحة، وإصدار كود استعادة مؤقت من 8 خانات إنجليزية صالح لمدة 10 ساعات لمرة واحدة يُعرض لك الآن لنسخه للطالب.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                <Field
                  label="كلمة السر المؤقتة الجديدة"
                  hint={`8 خانات إنجليزية بالضبط — ${tempPassword.length}/${STUDENT_PASSWORD_LENGTH}`}
                >
                  <div className="relative" dir="ltr">
                    <input
                      className="input tabular-nums pe-12"
                      dir="ltr"
                      type={showTempPassword ? 'text' : 'password'}
                      value={tempPassword}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const disallowed = detectDisallowedPasswordReason(raw);
                        const stripped = raw.replace(/[^\x21-\x7E]/g, '').slice(0, 12);
                        setTempPassword(stripped);
                        setTempPasswordWarning(
                          disallowed ??
                            (stripped.length > STUDENT_PASSWORD_LENGTH ? 'كلمة السر يجب أن تكون 8 خانات بالضبط.' : null),
                        );
                      }}
                      placeholder="Temp1234"
                      maxLength={12}
                      data-autofocus
                    />
                    <button
                      type="button"
                      className="password-eye-btn"
                      onClick={() => setShowTempPassword((v) => !v)}
                      aria-pressed={showTempPassword}
                      aria-label={showTempPassword ? 'إخفاء كلمة السر' : 'إظهار كلمة السر'}
                    >
                      {showTempPassword ? <IconEyeOff /> : <IconEye />}
                    </button>
                  </div>
                </Field>
                <PasswordStrengthMeter password={tempPassword} />
                {tempPasswordWarning ? (
                  <p className="text-xs font-medium" style={{ color: 'var(--warn)' }} role="status">
                    {tempPasswordWarning}
                  </p>
                ) : null}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost" onClick={() => setPasswordTarget(null)} disabled={busy}>
                إلغاء
              </button>
              <button type="submit" className={passwordMode === 'reset' ? 'btn btn-danger' : 'btn btn-accent'} disabled={busy}>
                {passwordMode === 'reset' ? 'معاينة التصفير' : 'معاينة التعيين'}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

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
            {accessRole === 'restricted' ? (
              <div className="auth-status-banner items-start" data-tone="danger" role="status">
                <IconAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1 text-xs">
                  <p className="font-bold">تنبيه التقييد للطالب: {RESTRICTED_STUDENT_MESSAGE}</p>
                  <p className="mt-0.5 opacity-90">
                    عند حفظ التعديل سيُمنع الحساب على السيرفر وقاعدة البيانات من الدخول أو التسجيل أو تعديل الجدول، وتُبطل جلسته النشطة فوراً.
                  </p>
                </div>
              </div>
            ) : null}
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

      {/* قسم حدود تسجيل الأجهزة وتصفير العداد (حد أقصى 3 حسابات لكل جهاز) */}
      <section className="rounded-xl border border-slate-700/60 bg-slate-900/50 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span className="glass-badge-icon mt-0.5">
              <IconDevice />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-100">حدود تسجيل الأجهزة والمتصفحات (3 حسابات/جهاز)</h3>
              <p className="text-xs text-slate-400">
                يُمنع تسجيل أكثر من 3 حسابات جديدة من نفس الجهاز أو المتصفح؛ يمكنك تصفير عداد أي جهاز هنا دون مساس بأي بيانات طلاب أو جداول.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="seg" role="group" aria-label="تصفية الأجهزة">
              <button type="button" aria-pressed={deviceFilter === 'all'} onClick={() => setDeviceFilter('all')}>
                الكل ({devices.length})
              </button>
              <button type="button" aria-pressed={deviceFilter === 'blocked'} onClick={() => setDeviceFilter('blocked')}>
                بلغ الحد ({devices.filter((d) => d.isBlocked).length})
              </button>
            </div>
          </div>
        </div>

        {filteredDevices.length === 0 ? (
          <EmptyState
            title="لا توجد سجلات تسجيل أجهزة حالياً"
            hint="عند تسجيل طلاب جدد بعد تفعيل قيد الأجهزة، ستظهر بصمات الأجهزة وعدد الحسابات المسجلة من كل جهاز مع زر التصفير الفوري."
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredDevices.map((dev) => (
              <div
                key={dev.rateKey}
                className="flex flex-col justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-100 tabular-nums" dir="ltr">
                      Device #{dev.shortId}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                      آخر نشاط: {formatArabicTimestamp(dev.updatedAt)}
                      {dev.lastResetAt ? ` · آخر تصفير: ${formatArabicTimestamp(dev.lastResetAt)}` : ''}
                    </p>
                  </div>
                  <span className="badge tabular-nums" data-status={dev.isBlocked ? 'closed' : 'available'}>
                    {dev.usedCount} / {dev.maxAccounts} {dev.isBlocked ? '· مكتمل الحد' : '· متاح'}
                  </span>
                </div>

                {dev.accounts.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {dev.accounts.map((acc) => (
                      <span
                        key={acc.universityCode}
                        className="rounded-lg border border-slate-800 bg-slate-900/90 px-2 py-0.5 text-[11px] text-slate-300 tabular-nums"
                      >
                        {acc.universityCode} — {acc.fullName}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">تم رصد المحاولات من بصمة هذا الجهاز/المتصفح.</p>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    className="btn btn-ghost px-3 py-1.5 text-xs"
                    onClick={() => requestResetDevice(dev)}
                    disabled={busy || dev.usedCount === 0}
                  >
                    {dev.usedCount === 0 ? 'مُصفّر بالفعل' : 'تصفير عداد الجهاز'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* نافذة عرض كود الاستعادة المؤقت لمرة واحدة (صالح 10 ساعات) */}
      <Modal
        open={revealedReset !== null}
        onClose={() => setRevealedReset(null)}
        title="كود الاستعادة المؤقت (يُعرض مرة واحدة)"
      >
        {revealedReset ? (
          <div className="flex flex-col gap-4">
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-100">
              <p className="font-bold">احفظ أو انسخ هذا الكود الآن وأرسله للطالب بأمان:</p>
              <p className="mt-1 opacity-90">
                الكود صالح <strong>لمرة واحدة فقط لمدة 10 ساعات</strong>، ولن يمكن استرجاعه بعد إغلاق هذه النافذة لأنه يُحفظ مشفّراً على السيرفر.
              </p>
            </div>

            <div className="rounded-xl border border-slate-700/80 bg-slate-950/90 p-4 text-center">
              <p className="text-xs text-slate-400">
                الطالب: <strong className="text-slate-100">{revealedReset.fullName}</strong> ({revealedReset.universityCode})
              </p>
              <p
                className="mt-3 select-all rounded-lg border border-sky-500/30 bg-slate-900 px-4 py-3 font-mono text-2xl font-black tracking-[0.22em] text-sky-300"
                dir="ltr"
              >
                {revealedReset.resetCode}
              </p>
              {revealedReset.expiresAt ? (
                <p className="mt-2 text-[11px] text-slate-400 tabular-nums">
                  ينتهي تلقائياً في: {formatArabicTimestamp(revealedReset.expiresAt)}
                </p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                className="btn btn-accent inline-flex items-center gap-2"
                onClick={() => void copyRecoveryCode(revealedReset.resetCode)}
              >
                {copiedReset ? <IconCheck /> : <IconCopy />}
                <span>{copiedReset ? 'تم نسخ الكود' : 'نسخ كود الاستعادة'}</span>
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setRevealedReset(null)}>
                إغلاق
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
