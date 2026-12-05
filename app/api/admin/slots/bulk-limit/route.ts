import { NextResponse } from 'next/server';
import { dbErrorResponse, readJsonBody } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import { parseBulkLimit } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';
import { getAdminClient } from '@/lib/supabase/admin';

/** تحديث السعة (Limit) لمجموعة مواعيد بعد التحقق من عدم تجاوز الطلاب المسكّنين حالياً. */
export async function POST(req: Request) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const parsed = parseBulkLimit(json.body);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const db = getAdminClient();
  const { data: targets, error: fetchErr } = await db
    .from('slots')
    .select('id, capacity, enrolled_count, room, day, period')
    .in('id', parsed.value.slot_ids);

  if (fetchErr) return dbErrorResponse(fetchErr);
  if (!targets || targets.length === 0) {
    return NextResponse.json({ ok: false, message: 'لم يتم العثور على المواعيد المحددة.' }, { status: 404 });
  }

  const conflicts = targets.filter((s) => s.enrolled_count > parsed.value.capacity);
  if (conflicts.length > 0) {
    return NextResponse.json(
      {
        ok: false,
        code: 'CAPACITY_CONFLICT',
        message: `تعذّر التطبيق: ${conflicts.length} ميعاد يتجاوز فيه عدد المسكّنين الحاليين الحد الجديد (${parsed.value.capacity}).`,
      },
      { status: 409 },
    );
  }

  const { error: updErr } = await db
    .from('slots')
    .update({ capacity: parsed.value.capacity })
    .in('id', targets.map((t) => t.id));
  if (updErr) return dbErrorResponse(updErr);

  await recordAdminAudit({
    req,
    action: 'BULK_LIMIT_UPDATE',
    entityType: 'slots',
    entityId: `${targets.length} slots`,
    summary: `تحديث الحد الأقصى (السعة) لـ ${targets.length} ميعاد إلى ${parsed.value.capacity} طالب.`,
    afterData: { count: targets.length, capacity: parsed.value.capacity } as Json,
  });

  return NextResponse.json({ ok: true, updated: targets.length });
}
