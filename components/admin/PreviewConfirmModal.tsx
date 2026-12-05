'use client';

import { IconAlert, IconShield } from '@/components/Icons';
import { Modal, Spinner } from '@/components/ui';
import type { AdminDiffRow } from './api-client';

export type PreviewConfirmState = {
  title: string;
  subtitle: string;
  diffs: AdminDiffRow[];
  warnings?: string[];
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
};

type Props = {
  state: PreviewConfirmState | null;
  busy: boolean;
  onClose: () => void;
};

export default function PreviewConfirmModal({ state, busy, onClose }: Props) {
  return (
    <Modal open={state !== null} onClose={onClose} title={state?.title ?? 'معاينة قبل الحفظ'} wide busy={busy}>
      {state ? (
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3 rounded-xl border border-slate-700/60 bg-slate-900/60 p-3">
            <span className="glass-badge-icon mt-0.5 shrink-0">
              <IconShield />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-100">{state.subtitle}</p>
              <p className="mt-0.5 text-xs text-slate-400">
                راجع التغييرات التالية (قبل / بعد) وأي تنبيهات تعارض قبل الاعتماد النهائي.
              </p>
            </div>
          </div>

          {state.warnings && state.warnings.length > 0 ? (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200" role="status">
              <p className="mb-1.5 flex items-center gap-1.5 font-semibold text-amber-100">
                <IconAlert className="h-4 w-4 shrink-0" />
                <span>تنبيهات الأثر والتعارض</span>
              </p>
              <ul className="list-disc space-y-1 pr-5 text-xs leading-relaxed">
                {state.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            {state.diffs.map((row) => (
              <div key={row.label} className="diff-row">
                <span className="text-xs font-semibold text-slate-400">{row.label}</span>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded-lg border border-slate-700/60 bg-slate-950/50 px-2.5 py-1.5">
                    <span className="block text-[11px] text-slate-400">قبل</span>
                    <span className="text-xs font-medium text-slate-300 tabular-nums">{row.before}</span>
                  </div>
                  <div className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5">
                    <span className="block text-[11px] text-sky-300">بعد</span>
                    <span className="text-xs font-semibold text-sky-100 tabular-nums">{row.after}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
              تراجع ومراجعة
            </button>
            <button
              type="button"
              className={state.danger ? 'btn btn-danger' : 'btn btn-accent'}
              onClick={() => void state.onConfirm()}
              disabled={busy}
            >
              {busy ? (
                <Spinner label="جارٍ التنفيذ..." />
              ) : (
                (state.confirmLabel ?? 'اعتماد وتنفيذ التغيير')
              )}
            </button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
