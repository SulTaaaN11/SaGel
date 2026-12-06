import { NextResponse } from 'next/server';
import { isSchemaFeatureMissing, readJsonBody } from '@/lib/admin-api-helpers';
import { isSameOriginRequest } from '@/lib/admin-guard';
import { deriveClientKey, recordAdminAudit } from '@/lib/admin-security';
import type { Json } from '@/lib/database.types';
import { getStudentSessionSecret } from '@/lib/env.server';
import {
  attachDeviceCookieIfNeeded,
  attachSupabaseUserSession,
  checkCredentialCooldown,
  clearStudentFailures,
  consumeDeviceRegistrationSlot,
  consumeEndpointRateLimit,
  fetchSafeStudentBundle,
  hashStudentPassword,
  issueStudentSessionCookie,
  recordStudentFailure,
  resolveDeviceContext,
  rollbackDeviceRegistrationSlot,
  verifyStudentPassword,
} from '@/lib/student-auth.server';
import {
  INACTIVE_STUDENT_MESSAGE,
  RESTRICTED_STUDENT_MESSAGE,
  validateStudentCode,
  validateStudentPassword,
} from '@/lib/student-validation';
import { getAdminClient } from '@/lib/supabase/admin';

/** إنشاء حساب جديد بكلمة سر أو استعادة حساب مصفّر بكود الاستعادة المؤقت، مع حد معدل طلبات صارم. */
export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, message: 'مصدر الطلب غير مسموح به.' }, { status: 403 });
  }

  const secret = getStudentSessionSecret();
  if (!secret) {
    return NextResponse.json({ ok: false, message: 'إعدادات أمان الجلسة على الخادم غير مكتملة.' }, { status: 500 });
  }

  const ipRate = await consumeEndpointRateLimit({
    key: `setup:ip:${deriveClientKey(req)}`,
    max: 8,
    windowSeconds: 15 * 60,
    lockSeconds: 15 * 60,
  });
  if (!ipRate.allowed) {
    return NextResponse.json(
      {
        ok: false,
        code: 'RATE_LIMITED',
        remainingSeconds: ipRate.retryAfter,
        message: 'تم تقييد طلبات التسجيل من هذا العنوان مؤقتاً. انتظر قليلاً ثم حاول مجدداً.',
      },
      { status: 429, headers: { 'Retry-After': String(Math.max(1, ipRate.retryAfter)), 'Cache-Control': 'no-store' } },
    );
  }

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const body = json.body as Record<string, unknown> | null;
  const rawCode = typeof body?.universityCode === 'string' ? body.universityCode : '';
  const rawPass = typeof body?.password === 'string' ? body.password : '';
  const rawConfirm = typeof body?.confirmPassword === 'string' ? body.confirmPassword : '';
  const rawRecovery = typeof body?.recoveryCode === 'string' ? body.recoveryCode : '';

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
  const credProbe = await admin.from('student_credentials').select('student_id, reset_token_hash').limit(1);
  if (credProbe.error && isSchemaFeatureMissing(credProbe.error)) {
    return NextResponse.json(
      {
        ok: false,
        code: 'MIGRATION_REQUIRED',
        message: 'يتطلب نظام كلمات السر تشغيل ملفات الترحيل (migration-003 و migration-007) في Supabase أولاً.',
      },
      { status: 409 },
    );
  }

  const existingStu = await admin
    .from('students')
    .select('id, group_id, section_id, is_active, access_role')
    .eq('university_code', codeCheck.value)
    .maybeSingle();

  if (existingStu.error) {
    return NextResponse.json({ ok: false, message: 'تعذّر التحقق من بيانات الطالب.' }, { status: 500 });
  }

  const nowIso = new Date().toISOString();
  const passwordHash = await hashStudentPassword(passCheck.value);
  const deviceCtx = await resolveDeviceContext(req);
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
      .select('student_id, password_hash, reset_token_hash, reset_token_expires_at, session_version, failed_attempts, first_failed_at, locked_until')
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

    const cooldown = checkCredentialCooldown(codeCheck.value, existingCred.data);
    if (cooldown.locked) {
      return NextResponse.json(
        {
          ok: false,
          code: 'RATE_LIMITED',
          remainingSeconds: cooldown.remainingSeconds,
          message: 'تم تقييد محاولات التفعيل مؤقتاً بعد تكرار محاولات غير صحيحة. انتظر قليلاً ثم حاول مجدداً.',
        },
        { status: 429, headers: { 'Retry-After': String(cooldown.remainingSeconds), 'Cache-Control': 'no-store' } },
      );
    }

    if (existingCred.data) {
      // حساب مصفّر من الأدمن: يتطلب كود الاستعادة المؤقت الصادر من الإدارة
      const recoveryCheck = validateStudentPassword(rawRecovery);
      if (!recoveryCheck.ok) {
        return NextResponse.json(
          {
            ok: false,
            code: 'RECOVERY_CODE_REQUIRED',
            message: 'أدخل كود الاستعادة المؤقت المكون من 8 خانات إنجليزية الصادر من الأدمن.',
          },
          { status: 400 },
        );
      }

      const tokenHash = existingCred.data.reset_token_hash;
      const expiresMs = existingCred.data.reset_token_expires_at ? Date.parse(existingCred.data.reset_token_expires_at) : 0;
      const validExpiry = expiresMs > Date.now();
      const matched = Boolean(tokenHash && validExpiry && (await verifyStudentPassword(recoveryCheck.value, tokenHash)));

      if (!matched) {
        const nextRate = await recordStudentFailure(codeCheck.value, {
          student_id: existingCred.data.student_id,
          failed_attempts: existingCred.data.failed_attempts,
          first_failed_at: existingCred.data.first_failed_at,
        });
        if (nextRate.locked) {
          return NextResponse.json(
            {
              ok: false,
              code: 'RATE_LIMITED',
              remainingSeconds: nextRate.remainingSeconds,
              message: 'تجاوزت محاولات التحقق من كود الاستعادة. انتظر 5 دقائق أو تواصل مع الأدمن.',
            },
            { status: 429, headers: { 'Retry-After': String(nextRate.remainingSeconds), 'Cache-Control': 'no-store' } },
          );
        }
        return NextResponse.json(
          {
            ok: false,
            code: 'INVALID_RECOVERY_CODE',
            attemptsRemaining: nextRate.attemptsRemaining,
            message: validExpiry
              ? `كود الاستعادة غير صحيح. متبقي ${nextRate.attemptsRemaining} محاولات.`
              : 'انتهت صلاحية كود الاستعادة المؤقت (صالح لمدة 10 ساعات فقط) أو لم يُصدر. تواصل مع الأدمن لإعادة التصفير.',
          },
          { status: 401, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    } else {
      // حساب قديم بدون سجل credentials: التحقق من مطابقة المجموعة والسكشن المسجلين للحساب
      const groupId = typeof body?.groupId === 'number' ? body.groupId : Number(body?.groupId);
      const sectionId = typeof body?.sectionId === 'number' ? body.sectionId : Number(body?.sectionId);
      if (!Number.isInteger(groupId) || groupId < 1 || !Number.isInteger(sectionId) || sectionId < 1) {
        return NextResponse.json({ ok: false, message: 'يرجى إدخال بيانات المجموعة والسكشن الخاصة بحسابك.' }, { status: 400 });
      }
      if (groupId !== existingStu.data.group_id || sectionId !== existingStu.data.section_id) {
        await recordStudentFailure(codeCheck.value, null);
        return NextResponse.json(
          { ok: false, message: 'بيانات المجموعة أو السكشن غير مطابقة للسجل الأكاديمي لهذا الكود.' },
          { status: 400 },
        );
      }
    }

    targetStudentId = existingStu.data.id;
    sessionVersion = (existingCred.data?.session_version ?? 0) + 1;

    const upRes = await admin.from('student_credentials').upsert(
      {
        student_id: targetStudentId,
        university_code: codeCheck.value,
        password_hash: passwordHash,
        reset_token_hash: null,
        reset_token_expires_at: null,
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

    const deviceSlot = await consumeDeviceRegistrationSlot(deviceCtx);
    if (!deviceSlot.allowed) {
      return NextResponse.json(
        {
          ok: false,
          code: 'DEVICE_LIMIT_REACHED',
          message: 'تم الوصول للحد الأقصى للتسجيل من هذا الجهاز أو المتصفح (3 حسابات كحد أقصى). تواصل مع الأدمن لتصفير عداد الجهاز.',
        },
        { status: 429, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const createdAuth = await admin.auth.admin.createUser({
      email: `stu-pending-${codeCheck.value}-${Date.now()}@auth.sagel.internal`,
      email_confirm: true,
      user_metadata: { university_code: codeCheck.value },
    });
    if (createdAuth.error || !createdAuth.data.user) {
      await rollbackDeviceRegistrationSlot(deviceSlot.consumedKeys);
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
      await rollbackDeviceRegistrationSlot(deviceSlot.consumedKeys);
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
      await rollbackDeviceRegistrationSlot(deviceSlot.consumedKeys);
      await admin.from('students').delete().eq('id', targetStudentId);
      await admin.auth.admin.deleteUser(targetStudentId);
      return NextResponse.json({ ok: false, message: 'تعذّر حفظ بيانات المصادقة.' }, { status: 500 });
    }

    await recordAdminAudit({
      req,
      action: 'DEVICE_ACCOUNT_REGISTERED',
      entityType: 'device_quota',
      entityId: deviceCtx.cookieRateKey,
      summary: `تسجيل حساب جديد من جهاز (${deviceSlot.count}/3): ${fullName} (${codeCheck.value}).`,
      beforeData: {
        device_key: deviceCtx.cookieRateKey,
        hw_key: deviceCtx.hwRateKey,
        count: Math.max(0, deviceSlot.count - 1),
      } as Json,
      afterData: {
        device_key: deviceCtx.cookieRateKey,
        hw_key: deviceCtx.hwRateKey,
        count: deviceSlot.count,
        university_code: codeCheck.value,
        full_name: fullName,
      } as Json,
    });
  }

  await clearStudentFailures(codeCheck.value, targetStudentId);
  const bundle = await fetchSafeStudentBundle(targetStudentId);

  const res = NextResponse.json(
    { ok: true, profile: bundle.profile, schedule: bundle.schedule },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  await issueStudentSessionCookie(res, targetStudentId, sessionVersion);
  await attachSupabaseUserSession(res, targetStudentId);
  await attachDeviceCookieIfNeeded(res, deviceCtx);
  return res;
}
