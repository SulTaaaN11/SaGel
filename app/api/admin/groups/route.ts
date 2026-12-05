import { NextResponse } from 'next/server';
import {
  dbErrorResponse,
  insertCatalogRow,
  isSchemaFeatureMissing,
  migrationRequiredResponse,
  readJsonBody,
} from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import { parseGroupCreate } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';

/** إضافة مجموعة دراسية جديدة. */
export async function POST(req: Request) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const parsed = parseGroupCreate(json.body);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const { data, error } = await insertCatalogRow('groups', parsed.value);
  if (error) {
    if (parsed.value.is_active !== undefined && isSchemaFeatureMissing(error)) {
      return migrationRequiredResponse('حالة تفعيل المجموعات (groups.is_active)');
    }
    return dbErrorResponse(error);
  }

  await recordAdminAudit({
    req,
    action: 'GROUP_CREATE',
    entityType: 'groups',
    entityId: String(data?.id ?? ''),
    summary: `إضافة مجموعة جديدة: ${parsed.value.name}.`,
    afterData: parsed.value as unknown as Json,
  });

  return NextResponse.json({ ok: true, data });
}
