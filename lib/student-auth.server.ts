import 'server-only';
import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';
import { extractTrustedClientIp } from '@/lib/admin-security';
import type { Database, MyScheduleRow, StudentRow } from '@/lib/database.types';
import { publicEnv } from '@/lib/env';
import { getStudentSessionSecret } from '@/lib/env.server';
import {
  createDeviceToken,
  createStudentToken,
  DEVICE_COOKIE,
  DEVICE_COOKIE_TTL,
  DEVICE_MAX_ACCOUNTS,
  STUDENT_COOKIE,
  STUDENT_SESSION_TTL,
  verifyDeviceToken,
  verifyStudentToken,
} from '@/lib/student-session';
import { getAdminClient } from '@/lib/supabase/admin';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

export const STUDENT_MAX_FAILS = 5;
export const STUDENT_COOLDOWN_SECONDS = 5 * 60; // 5 دقائق تهدئة بعد 5 محاولات خاطئة متتالية
const STUDENT_COOLDOWN_MS = STUDENT_COOLDOWN_SECONDS * 1000;

type MemLimit = { attempts: number; firstFailedAt: number; lockedUntilMs: number | null };
const memoryStudentLimits = new Map<string, MemLimit>();

function deriveScrypt(password: string, salt: string, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, SCRYPT_KEYLEN, { N: n, r, p }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

export async function hashStudentPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const key = await deriveScrypt(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${key.toString('hex')}`;
}

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#$%';

/** توليد كود استعادة عشوائي لمرة واحدة من 8 خانات إنجليزية عند تصفير كلمة السر من الأدمن. */
export function generateOneTimeRecoveryCode(): string {
  const bytes = randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  }
  return out;
}

type EndpointRateBucket = { attempts: number; windowStart: number; lockedUntil: number | null };
const memoryEndpointRateLimits = new Map<string, EndpointRateBucket>();

/** محدد معدل طلبات مشترك عبر Postgres مع مسار احتياطي في الذاكرة قبل تطبيق migration-007. */
export async function consumeEndpointRateLimit(args: {
  key: string;
  max: number;
  windowSeconds: number;
  lockSeconds?: number;
}): Promise<{ allowed: boolean; retryAfter: number; attempts: number; remaining: number }> {
  try {
    const db = getAdminClient();
    const { data, error } = await db.rpc('consume_rate_limit', {
      p_key: args.key,
      p_max: args.max,
      p_window_seconds: args.windowSeconds,
      p_lock_seconds: args.lockSeconds ?? 0,
    });
    if (!error && data && typeof data === 'object' && !Array.isArray(data)) {
      const rec = data as Record<string, unknown>;
      return {
        allowed: rec.allowed === true,
        retryAfter: typeof rec.retry_after === 'number' ? Math.max(0, Math.ceil(rec.retry_after)) : 0,
        attempts: typeof rec.attempts === 'number' ? Math.max(0, rec.attempts) : 0,
        remaining: typeof rec.remaining === 'number' ? Math.max(0, rec.remaining) : 0,
      };
    }
  } catch {
    // السقوط الآمن للمحدد في الذاكرة
  }

  const now = Date.now();
  const winMs = Math.max(1000, args.windowSeconds * 1000);
  const lockMs = Math.max(0, (args.lockSeconds ?? 0) * 1000);
  const prev = memoryEndpointRateLimits.get(args.key);

  if (prev?.lockedUntil && prev.lockedUntil > now) {
    return {
      allowed: false,
      retryAfter: Math.max(1, Math.ceil((prev.lockedUntil - now) / 1000)),
      attempts: prev.attempts,
      remaining: 0,
    };
  }
  if (!prev || (prev.lockedUntil && prev.lockedUntil <= now) || now - prev.windowStart > winMs) {
    memoryEndpointRateLimits.set(args.key, { attempts: 1, windowStart: now, lockedUntil: null });
    return { allowed: true, retryAfter: 0, attempts: 1, remaining: Math.max(0, args.max - 1) };
  }
  if (prev.attempts >= args.max) {
    const nextLocked = lockMs > 0 ? now + lockMs : prev.windowStart + winMs;
    if (lockMs > 0) prev.lockedUntil = nextLocked;
    return {
      allowed: false,
      retryAfter: Math.max(1, Math.ceil((nextLocked - now) / 1000)),
      attempts: prev.attempts,
      remaining: 0,
    };
  }
  prev.attempts += 1;
  return {
    allowed: true,
    retryAfter: 0,
    attempts: prev.attempts,
    remaining: Math.max(0, args.max - prev.attempts),
  };
}

const DEVICE_QUOTA_WINDOW_SECONDS = 365 * 24 * 60 * 60;

export type DeviceContext = {
  deviceId: string;
  hadValidCookie: boolean;
  cookieRateKey: string;
  hwRateKey: string;
};

function hashDeviceKey(prefix: 'ck' | 'hw', raw: string): string {
  const pepper = getStudentSessionSecret() ?? process.env.ADMIN_SESSION_SECRET ?? 'sagel-device-pepper';
  const digest = createHash('sha256').update(`${pepper}|${prefix}|${raw}`).digest('hex').slice(0, 28);
  return `dev_reg:${prefix}:${digest}`;
}

export async function resolveDeviceContext(req?: Request): Promise<DeviceContext> {
  const secret = getStudentSessionSecret();
  let deviceId: string | null = null;
  let hadValidCookie = false;

  if (secret) {
    const rawCookie = (await cookies()).get(DEVICE_COOKIE)?.value;
    const parsed = await verifyDeviceToken(rawCookie, secret);
    if (parsed) {
      deviceId = parsed.deviceId;
      hadValidCookie = true;
    }
  }
  if (!deviceId) {
    deviceId = randomUUID();
  }

  const ip = extractTrustedClientIp(req);
  const ua = (req?.headers?.get('user-agent') ?? 'unknown').trim().toLowerCase().slice(0, 140);

  return {
    deviceId,
    hadValidCookie,
    cookieRateKey: hashDeviceKey('ck', deviceId),
    hwRateKey: hashDeviceKey('hw', `${ip}|${ua}`),
  };
}

export async function attachDeviceCookieIfNeeded(res: NextResponse, ctx: DeviceContext): Promise<void> {
  if (ctx.hadValidCookie) return;
  const secret = getStudentSessionSecret();
  if (!secret) return;
  const token = await createDeviceToken(secret, ctx.deviceId, DEVICE_COOKIE_TTL);
  res.cookies.set({
    name: DEVICE_COOKIE,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: DEVICE_COOKIE_TTL,
  });
}

async function decrementDeviceRateKey(rateKey: string): Promise<void> {
  const mem = memoryEndpointRateLimits.get(rateKey);
  if (mem && mem.attempts > 0) {
    mem.attempts -= 1;
    mem.lockedUntil = null;
  }
  try {
    const db = getAdminClient();
    const { data } = await db.from('api_rate_limits').select('attempts').eq('rate_key', rateKey).maybeSingle();
    if (data && typeof data.attempts === 'number' && data.attempts > 0) {
      await db
        .from('api_rate_limits')
        .update({ attempts: data.attempts - 1, locked_until: null, updated_at: new Date().toISOString() })
        .eq('rate_key', rateKey);
    }
  } catch {
    // تجاهل آمن عند تعذر التراجع في قاعدة البيانات
  }
}

export async function consumeDeviceRegistrationSlot(
  ctx: DeviceContext,
): Promise<{ allowed: boolean; count: number; consumedKeys: string[] }> {
  const ck = await consumeEndpointRateLimit({
    key: ctx.cookieRateKey,
    max: DEVICE_MAX_ACCOUNTS,
    windowSeconds: DEVICE_QUOTA_WINDOW_SECONDS,
    lockSeconds: 0,
  });
  if (!ck.allowed) {
    return { allowed: false, count: ck.attempts, consumedKeys: [] };
  }

  const hw = await consumeEndpointRateLimit({
    key: ctx.hwRateKey,
    max: DEVICE_MAX_ACCOUNTS,
    windowSeconds: DEVICE_QUOTA_WINDOW_SECONDS,
    lockSeconds: 0,
  });
  if (!hw.allowed) {
    await decrementDeviceRateKey(ctx.cookieRateKey);
    return { allowed: false, count: hw.attempts, consumedKeys: [] };
  }

  return {
    allowed: true,
    count: Math.max(ck.attempts, hw.attempts),
    consumedKeys: [ctx.cookieRateKey, ctx.hwRateKey],
  };
}

export async function rollbackDeviceRegistrationSlot(consumedKeys: readonly string[]): Promise<void> {
  for (const key of consumedKeys) {
    await decrementDeviceRateKey(key);
  }
}

export async function resetDeviceRateCounters(rateKeys: readonly string[]): Promise<void> {
  const uniqueKeys = Array.from(new Set(rateKeys.filter((k) => typeof k === 'string' && k.startsWith('dev_reg:'))));
  for (const k of uniqueKeys) {
    memoryEndpointRateLimits.delete(k);
  }
  if (uniqueKeys.length === 0) return;

  const db = getAdminClient();
  const nowIso = new Date().toISOString();
  await db
    .from('api_rate_limits')
    .update({ attempts: 0, locked_until: null, window_start: nowIso, updated_at: nowIso })
    .in('rate_key', uniqueKeys);
}

export async function verifyStudentPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 6) return false;
  const [algo, nRaw, rRaw, pRaw, salt, expectedHex] = parts;
  if (algo !== 'scrypt' || !salt || !expectedHex) return false;

  const n = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  if (!Number.isInteger(n) || n < 1024 || n > 65536) return false;
  if (!Number.isInteger(r) || r < 1 || r > 32) return false;
  if (!Number.isInteger(p) || p < 1 || p > 16) return false;

  const expected = Buffer.from(expectedHex, 'hex');
  if (expected.length !== SCRYPT_KEYLEN) return false;

  const derived = await deriveScrypt(password, salt, n, r, p);
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

export function internalAuthEmail(studentId: string): string {
  return `stu-${studentId}@auth.sagel.internal`;
}

export async function issueStudentSessionCookie(
  res: NextResponse,
  studentId: string,
  sessionVersion: number,
): Promise<boolean> {
  const secret = getStudentSessionSecret();
  if (!secret) return false;
  const token = await createStudentToken(secret, studentId, sessionVersion, STUDENT_SESSION_TTL);
  res.cookies.set({
    name: STUDENT_COOKIE,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: STUDENT_SESSION_TTL,
  });
  return true;
}

export function clearStudentSessionCookie(res: NextResponse): void {
  res.cookies.set({
    name: STUDENT_COOKIE,
    value: '',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

function createResponseBoundSupabase(res: NextResponse) {
  return cookies().then((cookieStore) =>
    createServerClient<Database>(publicEnv.url, publicEnv.anonKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(items) {
          for (const { name, value, options } of items) {
            res.cookies.set(name, value, options);
            try {
              cookieStore.set(name, value, options);
            } catch {
              // كتابة الاستجابة محمية بالفعل عبر res.cookies
            }
          }
        },
      },
    }),
  );
}

/** ربط جلسة Supabase Auth (auth.uid()) بنفس student.id حتى تعمل صلاحيات RLS والـ Realtime بسلاسة. */
export async function attachSupabaseUserSession(res: NextResponse, studentId: string): Promise<boolean> {
  try {
    const ssr = await createResponseBoundSupabase(res);
    const { data: current } = await ssr.auth.getUser();
    if (current.user?.id === studentId) return true;

    const admin = getAdminClient();
    const email = internalAuthEmail(studentId);
    const upd = await admin.auth.admin.updateUserById(studentId, { email, email_confirm: true });
    if (upd.error) return false;

    const link = await admin.auth.admin.generateLink({ type: 'magiclink', email });
    const hashedToken = link.data?.properties?.hashed_token;
    if (link.error || !hashedToken) return false;

    const verified = await ssr.auth.verifyOtp({ token_hash: hashedToken, type: 'magiclink' });
    return !verified.error && verified.data.user?.id === studentId;
  } catch {
    return false;
  }
}

export async function clearSupabaseSessionOnResponse(res: NextResponse): Promise<void> {
  try {
    const ssr = await createResponseBoundSupabase(res);
    await ssr.auth.signOut();
  } catch {
    // تجاهل آمن أثناء المسح
  }
}

export type StudentSessionCheck =
  | { ok: true; studentId: string; sessionVersion: number }
  | { ok: false; revoked: boolean; blockedReason?: 'restricted' | 'inactive' };

export async function getVerifiedStudentSession(): Promise<StudentSessionCheck> {
  const secret = getStudentSessionSecret();
  if (!secret) return { ok: false, revoked: false };

  const raw = (await cookies()).get(STUDENT_COOKIE)?.value;
  if (!raw) return { ok: false, revoked: false };

  const parsed = await verifyStudentToken(raw, secret);
  if (!parsed) return { ok: false, revoked: false };

  const admin = getAdminClient();
  const [stuRes, credRes] = await Promise.all([
    admin.from('students').select('*').eq('id', parsed.studentId).maybeSingle(),
    admin
      .from('student_credentials')
      .select('student_id, password_hash, session_version')
      .eq('student_id', parsed.studentId)
      .maybeSingle(),
  ]);

  if (stuRes.error || !stuRes.data) {
    return { ok: false, revoked: false };
  }
  if (stuRes.data.access_role === 'restricted') {
    return { ok: false, revoked: true, blockedReason: 'restricted' };
  }
  if (stuRes.data.is_active === false) {
    return { ok: false, revoked: true, blockedReason: 'inactive' };
  }
  if (credRes.error || !credRes.data) {
    return { ok: false, revoked: true };
  }
  if (!credRes.data.password_hash || credRes.data.session_version !== parsed.sessionVersion) {
    return { ok: false, revoked: true };
  }

  return { ok: true, studentId: parsed.studentId, sessionVersion: credRes.data.session_version };
}

export function sanitizeStudentRow(row: StudentRow): StudentRow {
  return {
    id: row.id,
    full_name: row.full_name,
    university_code: row.university_code,
    group_id: row.group_id,
    section_id: row.section_id,
    created_at: row.created_at,
    is_active: row.is_active ?? true,
    access_role: row.access_role ?? 'student',
  };
}

export async function fetchSafeStudentBundle(studentId: string): Promise<{
  profile: StudentRow | null;
  schedule: MyScheduleRow[];
}> {
  const admin = getAdminClient();
  const stuRes = await admin.from('students').select('*').eq('id', studentId).maybeSingle();
  if (stuRes.error || !stuRes.data) return { profile: null, schedule: [] };

  const profile = sanitizeStudentRow(stuRes.data);
  const enrRes = await admin.from('enrollments').select('id, slot_id').eq('student_id', studentId);
  if (enrRes.error || !enrRes.data || enrRes.data.length === 0) {
    return { profile, schedule: [] };
  }

  const slotIds = enrRes.data.map((e) => e.slot_id);
  const [slotsRes, subjectsRes, groupsRes, sectionsRes, staffRes, periodsRes] = await Promise.all([
    admin.from('slots').select('*').in('id', slotIds),
    admin.from('subjects').select('id, name'),
    admin.from('groups').select('id, name'),
    admin.from('sections').select('id, number'),
    admin.from('staff').select('id, full_name'),
    admin.from('periods').select('id, starts_at, ends_at'),
  ]);

  if (slotsRes.error) return { profile, schedule: [] };

  const slotMap = new Map((slotsRes.data ?? []).map((s) => [s.id, s]));
  const subMap = new Map((subjectsRes.data ?? []).map((s) => [s.id, s.name]));
  const grpMap = new Map((groupsRes.data ?? []).map((g) => [g.id, g.name]));
  const secMap = new Map((sectionsRes.data ?? []).map((s) => [s.id, s.number]));
  const staffMap = new Map((staffRes.data ?? []).map((st) => [st.id, st.full_name]));
  const periodMap = new Map((periodsRes.data ?? []).map((p) => [p.id, p]));

  const schedule: MyScheduleRow[] = [];
  for (const enr of enrRes.data) {
    const slot = slotMap.get(enr.slot_id);
    if (!slot) continue;
    const per = periodMap.get(slot.period);
    schedule.push({
      enrollment_id: enr.id,
      subject_name: subMap.get(slot.subject_id) ?? `مادة #${slot.subject_id}`,
      kind: slot.kind,
      group_name: grpMap.get(slot.group_id) ?? '',
      section_number: slot.section_id !== null ? (secMap.get(slot.section_id) ?? null) : null,
      staff_name: staffMap.get(slot.staff_id) ?? '',
      room: slot.room,
      day_no: slot.day,
      period_no: slot.period,
      starts_at: per?.starts_at ?? '',
      ends_at: per?.ends_at ?? '',
    });
  }

  schedule.sort((a, b) => a.day_no - b.day_no || a.period_no - b.period_no);
  return { profile, schedule };
}

export type StudentRateState = {
  locked: boolean;
  remainingSeconds: number;
  attemptsRemaining: number;
};

export function checkCredentialCooldown(
  code: string,
  dbRow?: { failed_attempts?: number; first_failed_at?: string | null; locked_until?: string | null } | null,
): StudentRateState {
  const now = Date.now();
  const lockedMsDb = dbRow?.locked_until ? Date.parse(dbRow.locked_until) : null;
  if (lockedMsDb && lockedMsDb > now) {
    return {
      locked: true,
      remainingSeconds: Math.max(1, Math.ceil((lockedMsDb - now) / 1000)),
      attemptsRemaining: 0,
    };
  }

  const mem = memoryStudentLimits.get(code);
  if (mem?.lockedUntilMs && mem.lockedUntilMs > now) {
    return {
      locked: true,
      remainingSeconds: Math.max(1, Math.ceil((mem.lockedUntilMs - now) / 1000)),
      attemptsRemaining: 0,
    };
  }
  if (mem && ((mem.lockedUntilMs && mem.lockedUntilMs <= now) || now - mem.firstFailedAt > STUDENT_COOLDOWN_MS)) {
    memoryStudentLimits.delete(code);
  }

  const firstDbMs = dbRow?.first_failed_at ? Date.parse(dbRow.first_failed_at) : 0;
  const activeDbAttempts =
    dbRow && !lockedMsDb && firstDbMs > 0 && now - firstDbMs <= STUDENT_COOLDOWN_MS ? (dbRow.failed_attempts ?? 0) : 0;
  const activeMemAttempts = memoryStudentLimits.get(code)?.attempts ?? 0;
  const used = Math.max(activeDbAttempts, activeMemAttempts);

  return {
    locked: false,
    remainingSeconds: 0,
    attemptsRemaining: Math.max(0, STUDENT_MAX_FAILS - used),
  };
}

export async function recordStudentFailure(
  code: string,
  dbRow?: { student_id: string; failed_attempts: number; first_failed_at: string | null } | null,
): Promise<StudentRateState> {
  const now = Date.now();
  const mem = memoryStudentLimits.get(code);
  let nextMemAttempts = 1;
  let memFirst = now;
  if (mem && now - mem.firstFailedAt <= STUDENT_COOLDOWN_MS) {
    nextMemAttempts = mem.attempts + 1;
    memFirst = mem.firstFailedAt;
  }

  let nextAttempts = nextMemAttempts;
  let firstIso = new Date(now).toISOString();

  if (dbRow) {
    const dbFirst = dbRow.first_failed_at ? Date.parse(dbRow.first_failed_at) : 0;
    if (dbFirst > 0 && now - dbFirst <= STUDENT_COOLDOWN_MS) {
      nextAttempts = Math.max(nextMemAttempts, dbRow.failed_attempts + 1);
      firstIso = dbRow.first_failed_at!;
    }
    const lockedUntilMs = nextAttempts >= STUDENT_MAX_FAILS ? now + STUDENT_COOLDOWN_MS : null;
    try {
      await getAdminClient()
        .from('student_credentials')
        .update({
          failed_attempts: nextAttempts,
          first_failed_at: firstIso,
          locked_until: lockedUntilMs ? new Date(lockedUntilMs).toISOString() : null,
          updated_at: new Date(now).toISOString(),
        })
        .eq('student_id', dbRow.student_id);
    } catch {
      // استمرار بالمسار الاحتياطي
    }
    memoryStudentLimits.set(code, { attempts: nextAttempts, firstFailedAt: memFirst, lockedUntilMs });
    return {
      locked: lockedUntilMs !== null,
      remainingSeconds: lockedUntilMs ? STUDENT_COOLDOWN_SECONDS : 0,
      attemptsRemaining: Math.max(0, STUDENT_MAX_FAILS - nextAttempts),
    };
  }

  const lockedUntilMs = nextMemAttempts >= STUDENT_MAX_FAILS ? now + STUDENT_COOLDOWN_MS : null;
  memoryStudentLimits.set(code, { attempts: nextMemAttempts, firstFailedAt: memFirst, lockedUntilMs });
  return {
    locked: lockedUntilMs !== null,
    remainingSeconds: lockedUntilMs ? STUDENT_COOLDOWN_SECONDS : 0,
    attemptsRemaining: Math.max(0, STUDENT_MAX_FAILS - nextMemAttempts),
  };
}

export async function clearStudentFailures(code: string, studentId?: string): Promise<void> {
  memoryStudentLimits.delete(code);
  if (!studentId) return;
  try {
    await getAdminClient()
      .from('student_credentials')
      .update({
        failed_attempts: 0,
        first_failed_at: null,
        locked_until: null,
        updated_at: new Date().toISOString(),
      })
      .eq('student_id', studentId);
  } catch {
    // تجاهل آمن
  }
}
