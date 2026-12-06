import 'server-only';
import { createHash } from 'node:crypto';
import type { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import type { Json } from '@/lib/database.types';
import { getAdminEnv } from '@/lib/env.server';
import { getAdminClient } from '@/lib/supabase/admin';

export const ADMIN_MAX_FAILS = 3;
export const ADMIN_LOCKOUT_SECONDS = 60 * 60; // 60 دقيقة كاملة
const ADMIN_LOCKOUT_MS = ADMIN_LOCKOUT_SECONDS * 1000;
export const ADMIN_LOCK_COOKIE = 'adm_lock';

const enc = new TextEncoder();

export type LockStatus = {
  locked: boolean;
  attempts: number;
  attemptsRemaining: number;
  lockedUntilMs: number | null;
  remainingSeconds: number;
  source: 'database' | 'fallback';
};

type MemoryAttempt = {
  attempts: number;
  firstFailedAt: number;
  lockedUntilMs: number | null;
};

const memoryAttempts = new Map<string, MemoryAttempt>();

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signValue(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return toBase64Url(new Uint8Array(sig));
}

function safeEqualText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createLockCookieValue(
  secret: string,
  attempts: number,
  lockedUntilMs: number | null,
): Promise<string> {
  const exp = lockedUntilMs ? Math.ceil(lockedUntilMs / 1000) : Math.floor(Date.now() / 1000) + ADMIN_LOCKOUT_SECONDS;
  const payload = `${attempts}.${lockedUntilMs ?? 0}.${exp}`;
  return `${payload}.${await signValue(secret, `lock.${payload}`)}`;
}

async function readLockCookie(): Promise<{ attempts: number; lockedUntilMs: number | null } | null> {
  const env = getAdminEnv();
  if (!env) return null;
  const raw = (await cookies()).get(ADMIN_LOCK_COOKIE)?.value;
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 4) return null;
  const [attRaw, lockedRaw, expRaw, sig] = parts;
  const attempts = Number(attRaw);
  const lockedMs = Number(lockedRaw);
  const exp = Number(expRaw);
  if (!Number.isInteger(attempts) || !Number.isFinite(lockedMs) || !Number.isInteger(exp)) return null;
  if (exp <= Math.floor(Date.now() / 1000)) return null;
  const payload = `${attRaw}.${lockedRaw}.${expRaw}`;
  const expected = await signValue(env.secret, `lock.${payload}`);
  if (!safeEqualText(sig, expected)) return null;
  return { attempts, lockedUntilMs: lockedMs > 0 ? lockedMs : null };
}

export function applyLockCookie(res: NextResponse, value: string, maxAgeSeconds = ADMIN_LOCKOUT_SECONDS): void {
  res.cookies.set({
    name: ADMIN_LOCK_COOKIE,
    value,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: maxAgeSeconds,
  });
}

export function clearLockCookie(res: NextResponse): void {
  res.cookies.set({
    name: ADMIN_LOCK_COOKIE,
    value: '',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: 0,
  });
}

/** بصمة غير قابلة للعكس لهوية العميل بدون تخزين IP صريح في السجلات. */
export function deriveClientKey(req: Request): string {
  const ip =
    req.headers.get('x-real-ip')?.trim() ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'local';
  const ua = (req.headers.get('user-agent') ?? '').slice(0, 120);
  const pepper = process.env.ADMIN_SESSION_SECRET ?? 'fallback-local-pepper';
  return createHash('sha256').update(`${pepper}|${ip}|${ua}`).digest('hex').slice(0, 40);
}

function buildLockStatus(
  attempts: number,
  lockedUntilMs: number | null,
  source: 'database' | 'fallback',
): LockStatus {
  const now = Date.now();
  if (lockedUntilMs !== null && lockedUntilMs > now) {
    return {
      locked: true,
      attempts,
      attemptsRemaining: 0,
      lockedUntilMs,
      remainingSeconds: Math.max(1, Math.ceil((lockedUntilMs - now) / 1000)),
      source,
    };
  }
  const activeAttempts = lockedUntilMs !== null && lockedUntilMs <= now ? 0 : attempts;
  return {
    locked: false,
    attempts: activeAttempts,
    attemptsRemaining: Math.max(0, ADMIN_MAX_FAILS - activeAttempts),
    lockedUntilMs: null,
    remainingSeconds: 0,
    source,
  };
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    /does not exist|schema cache/i.test(error.message ?? '')
  );
}

export async function getAdminLockStatus(req: Request): Promise<LockStatus> {
  const key = deriveClientKey(req);
  const now = Date.now();

  try {
    const db = getAdminClient();
    const { data, error } = await db
      .from('admin_login_attempts')
      .select('attempts, first_failed_at, locked_until')
      .eq('client_key', key)
      .maybeSingle();

    if (!error) {
      if (!data) {
        const cookieState = await readLockCookie();
        if (cookieState?.lockedUntilMs && cookieState.lockedUntilMs > now) {
          return buildLockStatus(cookieState.attempts, cookieState.lockedUntilMs, 'fallback');
        }
        return buildLockStatus(0, null, 'database');
      }

      const lockedMs = data.locked_until ? Date.parse(data.locked_until) : null;
      if (lockedMs !== null && lockedMs <= now) {
        await db.from('admin_login_attempts').delete().eq('client_key', key);
        return buildLockStatus(0, null, 'database');
      }
      if (
        lockedMs === null &&
        data.first_failed_at &&
        now - Date.parse(data.first_failed_at) > ADMIN_LOCKOUT_MS
      ) {
        await db.from('admin_login_attempts').delete().eq('client_key', key);
        return buildLockStatus(0, null, 'database');
      }
      return buildLockStatus(data.attempts, lockedMs, 'database');
    }

    if (!isMissingTableError(error)) {
      throw error;
    }
  } catch {
    // ننتقل بسلاسة إلى الحماية الاحتياطية (الذاكرة + الكوكي الموقّع)
  }

  const mem = memoryAttempts.get(key);
  const cookieState = await readLockCookie();
  if (mem?.lockedUntilMs && mem.lockedUntilMs <= now) {
    memoryAttempts.delete(key);
  }
  const activeMem = memoryAttempts.get(key);
  if (activeMem && activeMem.lockedUntilMs === null && now - activeMem.firstFailedAt > ADMIN_LOCKOUT_MS) {
    memoryAttempts.delete(key);
  }

  const freshMem = memoryAttempts.get(key);
  const bestAttempts = Math.max(freshMem?.attempts ?? 0, cookieState?.attempts ?? 0);
  const bestLock =
    freshMem?.lockedUntilMs && cookieState?.lockedUntilMs
      ? Math.max(freshMem.lockedUntilMs, cookieState.lockedUntilMs)
      : (freshMem?.lockedUntilMs ?? cookieState?.lockedUntilMs ?? null);

  return buildLockStatus(bestAttempts, bestLock, 'fallback');
}

export async function recordAdminFailure(req: Request): Promise<LockStatus> {
  const key = deriveClientKey(req);
  const now = Date.now();
  const prevCookie = await readLockCookie();

  try {
    const db = getAdminClient();
    const { data, error } = await db
      .from('admin_login_attempts')
      .select('attempts, first_failed_at, locked_until')
      .eq('client_key', key)
      .maybeSingle();

    if (!error) {
      let nextAttempts = 1;
      let firstFailedIso = new Date(now).toISOString();

      if (data) {
        const lockedMs = data.locked_until ? Date.parse(data.locked_until) : null;
        if (lockedMs !== null && lockedMs > now) {
          return buildLockStatus(data.attempts, lockedMs, 'database');
        }
        const firstMs = data.first_failed_at ? Date.parse(data.first_failed_at) : 0;
        if (lockedMs === null && firstMs > 0 && now - firstMs <= ADMIN_LOCKOUT_MS) {
          nextAttempts = data.attempts + 1;
          firstFailedIso = data.first_failed_at!;
        }
      }

      const lockedUntilMs = nextAttempts >= ADMIN_MAX_FAILS ? now + ADMIN_LOCKOUT_MS : null;
      await db.from('admin_login_attempts').upsert(
        {
          client_key: key,
          attempts: nextAttempts,
          first_failed_at: firstFailedIso,
          locked_until: lockedUntilMs ? new Date(lockedUntilMs).toISOString() : null,
          updated_at: new Date(now).toISOString(),
        },
        { onConflict: 'client_key' },
      );

      return buildLockStatus(nextAttempts, lockedUntilMs, 'database');
    }

    if (!isMissingTableError(error)) {
      throw error;
    }
  } catch {
    // استمرار بالمسار الاحتياطي
  }

  const mem = memoryAttempts.get(key);
  let baseAttempts = 0;
  let firstFailedAt = now;
  if (mem && (mem.lockedUntilMs === null || mem.lockedUntilMs > now) && now - mem.firstFailedAt <= ADMIN_LOCKOUT_MS) {
    baseAttempts = mem.attempts;
    firstFailedAt = mem.firstFailedAt;
  }
  if (prevCookie && (prevCookie.lockedUntilMs === null || prevCookie.lockedUntilMs > now)) {
    baseAttempts = Math.max(baseAttempts, prevCookie.attempts);
  }

  const nextAttempts = baseAttempts + 1;
  const lockedUntilMs = nextAttempts >= ADMIN_MAX_FAILS ? now + ADMIN_LOCKOUT_MS : null;
  memoryAttempts.set(key, { attempts: nextAttempts, firstFailedAt, lockedUntilMs });

  return buildLockStatus(nextAttempts, lockedUntilMs, 'fallback');
}

export async function clearAdminFailures(req: Request): Promise<void> {
  const key = deriveClientKey(req);
  memoryAttempts.delete(key);
  try {
    const db = getAdminClient();
    await db.from('admin_login_attempts').delete().eq('client_key', key);
  } catch {
    // تجاهل آمن لو الجدول لم يُفعّل بعد
  }
}

export async function recordAdminAudit(params: {
  req?: Request;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  beforeData?: Json | null;
  afterData?: Json | null;
}): Promise<void> {
  try {
    const db = getAdminClient();
    const { error } = await db.from('admin_audit_logs').insert({
      action: params.action,
      entity_type: params.entityType,
      entity_id: params.entityId ?? null,
      summary: params.summary.slice(0, 500),
      before_data: params.beforeData ?? null,
      after_data: params.afterData ?? null,
      actor_label: 'admin',
      client_hash: params.req ? deriveClientKey(params.req).slice(0, 16) : null,
    });
    if (error && !isMissingTableError(error)) {
      // لا نعطّل العملية الأساسية بسبب خطأ ثانوي في السجل
    }
  } catch {
    // تجاهل آمن قبل تطبيق migration-002
  }
}

export async function inspectMigrationSupport(): Promise<{
  loginAttemptsTable: boolean;
  auditLogsTable: boolean;
  groupActivationColumn: boolean;
  sectionActivationColumn: boolean;
  studentAccessColumns: boolean;
  studentCredentialsTable: boolean;
  sultexUserQuotasTable: boolean;
}> {
  const db = getAdminClient();

  const check = async (fn: () => PromiseLike<{ error: { code?: string; message?: string } | null }>) => {
    try {
      const { error } = await fn();
      return !error;
    } catch {
      return false;
    }
  };

  const [
    loginAttemptsTable,
    auditLogsTable,
    groupActivationColumn,
    sectionActivationColumn,
    studentAccessColumns,
    studentCredentialsTable,
    sultexUserQuotasTable,
  ] = await Promise.all([
    check(() => db.from('admin_login_attempts').select('client_key').limit(1)),
    check(() => db.from('admin_audit_logs').select('id').limit(1)),
    check(() => db.from('groups').select('is_active').limit(1)),
    check(() => db.from('sections').select('is_active').limit(1)),
    check(() => db.from('students').select('is_active, access_role').limit(1)),
    check(() => db.from('student_credentials').select('student_id').limit(1)),
    check(() => db.from('sultex_user_quotas').select('university_code').limit(1)),
  ]);

  return {
    loginAttemptsTable,
    auditLogsTable,
    groupActivationColumn,
    sectionActivationColumn,
    studentAccessColumns,
    studentCredentialsTable,
    sultexUserQuotasTable,
  };
}
