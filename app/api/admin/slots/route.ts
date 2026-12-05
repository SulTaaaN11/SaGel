import { NextResponse } from 'next/server';
import { dbErrorResponse, readJsonBody } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import { parseCreate } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';
import { getAdminClient } from '@/lib/supabase/admin';

/** إضافة ميعاد جديد (محاضرة أو سكشن). */
export async function POST(req: Request) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const parsed = parseCreate(json.body);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const { data, error } = await getAdminClient().from('slots').insert(parsed.value).select().single();
  if (error) return dbErrorResponse(error);

  await recordAdminAudit({
    req,
    action: 'SLOT_CREATE',
    entityType: 'slots',
    entityId: data.id,
    summary: `إضافة ميعاد (${data.kind === 'lecture' ? 'محاضرة' : 'سكشن'}) في ${data.room} — يوم ${data.day}، حصة ${data.period}.`,
    afterData: parsed.value as unknown as Json,
  });

  return NextResponse.json({ ok: true, data });
}
