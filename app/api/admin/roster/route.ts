import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { dbErrorResponse } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { UUID_RE } from '@/lib/admin-validation';
import { getAdminClient } from '@/lib/supabase/admin';

function hasValidDoctorToken(req: Request): boolean {
  const configured = process.env.DOCTOR_ROSTER_SECRET?.trim();
  if (!configured || configured.length < 32) return false;
  const presented = req.headers.get('x-doctor-roster-token')?.trim() ?? '';
  if (!presented) return false;
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(presented), digest(configured));
}

/**
 * كشف الطلاب المسكّنين لميعاد محدد — محمي بجلسة الأدمن (أو توكن دكتور خادم عند تفعيله)
 * بدلاً من تعريض دالة doctor_roster للعامة على Supabase.
 */
export async function GET(req: Request) {
  if (!hasValidDoctorToken(req)) {
    const denied = await requireAdminApi();
    if (denied) return denied;
  }

  const url = new URL(req.url);
  const slotId = url.searchParams.get('slotId')?.trim() ?? '';
  if (!UUID_RE.test(slotId)) {
    return NextResponse.json({ ok: false, message: 'معرّف الميعاد غير صالح.' }, { status: 400 });
  }

  const groupRaw = url.searchParams.get('groupId')?.trim();
  const sectionRaw = url.searchParams.get('sectionId')?.trim();
  const query = url.searchParams.get('q')?.trim().slice(0, 80) || null;

  let groupId: number | null = null;
  if (groupRaw) {
    const g = Number(groupRaw);
    if (!Number.isInteger(g) || g < 1 || g > 32767) {
      return NextResponse.json({ ok: false, message: 'رقم المجموعة غير صالح.' }, { status: 400 });
    }
    groupId = g;
  }

  let sectionId: number | null = null;
  if (sectionRaw) {
    const s = Number(sectionRaw);
    if (!Number.isInteger(s) || s < 1 || s > 2147483647) {
      return NextResponse.json({ ok: false, message: 'رقم السكشن غير صالح.' }, { status: 400 });
    }
    sectionId = s;
  }

  const db = getAdminClient();
  const { data, error } = await db.rpc('doctor_roster', {
    p_slot_id: slotId,
    p_group_id: groupId,
    p_section_id: sectionId,
    p_query: query,
  });

  if (error) return dbErrorResponse(error);
  return NextResponse.json({ ok: true, data: data ?? [] }, { headers: { 'Cache-Control': 'no-store' } });
}
