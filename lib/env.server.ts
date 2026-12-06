import 'server-only';
import { createHash } from 'node:crypto';

export function getServiceRoleKey(): string {
  const raw = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;
  const trimmed = raw?.trim() ?? '';
  const key =
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  if (!key) throw new Error('Missing environment variable: SUPABASE_SERVICE_ROLE_KEY');
  return key;
}

export type AdminEnv = { username: string; password: string; secret: string };

/** يرجع null لو الإعداد ناقص أو مفتاح الجلسة ضعيف (أقل من 32 حرف). */
export function getAdminEnv(): AdminEnv | null {
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!username || !password || !secret || secret.length < 32) return null;
  return { username, password, secret };
}

/**
 * سر توقيع جلسات الطلاب المستمرة: يستخدم STUDENT_SESSION_SECRET (>= 32 حرف)
 * أو يشتق مفتاحاً معزولاً عبر SHA-256 من ADMIN_SESSION_SECRET حتى لا تتداخل الجلسات.
 */
export function getStudentSessionSecret(): string | null {
  const dedicated = process.env.STUDENT_SESSION_SECRET;
  if (dedicated && dedicated.length >= 32) return dedicated;

  const fallback = process.env.ADMIN_SESSION_SECRET;
  if (fallback && fallback.length >= 32) {
    return createHash('sha256').update(`sagel.student.session.v1:${fallback}`).digest('hex');
  }
  return null;
}

export type SulTeXAiEnv = { provider: 'gemini' | 'openai'; apiKey: string; model: string };

/** مفتاح الذكاء الاصطناعي اختياري وعلى الخادم فقط (لا يُعرّض للمتصفح مطلقاً). */
export function getSulTeXAiEnv(): SulTeXAiEnv | null {
  const gemini = (process.env.SULTEX_GEMINI_API_KEY ?? process.env.GEMINI_API_KEY)?.trim();
  if (gemini) {
    return {
      provider: 'gemini',
      apiKey: gemini,
      model: process.env.SULTEX_GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
    };
  }
  const openai = (process.env.SULTEX_OPENAI_API_KEY ?? process.env.OPENAI_API_KEY)?.trim();
  if (openai) {
    return {
      provider: 'openai',
      apiKey: openai,
      model: process.env.SULTEX_OPENAI_MODEL?.trim() || 'gpt-4o-mini',
    };
  }
  return null;
}
