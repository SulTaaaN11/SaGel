import { NextResponse } from 'next/server';
import { dbErrorResponse, insertCatalogRow, readJsonBody } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import { parseStaffCreate } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';

/** إضافة عضو هيئة تدريس أو معيد جديد. */
export async function POST(req: Request) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const parsed = parseStaffCreate(json.body);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const { data, error } = await insertCatalogRow('staff', parsed.value);
  if (error) return dbErrorResponse(error);

  await recordAdminAudit({
    req,
    action: 'STAFF_CREATE',
    entityType: 'staff',
    entityId: String(data?.id ?? ''),
    summary: `إضافة ${parsed.value.role === 'doctor' ? 'دكتور' : 'معيد'}: ${parsed.value.full_name}.`,
    afterData: parsed.value as unknown as Json,
  });

  return NextResponse.json({ ok: true, data });
}
