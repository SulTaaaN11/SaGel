-- ============================================================================
-- Migration 007: المعالجة الحرجة وعالية الخطورة للمصادقة والـ RPCs وتحديد المعدل
-- ============================================================================

-- 1) إضافة حقول كود الاستعادة لمرة واحدة عند تصفير كلمة سر الطالب من الأدمن
ALTER TABLE public.student_credentials
  ADD COLUMN IF NOT EXISTS reset_token_hash text NULL,
  ADD COLUMN IF NOT EXISTS reset_token_expires_at timestamptz NULL;

-- 2) جدول معزول في Postgres لتحديد معدل الطلبات (Rate Limiting) عبر حاويات Serverless
CREATE TABLE IF NOT EXISTS public.api_rate_limits (
  rate_key     text PRIMARY KEY CHECK (char_length(rate_key) BETWEEN 3 AND 160),
  attempts     integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  window_start timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.api_rate_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.api_rate_limits TO service_role;

-- دالة ذرية لفحص واستهلاك محاولة ضمن نافذة زمنية أو فرض قفل مؤقت
CREATE OR REPLACE FUNCTION public.consume_rate_limit(
  p_key            text,
  p_max            integer,
  p_window_seconds integer,
  p_lock_seconds   integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now         timestamptz := now();
  v_row         public.api_rate_limits%rowtype;
  v_max         integer := GREATEST(1, COALESCE(p_max, 10));
  v_win         interval := make_interval(secs => GREATEST(1, COALESCE(p_window_seconds, 60)));
  v_lock_secs   integer := GREATEST(0, COALESCE(p_lock_seconds, 0));
  v_next_att    integer;
  v_locked_at   timestamptz := NULL;
  v_rem_secs    integer := 0;
BEGIN
  IF p_key IS NULL OR char_length(btrim(p_key)) < 3 THEN
    RETURN jsonb_build_object('allowed', false, 'attempts', v_max, 'remaining', 0, 'retry_after', 60);
  END IF;

  INSERT INTO public.api_rate_limits (rate_key, attempts, window_start, locked_until, updated_at)
  VALUES (p_key, 0, v_now, NULL, v_now)
  ON CONFLICT (rate_key) DO NOTHING;

  SELECT * INTO v_row
    FROM public.api_rate_limits
   WHERE rate_key = p_key
   FOR UPDATE;

  IF v_row.locked_until IS NOT NULL AND v_row.locked_until > v_now THEN
    v_rem_secs := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.locked_until - v_now)))::integer);
    RETURN jsonb_build_object(
      'allowed', false,
      'attempts', v_row.attempts,
      'remaining', 0,
      'retry_after', v_rem_secs
    );
  END IF;

  IF (v_row.locked_until IS NOT NULL AND v_row.locked_until <= v_now)
     OR (v_row.window_start + v_win <= v_now) THEN
    v_next_att := 1;
    UPDATE public.api_rate_limits
       SET attempts     = v_next_att,
           window_start = v_now,
           locked_until = NULL,
           updated_at   = v_now
     WHERE rate_key = p_key;

    RETURN jsonb_build_object(
      'allowed', true,
      'attempts', v_next_att,
      'remaining', GREATEST(0, v_max - v_next_att),
      'retry_after', 0
    );
  END IF;

  IF v_row.attempts >= v_max THEN
    IF v_lock_secs > 0 THEN
      v_locked_at := v_now + make_interval(secs => v_lock_secs);
      UPDATE public.api_rate_limits
         SET locked_until = v_locked_at,
             updated_at   = v_now
       WHERE rate_key = p_key;
      v_rem_secs := v_lock_secs;
    ELSE
      v_rem_secs := GREATEST(1, CEIL(EXTRACT(EPOCH FROM ((v_row.window_start + v_win) - v_now)))::integer);
    END IF;

    RETURN jsonb_build_object(
      'allowed', false,
      'attempts', v_row.attempts,
      'remaining', 0,
      'retry_after', v_rem_secs
    );
  END IF;

  v_next_att := v_row.attempts + 1;
  IF v_next_att > v_max THEN
    v_next_att := v_max;
  END IF;

  UPDATE public.api_rate_limits
     SET attempts   = v_next_att,
         updated_at = v_now
   WHERE rate_key = p_key;

  RETURN jsonb_build_object(
    'allowed', true,
    'attempts', v_next_att,
    'remaining', GREATEST(0, v_max - v_next_att),
    'retry_after', 0
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_rate_limit(text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_rate_limit(text, integer, integer, integer) TO service_role;

-- 3) إغلاق التنفيذ المباشر من المتصفح على register_student (يمر حصراً عبر خادم Next.js)
REVOKE ALL ON FUNCTION public.register_student(text, text, smallint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_student(text, text, smallint, integer) TO service_role;

-- 4) إغلاق الوصول العام/المجهول إلى كشف doctor_roster (يمر عبر مسار الخادم المحمي فقط)
REVOKE ALL ON FUNCTION public.doctor_roster(uuid, smallint, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.doctor_roster(uuid, smallint, integer, text) TO service_role;

NOTIFY pgrst, 'reload schema';
