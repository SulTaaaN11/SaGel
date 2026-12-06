import { NextResponse } from 'next/server';
import { dbErrorResponse, isSchemaFeatureMissing } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import type { StudentAccessRole } from '@/lib/database.types';
import { STUDENT_CODE_RE } from '@/lib/student-validation';
import { getAdminClient } from '@/lib/supabase/admin';

type StudentListItem = {
  id: string;
  full_name: string;
  university_code: string;
  group_id: number;
  section_id: number;
  created_at: string;
  is_active: boolean;
  access_role: StudentAccessRole;
  enrollments_count: number;
  has_password: boolean;
  password_updated_at: string | null;
  session_version: number;
};

/**
 * استعراض الطلاب المسجلين مع صلاحياتهم وحالة كلمة السر (قيمة منطقية آمنة فقط دون password_hash).
 * يدعم التصفية الاختيارية ?code=XXXXXXXXX للوصول الفوري إلى كود محدد.
 */
export async function GET(req: Request) {
  const denied = await requireAdminApi();
  if (denied) return denied;

  const url = new URL(req.url);
  const filterCode = url.searchParams.get('code')?.trim() ?? '';
  if (filterCode && !STUDENT_CODE_RE.test(filterCode)) {
    return NextResponse.json({ ok: false, message: 'الكود الجامعي يجب أن يتكون من 9 أرقام إنجليزية.' }, { status: 400 });
  }

  const db = getAdminClient();
  let schemaSupported = true;
  let rows: Array<{
    id: string;
    full_name: string;
    university_code: string;
    group_id: number;
    section_id: number;
    created_at: string;
    is_active?: boolean;
    access_role?: StudentAccessRole;
  }> = [];

  let q = db
    .from('students')
    .select('id, full_name, university_code, group_id, section_id, created_at, is_active, access_role')
    .order('created_at', { ascending: false })
    .limit(1000);
  if (filterCode) q = q.eq('university_code', filterCode);

  const withAccess = await q;
  if (!withAccess.error) {
    rows = withAccess.data ?? [];
  } else if (isSchemaFeatureMissing(withAccess.error)) {
    schemaSupported = false;
    let qBase = db
      .from('students')
      .select('id, full_name, university_code, group_id, section_id, created_at')
      .order('created_at', { ascending: false })
      .limit(1000);
    if (filterCode) qBase = qBase.eq('university_code', filterCode);

    const base = await qBase;
    if (base.error) return dbErrorResponse(base.error);
    rows = base.data ?? [];
  } else {
    return dbErrorResponse(withAccess.error);
  }

  const countMap = new Map<string, number>();
  const credMap = new Map<string, { hasPassword: boolean; passwordUpdatedAt: string | null; sessionVersion: number }>();
  let authTableSupported = true;

  if (rows.length > 0) {
    const ids = rows.map((r) => r.id);
    const [enr, credRes] = await Promise.all([
      db.from('enrollments').select('student_id').in('student_id', ids),
      db
        .from('student_credentials')
        .select('student_id, password_hash, password_updated_at, session_version')
        .in('student_id', ids),
    ]);

    if (enr.error) return dbErrorResponse(enr.error);
    for (const item of enr.data ?? []) {
      countMap.set(item.student_id, (countMap.get(item.student_id) ?? 0) + 1);
    }

    if (credRes.error) {
      if (isSchemaFeatureMissing(credRes.error)) {
        authTableSupported = false;
      } else {
        return dbErrorResponse(credRes.error);
      }
    } else {
      for (const c of credRes.data ?? []) {
        // يُشتق وجود كلمة السر كـ boolean آمن دون تمرير أو حفظ password_hash مطلقاً
        credMap.set(c.student_id, {
          hasPassword: Boolean(c.password_hash),
          passwordUpdatedAt: c.password_updated_at,
          sessionVersion: c.session_version,
        });
      }
    }
  } else {
    const probe = await db.from('student_credentials').select('student_id').limit(1);
    if (probe.error && isSchemaFeatureMissing(probe.error)) {
      authTableSupported = false;
    }
  }

  const students: StudentListItem[] = rows.map((r) => {
    const credInfo = credMap.get(r.id);
    return {
      id: r.id,
      full_name: r.full_name,
      university_code: r.university_code,
      group_id: r.group_id,
      section_id: r.section_id,
      created_at: r.created_at,
      is_active: r.is_active ?? true,
      access_role: r.access_role ?? 'student',
      enrollments_count: countMap.get(r.id) ?? 0,
      has_password: credInfo?.hasPassword ?? false,
      password_updated_at: credInfo?.passwordUpdatedAt ?? null,
      session_version: credInfo?.sessionVersion ?? 1,
    };
  });

  return NextResponse.json(
    { ok: true, data: students, schemaSupported, authTableSupported },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
