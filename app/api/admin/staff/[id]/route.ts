import { NextResponse } from 'next/server';
import { dbErrorResponse, parsePositiveIntId, readJsonBody } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import { parseStaffPatch } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';
import { getAdminClient } from '@/lib/supabase/admin';

type Ctx = { params: Promise<{ id: string }> };

/** تعديل بيانات دكتور أو معيد. */
export async function PATCH(req: Request, ctx: Ctx) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const { id: rawId } = await ctx.params;
  const id = parsePositiveIntId(rawId);
  if (id === null) return NextResponse.json({ ok: false, message: 'معرّف العضو غير صالح.' }, { status: 400 });

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const parsed = parseStaffPatch(json.body);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const db = getAdminClient();
  const existing = await db.from('staff').select('*').eq('id', id).maybeSingle();
  if (existing.error) return dbErrorResponse(existing.error);
  if (!existing.data) return NextResponse.json({ ok: false, message: 'العضو غير موجود.' }, { status: 404 });

  const { data, error } = await db.from('staff').update(parsed.value).eq('id', id).select().single();
  if (error) return dbErrorResponse(error);

  await recordAdminAudit({
    req,
    action: 'STAFF_UPDATE',
    entityType: 'staff',
    entityId: String(id),
    summary: `تعديل بيانات عضو هيئة التدريس: ${data.full_name}.`,
    beforeData: { full_name: existing.data.full_name, role: existing.data.role } as Json,
    afterData: { full_name: data.full_name, role: data.role } as Json,
  });

  return NextResponse.json({ ok: true, data });
}

/** حذف عضو هيئة تدريس أو معيد غير مرتبط بمواعيد. */
export async function DELETE(req: Request, ctx: Ctx) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const { id: rawId } = await ctx.params;
  const id = parsePositiveIntId(rawId);
  if (id === null) return NextResponse.json({ ok: false, message: 'معرّف العضو غير صالح.' }, { status: 400 });

  const db = getAdminClient();
  const existing = await db.from('staff').select('*').eq('id', id).maybeSingle();
  if (existing.error) return dbErrorResponse(existing.error);
  if (!existing.data) return NextResponse.json({ ok: false, message: 'العضو غير موجود.' }, { status: 404 });

  const { error } = await db.from('staff').delete().eq('id', id);
  if (error) return dbErrorResponse(error);

  await recordAdminAudit({
    req,
    action: 'STAFF_DELETE',
    entityType: 'staff',
    entityId: String(id),
    summary: `حذف عضو هيئة التدريس: ${existing.data.full_name}.`,
    beforeData: { id: existing.data.id, full_name: existing.data.full_name, role: existing.data.role } as Json,
  });

  return NextResponse.json({ ok: true });
}
