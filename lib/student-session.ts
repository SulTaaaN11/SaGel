// جلسة الطالب المستمرة (Auto-Login): توكن موقّع HMAC-SHA256.
// الشكل: "<studentId>.<sessionVersion>.<expSeconds>.<signature>"

export const STUDENT_COOKIE = 'st_session';
export const STUDENT_RESTRICT_COOKIE = 'st_restrict';
export const STUDENT_SESSION_TTL = 60 * 60 * 24 * 30; // 30 يوماً
export const STUDENT_RESTRICT_TTL = 60 * 60 * 24 * 365; // سنة كاملة حتى يفك الأدمن التقييد صراحةً

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const enc = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sign(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return toBase64Url(new Uint8Array(sig));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type VerifiedStudentToken = {
  studentId: string;
  sessionVersion: number;
  exp: number;
};

export async function createStudentToken(
  secret: string,
  studentId: string,
  sessionVersion: number,
  ttlSeconds = STUDENT_SESSION_TTL,
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `st.${studentId}.${sessionVersion}.${exp}`;
  const sig = await sign(secret, payload);
  return `${studentId}.${sessionVersion}.${exp}.${sig}`;
}

export async function verifyStudentToken(
  token: string | undefined,
  secret: string,
): Promise<VerifiedStudentToken | null> {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;

  const [studentId, verRaw, expRaw, sig] = parts;
  const sessionVersion = Number(verRaw);
  const exp = Number(expRaw);

  if (!UUID_RE.test(studentId)) return null;
  if (!Number.isInteger(sessionVersion) || sessionVersion < 1) return null;
  if (!Number.isInteger(exp) || exp <= Math.floor(Date.now() / 1000)) return null;
  if (!sig) return null;

  const expected = await sign(secret, `st.${studentId}.${sessionVersion}.${exp}`);
  if (!constantTimeEqual(sig, expected)) return null;

  return { studentId, sessionVersion, exp };
}

export type VerifiedRestrictionToken = {
  studentId: string;
  exp: number;
};

export async function createRestrictionToken(
  secret: string,
  studentId: string,
  ttlSeconds = STUDENT_RESTRICT_TTL,
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `rst.${studentId}.${exp}`;
  const sig = await sign(secret, payload);
  return `${studentId}.${exp}.${sig}`;
}

export async function verifyRestrictionToken(
  token: string | undefined,
  secret: string,
): Promise<VerifiedRestrictionToken | null> {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [studentId, expRaw, sig] = parts;
  const exp = Number(expRaw);

  if (!UUID_RE.test(studentId)) return null;
  if (!Number.isInteger(exp) || exp <= Math.floor(Date.now() / 1000)) return null;
  if (!sig) return null;

  const expected = await sign(secret, `rst.${studentId}.${exp}`);
  if (!constantTimeEqual(sig, expected)) return null;

  return { studentId, exp };
}
