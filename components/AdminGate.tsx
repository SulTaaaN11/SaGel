'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { IconLock } from '@/components/Icons';
import AdminLoginForm from '@/components/admin/AdminLoginForm';
import type { AdminLockSnapshot } from '@/components/admin/AdminLoginForm';

const FOCUSABLE = 'input:not([disabled]), button:not([disabled])';
const DEFAULT_LOCK: AdminLockSnapshot = { locked: false, lockedUntil: null, remainingSeconds: 0, attemptsRemaining: 3 };

export default function AdminGate() {
  const router = useRouter();
  const pathname = usePathname();
  const titleId = useId();

  const [open, setOpen] = useState(false);
  const [lockState, setLockState] = useState<AdminLockSnapshot>(DEFAULT_LOCK);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<HTMLInputElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = setTimeout(() => {
      userRef.current?.focus();
    }, 10);
    return () => {
      clearTimeout(timer);
      document.body.style.overflow = previous;
    };
  }, [open]);

  // لا نعرض الزر المخفي داخل صفحة /admin نفسها
  if (pathname?.startsWith('/admin')) {
    return null;
  }

  async function openGate() {
    try {
      const res = await fetch('/api/admin/session', { cache: 'no-store', credentials: 'same-origin' });
      const data = (await res.json().catch(() => ({}))) as {
        admin?: boolean;
        locked?: boolean;
        lockedUntil?: number | null;
        remainingSeconds?: number;
        attemptsRemaining?: number;
      };
      if (data.admin) {
        router.push('/admin');
        return;
      }
      setLockState({
        locked: Boolean(data.locked),
        lockedUntil: typeof data.lockedUntil === 'number' ? data.lockedUntil : null,
        remainingSeconds: typeof data.remainingSeconds === 'number' ? data.remainingSeconds : 0,
        attemptsRemaining: typeof data.attemptsRemaining === 'number' ? data.attemptsRemaining : 3,
      });
    } catch {
      // نفتح النافذة حتى في حال تعثّر الفحص الأولي
    }
    setOpen(true);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== 'Tab' || !dialogRef.current) return;

    const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <>
      <footer className="admin-footer-margin no-print">
        <button
          ref={triggerRef}
          type="button"
          className="admin-trigger"
          onClick={openGate}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label="Admin"
          title="Admin"
        >
          <IconLock width={14} height={14} className="h-3.5 w-3.5" />
          <span>Admin</span>
        </button>
      </footer>

      {open ? (
        <div
          className="overlay overlay-enter glass-overlay"
          onKeyDown={onKeyDown}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="dialog dialog-enter glass-modal"
          >
            <AdminLoginForm
              titleId={titleId}
              inputRef={userRef}
              lockState={lockState}
              onLockChange={setLockState}
              onCancel={close}
              onSuccess={() => {
                setOpen(false);
                router.push('/admin');
                router.refresh();
              }}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
