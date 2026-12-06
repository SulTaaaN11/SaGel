'use client';

import { IconHistory, IconShield } from '@/components/Icons';
import { EmptyState } from '@/components/ui';
import { formatArabicTimestamp } from './api-client';
import type { AdminAuditItem, MigrationSupportState } from './api-client';

type Props = {
  logs: AdminAuditItem[];
  auditTableReady: boolean;
  support: MigrationSupportState | null;
  onRefresh: () => Promise<void>;
};

export default function AdminAuditTab({ logs, auditTableReady, support, onRefresh }: Props) {
  const checks = [
    { label: 'جدول قفل محاولات الأدمن (admin_login_attempts)', ready: support?.loginAttemptsTable ?? false },
    { label: 'جدول سجل التدقيق (admin_audit_logs)', ready: support?.auditLogsTable ?? false },
    { label: 'تفعيل/إيقاف المجموعات (groups.is_active)', ready: support?.groupActivationColumn ?? false },
    { label: 'تفعيل/إيقاف السكاشن (sections.is_active)', ready: support?.sectionActivationColumn ?? false },
    { label: 'صلاحيات وحالة الطلاب (students.is_active / access_role)', ready: support?.studentAccessColumns ?? false },
    { label: 'جدول كلمات سر الطلاب (student_credentials - migration-003)', ready: support?.studentCredentialsTable ?? false },
    { label: 'تحكم وحدود SulTeX للمستخدمين (sultex_user_quotas - migration-006)', ready: support?.sultexUserQuotasTable ?? false },
  ];

  return (
    <div className="flex flex-col gap-5">
      <section className="rounded-xl border border-slate-700/60 bg-slate-900/50 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="glass-badge-icon">
              <IconShield />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-100">جاهزية توسعات الأمان والصلاحيات (migration-002)</h3>
              <p className="text-xs text-slate-400">
                النظام يحافظ على قاعدة البيانات دون أي تعديل تلقائي؛ تظهر هنا حالة المزايا المعتمدة في Supabase.
              </p>
            </div>
          </div>
          <button type="button" className="btn btn-ghost px-3 py-1.5 text-xs" onClick={() => void onRefresh()}>
            فحص الحالة الآن
          </button>
        </div>

        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {checks.map((item) => (
            <li
              key={item.label}
              className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
            >
              <span className="text-slate-300">{item.label}</span>
              <span className="badge shrink-0" data-status={item.ready ? 'available' : 'closed'}>
                {item.ready ? 'مفعّل' : 'بانتظار الاعتماد'}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-xl border border-slate-700/60 bg-slate-900/50 p-4">
        <div className="mb-3 flex items-center gap-2">
          <IconHistory />
          <h3 className="text-sm font-bold text-slate-100">سجل التغييرات الإدارية (Audit Log)</h3>
        </div>

        {!auditTableReady ? (
          <EmptyState
            title="جدول سجل التدقيق بانتظار اعتماد migration-002-admin-security.sql"
            hint="بمجرد مراجعة الملف والموافقة على تشغيله في Supabase، ستظهر هنا كل عمليات الإضافة والتعديل والتبديل مع توقيتها وتفاصيل قبل/بعد."
          />
        ) : logs.length === 0 ? (
          <EmptyState title="لا توجد عمليات مسجلة بعد" hint="كل تعديل تجريه من لوحة التحكم سيُسجل هنا تلقائياً." />
        ) : (
          <ul className="flex flex-col gap-2.5">
            {logs.map((log) => (
              <li key={log.id} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="kind-pill tabular-nums" data-kind="lecture">
                      {log.action}
                    </span>
                    <span className="text-sm font-semibold text-slate-100">{log.summary}</span>
                  </div>
                  <span className="text-xs text-slate-400 tabular-nums">{formatArabicTimestamp(log.created_at)}</span>
                </div>
                <p className="mt-1 text-xs text-slate-400 tabular-nums">
                  الجدول: {log.entity_type} {log.entity_id ? `· المعرّف: ${log.entity_id}` : ''} · المنفّذ: {log.actor_label}
                </p>
                {log.before_data !== null || log.after_data !== null ? (
                  <details className="mt-2 text-xs text-slate-400">
                    <summary className="cursor-pointer text-sky-400 hover:underline">عرض تفاصيل قبل / بعد (JSON)</summary>
                    <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2" dir="ltr">
                      <pre className="overflow-x-auto overflow-y-hidden rounded-lg border border-slate-800 bg-slate-950 p-2 text-[11px] text-slate-300">
                        {JSON.stringify(log.before_data, null, 2)}
                      </pre>
                      <pre className="overflow-x-auto overflow-y-hidden rounded-lg border border-sky-900/50 bg-slate-950 p-2 text-[11px] text-sky-200">
                        {JSON.stringify(log.after_data, null, 2)}
                      </pre>
                    </div>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
