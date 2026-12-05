import { NextResponse } from 'next/server';
import { dbErrorResponse, readJsonBody } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import { UUID_RE, parsePatch } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';
import { getAdminClient } from '@/lib/supabase/admin';

type Ctx = { params: Promise<{ id: string }> };

/** تعديل ميعاد: القاعة، الدكتور، اليوم، الحصة، السعة، وفتح/إغلاق التسجيل. */
export async function PATCH(req: Request, ctx: Ctx) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return NextResponse.json({ ok: false, message: 'معرّف غير صالح.' }, { status: 400 });

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const parsed = parsePatch(json.body);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const db = getAdminClient();
  const existing = await db.from('slots').select('*').eq('id', id).maybeSingle();
  if (existing.error) return dbErrorResponse(existing.error);
  if (!existing.data) return NextResponse.json({ ok: false, message: 'الميعاد غير موجود.' }, { status: 404 });

  if (parsed.value.capacity !== undefined && parsed.value.capacity < existing.data.enrolled_count) {
    return NextResponse.json(
      {
        ok: false,
        message: `السعة (${parsed.value.capacity}) أقل من عدد الطلاب المسكّنين حالياً (${existing.data.enrolled_count}).`,
      },
      { status: 409 },
    );
  }

  const { data, error } = await db.from('slots').update(parsed.value).eq('id', id).select().single();
  if (error) return dbErrorResponse(error);

  await recordAdminAudit({
    req,
    action: 'SLOT_UPDATE',
    entityType: 'slots',
    entityId: id,
    summary: `تعديل ميعاد في ${data.room} (يوم ${data.day}، حصة ${data.period}، سعة ${data.capacity}).`,
    beforeData: {
      staff_id: existing.data.staff_id,
      room: existing.data.room,
      day: existing.data.day,
      period: existing.data.period,
      capacity: existing.data.capacity,
      is_open: existing.data.is_open,
    } as Json,
    afterData: parsed.value as unknown as Json,
  });

  return NextResponse.json({ ok: true, data });
}

type DeleteResult = {
  ok?: boolean;
  code?: string;
  enrolled?: number;
  message?: string;
  removed_enrollments?: number;
};

/** حذف ميعاد. لو فيه طلاب مسكّنين يرجع 409 ولازم يتأكد الحذف بـ ?force=1 (admin_delete_slot). */
export async function DELETE(req: Request, ctx: Ctx) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return NextResponse.json({ ok: false, message: 'معرّف غير صالح.' }, { status: 400 });

  const force = new URL(req.url).searchParams.get('force') === '1';
  const db = getAdminClient();
  const { data, error } = await db.rpc('admin_delete_slot', { p_slot_id: id, p_force: force });
  if (error) return dbErrorResponse(error);

  const result = (data ?? {}) as unknown as DeleteResult;
  if (result.ok) {
    await recordAdminAudit({
      req,
      action: force ? 'SLOT_FORCE_DELETE' : 'SLOT_DELETE',
      entityType: 'slots',
      entityId: id,
      summary: `حذف ميعاد${force ? ` مع إلغاء ${result.removed_enrollments ?? 0} تسجيل` : ''}.`,
      afterData: { removed_enrollments: result.removed_enrollments ?? 0 },
    });
    return NextResponse.json({ ok: true, removed: result.removed_enrollments ?? 0 });
  }
  if (result.code === 'HAS_ENROLLMENTS') {
    return NextResponse.json(
      { ok: false, code: 'HAS_ENROLLMENTS', enrolled: result.enrolled ?? 0, message: result.message },
      { status: 409 },
    );
  }
  return NextResponse.json({ ok: false, message: 'الميعاد غير موجود.' }, { status: 404 });
}
