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
import { parseSectionCreate } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';

/** إضافة سكشن جديد داخل مجموعة. */
export async function POST(req: Request) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const parsed = parseSectionCreate(json.body);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const { data, error } = await insertCatalogRow('sections', parsed.value);
  if (error) {
    if (parsed.value.is_active !== undefined && isSchemaFeatureMissing(error)) {
      return migrationRequiredResponse('حالة تفعيل السكاشن (sections.is_active)');
    }
    return dbErrorResponse(error);
  }

  await recordAdminAudit({
    req,
    action: 'SECTION_CREATE',
    entityType: 'sections',
    entityId: String(data?.id ?? ''),
    summary: `إضافة سكشن رقم ${parsed.value.number} للمجموعة #${parsed.value.group_id}.`,
    afterData: parsed.value as unknown as Json,
  });

  return NextResponse.json({ ok: true, data });
}
