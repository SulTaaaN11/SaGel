-- ============================================================================
-- Migration 004: عدّاد استخدام المساعد التفاعلي SulTeX اليومي (7 رسائل / يوم)
-- (migration-004-sultex-usage.sql)
--
-- الضمانات:
--   1. جدول معزول تماماً لا يمس أي جداول أو بيانات أو تسجيلات طلابية قائمة.
--   2. مقفول كلياً بـ RLS ومنع PUBLIC / anon / authenticated — يعمل عبر service_role فقط.
--   3. دالة ذرية sultex_consume_quota تمنع تجاوز حد الـ 7 رسائل يومياً بتوقيت القاهرة حتى مع التزامن.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.sultex_daily_usage (
  university_code text NOT NULL CHECK (university_code ~ '^[0-9]{9}$'),
  usage_date      date NOT NULL,
  message_count   integer NOT NULL DEFAULT 0 CHECK (message_count >= 0 AND message_count <= 7),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (university_code, usage_date)
);

CREATE INDEX IF NOT EXISTS sultex_daily_usage_date_idx
  ON public.sultex_daily_usage (usage_date);

ALTER TABLE public.sultex_daily_usage ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sultex_daily_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sultex_daily_usage TO service_role;

CREATE OR REPLACE FUNCTION public.sultex_consume_quota(
  p_university_code text,
  p_usage_date      date,
  p_daily_limit     integer DEFAULT 7
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_daily_limit, 7), 7));
  v_used  integer;
BEGIN
  IF p_university_code IS NULL OR p_university_code !~ '^[0-9]{9}$' OR p_usage_date IS NULL THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'used', 0,
      'remaining', 0,
      'limit', v_limit
    );
  END IF;

  INSERT INTO public.sultex_daily_usage (university_code, usage_date, message_count, updated_at)
  VALUES (p_university_code, p_usage_date, 1, now())
  ON CONFLICT (university_code, usage_date) DO UPDATE
    SET message_count = public.sultex_daily_usage.message_count + 1,
        updated_at    = now()
    WHERE public.sultex_daily_usage.message_count < v_limit
  RETURNING message_count INTO v_used;

  IF v_used IS NOT NULL THEN
    RETURN jsonb_build_object(
      'allowed', true,
      'used', v_used,
      'remaining', GREATEST(0, v_limit - v_used),
      'limit', v_limit
    );
  END IF;

  SELECT message_count INTO v_used
  FROM public.sultex_daily_usage
  WHERE university_code = p_university_code AND usage_date = p_usage_date;

  v_used := COALESCE(v_used, v_limit);
  RETURN jsonb_build_object(
    'allowed', false,
    'used', v_used,
    'remaining', 0,
    'limit', v_limit
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sultex_consume_quota(text, date, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sultex_consume_quota(text, date, integer) TO service_role;
