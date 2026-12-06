import { NextResponse } from 'next/server';
import { readJsonBody } from '@/lib/admin-api-helpers';
import { isSameOriginRequest } from '@/lib/admin-guard';
import { getVerifiedStudentSession, syncRestrictionCookieOnResponse } from '@/lib/student-auth.server';
import { handleSulTeXChatMessage } from '@/lib/sultex-service.server';

/**
 * نقطة محادثة SulTeX المحمية:
 * - تتحقق من Same-Origin وجلسة الطالب حصراً على الخادم دون قبول أي كود من المتصفح،
 *   وتمرر سياق الجلسة الموثق (بما يشمل مجموعة وسكشن الطالب عند توفرهما) إلى معالج SulTeX.
 * - تحتسب الـ 7 رسائل يومياً في Supabase بتوقيت القاهرة (Africa/Cairo).
 * - للقراءة والتحليل فقط دون أي تعديل على البيانات الأساسية.
 */
export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, message: 'مصدر الطلب غير مسموح به.' }, { status: 403 });
  }

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ ok: false, message: 'صيغة الطلب غير صالحة.' }, { status: 400 });
  }

  try {
    const session = await getVerifiedStudentSession();
    const outcome = await handleSulTeXChatMessage(body.message, req, body.lastReply, {
      preverifiedSession: session,
    });
    const res = NextResponse.json(outcome.body, {
      status: outcome.status,
      headers: { 'Cache-Control': 'no-store' },
    });
    if (outcome.session) {
      await syncRestrictionCookieOnResponse(res, outcome.session);
    }
    return res;
  } catch {
    return NextResponse.json(
      { ok: false, message: 'تعذّر إتمام الرد من SulTeX حالياً. حاول مجدداً بعد لحظات.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
