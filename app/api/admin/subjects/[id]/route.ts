import { NextResponse } from 'next/server';
import { dbErrorResponse, parsePositiveIntId, readJsonBody } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import { parseSubjectInput } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';
import { getAdminClient } from '@/lib/supabase/admin';

type Ctx = { params: Promise<{ id: string }> };

/** تعديل اسم مادة دراسية. */
export async function PATCH(req: Request, ctx: Ctx) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const { id: rawId } = await ctx.params;
  const id = parsePositiveIntId(rawId, 32767);
  if (id === null) return NextResponse.json({ ok: false, message: 'معرّف المادة غير صالح.' }, { status: 400 });

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const parsed = parseSubjectInput(json.body);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const db = getAdminClient();
  const existing = await db.from('subjects').select('*').eq('id', id).maybeSingle();
  if (existing.error) return dbErrorResponse(existing.error);
  if (!existing.data) return NextResponse.json({ ok: false, message: 'المادة غير موجودة.' }, { status: 404 });

  const { data, error } = await db.from('subjects').update(parsed.value).eq('id', id).select().single();
  if (error) return dbErrorResponse(error);

  await recordAdminAudit({
    req,
    action: 'SUBJECT_UPDATE',
    entityType: 'subjects',
    entityId: String(id),
    summary: `تعديل اسم المادة من "${existing.data.name}" إلى "${data.name}".`,
    beforeData: { name: existing.data.name } as Json,
    afterData: { name: data.name } as Json,
  });

  return NextResponse.json({ ok: true, data });
}

/** حذف مادة دراسية غير مرتبطة بمواعيد أو تسجيلات. */
export async function DELETE(req: Request, ctx: Ctx) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const { id: rawId } = await ctx.params;
  const id = parsePositiveIntId(rawId, 32767);
  if (id === null) return NextResponse.json({ ok: false, message: 'معرّف المادة غير صالح.' }, { status: 400 });

  const db = getAdminClient();
  const existing = await db.from('subjects').select('*').eq('id', id).maybeSingle();
  if (existing.error) return dbErrorResponse(existing.error);
  if (!existing.data) return NextResponse.json({ ok: false, message: 'المادة غير موجودة.' }, { status: 404 });

  const { error } = await db.from('subjects').delete().eq('id', id);
  if (error) return dbErrorResponse(error);

  await recordAdminAudit({
    req,
    action: 'SUBJECT_DELETE',
    entityType: 'subjects',
    entityId: String(id),
    summary: `حذف المادة: ${existing.data.name}.`,
    beforeData: { id: existing.data.id, name: existing.data.name } as Json,
  });

  return NextResponse.json({ ok: true });
}
