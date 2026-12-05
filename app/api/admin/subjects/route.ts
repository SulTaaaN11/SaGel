import { NextResponse } from 'next/server';
import { dbErrorResponse, insertCatalogRow, readJsonBody } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import { parseSubjectInput } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';

/** إضافة مادة دراسية جديدة. */
export async function POST(req: Request) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const parsed = parseSubjectInput(json.body);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const { data, error } = await insertCatalogRow('subjects', parsed.value);
  if (error) return dbErrorResponse(error);

  await recordAdminAudit({
    req,
    action: 'SUBJECT_CREATE',
    entityType: 'subjects',
    entityId: String(data?.id ?? ''),
    summary: `إضافة مادة جديدة: ${parsed.value.name}.`,
    afterData: parsed.value as unknown as Json,
  });

  return NextResponse.json({ ok: true, data });
}
