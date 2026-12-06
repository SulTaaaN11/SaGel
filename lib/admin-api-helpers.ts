import 'server-only';
import { NextResponse } from 'next/server';
import { describeDbError } from '@/lib/admin-errors';
import { getAdminClient } from '@/lib/supabase/admin';

const MAX_JSON_BODY_BYTES = 64 * 1024;

export async function readJsonBody(
  req: Request,
): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
  const lenRaw = req.headers.get('content-length');
  if (lenRaw && Number(lenRaw) > MAX_JSON_BODY_BYTES) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, message: 'حجم البيانات المرسلة أكبر من الحد المسموح.' }, { status: 413 }),
    };
  }
  try {
    const raw = await req.text();
    if (Buffer.byteLength(raw, 'utf8') > MAX_JSON_BODY_BYTES) {
      return {
        ok: false,
        response: NextResponse.json({ ok: false, message: 'حجم البيانات المرسلة أكبر من الحد المسموح.' }, { status: 413 }),
      };
    }
    return { ok: true, body: JSON.parse(raw) };
  } catch {
    return { ok: false, response: NextResponse.json({ ok: false, message: 'طلب JSON غير صالح.' }, { status: 400 }) };
  }
}

export function parsePositiveIntId(raw: string, max = 2147483647): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 1 && n <= max ? n : null;
}

export function isSchemaFeatureMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42703' ||
    error.code === '42883' ||
    error.code === '42P01' ||
    error.code === 'PGRST202' ||
    error.code === 'PGRST204' ||
    error.code === 'PGRST205' ||
    /does not exist|schema cache|could not find/i.test(error.message ?? '')
  );
}

export function migrationRequiredResponse(featureLabel: string): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      code: 'MIGRATION_REQUIRED',
      message: `تحتاج ميزة "${featureLabel}" إلى مراجعة وتشغيل ملف migration-002-admin-security.sql على Supabase أولاً.`,
    },
    { status: 409 },
  );
}

export function dbErrorResponse(error: { message: string; code?: string }): NextResponse {
  const mapped = describeDbError(error);
  return NextResponse.json({ ok: false, message: mapped.message }, { status: mapped.status });
}

type CatalogTable = 'subjects' | 'staff' | 'groups' | 'sections';

/**
 * إدراج آمن في الجداول المرجعية يدعم الأعمدة ذات الهوية التلقائية (IDENTITY)
 * أو التي تتطلب حساب (MAX(id) + 1) إذا رجع Postgres رمز 23502.
 */
export async function insertCatalogRow<T extends Record<string, unknown>>(
  table: CatalogTable,
  payload: T,
): Promise<{ data: Record<string, unknown> | null; error: { message: string; code?: string } | null }> {
  const db = getAdminClient();
  const first = await db.from(table).insert(payload as never).select().single();
  if (!first.error) {
    return { data: first.data as unknown as Record<string, unknown>, error: null };
  }
  if (first.error.code !== '23502') {
    return { data: null, error: first.error };
  }

  const maxRow = await db.from(table).select('id').order('id', { ascending: false }).limit(1).maybeSingle();
  const lastId =
    maxRow.data && typeof (maxRow.data as { id?: unknown }).id === 'number'
      ? ((maxRow.data as { id: number }).id)
      : 0;

  const second = await db
    .from(table)
    .insert({ ...payload, id: lastId + 1 } as never)
    .select()
    .single();
  if (second.error) {
    return { data: null, error: second.error };
  }
  return { data: second.data as unknown as Record<string, unknown>, error: null };
}
