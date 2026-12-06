'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { IconAcademicMark, IconAlert, IconCheck, IconEye, IconEyeOff, IconLock } from '@/components/Icons';
import { useToast } from '@/components/ToastProvider';
import { Field, Spinner } from '@/components/ui';
import type { MyScheduleRow, StudentRow } from '@/lib/database.types';
import type { Catalog } from '@/lib/services';
import {
  detectDisallowedCodeReason,
  detectDisallowedNameReason,
  detectDisallowedPasswordReason,
  RESTRICTED_STUDENT_MESSAGE,
  STUDENT_CODE_LENGTH,
  STUDENT_PASSWORD_LENGTH,
  validateStudentCode,
  validateStudentName,
  validateStudentPassword,
} from '@/lib/student-validation';
import PasswordStrengthMeter from './PasswordStrengthMeter';

type AuthMode = 'idle' | 'checking' | 'setup' | 'login';

type Props = {
  catalog: Catalog;
  initialAlert?: { code?: string | null; message: string } | null;
  onAuthenticated: (payload: { profile: StudentRow; schedule: MyScheduleRow[] }) => void;
};

function formatCooldown(secs: number): string {
  const safe = Math.max(0, Math.floor(secs));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function StudentAuthPanel({ catalog, initialAlert = null, onAuthenticated }: Props) {
  const { push } = useToast();
  const strengthId = useId();
  const checkedCodeRef = useRef<string>('');

  const [code, setCode] = useState('');
  const [codeWarning, setCodeWarning] = useState<string | null>(null);
  const [mode, setMode] = useState<AuthMode>('idle');
  const [requiresProfileFields, setRequiresProfileFields] = useState(true);
  const [requiresResetCode, setRequiresResetCode] = useState(false);
  const [resetByAdmin, setResetByAdmin] = useState(false);

  const [fullName, setFullName] = useState('');
  const [nameWarning, setNameWarning] = useState<string | null>(null);
  const [groupId, setGroupId] = useState('');
  const [sectionId, setSectionId] = useState('');

  const [recoveryCode, setRecoveryCode] = useState('');
  const [recoveryWarning, setRecoveryWarning] = useState<string | null>(null);
  const [showRecovery, setShowRecovery] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [confirmTouched, setConfirmTouched] = useState(false);
  const [passwordWarning, setPasswordWarning] = useState<string | null>(null);
  const [showPass, setShowPass] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [attemptsRemaining, setAttemptsRemaining] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    initialAlert && initialAlert.code !== 'ACCOUNT_RESTRICTED' ? initialAlert.message : null,
  );
  const [restrictedNotice, setRestrictedNotice] = useState<string | null>(
    initialAlert?.code === 'ACCOUNT_RESTRICTED' ? initialAlert.message : null,
  );

  useEffect(() => {
    if (!initialAlert) {
      setRestrictedNotice(null);
      setError(null);
      return;
    }
    if (initialAlert.code === 'ACCOUNT_RESTRICTED') {
      setRestrictedNotice(initialAlert.message);
      setError(null);
    } else {
      setRestrictedNotice(null);
      setError(initialAlert.message);
    }
  }, [initialAlert]);

  useEffect(() => {
    const onRestriction = (ev: Event) => {
      const detail = (ev as CustomEvent<{ restricted?: boolean; message?: string }>).detail;
      if (!detail) return;
      if (detail.restricted) {
        setRestrictedNotice(detail.message ?? RESTRICTED_STUDENT_MESSAGE);
        setError(null);
        setMode('idle');
        setPassword('');
        setConfirmPassword('');
        setRecoveryCode('');
      } else {
        setRestrictedNotice(null);
      }
    };
    window.addEventListener('sagel:restriction', onRestriction);
    return () => window.removeEventListener('sagel:restriction', onRestriction);
  }, []);

  const sections = catalog.sections.filter((s) => String(s.group_id) === groupId);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSeconds]);

  async function inspectCode(targetCode: string) {
    checkedCodeRef.current = targetCode;
    setMode('checking');
    setError(null);
    setCooldownSeconds(0);
    setAttemptsRemaining(null);

    try {
      const res = await fetch('/api/student/auth/check-code', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ universityCode: targetCode }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        mode?: 'setup' | 'login';
        requiresProfileFields?: boolean;
        requiresResetCode?: boolean;
        resetByAdmin?: boolean;
        locked?: boolean;
        remainingSeconds?: number;
        attemptsRemaining?: number;
        message?: string;
      };

      if (checkedCodeRef.current !== targetCode) return;

      if (!res.ok || !data.ok) {
        setMode('idle');
        setRequiresResetCode(false);
        setResetByAdmin(false);
        if (typeof data.remainingSeconds === 'number' && data.remainingSeconds > 0) {
          setCooldownSeconds(data.remainingSeconds);
        }
        if (data.code === 'ACCOUNT_RESTRICTED') {
          const msg = data.message ?? RESTRICTED_STUDENT_MESSAGE;
          setRestrictedNotice(msg);
          setError(null);
          window.dispatchEvent(new CustomEvent('sagel:restriction', { detail: { restricted: true, message: msg } }));
          push({ tone: 'error', title: 'الحساب مقيّد عن التسجيل', text: msg });
        } else {
          setRestrictedNotice(null);
          setError(data.message ?? 'تعذّر التحقق من الكود الجامعي.');
        }
        return;
      }
      setRestrictedNotice(null);

      if (data.mode === 'login') {
        setMode('login');
        setRequiresProfileFields(false);
        setRequiresResetCode(false);
        setResetByAdmin(false);
        setCooldownSeconds(data.locked && typeof data.remainingSeconds === 'number' ? data.remainingSeconds : 0);
        setAttemptsRemaining(typeof data.attemptsRemaining === 'number' ? data.attemptsRemaining : null);
      } else {
        const needsRecovery = Boolean(data.requiresResetCode);
        setMode('setup');
        setRequiresProfileFields(data.requiresProfileFields !== false);
        setRequiresResetCode(needsRecovery);
        setResetByAdmin(needsRecovery || Boolean(data.resetByAdmin));
      }
      setRecoveryCode('');
      setRecoveryWarning(null);
      setPassword('');
      setConfirmPassword('');
      setConfirmTouched(false);
      setPasswordWarning(null);
    } catch {
      if (checkedCodeRef.current === targetCode) {
        setMode('idle');
        setError('تعذّر الاتصال بالخادم للتحقق من الكود.');
      }
    }
  }

  function handleCodeChange(raw: string) {
    if (restrictedNotice !== null) return;
    setError(null);
    setRestrictedNotice(null);
    const disallowed = detectDisallowedCodeReason(raw);
    const sanitized = raw.replace(/[^0-9]/g, '').slice(0, 12);

    if (disallowed) {
      setCodeWarning(disallowed);
    } else if (sanitized.length > STUDENT_CODE_LENGTH) {
      setCodeWarning('تجاوزت 9 أرقام — الكود الجامعي يتكون من 9 أرقام إنجليزية بالضبط.');
    } else {
      setCodeWarning(null);
    }

    setCode(sanitized);

    if (sanitized.length !== STUDENT_CODE_LENGTH) {
      checkedCodeRef.current = '';
      setMode('idle');
      setRequiresResetCode(false);
      setResetByAdmin(false);
      setRecoveryCode('');
      setRecoveryWarning(null);
      setPassword('');
      setConfirmPassword('');
      setConfirmTouched(false);
      setCooldownSeconds(0);
      setAttemptsRemaining(null);
      return;
    }

    if (checkedCodeRef.current !== sanitized) {
      void inspectCode(sanitized);
    }
  }

  function handlePasswordInput(raw: string, setter: (v: string) => void, warningSetter: (v: string | null) => void = setPasswordWarning) {
    setError(null);
    const disallowed = detectDisallowedPasswordReason(raw);
    const stripped = raw.replace(/[^\x21-\x7E]/g, '').slice(0, 12);

    if (disallowed) {
      warningSetter(disallowed);
    } else if (stripped.length > STUDENT_PASSWORD_LENGTH) {
      warningSetter('يجب أن يكون من 8 خانات بالضبط.');
    } else {
      warningSetter(null);
    }
    setter(stripped);
  }

  const passCheck = validateStudentPassword(password);
  const showMismatchNotice =
    mode === 'setup' &&
    confirmPassword.length > 0 &&
    (confirmPassword.length >= STUDENT_PASSWORD_LENGTH || confirmTouched) &&
    confirmPassword !== password;

  const showMatchBadge =
    mode === 'setup' &&
    passCheck.ok &&
    confirmPassword.length === STUDENT_PASSWORD_LENGTH &&
    confirmPassword === password;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || mode === 'checking' || restrictedNotice !== null) return;

    const codeCheck = validateStudentCode(code);
    if (!codeCheck.ok) {
      setError(codeCheck.message);
      push({ tone: 'error', title: 'تحقق من الكود الجامعي', text: codeCheck.message });
      return;
    }

    if (mode === 'idle') {
      if (restrictedNotice) return;
      await inspectCode(codeCheck.value);
      return;
    }

    if (!passCheck.ok) {
      setError(passCheck.message);
      push({ tone: 'error', title: 'تحقق من كلمة السر', text: passCheck.message });
      return;
    }

    if (mode === 'setup') {
      if (cooldownSeconds > 0) {
        const msg = `يرجى الانتظار (${formatCooldown(cooldownSeconds)}) قبل المحاولة مجدداً.`;
        setError(msg);
        push({ tone: 'warn', title: 'تهدئة مؤقتة', text: msg });
        return;
      }
      if (requiresResetCode) {
        const recCheck = validateStudentPassword(recoveryCode);
        if (!recCheck.ok) {
          const msg = 'يرجى إدخال كود الاستعادة المؤقت المكون من 8 خانات إنجليزية الصادر من الأدمن.';
          setError(msg);
          push({ tone: 'error', title: 'كود الاستعادة مطلوب', text: msg });
          return;
        }
      }
      if (requiresProfileFields) {
        const nameCheck = validateStudentName(fullName);
        if (!nameCheck.ok) {
          setError(nameCheck.message);
          push({ tone: 'error', title: 'بيانات غير مكتملة', text: nameCheck.message });
          return;
        }
        if (!groupId || !sectionId) {
          const msg = 'يرجى اختيار المجموعة والسكشن.';
          setError(msg);
          push({ tone: 'error', title: 'بيانات غير مكتملة', text: msg });
          return;
        }
      }
      if (confirmPassword !== password) {
        setConfirmTouched(true);
        const msg = 'كلمتا السر غير متطابقتين.';
        setError(msg);
        push({ tone: 'error', title: 'تحقق من كلمة السر', text: msg });
        return;
      }

      setBusy(true);
      setError(null);
      try {
        const res = await fetch('/api/student/auth/setup', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            universityCode: codeCheck.value,
            fullName: requiresProfileFields ? fullName.trim().replace(/\s+/g, ' ') : undefined,
            groupId: requiresProfileFields ? Number(groupId) : undefined,
            sectionId: requiresProfileFields ? Number(sectionId) : undefined,
            recoveryCode: requiresResetCode ? recoveryCode : undefined,
            password,
            confirmPassword,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          code?: string;
          message?: string;
          remainingSeconds?: number;
          attemptsRemaining?: number;
          profile?: StudentRow;
          schedule?: MyScheduleRow[];
        };

        if (!res.ok || !data.ok || !data.profile) {
          if (data.code === 'ACCOUNT_RESTRICTED') {
            const msg = data.message ?? RESTRICTED_STUDENT_MESSAGE;
            setMode('idle');
            setPassword('');
            setConfirmPassword('');
            setRecoveryCode('');
            setRestrictedNotice(msg);
            setError(null);
            window.dispatchEvent(new CustomEvent('sagel:restriction', { detail: { restricted: true, message: msg } }));
            push({ tone: 'error', title: 'الحساب مقيّد عن التسجيل', text: msg });
            return;
          }
          if (data.code === 'PASSWORD_EXISTS') {
            setMode('login');
          }
          if (typeof data.remainingSeconds === 'number' && data.remainingSeconds > 0) {
            setCooldownSeconds(data.remainingSeconds);
          }
          if (typeof data.attemptsRemaining === 'number') {
            setAttemptsRemaining(data.attemptsRemaining);
          }
          const errMsg = data.message ?? 'تعذّر إتمام التسجيل وحفظ كلمة السر.';
          setError(errMsg);
          push({ tone: 'error', title: 'تعذّر إنشاء الحساب', text: errMsg });
          return;
        }

        push({ tone: 'success', title: 'تم حفظ كلمة السر وتسجيل الدخول' });
        onAuthenticated({ profile: data.profile, schedule: data.schedule ?? [] });
      } catch {
        const netMsg = 'تعذّر الاتصال بالخادم. حاول مرة أخرى.';
        setError(netMsg);
        push({ tone: 'error', title: 'خطأ في الاتصال', text: netMsg });
      } finally {
        setBusy(false);
      }
      return;
    }

    // وضع تسجيل الدخول
    if (cooldownSeconds > 0) {
      setError(`الحساب في فترة تهدئة مؤقتة (${formatCooldown(cooldownSeconds)}).`);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/student/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          universityCode: codeCheck.value,
          password,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        message?: string;
        remainingSeconds?: number;
        attemptsRemaining?: number;
        profile?: StudentRow;
        schedule?: MyScheduleRow[];
      };

      if (!res.ok || !data.ok || !data.profile) {
        if (data.code === 'ACCOUNT_RESTRICTED') {
          const msg = data.message ?? RESTRICTED_STUDENT_MESSAGE;
          setMode('idle');
          setPassword('');
          setRestrictedNotice(msg);
          setError(null);
          window.dispatchEvent(new CustomEvent('sagel:restriction', { detail: { restricted: true, message: msg } }));
          push({ tone: 'error', title: 'الحساب مقيّد عن التسجيل', text: msg });
          return;
        }
        if (data.code === 'PASSWORD_SETUP_REQUIRED') {
          setMode('setup');
          setRequiresProfileFields(false);
          const needRecovery = Boolean((data as { requiresResetCode?: boolean }).requiresResetCode);
          setRequiresResetCode(needRecovery);
          setResetByAdmin(true);
        }
        if (typeof data.remainingSeconds === 'number' && data.remainingSeconds > 0) {
          setCooldownSeconds(data.remainingSeconds);
        }
        if (typeof data.attemptsRemaining === 'number') {
          setAttemptsRemaining(data.attemptsRemaining);
        }
        const errMsg = data.message ?? 'كلمة السر غير صحيحة.';
        setError(errMsg);
        push({ tone: 'error', title: 'تعذّر تسجيل الدخول', text: errMsg });
        setPassword('');
        return;
      }

      push({ tone: 'success', title: 'تم تسجيل الدخول بنجاح' });
      onAuthenticated({ profile: data.profile, schedule: data.schedule ?? [] });
    } catch {
      const netMsg = 'تعذّر الاتصال بالخادم. حاول مرة أخرى.';
      setError(netMsg);
      push({ tone: 'error', title: 'خطأ في الاتصال', text: netMsg });
    } finally {
      setBusy(false);
    }
  }

  const noGroups = catalog.groups.length === 0;
  const isRestrictedLocked = restrictedNotice !== null;

  return (
    <section className="panel mx-auto max-w-xl" aria-labelledby="student-auth-title">
      <div className="mb-5 flex items-start gap-3 border-b pb-4" style={{ borderColor: 'var(--line)' }}>
        <span className="brand-mark" aria-hidden="true">
          <IconAcademicMark />
        </span>
        <div>
          <h2 id="student-auth-title" className="panel-title !mb-1">
            {mode === 'login'
              ? 'تسجيل دخول الطالب'
              : mode === 'setup'
                ? resetByAdmin || !requiresProfileFields
                  ? 'تعيين كلمة سر جديدة'
                  : 'تسجيل حساب جديد'
                : 'بوابة دخول الطلاب'}
          </h2>
          <p className="muted text-sm">
            أدخل كودك الجامعي (9 أرقام إنجليزية) للتحقق التلقائي والدخول الآمن إلى جدولك.
          </p>
        </div>
      </div>

      {noGroups ? (
        <p className="problem" role="alert">
          لا توجد مجموعات مضافة في قاعدة البيانات حالياً. يرجى إعداد البيانات المرجعية في Supabase أولاً.
        </p>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <Field
            label="الكود الجامعي"
            hint={`9 أرقام إنجليزية فقط (0-9) — المُدخل: ${code.length}/${STUDENT_CODE_LENGTH}`}
          >
            <div className="relative" dir="ltr">
              <input
                className="input tabular-nums pe-20"
                dir="ltr"
                inputMode="numeric"
                autoComplete="off"
                placeholder=""
                value={code}
                onChange={(e) => handleCodeChange(e.target.value)}
                maxLength={12}
                disabled={isRestrictedLocked || busy}
                required
              />
              {mode === 'checking' ? (
                <span className="absolute inset-y-0 end-3 flex items-center text-xs text-sky-400">
                  <Spinner />
                </span>
              ) : mode !== 'idle' && !isRestrictedLocked ? (
                <button
                  type="button"
                  className="absolute inset-y-1.5 end-1.5 rounded-lg border border-slate-700/80 bg-slate-900/90 px-2.5 text-xs text-slate-300 hover:border-sky-400/50 hover:text-white"
                  onClick={() => handleCodeChange('')}
                >
                  تغيير
                </button>
              ) : null}
            </div>
          </Field>

          {codeWarning ? (
            <p className="text-xs font-medium" style={{ color: 'var(--warn)' }} role="status">
              {codeWarning}
            </p>
          ) : null}

          {mode === 'login' ? (
            <div className="auth-status-banner" data-tone="info" role="status">
              <IconLock className="h-4 w-4 shrink-0 text-sky-400" />
              <span>هذا الكود مسجل مسبقاً — أدخل كلمة السر المكونة من 8 خانات إنجليزية للدخول.</span>
            </div>
          ) : null}

          {mode === 'setup' ? (
            <div className="auth-status-banner" data-tone={requiresResetCode || resetByAdmin || !requiresProfileFields ? 'warn' : 'ok'} role="status">
              <IconCheck className="h-4 w-4 shrink-0" />
              <span>
                {requiresResetCode || resetByAdmin
                  ? 'تم تصفير كلمة السر من الأدمن — أدخل كود الاستعادة المؤقت (8 خانات إنجليزية، صالح 10 ساعات لمرة واحدة) وكلمة السر الجديدة.'
                  : !requiresProfileFields
                    ? 'بياناتك الأكاديمية محفوظة مسبقاً — أنشئ كلمة سر من 8 خانات إنجليزية لتأمين حسابك.'
                    : 'تسجيل حساب جديد — أدخل بياناتك الأكاديمية وكلمة السر من 8 خانات إنجليزية (لا يُشترط كود استعادة لأول مرة).'}
              </span>
            </div>
          ) : null}

          {mode === 'setup' && requiresResetCode ? (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5">
              <Field
                label="كود الاستعادة المؤقت (صالح 10 ساعات)"
                hint={`8 خانات إنجليزية لمرة واحدة صادرة من الأدمن — المُدخل: ${recoveryCode.length}/${STUDENT_PASSWORD_LENGTH}`}
              >
                <div className="relative" dir="ltr">
                  <input
                    className="input tabular-nums pe-12 font-mono tracking-wider"
                    dir="ltr"
                    type={showRecovery ? 'text' : 'password'}
                    autoComplete="off"
                    placeholder=""
                    value={recoveryCode}
                    onChange={(e) => handlePasswordInput(e.target.value, setRecoveryCode, setRecoveryWarning)}
                    maxLength={12}
                    disabled={busy || cooldownSeconds > 0 || isRestrictedLocked}
                    required
                  />
                  <button
                    type="button"
                    className="password-eye-btn"
                    onClick={() => setShowRecovery((v) => !v)}
                    aria-pressed={showRecovery}
                    aria-label={showRecovery ? 'إخفاء كود الاستعادة' : 'إظهار كود الاستعادة'}
                  >
                    {showRecovery ? <IconEyeOff /> : <IconEye />}
                  </button>
                </div>
              </Field>
              {recoveryWarning ? (
                <p className="mt-1.5 text-xs font-medium" style={{ color: 'var(--warn)' }} role="status">
                  {recoveryWarning}
                </p>
              ) : null}
            </div>
          ) : null}

          {mode === 'setup' && requiresProfileFields ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Field label="الاسم بالكامل">
                  <input
                    className="input"
                    dir="auto"
                    value={fullName}
                    onChange={(e) => {
                      const next = e.target.value;
                      setError(null);
                      setFullName(next);
                      setNameWarning(detectDisallowedNameReason(next));
                    }}
                    autoComplete="off"
                    placeholder=""
                    maxLength={120}
                    disabled={busy || isRestrictedLocked}
                    required
                  />
                </Field>
                {nameWarning ? (
                  <p className="mt-1 text-xs font-medium" style={{ color: 'var(--warn)' }} role="status">
                    {nameWarning}
                  </p>
                ) : null}
              </div>

              <Field label="المجموعة">
                <select
                  className="input"
                  value={groupId}
                  onChange={(e) => {
                    setGroupId(e.target.value);
                    setSectionId('');
                  }}
                  disabled={busy || isRestrictedLocked}
                  required
                >
                  <option value="">اختر المجموعة</option>
                  {catalog.groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      مجموعة {g.name}
                    </option>
                  ))}
                </select>
              </Field>

              <Field
                label="السكشن"
                hint={!groupId ? 'اختر المجموعة أولاً.' : sections.length === 0 ? 'لا توجد سكاشن.' : undefined}
              >
                <select
                  className="input tabular-nums"
                  value={sectionId}
                  onChange={(e) => setSectionId(e.target.value)}
                  disabled={!groupId || sections.length === 0 || busy || isRestrictedLocked}
                  required
                >
                  <option value="">اختر السكشن</option>
                  {sections.map((s) => (
                    <option key={s.id} value={s.id}>
                      سكشن {s.number}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          ) : null}

          {cooldownSeconds > 0 ? (
            <div className="cooldown-banner" role="alert" aria-live="polite">
              <div className="flex items-start gap-2">
                <IconAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="text-xs">
                  <p className="font-bold text-slate-100">تهدئة أمنية مؤقتة</p>
                  <p className="muted mt-0.5">تم إيقاف المحاولات مؤقتاً لحماية الحساب. انتظر انتهاء العدّاد.</p>
                </div>
              </div>
              <div className="cooldown-clock tabular-nums">
                <span>المتبقي</span>
                <strong>{formatCooldown(cooldownSeconds)}</strong>
              </div>
            </div>
          ) : null}

          {mode === 'setup' || mode === 'login' ? (
            <>
              <Field
                label={mode === 'setup' ? 'إنشاء كلمة السر' : 'كلمة السر'}
                hint={`8 خانات إنجليزية بالضبط (بدون مسافات أو عربي) — ${password.length}/${STUDENT_PASSWORD_LENGTH}`}
              >
                <div className="relative" dir="ltr">
                  <input
                    className="input tabular-nums pe-12"
                    dir="ltr"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="off"
                    aria-describedby={mode === 'setup' ? strengthId : undefined}
                    placeholder=""
                    value={password}
                    onChange={(e) => handlePasswordInput(e.target.value, setPassword)}
                    maxLength={12}
                    disabled={busy || isRestrictedLocked || (mode === 'login' && cooldownSeconds > 0)}
                    required
                  />
                  <button
                    type="button"
                    className="password-eye-btn"
                    onClick={() => setShowPass((v) => !v)}
                    aria-pressed={showPass}
                    aria-label={showPass ? 'إخفاء كلمة السر' : 'إظهار كلمة السر'}
                  >
                    {showPass ? <IconEyeOff /> : <IconEye />}
                  </button>
                </div>
              </Field>

              {passwordWarning ? (
                <p className="text-xs font-medium" style={{ color: 'var(--warn)' }} role="status">
                  {passwordWarning}
                </p>
              ) : null}

              {mode === 'setup' ? (
                <>
                  <PasswordStrengthMeter id={strengthId} password={password} />

                  <Field label="تأكيد كلمة السر">
                    <div className="relative" dir="ltr">
                      <input
                        className="input tabular-nums pe-12"
                        dir="ltr"
                        type={showConfirm ? 'text' : 'password'}
                        autoComplete="off"
                        placeholder=""
                        value={confirmPassword}
                        onChange={(e) => handlePasswordInput(e.target.value, setConfirmPassword)}
                        onBlur={() => setConfirmTouched(true)}
                        maxLength={12}
                        disabled={busy || isRestrictedLocked}
                        required
                      />
                      <button
                        type="button"
                        className="password-eye-btn"
                        onClick={() => setShowConfirm((v) => !v)}
                        aria-pressed={showConfirm}
                        aria-label={showConfirm ? 'إخفاء تأكيد كلمة السر' : 'إظهار تأكيد كلمة السر'}
                      >
                        {showConfirm ? <IconEyeOff /> : <IconEye />}
                      </button>
                    </div>
                  </Field>

                  {showMismatchNotice ? (
                    <p className="text-xs font-medium" style={{ color: 'var(--full)' }} role="status">
                      كلمتا السر غير متطابقتين.
                    </p>
                  ) : showMatchBadge ? (
                    <p className="text-xs font-medium" style={{ color: 'var(--ok)' }} role="status">
                      كلمتا السر متطابقتان.
                    </p>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}

          {mode === 'login' && attemptsRemaining !== null && attemptsRemaining < 5 && cooldownSeconds === 0 ? (
            <p className="muted tabular-nums text-xs" role="status">
              المحاولات المتبقية قبل التهدئة المؤقتة: {attemptsRemaining} من 5
            </p>
          ) : null}

          {restrictedNotice ? (
            <div className="auth-status-banner items-start" data-tone="danger" role="alert" aria-live="assertive">
              <IconAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-bold">{restrictedNotice}</p>
                <p className="mt-0.5 text-xs opacity-90">
                  التقييد مفعّل حالياً ولا يمكن تسجيل الدخول أو الكتابة أو التعديل إلا بعد فك التقييد من الإدارة.
                </p>
              </div>
            </div>
          ) : null}

          {error ? (
            <p role="alert" aria-live="polite" className="text-sm font-medium" style={{ color: 'var(--full)' }}>
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            className="btn w-full"
            disabled={busy || mode === 'checking' || isRestrictedLocked || cooldownSeconds > 0}
          >
            {busy ? (
              <Spinner label="جارٍ التنفيذ..." />
            ) : isRestrictedLocked ? (
              'الدخول والكتابة مقيّدان من الإدارة'
            ) : mode === 'checking' ? (
              'جارٍ التحقق من الكود...'
            ) : mode === 'login' ? (
              'دخول إلى الجدول'
            ) : mode === 'setup' ? (
              'حفظ كلمة السر والدخول'
            ) : (
              'متابعة'
            )}
          </button>

          <p className="field-hint text-center text-xs">
            تبقى جلستك محفوظة تلقائياً على هذا المتصفح ما لم تسجل الخروج أو تعيّن الإدارة كلمة سر جديدة.
          </p>
        </form>
      )}
    </section>
  );
}
