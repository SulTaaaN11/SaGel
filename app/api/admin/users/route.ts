import { NextResponse } from 'next/server';
import { dbErrorResponse, isSchemaFeatureMissing } from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import type { StudentAccessRole } from '@/lib/database.types';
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
};

/** استعراض الطلاب المسجلين مع صلاحياتهم وعدد تسجيلاتهم الحالية دون أي بيانات مصادقة حساسة. */
export async function GET() {
  const denied = await requireAdminApi();
  if (denied) return denied;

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

  const withAccess = await db
    .from('students')
    .select('id, full_name, university_code, group_id, section_id, created_at, is_active, access_role')
    .order('created_at', { ascending: false })
    .limit(500);

  if (!withAccess.error) {
    rows = withAccess.data ?? [];
  } else if (isSchemaFeatureMissing(withAccess.error)) {
    schemaSupported = false;
    const base = await db
      .from('students')
      .select('id, full_name, university_code, group_id, section_id, created_at')
      .order('created_at', { ascending: false })
      .limit(500);
    if (base.error) return dbErrorResponse(base.error);
    rows = base.data ?? [];
  } else {
    return dbErrorResponse(withAccess.error);
  }

  const countMap = new Map<string, number>();
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id);
    const enr = await db.from('enrollments').select('student_id').in('student_id', ids);
    if (enr.error) return dbErrorResponse(enr.error);
    for (const item of enr.data ?? []) {
      countMap.set(item.student_id, (countMap.get(item.student_id) ?? 0) + 1);
    }
  }

  const students: StudentListItem[] = rows.map((r) => ({
    id: r.id,
    full_name: r.full_name,
    university_code: r.university_code,
    group_id: r.group_id,
    section_id: r.section_id,
    created_at: r.created_at,
    is_active: r.is_active ?? true,
    access_role: r.access_role ?? 'student',
    enrollments_count: countMap.get(r.id) ?? 0,
  }));

  return NextResponse.json({ ok: true, data: students, schemaSupported });
}
