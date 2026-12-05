import { NextResponse } from 'next/server';
import { dbErrorResponse, isSchemaFeatureMissing, migrationRequiredResponse, readJsonBody } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import { parseSwapSlots } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';
import { getAdminClient } from '@/lib/supabase/admin';

type SwapRpcResult = {
  ok?: boolean;
  code?: string;
  message?: string;
};

/** تبديل يوم وحصة وقاعة ميعادين مكان بعضهما بأمان. */
export async function POST(req: Request) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const parsed = parseSwapSlots(json.body);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const db = getAdminClient();
  const { data: pair, error: fetchErr } = await db
    .from('slots')
    .select('*')
    .in('id', [parsed.value.slot_a, parsed.value.slot_b]);
  if (fetchErr) return dbErrorResponse(fetchErr);
  if (!pair || pair.length !== 2) {
    return NextResponse.json({ ok: false, message: 'أحد الميعادين غير موجود.' }, { status: 404 });
  }

  const slotA = pair.find((s) => s.id === parsed.value.slot_a)!;
  const slotB = pair.find((s) => s.id === parsed.value.slot_b)!;

  // نجرّب الدالة الذرية admin_swap_slots أولاً عند تطبيق migration-002
  const rpcRes = await db.rpc('admin_swap_slots', {
    p_slot_a: parsed.value.slot_a,
    p_slot_b: parsed.value.slot_b,
  });

  if (!rpcRes.error) {
    const out = (rpcRes.data ?? {}) as unknown as SwapRpcResult;
    if (!out.ok) {
      return NextResponse.json(
        { ok: false, code: out.code ?? 'SWAP_FAILED', message: out.message ?? 'تعذّر تبديل الميعادين.' },
        { status: out.code === 'SLOT_NOT_FOUND' ? 404 : 409 },
      );
    }

    await recordAdminAudit({
      req,
      action: 'SLOT_SWAP',
      entityType: 'slots',
      entityId: `${slotA.id}<->${slotB.id}`,
      summary: `تبديل ميعادين: (يوم ${slotA.day}/حصة ${slotA.period} في ${slotA.room}) ⇄ (يوم ${slotB.day}/حصة ${slotB.period} في ${slotB.room}).`,
      beforeData: {
        a: { id: slotA.id, day: slotA.day, period: slotA.period, room: slotA.room },
        b: { id: slotB.id, day: slotB.day, period: slotB.period, room: slotB.room },
      } as Json,
      afterData: {
        a: { id: slotA.id, day: slotB.day, period: slotB.period, room: slotB.room },
        b: { id: slotB.id, day: slotA.day, period: slotA.period, room: slotA.room },
      } as Json,
    });

    return NextResponse.json({ ok: true });
  }

  if (!isSchemaFeatureMissing(rpcRes.error)) {
    return dbErrorResponse(rpcRes.error);
  }

  // قبل تشغيل migration-002: نسمح بالتبديل فقط إذا لم يكن على الميعادين طلاب مسكّنون لتفادي أي تعارض في enrollments
  if (slotA.enrolled_count > 0 || slotB.enrolled_count > 0) {
    return migrationRequiredResponse('تبديل مواعيد بها طلاب مسكّنون (admin_swap_slots)');
  }

  const [u1, u2] = await Promise.all([
    db.from('slots').update({ day: slotB.day, period: slotB.period, room: slotB.room }).eq('id', slotA.id),
    db.from('slots').update({ day: slotA.day, period: slotA.period, room: slotA.room }).eq('id', slotB.id),
  ]);
  if (u1.error) return dbErrorResponse(u1.error);
  if (u2.error) return dbErrorResponse(u2.error);

  await recordAdminAudit({
    req,
    action: 'SLOT_SWAP',
    entityType: 'slots',
    entityId: `${slotA.id}<->${slotB.id}`,
    summary: `تبديل ميعادين فارغين: (يوم ${slotA.day}/حصة ${slotA.period}) ⇄ (يوم ${slotB.day}/حصة ${slotB.period}).`,
  });

  return NextResponse.json({ ok: true });
}
