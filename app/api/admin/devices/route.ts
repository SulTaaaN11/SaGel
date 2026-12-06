import { NextResponse } from 'next/server';
import { dbErrorResponse, isSchemaFeatureMissing } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { DEVICE_MAX_ACCOUNTS } from '@/lib/student-session';
import { getAdminClient } from '@/lib/supabase/admin';

export type AdminDeviceQuotaItem = {
  rateKey: string;
  shortId: string;
  hwKey: string | null;
  linkedKeys: string[];
  usedCount: number;
  maxAccounts: number;
  isBlocked: boolean;
  accounts: Array<{ universityCode: string; fullName: string; registeredAt: string }>;
  updatedAt: string;
  lastResetAt: string | null;
};

/** استعراض عدادات تسجيل الأجهزة/المتصفحات (حد أقصى 3 حسابات) مع الأكواد المسجلة عبرها دون كشف IP خام. */
export async function GET() {
  const denied = await requireAdminApi();
  if (denied) return denied;

  const db = getAdminClient();
  const [rateRes, auditRes] = await Promise.all([
    db
      .from('api_rate_limits')
      .select('rate_key, attempts, window_start, locked_until, updated_at')
      .like('rate_key', 'dev_reg:%')
      .order('updated_at', { ascending: false })
      .limit(300),
    db
      .from('admin_audit_logs')
      .select('action, entity_id, before_data, after_data, created_at')
      .in('action', ['DEVICE_ACCOUNT_REGISTERED', 'DEVICE_QUOTA_RESET'])
      .order('created_at', { ascending: false })
      .limit(400),
  ]);

  if (rateRes.error) {
    if (isSchemaFeatureMissing(rateRes.error)) {
      return NextResponse.json(
        { ok: true, data: [], maxAccounts: DEVICE_MAX_ACCOUNTS, ready: false },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return dbErrorResponse(rateRes.error);
  }

  const rateMap = new Map<string, { attempts: number; updatedAt: string }>();
  for (const row of rateRes.data ?? []) {
    rateMap.set(row.rate_key, {
      attempts: Math.max(0, row.attempts ?? 0),
      updatedAt: row.updated_at,
    });
  }

  const hwMap = new Map<string, string>();
  const siblingCksByHw = new Map<string, Set<string>>();
  const accountsByCk = new Map<string, Array<{ universityCode: string; fullName: string; registeredAt: string }>>();
  const lastResetByKey = new Map<string, string>();

  for (const log of auditRes.data ?? []) {
    const after = (log.after_data ?? {}) as Record<string, unknown>;
    if (log.action === 'DEVICE_ACCOUNT_REGISTERED') {
      const ck = typeof after.device_key === 'string' ? after.device_key : log.entity_id ?? '';
      const hw = typeof after.hw_key === 'string' ? after.hw_key : '';
      const code = typeof after.university_code === 'string' ? after.university_code : '';
      const name = typeof after.full_name === 'string' ? after.full_name : '';

      if (ck && hw) {
        if (!hwMap.has(ck)) hwMap.set(ck, hw);
        const set = siblingCksByHw.get(hw) ?? new Set<string>();
        set.add(ck);
        siblingCksByHw.set(hw, set);
      }
      if (ck && code) {
        const list = accountsByCk.get(ck) ?? [];
        if (!list.some((x) => x.universityCode === code)) {
          list.push({ universityCode: code, fullName: name || code, registeredAt: log.created_at });
          accountsByCk.set(ck, list);
        }
      }
    } else if (log.action === 'DEVICE_QUOTA_RESET') {
      const resetKeys = Array.isArray(after.reset_keys)
        ? after.reset_keys.filter((k): k is string => typeof k === 'string')
        : log.entity_id
          ? [log.entity_id]
          : [];
      for (const k of resetKeys) {
        if (!lastResetByKey.has(k)) lastResetByKey.set(k, log.created_at);
      }
    }
  }

  const primaryKeys = Array.from(rateMap.keys()).filter((k) => k.startsWith('dev_reg:ck:'));
  const orphanHwKeys = Array.from(rateMap.keys()).filter((k) => {
    if (!k.startsWith('dev_reg:hw:')) return false;
    const pairedCks = siblingCksByHw.get(k);
    return !pairedCks || pairedCks.size === 0;
  });

  const allDisplayKeys = [...primaryKeys, ...orphanHwKeys];
  const items: AdminDeviceQuotaItem[] = allDisplayKeys.map((key) => {
    const ckState = rateMap.get(key);
    const hwKey = key.startsWith('dev_reg:ck:') ? (hwMap.get(key) ?? null) : key;
    const hwState = hwKey ? rateMap.get(hwKey) : undefined;

    const linkedSet = new Set<string>([key]);
    if (hwKey) {
      linkedSet.add(hwKey);
      for (const siblingCk of siblingCksByHw.get(hwKey) ?? []) {
        linkedSet.add(siblingCk);
      }
    }

    const usedCount = Math.max(ckState?.attempts ?? 0, hwState?.attempts ?? 0);
    const latestUpdate = [ckState?.updatedAt, hwState?.updatedAt].filter(Boolean).sort().pop() ?? new Date().toISOString();

    return {
      rateKey: key,
      shortId: key.split(':').pop()?.slice(0, 10) ?? key.slice(-10),
      hwKey,
      linkedKeys: Array.from(linkedSet),
      usedCount,
      maxAccounts: DEVICE_MAX_ACCOUNTS,
      isBlocked: usedCount >= DEVICE_MAX_ACCOUNTS,
      accounts: (accountsByCk.get(key) ?? []).slice(0, 10),
      updatedAt: latestUpdate,
      lastResetAt: lastResetByKey.get(key) ?? (hwKey ? lastResetByKey.get(hwKey) ?? null : null),
    };
  });

  items.sort((a, b) => {
    if (a.isBlocked !== b.isBlocked) return a.isBlocked ? -1 : 1;
    if (a.usedCount !== b.usedCount) return b.usedCount - a.usedCount;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  return NextResponse.json(
    { ok: true, data: items, maxAccounts: DEVICE_MAX_ACCOUNTS, ready: true },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
