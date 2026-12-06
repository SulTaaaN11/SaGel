import { NextResponse } from 'next/server';
import { isSchemaFeatureMissing, readJsonBody } from '@/lib/admin-api-helpers';
import { isSameOriginRequest } from '@/lib/admin-guard';
import { getStudentSessionSecret } from '@/lib/env.server';
import {
  attachSupabaseUserSession,
  clearStudentFailures,
  fetchSafeStudentBundle,
  hashStudentPassword,
  issueStudentSessionCookie,
} from '@/lib/student-auth.server';
import {
  INACTIVE_STUDENT_MESSAGE,
  RESTRICTED_STUDENT_MESSAGE,
  validateStudentCode,
  validateStudentPassword,
} from '@/lib/student-validation';
import { getAdminClient } from '@/lib/supabase/admin';

/** إنشاء حساب جديد بكلمة سر (8 خانات إنجليزية) أو تعيين كلمة سر بعد تصفير الإدارة. */
export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, message: 'مصدر الطلب غير مسموح به.' }, { status: 403 });
  }

  const secret = getStudentSessionSecret();
  if (!secret) {
    return NextResponse.json({ ok: false, message: 'إعدادات أمان الجلسة على الخادم غير مكتملة.' }, { status: 500 });
  }

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const body = json.body as Record<string, unknown> | null;
  const rawCode = typeof body?.universityCode === 'string' ? body.universityCode : '';
  const rawPass = typeof body?.password === 'string' ? body.password : '';
  const rawConfirm = typeof body?.confirmPassword === 'string' ? body.confirmPassword : '';

  const codeCheck = validateStudentCode(rawCode);
  if (!codeCheck.ok) {
    return NextResponse.json({ ok: false, message: codeCheck.message }, { status: 400 });
  }

  const passCheck = validateStudentPassword(rawPass);
  if (!passCheck.ok) {
    return NextResponse.json({ ok: false, message: passCheck.message }, { status: 400 });
  }

  if (rawConfirm !== passCheck.value) {
    return NextResponse.json({ ok: false, message: 'كلمتا السر غير متطابقتين.' }, { status: 400 });
  }

  const admin = getAdminClient();
  const credProbe = await admin.from('student_credentials').select('student_id').limit(1);
  if (credProbe.error && isSchemaFeatureMissing(credProbe.error)) {
    return NextResponse.json(
      {
        ok: false,
        code: 'MIGRATION_REQUIRED',
        message: 'يتطلب نظام كلمات السر تشغيل ملف migration-003-student-auth.sql في Supabase أولاً.',
      },
      { status: 409 },
    );
  }

  const existingStu = await admin
    .from('students')
    .select('id, is_active, access_role')
    .eq('university_code', codeCheck.value)
    .maybeSingle();

  if (existingStu.error) {
    return NextResponse.json({ ok: false, message: 'تعذّر التحقق من بيانات الطالب.' }, { status: 500 });
  }

  const nowIso = new Date().toISOString();
  const passwordHash = await hashStudentPassword(passCheck.value);
  let targetStudentId: string;
  let sessionVersion = 1;

  if (existingStu.data) {
    if (existingStu.data.access_role === 'restricted') {
      return NextResponse.json(
        { ok: false, code: 'ACCOUNT_RESTRICTED', message: RESTRICTED_STUDENT_MESSAGE },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    if (existingStu.data.is_active === false) {
      return NextResponse.json(
        { ok: false, code: 'ACCOUNT_INACTIVE', message: INACTIVE_STUDENT_MESSAGE },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const existingCred = await admin
      .from('student_credentials')
      .select('student_id, password_hash, session_version')
      .eq('student_id', existingStu.data.id)
      .maybeSingle();

    if (existingCred.error) {
      return NextResponse.json({ ok: false, message: 'تعذّر قراءة حالة الحساب.' }, { status: 500 });
    }
    if (existingCred.data?.password_hash) {
      return NextResponse.json(
        {
          ok: false,
          code: 'PASSWORD_EXISTS',
          message: 'هذا الكود مسجل ولديه كلمة سر بالفعل. استخدم تسجيل الدخول.',
        },
        { status: 409 },
      );
    }

    targetStudentId = existingStu.data.id;
    sessionVersion = (existingCred.data?.session_version ?? 0) + 1;

    const upRes = await admin.from('student_credentials').upsert(
      {
        student_id: targetStudentId,
        university_code: codeCheck.value,
        password_hash: passwordHash,
        session_version: sessionVersion,
        failed_attempts: 0,
        first_failed_at: null,
        locked_until: null,
        password_updated_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: 'student_id' },
    );
    if (upRes.error) {
      return NextResponse.json({ ok: false, message: 'تعذّر حفظ كلمة السر.' }, { status: 500 });
    }
  } else {
    const fullName = typeof body?.fullName === 'string' ? body.fullName.trim() : '';
    const groupId = typeof body?.groupId === 'number' ? body.groupId : Number(body?.groupId);
    const sectionId = typeof body?.sectionId === 'number' ? body.sectionId : Number(body?.sectionId);

    if (fullName.length < 3 || fullName.length > 120) {
      return NextResponse.json({ ok: false, message: 'الاسم بالكامل يجب أن يكون بين 3 و120 حرفاً.' }, { status: 400 });
    }
    if (!Number.isInteger(groupId) || groupId < 1 || !Number.isInteger(sectionId) || sectionId < 1) {
      return NextResponse.json({ ok: false, message: 'يرجى اختيار المجموعة والسكشن.' }, { status: 400 });
    }

    const secCheck = await admin
      .from('sections')
      .select('id, group_id')
      .eq('id', sectionId)
      .eq('group_id', groupId)
      .maybeSingle();

    if (secCheck.error || !secCheck.data) {
      return NextResponse.json({ ok: false, message: 'السكشن المختار لا يتبع المجموعة المحددة.' }, { status: 400 });
    }

    const createdAuth = await admin.auth.admin.createUser({
      email: `stu-pending-${codeCheck.value}-${Date.now()}@auth.sagel.internal`,
      email_confirm: true,
      user_metadata: { university_code: codeCheck.value },
    });
    if (createdAuth.error || !createdAuth.data.user) {
      return NextResponse.json({ ok: false, message: 'تعذّر تهيئة حساب المصادقة.' }, { status: 500 });
    }

    targetStudentId = createdAuth.data.user.id;
    const insertStu = await admin.from('students').insert({
      id: targetStudentId,
      full_name: fullName,
      university_code: codeCheck.value,
      group_id: groupId,
      section_id: sectionId,
    });

    if (insertStu.error) {
      await admin.auth.admin.deleteUser(targetStudentId);
      const isDup = insertStu.error.code === '23505';
      return NextResponse.json(
        {
          ok: false,
          code: isDup ? 'CODE_TAKEN' : 'INVALID_DATA',
          message: isDup ? 'الكود الجامعي مسجل بالفعل.' : 'تعذّر إنشاء بيانات الطالب.',
        },
        { status: isDup ? 409 : 400 },
      );
    }

    const insertCred = await admin.from('student_credentials').insert({
      student_id: targetStudentId,
      university_code: codeCheck.value,
      password_hash: passwordHash,
      session_version: 1,
      failed_attempts: 0,
      first_failed_at: null,
      locked_until: null,
      password_updated_at: nowIso,
      updated_at: nowIso,
    });

    if (insertCred.error) {
      await admin.from('students').delete().eq('id', targetStudentId);
      await admin.auth.admin.deleteUser(targetStudentId);
      return NextResponse.json({ ok: false, message: 'تعذّر حفظ بيانات المصادقة.' }, { status: 500 });
    }
  }

  await clearStudentFailures(codeCheck.value, targetStudentId);
  const bundle = await fetchSafeStudentBundle(targetStudentId);

  const res = NextResponse.json(
    { ok: true, profile: bundle.profile, schedule: bundle.schedule },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  await issueStudentSessionCookie(res, targetStudentId, sessionVersion);
  await attachSupabaseUserSession(res, targetStudentId);
  return res;
}
