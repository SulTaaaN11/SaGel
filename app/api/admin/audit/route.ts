import { NextResponse } from 'next/server';
import { dbErrorResponse, isSchemaFeatureMissing } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { inspectMigrationSupport } from '@/lib/admin-security';
import { getAdminClient } from '@/lib/supabase/admin';

/** جلب سجل التغييرات الإدارية وحالة جاهزية أعمدة وجداول الأمان (migration-002). */
export async function GET() {
  const denied = await requireAdminApi();
  if (denied) return denied;

  const db = getAdminClient();
  const [auditRes, support] = await Promise.all([
    db
      .from('admin_audit_logs')
      .select('id, action, entity_type, entity_id, summary, before_data, after_data, actor_label, client_hash, created_at')
      .order('created_at', { ascending: false })
      .limit(80),
    inspectMigrationSupport(),
  ]);

  if (auditRes.error) {
    if (isSchemaFeatureMissing(auditRes.error)) {
      return NextResponse.json({
        ok: true,
        data: [],
        auditTableReady: false,
        support,
      });
    }
    return dbErrorResponse(auditRes.error);
  }

  return NextResponse.json({
    ok: true,
    data: auditRes.data ?? [],
    auditTableReady: true,
    support,
  });
}
