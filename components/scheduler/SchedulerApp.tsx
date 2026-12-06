'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { IconBook, IconCalendar, IconList, IconShare } from '@/components/Icons';
import { useToast } from '@/components/ToastProvider';
import { ErrorState, Skeleton } from '@/components/ui';
import type { MyScheduleRow, StudentRow } from '@/lib/database.types';
import { fetchCatalog, getMySchedule, subscribeToMyEnrollments } from '@/lib/services';
import type { Catalog, DB } from '@/lib/services';
import { RESTRICTED_STUDENT_MESSAGE } from '@/lib/student-validation';
import { getBrowserClient } from '@/lib/supabase/client';
import BookingPanel from './BookingPanel';
import BrowsePanel from './BrowsePanel';
import RegistrationForm from './RegistrationForm';
import ScheduleView from './ScheduleView';
import StudentAuthPanel from './StudentAuthPanel';

type Tab = 'book' | 'mine' | 'browse';
type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready' };

type SessionResponse = {
  ok?: boolean;
  authenticated?: boolean;
  revoked?: boolean;
  blockedReason?: 'restricted' | 'inactive' | null;
  blockedCode?: string | null;
  message?: string;
  profile?: StudentRow | null;
  schedule?: MyScheduleRow[];
};

type AuthAlert = { code?: string | null; message: string } | null;

async function fetchStudentSession(): Promise<SessionResponse> {
  const res = await fetch('/api/student/auth/session', { cache: 'no-store', credentials: 'same-origin' });
  const data = (await res.json().catch(() => ({}))) as SessionResponse;
  return data;
}

export default function SchedulerApp() {
  const { push } = useToast();

  const [db, setDb] = useState<DB | null>(null);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [profile, setProfile] = useState<StudentRow | null>(null);
  const [schedule, setSchedule] = useState<MyScheduleRow[]>([]);
  const [tab, setTab] = useState<Tab>('book');
  const [editing, setEditing] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [authAlert, setAuthAlert] = useState<AuthAlert>(null);

  const lastSessionCheckRef = useRef<number>(0);

  // العميل يُنشأ بعد التحميل في المتصفح فقط
  useEffect(() => {
    try {
      setDb(getBrowserClient());
    } catch (err) {
      setLoad({ status: 'error', message: err instanceof Error ? err.message : 'إعدادات Supabase غير مكتملة.' });
    }
  }, []);

  const handleRevoked = useCallback(
    async (silent = false, alertInfo: AuthAlert = null) => {
      setProfile(null);
      setSchedule([]);
      setEditing(false);
      setTab('book');
      if (alertInfo) {
        setAuthAlert(alertInfo);
        if (alertInfo.code === 'ACCOUNT_RESTRICTED') {
          window.dispatchEvent(new CustomEvent('sagel:restriction', { detail: { restricted: true, message: alertInfo.message } }));
        }
      }
      if (db) {
        await db.auth.signOut().catch(() => undefined);
      }
      if (!silent) {
        if (alertInfo?.code === 'ACCOUNT_RESTRICTED') {
          push({
            tone: 'error',
            title: 'الحساب مقيّد عن التسجيل',
            text: alertInfo.message,
          });
        } else {
          push({
            tone: 'warn',
            title: 'تم إنهاء الجلسة',
            text: alertInfo?.message ?? 'تم تحديث أو تصفير كلمة السر من الإدارة. يرجى إعادة تسجيل الدخول.',
          });
        }
      }
    },
    [db, push],
  );

  useEffect(() => {
    if (!db) return;
    let cancelled = false;
    setLoad({ status: 'loading' });
    (async () => {
      try {
        const [cat, sessionRes] = await Promise.all([fetchCatalog(db), fetchStudentSession()]);
        if (cancelled) return;
        setCatalog(cat);
        lastSessionCheckRef.current = Date.now();
        if (sessionRes.authenticated && sessionRes.profile) {
          setProfile(sessionRes.profile);
          setSchedule(sessionRes.schedule ?? []);
          setAuthAlert(null);
          window.dispatchEvent(new CustomEvent('sagel:restriction', { detail: { restricted: false } }));
        } else {
          setProfile(null);
          setSchedule([]);
          if (sessionRes.blockedReason === 'restricted') {
            const msg = sessionRes.message ?? RESTRICTED_STUDENT_MESSAGE;
            setAuthAlert({
              code: 'ACCOUNT_RESTRICTED',
              message: msg,
            });
            window.dispatchEvent(new CustomEvent('sagel:restriction', { detail: { restricted: true, message: msg } }));
          } else if (sessionRes.blockedReason === 'inactive' && sessionRes.message) {
            setAuthAlert({ code: 'ACCOUNT_INACTIVE', message: sessionRes.message });
          } else {
            setAuthAlert(null);
          }
          if (sessionRes.revoked) {
            await db.auth.signOut().catch(() => undefined);
          }
        }
        setLoad({ status: 'ready' });
      } catch (err) {
        if (!cancelled) setLoad({ status: 'error', message: err instanceof Error ? err.message : 'تعذّر تحميل البيانات.' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [db, attempt]);

  // مزامنة فورية إذا ظهر تقييد نشط من واجهة SulTeX أثناء فتح الجلسة
  useEffect(() => {
    const onRestriction = (ev: Event) => {
      const detail = (ev as CustomEvent<{ restricted?: boolean; message?: string }>).detail;
      if (detail?.restricted && profile) {
        void handleRevoked(false, {
          code: 'ACCOUNT_RESTRICTED',
          message: detail.message ?? RESTRICTED_STUDENT_MESSAGE,
        });
      }
    };
    window.addEventListener('sagel:restriction', onRestriction);
    return () => window.removeEventListener('sagel:restriction', onRestriction);
  }, [profile, handleRevoked]);

  // إعادة التحقق من الجلسة عند العودة للتبويب أو تصفير كلمة السر من الإدارة
  useEffect(() => {
    if (!profile) return;
    const recheck = async () => {
      const now = Date.now();
      if (now - lastSessionCheckRef.current < 4000) return;
      lastSessionCheckRef.current = now;
      try {
        const data = await fetchStudentSession();
        if (!data.authenticated || !data.profile) {
          const alertInfo: AuthAlert =
            data.blockedReason === 'restricted'
              ? { code: 'ACCOUNT_RESTRICTED', message: data.message ?? RESTRICTED_STUDENT_MESSAGE }
              : data.blockedReason === 'inactive' && data.message
                ? { code: 'ACCOUNT_INACTIVE', message: data.message }
                : null;
          await handleRevoked(false, alertInfo);
        } else {
          setProfile(data.profile);
        }
      } catch {
        // تجاهل خطأ الشبكة العابر أثناء التركيز
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void recheck();
      }
    };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [profile, handleRevoked]);

  const refreshSchedule = useCallback(async () => {
    if (!db) return;
    try {
      const sessionRes = await fetchStudentSession();
      if (!sessionRes.authenticated || !sessionRes.profile) {
        const alertInfo: AuthAlert =
          sessionRes.blockedReason === 'restricted'
            ? { code: 'ACCOUNT_RESTRICTED', message: sessionRes.message ?? RESTRICTED_STUDENT_MESSAGE }
            : sessionRes.blockedReason === 'inactive' && sessionRes.message
              ? { code: 'ACCOUNT_INACTIVE', message: sessionRes.message }
              : null;
        await handleRevoked(false, alertInfo);
        return;
      }
      if (Array.isArray(sessionRes.schedule)) {
        setSchedule(sessionRes.schedule);
      } else {
        setSchedule(await getMySchedule(db));
      }
    } catch (err) {
      push({ tone: 'error', title: 'تعذّر تحديث الجدول', text: err instanceof Error ? err.message : undefined });
    }
  }, [db, push, handleRevoked]);

  // تحديث لحظي عند تعديل الجدول من تبويب أو جهاز آخر
  const profileId = profile?.id ?? null;
  useEffect(() => {
    if (!db || !profileId) return;
    return subscribeToMyEnrollments(db, profileId, () => {
      void refreshSchedule();
    });
  }, [db, profileId, refreshSchedule]);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch('/api/student/auth/logout', { method: 'POST', credentials: 'same-origin' });
      if (db) {
        await db.auth.signOut().catch(() => undefined);
      }
      setProfile(null);
      setSchedule([]);
      setEditing(false);
      setTab('book');
      push({ tone: 'info', title: 'تم تسجيل الخروج بنجاح' });
    } finally {
      setLoggingOut(false);
    }
  }

  const studentLine = useMemo(() => {
    if (!profile || !catalog) return '';
    const group = catalog.groups.find((g) => g.id === profile.group_id)?.name ?? '';
    const section = catalog.sections.find((s) => s.id === profile.section_id)?.number;
    return `مجموعة ${group}${section !== undefined ? ` · سكشن ${section}` : ''}`;
  }, [profile, catalog]);

  const header = (
    <header className="app-header no-print">
      <div className="flex items-center gap-3">
        <span className="brand-mark brand-mark-img" aria-hidden="true">
          <img src="/icons/icon-192.png" alt="" width={42} height={42} className="h-full w-full object-cover" />
        </span>
        <div>
          <h1 className="text-lg font-bold leading-tight text-slate-100">جداول الفرقة الأولى</h1>
          <p className="muted text-sm">قسم نظم المعلومات الإدارية</p>
        </div>
      </div>

      {profile && catalog ? (
        <div className="student-pill flex-wrap">
          <div className="text-start text-sm">
            <p className="font-semibold text-slate-100">{profile.full_name}</p>
            <p className="muted tabular-nums text-xs">
              كود {profile.university_code} · {studentLine}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
              تعديل البيانات
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleLogout()} disabled={loggingOut}>
              {loggingOut ? 'جارٍ الخروج...' : 'تسجيل الخروج'}
            </button>
          </div>
        </div>
      ) : (
        <Link href="/share" className="btn btn-ghost btn-sm no-print">
          <IconShare />
          <span>شارك</span>
        </Link>
      )}
    </header>
  );

  let body: ReactNode;
  if (load.status === 'error') {
    body = (
      <section className="panel">
        <ErrorState message={load.message} onRetry={() => setAttempt((n) => n + 1)} />
      </section>
    );
  } else if (load.status === 'loading' || !db || !catalog) {
    body = (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-24" />
        <Skeleton className="h-56" />
      </div>
    );
  } else if (!profile) {
    body = (
      <StudentAuthPanel
        catalog={catalog}
        initialAlert={authAlert}
        onAuthenticated={({ profile: nextProfile, schedule: nextSchedule }) => {
          lastSessionCheckRef.current = Date.now();
          setAuthAlert(null);
          setProfile(nextProfile);
          setSchedule(nextSchedule);
          setEditing(false);
        }}
      />
    );
  } else if (editing) {
    body = (
      <RegistrationForm
        catalog={catalog}
        initial={profile}
        onDone={(updated) => {
          setProfile(updated);
          setEditing(false);
        }}
        onRevoked={(reason) =>
          void handleRevoked(
            true,
            reason === 'restricted' ? { code: 'ACCOUNT_RESTRICTED', message: RESTRICTED_STUDENT_MESSAGE } : null,
          )
        }
        onCancel={() => setEditing(false)}
      />
    );
  } else {
    body = (
      <>
        <nav className="tabs no-print" aria-label="أقسام التطبيق">
          <div className="tabs-group" role="tablist" aria-label="أقسام الجدول">
            <button type="button" role="tab" className="tab" aria-selected={tab === 'book'} onClick={() => setTab('book')}>
              <IconBook />
              <span>حجز مادة</span>
            </button>
            <button type="button" role="tab" className="tab" aria-selected={tab === 'mine'} onClick={() => setTab('mine')}>
              <IconCalendar />
              <span>جدولي</span>
              {schedule.length > 0 ? <span className="tab-count tabular-nums">{schedule.length}</span> : null}
            </button>
            <button type="button" role="tab" className="tab" aria-selected={tab === 'browse'} onClick={() => setTab('browse')}>
              <IconList />
              <span>كل المواعيد</span>
            </button>
          </div>
          <Link href="/share" className="tab">
            <IconShare />
            <span>شارك</span>
          </Link>
        </nav>

        {tab === 'book' ? (
          <BookingPanel
            db={db}
            catalog={catalog}
            schedule={schedule}
            onChanged={refreshSchedule}
            onOpenSchedule={() => setTab('mine')}
          />
        ) : tab === 'mine' ? (
          <ScheduleView
            db={db}
            schedule={schedule}
            totalSubjects={catalog.subjects.length}
            onChanged={refreshSchedule}
            onGoBook={() => setTab('book')}
          />
        ) : (
          <BrowsePanel db={db} catalog={catalog} />
        )}
      </>
    );
  }

  return (
    <main className="app-shell">
      {header}
      {body}
    </main>
  );
}
