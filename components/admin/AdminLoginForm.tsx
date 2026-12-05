'use client';

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { IconAlert, IconEye, IconEyeOff, IconLock } from '@/components/Icons';

export type AdminLockSnapshot = {
  locked: boolean;
  lockedUntil: number | null;
  remainingSeconds: number;
  attemptsRemaining: number;
};

type Props = {
  lockState: AdminLockSnapshot;
  onLockChange: (next: AdminLockSnapshot) => void;
  onSuccess: () => void;
  onCancel?: () => void;
  titleId?: string;
  autoFocusUsername?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
};

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function AdminLoginForm({
  lockState,
  onLockChange,
  onSuccess,
  onCancel,
  titleId,
  autoFocusUsername = false,
  inputRef,
}: Props) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const remainingSeconds =
    lockState.lockedUntil !== null && lockState.lockedUntil > nowMs
      ? Math.max(0, Math.ceil((lockState.lockedUntil - nowMs) / 1000))
      : lockState.locked && lockState.remainingSeconds > 0
        ? lockState.remainingSeconds
        : 0;
  const isLocked = remainingSeconds > 0;

  useEffect(() => {
    if (!isLocked) return;
    const id = setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (lockState.lockedUntil !== null && lockState.lockedUntil <= current) {
        onLockChange({ locked: false, lockedUntil: null, remainingSeconds: 0, attemptsRemaining: 3 });
        setError(null);
      }
    }, 1000);
    return () => clearInterval(id);
  }, [isLocked, lockState.lockedUntil, onLockChange]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || isLocked) return;
    setBusy(true);
    setError(null);

    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        code?: string;
        lockedUntil?: number | null;
        remainingSeconds?: number;
        attemptsRemaining?: number;
      };

      if (res.ok && data.ok) {
        setUsername('');
        setPassword('');
        onLockChange({ locked: false, lockedUntil: null, remainingSeconds: 0, attemptsRemaining: 3 });
        onSuccess();
        return;
      }

      if (res.status === 429 || data.code === 'RATE_LIMITED') {
        const secs = typeof data.remainingSeconds === 'number' ? data.remainingSeconds : 3600;
        const until = typeof data.lockedUntil === 'number' ? data.lockedUntil : Date.now() + secs * 1000;
        setNowMs(Date.now());
        onLockChange({
          locked: true,
          lockedUntil: until,
          remainingSeconds: secs,
          attemptsRemaining: 0,
        });
      } else if (typeof data.attemptsRemaining === 'number') {
        onLockChange({
          locked: false,
          lockedUntil: null,
          remainingSeconds: 0,
          attemptsRemaining: data.attemptsRemaining,
        });
      }

      setError(data.message ?? 'بيانات الدخول غير صحيحة.');
      setPassword('');
    } catch {
      setError('تعذّر الاتصال بالخادم. حاول مرة أخرى.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="mb-5 flex flex-col items-center text-center">
        <span className="glass-badge-icon mb-3" aria-hidden="true">
          <IconLock className="h-5 w-5" />
        </span>
        <h2 id={titleId} className="text-lg font-bold text-slate-100">
          دخول لوحة الإدارة
        </h2>
        <p className="muted mt-1 text-xs">
          بوابة إدارية محمية للتحكم في الجداول والسعات والصلاحيات
        </p>
      </div>

      {isLocked ? (
        <div className="cooldown-banner mb-4" role="alert" aria-live="polite">
          <div className="flex items-start gap-2.5">
            <IconAlert className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="font-bold text-slate-100">تم تفعيل الحماية المؤقتة</p>
              <p className="muted mt-0.5 text-xs">
                تم إيقاف محاولات الدخول لمدة 60 دقيقة بعد 3 محاولات غير صحيحة.
              </p>
            </div>
          </div>
          <div className="cooldown-clock tabular-nums" aria-label="الوقت المتبقي لفك القفل">
            <span>الوقت المتبقي</span>
            <strong>{formatCountdown(remainingSeconds)}</strong>
          </div>
        </div>
      ) : null}

      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium text-slate-200">اسم المستخدم</span>
          <input
            ref={inputRef}
            className="input glass-input"
            dir="ltr"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus={autoFocusUsername}
            disabled={isLocked || busy}
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>

        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium text-slate-200">كلمة المرور</span>
          <div className="relative">
            <input
              className="input glass-input pe-12"
              dir="ltr"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              disabled={isLocked || busy}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              className="password-eye-btn"
              onClick={() => setShowPassword((v) => !v)}
              aria-pressed={showPassword}
              aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
              disabled={isLocked || busy}
            >
              {showPassword ? <IconEyeOff /> : <IconEye />}
            </button>
          </div>
        </label>

        {!isLocked && lockState.attemptsRemaining < 3 ? (
          <p className="muted tabular-nums text-center text-xs" role="status">
            المحاولات المتبقية قبل القفل لمدة ساعة: {lockState.attemptsRemaining} من 3
          </p>
        ) : null}

        {error && !isLocked ? (
          <p role="alert" aria-live="polite" className="text-center text-sm" style={{ color: 'var(--full)' }}>
            {error}
          </p>
        ) : null}

        <div className="mt-1 flex gap-3">
          {onCancel ? (
            <button type="button" className="btn btn-ghost flex-1" onClick={onCancel} disabled={busy}>
              إغلاق
            </button>
          ) : null}
          <button
            type="submit"
            className="btn btn-accent flex-1"
            disabled={isLocked || busy || !username.trim() || !password}
          >
            {isLocked ? 'الدخول مقفل مؤقتاً' : busy ? 'جارٍ التحقق…' : 'دخول الإدارة'}
          </button>
        </div>
      </form>
    </div>
  );
}
