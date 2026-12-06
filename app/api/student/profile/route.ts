import { NextResponse } from 'next/server';
import { dbErrorResponse, readJsonBody } from '@/lib/admin-api-helpers';
import { isSameOriginRequest } from '@/lib/admin-guard';
import {
  clearStudentSessionCookie,
  clearSupabaseSessionOnResponse,
  getVerifiedStudentSession,
  sanitizeStudentRow,
  validateStudentName,
} from '@/lib/student-auth.server';
import { INACTIVE_STUDENT_MESSAGE, RESTRICTED_STUDENT_MESSAGE } from '@/lib/student-validation';
import { getAdminClient } from '@/lib/supabase/admin';

/** تحديث الاسم أو المجموعة أو السكشن للطالب المسجّل فقط دون تغيير الكود أو كلمة السر. */
export async function PATCH(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, message: 'مصدر الطلب غير مسموح به.' }, { status: 403 });
  }

  const session = await getVerifiedStudentSession();
  if (!session.ok) {
    if (session.blockedReason === 'restricted' || session.blockedReason === 'inactive') {
      const res = NextResponse.json(
        {
          ok: false,
          code: session.blockedReason === 'restricted' ? 'ACCOUNT_RESTRICTED' : 'ACCOUNT_INACTIVE',
          message: session.blockedReason === 'restricted' ? RESTRICTED_STUDENT_MESSAGE : INACTIVE_STUDENT_MESSAGE,
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      );
      clearStudentSessionCookie(res);
      await clearSupabaseSessionOnResponse(res);
      return res;
    }
    return NextResponse.json(
      { ok: false, code: 'SESSION_REVOKED', message: 'انتهت جلستك. يرجى تسجيل الدخول مجدداً.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const body = json.body as Record<string, unknown> | null;
  const rawName = typeof body?.fullName === 'string' ? body.fullName : '';
  const nameCheck = validateStudentName(rawName);
  if (!nameCheck.ok) {
    return NextResponse.json({ ok: false, message: nameCheck.message }, { status: 400 });
  }
  const groupId = typeof body?.groupId === 'number' ? body.groupId : Number(body?.groupId);
  const sectionId = typeof body?.sectionId === 'number' ? body.sectionId : Number(body?.sectionId);
  if (!Number.isInteger(groupId) || groupId < 1 || !Number.isInteger(sectionId) || sectionId < 1) {
    return NextResponse.json({ ok: false, message: 'يرجى اختيار المجموعة والسكشن.' }, { status: 400 });
  }

  const admin = getAdminClient();
  const secCheck = await admin
    .from('sections')
    .select('id, group_id')
    .eq('id', sectionId)
    .eq('group_id', groupId)
    .maybeSingle();

  if (secCheck.error) return dbErrorResponse(secCheck.error);
  if (!secCheck.data) {
    return NextResponse.json({ ok: false, message: 'السكشن المختار لا يتبع المجموعة المحددة.' }, { status: 400 });
  }

  const upd = await admin
    .from('students')
    .update({ full_name: nameCheck.value, group_id: groupId, section_id: sectionId })
    .eq('id', session.studentId)
    .select('*')
    .single();

  if (upd.error) return dbErrorResponse(upd.error);

  return NextResponse.json(
    { ok: true, profile: sanitizeStudentRow(upd.data) },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
