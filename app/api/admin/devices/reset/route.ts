import { NextResponse } from 'next/server';
import { dbErrorResponse, readJsonBody } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import type { Json } from '@/lib/database.types';
import { resetDeviceRateCounters } from '@/lib/student-auth.server';
import { getAdminClient } from '@/lib/supabase/admin';

const DEVICE_RATE_KEY_RE = /^dev_reg:(ck|hw):[a-f0-9]{16,40}$/;

/** تصفير عداد التسجيلات لجهاز/متصفح محدد من لوحة الأدمن وتسجيل العملية في admin_audit_logs فقط دون مساس بأي بيانات طلاب أو جداول. */
export async function POST(req: Request) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const body = json.body as Record<string, unknown> | null;
  const rawKey = typeof body?.rateKey === 'string' ? body.rateKey.trim() : '';
  if (!DEVICE_RATE_KEY_RE.test(rawKey)) {
    return NextResponse.json({ ok: false, message: 'معرّف عداد الجهاز غير صالح.' }, { status: 400 });
  }

  const db = getAdminClient();
  const extraKeys = Array.isArray(body?.linkedKeys)
    ? body.linkedKeys.filter((k): k is string => typeof k === 'string' && DEVICE_RATE_KEY_RE.test(k.trim())).map((k) => k.trim())
    : [];

  const keysToReset = new Set<string>([rawKey, ...extraKeys]);

  // اكتشاف أي مفاتيح مرتبطة (cookie + ip/ua) مسجلة في سجل التدقيق لنفس الجهاز
  const logsRes = await db
    .from('admin_audit_logs')
    .select('entity_id, after_data')
    .eq('action', 'DEVICE_ACCOUNT_REGISTERED')
    .order('created_at', { ascending: false })
    .limit(400);

  if (logsRes.error && logsRes.error.code !== '42P01') {
    return dbErrorResponse(logsRes.error);
  }

  const relatedLogs = (logsRes.data ?? []).filter((l) => {
    const after = (l.after_data ?? {}) as Record<string, unknown>;
    return l.entity_id === rawKey || after.device_key === rawKey || after.hw_key === rawKey;
  });

  const discoveredHw = new Set<string>();
  for (const l of relatedLogs) {
    const after = (l.after_data ?? {}) as Record<string, unknown>;
    if (typeof after.device_key === 'string' && DEVICE_RATE_KEY_RE.test(after.device_key)) {
      keysToReset.add(after.device_key);
    }
    if (typeof after.hw_key === 'string' && DEVICE_RATE_KEY_RE.test(after.hw_key)) {
      keysToReset.add(after.hw_key);
      discoveredHw.add(after.hw_key);
    }
  }
  for (const l of logsRes.data ?? []) {
    const after = (l.after_data ?? {}) as Record<string, unknown>;
    if (typeof after.hw_key === 'string' && discoveredHw.has(after.hw_key)) {
      if (typeof after.device_key === 'string' && DEVICE_RATE_KEY_RE.test(after.device_key)) {
        keysToReset.add(after.device_key);
      }
    }
  }

  const finalKeys = Array.from(keysToReset);
  const beforeRows = await db.from('api_rate_limits').select('rate_key, attempts').in('rate_key', finalKeys);
  if (beforeRows.error) {
    return dbErrorResponse(beforeRows.error);
  }

  await resetDeviceRateCounters(finalKeys);

  const prevCounts: Record<string, number> = {};
  for (const r of beforeRows.data ?? []) {
    prevCounts[r.rate_key] = r.attempts ?? 0;
  }

  const shortId = rawKey.split(':').pop()?.slice(0, 10) ?? rawKey.slice(-10);
  await recordAdminAudit({
    req,
    action: 'DEVICE_QUOTA_RESET',
    entityType: 'device_quota',
    entityId: rawKey,
    summary: `تصفير عداد تسجيل الحسابات للجهاز (#${shortId}) دون حذف أو تعطيل أي بيانات طلاب أو جداول.`,
    beforeData: {
      target_key: rawKey,
      prev_counts: prevCounts,
    } as Json,
    afterData: {
      target_key: rawKey,
      reset_keys: finalKeys,
      attempts: 0,
    } as Json,
  });

  return NextResponse.json(
    { ok: true, resetKeys: finalKeys, shortId },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
