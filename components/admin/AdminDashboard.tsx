'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Skeleton } from '@/components/ui';
import AdminLoginForm from './AdminLoginForm';
import type { AdminLockSnapshot } from './AdminLoginForm';
import AdminWorkspace from './AdminWorkspace';

type Auth = 'checking' | 'anon' | 'admin';

const INITIAL_LOCK: AdminLockSnapshot = {
  locked: false,
  lockedUntil: null,
  remainingSeconds: 0,
  attemptsRemaining: 3,
};

export default function AdminDashboard() {
  const [auth, setAuth] = useState<Auth>('checking');
  const [lockState, setLockState] = useState<AdminLockSnapshot>(INITIAL_LOCK);

  const checkSession = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/session', { cache: 'no-store', credentials: 'same-origin' });
      const data = (await res.json().catch(() => ({}))) as {
        admin?: boolean;
        locked?: boolean;
        lockedUntil?: number | null;
        remainingSeconds?: number;
        attemptsRemaining?: number;
      };
      setLockState({
        locked: Boolean(data.locked),
        lockedUntil: typeof data.lockedUntil === 'number' ? data.lockedUntil : null,
        remainingSeconds: typeof data.remainingSeconds === 'number' ? data.remainingSeconds : 0,
        attemptsRemaining: typeof data.attemptsRemaining === 'number' ? data.attemptsRemaining : 3,
      });
      setAuth(data.admin ? 'admin' : 'anon');
    } catch {
      setAuth('anon');
    }
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  return (
    <main className="app-shell">
      {auth === 'checking' ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="h-24" />
          <Skeleton className="h-64" />
        </div>
      ) : auth === 'anon' ? (
        <section className="glass-modal mx-auto mt-10 w-full max-w-md" aria-labelledby="admin-page-login-title">
          <AdminLoginForm
            titleId="admin-page-login-title"
            lockState={lockState}
            onLockChange={setLockState}
            onSuccess={() => {
              setLockState(INITIAL_LOCK);
              setAuth('admin');
            }}
            autoFocusUsername
          />
          <div className="mt-4 border-t border-slate-700/50 pt-3 text-center">
            <Link href="/" className="text-xs text-sky-400 hover:underline">
              العودة إلى جدول الطلاب الرئيسي
            </Link>
          </div>
        </section>
      ) : (
        <AdminWorkspace
          onLoggedOut={() => {
            setAuth('anon');
            void checkSession();
          }}
        />
      )}
    </main>
  );
}
