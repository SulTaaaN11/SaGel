import { NextResponse } from 'next/server';
import {
  dbErrorResponse,
  isSchemaFeatureMissing,
  migrationRequiredResponse,
  parsePositiveIntId,
  readJsonBody,
} from '@/lib/admin-api-helpers';
import { requireAdminApi } from '@/lib/admin-guard';
import { recordAdminAudit } from '@/lib/admin-security';
import { parseSectionPatch } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';
import { getAdminClient } from '@/lib/supabase/admin';

type Ctx = { params: Promise<{ id: string }> };

/** تعديل رقم أو حالة تفعيل سكشن دراسي. */
export async function PATCH(req: Request, ctx: Ctx) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const { id: rawId } = await ctx.params;
  const id = parsePositiveIntId(rawId);
  if (id === null) return NextResponse.json({ ok: false, message: 'معرّف السكشن غير صالح.' }, { status: 400 });

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const parsed = parseSectionPatch(json.body);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const db = getAdminClient();
  const existing = await db.from('sections').select('*').eq('id', id).maybeSingle();
  if (existing.error) return dbErrorResponse(existing.error);
  if (!existing.data) return NextResponse.json({ ok: false, message: 'السكشن غير موجود.' }, { status: 404 });

  const { data, error } = await db.from('sections').update(parsed.value).eq('id', id).select().single();
  if (error) {
    if (parsed.value.is_active !== undefined && isSchemaFeatureMissing(error)) {
      return migrationRequiredResponse('تفعيل/إيقاف السكاشن (sections.is_active)');
    }
    return dbErrorResponse(error);
  }

  await recordAdminAudit({
    req,
    action: 'SECTION_UPDATE',
    entityType: 'sections',
    entityId: String(id),
    summary: `تحديث بيانات السكشن رقم ${data.number} (المجموعة #${data.group_id}).`,
    beforeData: existing.data as unknown as Json,
    afterData: data as unknown as Json,
  });

  return NextResponse.json({ ok: true, data });
}
