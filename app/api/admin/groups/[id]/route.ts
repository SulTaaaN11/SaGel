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
import { parseGroupPatch } from '@/lib/admin-validation';
import type { Json } from '@/lib/database.types';
import { getAdminClient } from '@/lib/supabase/admin';

type Ctx = { params: Promise<{ id: string }> };

/** تعديل اسم أو ترتيب أو حالة تفعيل مجموعة دراسية. */
export async function PATCH(req: Request, ctx: Ctx) {
  const denied = await requireAdminApi(req);
  if (denied) return denied;

  const { id: rawId } = await ctx.params;
  const id = parsePositiveIntId(rawId, 32767);
  if (id === null) return NextResponse.json({ ok: false, message: 'معرّف المجموعة غير صالح.' }, { status: 400 });

  const json = await readJsonBody(req);
  if (!json.ok) return json.response;

  const parsed = parseGroupPatch(json.body);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const db = getAdminClient();
  const existing = await db.from('groups').select('*').eq('id', id).maybeSingle();
  if (existing.error) return dbErrorResponse(existing.error);
  if (!existing.data) return NextResponse.json({ ok: false, message: 'المجموعة غير موجودة.' }, { status: 404 });

  const { data, error } = await db.from('groups').update(parsed.value).eq('id', id).select().single();
  if (error) {
    if (parsed.value.is_active !== undefined && isSchemaFeatureMissing(error)) {
      return migrationRequiredResponse('تفعيل/إيقاف المجموعات (groups.is_active)');
    }
    return dbErrorResponse(error);
  }

  await recordAdminAudit({
    req,
    action: 'GROUP_UPDATE',
    entityType: 'groups',
    entityId: String(id),
    summary: `تحديث إعدادات المجموعة "${data.name}".`,
    beforeData: existing.data as unknown as Json,
    afterData: data as unknown as Json,
  });

  return NextResponse.json({ ok: true, data });
}
