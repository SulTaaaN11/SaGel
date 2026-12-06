function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * تطبيع رابط Supabase إلى رابط المشروع الأساسي فقط وإزالة أي `/rest/v1` أو `/auth/v1`
 * زائدة قد تسبب تكرار المسار مثل `.../rest/v1/rest/v1/...` داخل `@supabase/supabase-js`.
 */
export function normalizeSupabaseUrl(raw: string): string {
  const cleaned = stripWrappingQuotes(raw);
  if (!cleaned) return '';
  try {
    const parsed = new URL(cleaned);
    let path = parsed.pathname.replace(/\/+$/, '');
    path = path.replace(/(?:\/(?:rest|auth|realtime|storage|functions)\/v1)+$/i, '');
    path = path.replace(/\/+$/, '');
    return `${parsed.origin}${path}`;
  } catch {
    return cleaned
      .replace(/\/+$/, '')
      .replace(/(?:\/(?:rest|auth|realtime|storage|functions)\/v1)+$/i, '')
      .replace(/\/+$/, '');
  }
}

function must(name: string, value: string | undefined): string {
  const cleaned = value ? stripWrappingQuotes(value) : '';
  if (!cleaned) throw new Error(`Missing environment variable: ${name}`);
  return cleaned;
}

// Next.js يستبدل process.env.NEXT_PUBLIC_* حرفياً وقت البناء، فلازم تُكتب كما هي.
export const publicEnv = {
  get url(): string {
    return normalizeSupabaseUrl(must('NEXT_PUBLIC_SUPABASE_URL', process.env.NEXT_PUBLIC_SUPABASE_URL));
  },
  get anonKey(): string {
    return must(
      'NEXT_PUBLIC_SUPABASE_ANON_KEY',
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    );
  },
};
