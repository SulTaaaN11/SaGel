-- ============================================================================
-- Migration 006: تحكم الأدمن في حصة SulTeX + تحديث رسالة التقييد الموحدة
-- ============================================================================

-- 1) توسيع الحد الأعلى لقيد عداد SulTeX اليومي لدعم الليمت المخصص ووضع No Limit
ALTER TABLE public.sultex_daily_usage
  DROP CONSTRAINT IF EXISTS sultex_daily_usage_message_count_check;

ALTER TABLE public.sultex_daily_usage
  ADD CONSTRAINT sultex_daily_usage_message_count_check
  CHECK (message_count >= 0 AND message_count <= 10000);

-- 2) جدول معزول لإعدادات حد SulTeX لكل طالب (ليمت مخصص أو بلا حدود)
CREATE TABLE IF NOT EXISTS public.sultex_user_quotas (
  university_code text PRIMARY KEY CHECK (university_code ~ '^[0-9]{9}$'),
  daily_limit     integer NULL CHECK (daily_limit IS NULL OR (daily_limit >= 1 AND daily_limit <= 500)),
  no_limit        boolean NOT NULL DEFAULT false,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.sultex_user_quotas ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sultex_user_quotas FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sultex_user_quotas TO service_role;

-- 3) تحديث دالة استهلاك الحصة اليومية لدعم الحد المخصص ووضع No Limit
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
  v_custom_limit integer;
  v_no_limit     boolean := false;
  v_limit        integer := GREATEST(1, LEAST(COALESCE(p_daily_limit, 7), 500));
  v_used         integer;
BEGIN
  IF p_university_code IS NULL OR p_university_code !~ '^[0-9]{9}$' OR p_usage_date IS NULL THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'used', 0,
      'remaining', 0,
      'limit', v_limit,
      'no_limit', false
    );
  END IF;

  SELECT q.daily_limit, q.no_limit
    INTO v_custom_limit, v_no_limit
    FROM public.sultex_user_quotas q
   WHERE q.university_code = p_university_code;

  IF COALESCE(v_no_limit, false) THEN
    INSERT INTO public.sultex_daily_usage (university_code, usage_date, message_count, updated_at)
    VALUES (p_university_code, p_usage_date, 1, now())
    ON CONFLICT (university_code, usage_date) DO UPDATE
      SET message_count = LEAST(public.sultex_daily_usage.message_count + 1, 10000),
          updated_at    = now()
    RETURNING message_count INTO v_used;

    RETURN jsonb_build_object(
      'allowed', true,
      'used', v_used,
      'remaining', NULL,
      'limit', NULL,
      'no_limit', true
    );
  END IF;

  IF v_custom_limit IS NOT NULL THEN
    v_limit := GREATEST(1, LEAST(v_custom_limit, 500));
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
      'limit', v_limit,
      'no_limit', false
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
    'limit', v_limit,
    'no_limit', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sultex_consume_quota(text, date, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sultex_consume_quota(text, date, integer) TO service_role;

-- 4) تحديث رسالة التقييد الموحّدة في دوال الطلاب (RPCs)
CREATE OR REPLACE FUNCTION public.register_student(
  p_full_name  text,
  p_code       text,
  p_group_id   smallint,
  p_section_id integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid         uuid := (SELECT auth.uid());
  v_name        text := btrim(COALESCE(p_full_name, ''));
  v_code        text := btrim(COALESCE(p_code, ''));
  v_access_role text;
  v_is_active   boolean;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'NOT_SIGNED_IN',
      'message', 'تعذّر التحقق من الجلسة. أعد فتح الصفحة وحاول مرة أخرى.'
    );
  END IF;

  SELECT s.access_role, COALESCE(s.is_active, true)
    INTO v_access_role, v_is_active
    FROM public.students s
   WHERE s.id = v_uid;

  IF FOUND THEN
    IF v_access_role = 'restricted' THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'ACCOUNT_RESTRICTED',
        'message', 'مقيّد عن التسجيل، تواصل مع الأدمن سلطان باشا'
      );
    END IF;
    IF NOT v_is_active THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'ACCOUNT_INACTIVE',
        'message', 'تم إيقاف هذا الحساب مؤقتاً. تواصل مع الإدارة.'
      );
    END IF;
  END IF;

  IF char_length(v_name) < 3 OR char_length(v_name) > 120 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_DATA',
      'message', 'الاسم بالكامل يجب أن يكون بين 3 و120 حرفاً.'
    );
  END IF;

  IF v_code !~ '^[0-9]{9}$' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_DATA',
      'message', 'الكود الجامعي يجب أن يتكون من 9 أرقام إنجليزية فقط.'
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.sections sec
    WHERE sec.id = p_section_id AND sec.group_id = p_group_id
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_GROUP_SECTION',
      'message', 'السكشن المختار لا يتبع المجموعة المحددة.'
    );
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.students s
    WHERE s.university_code = v_code AND s.id <> v_uid
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'CODE_TAKEN',
      'message', 'هذا الكود الجامعي مسجل لطالب آخر بالفعل.'
    );
  END IF;

  BEGIN
    INSERT INTO public.students (id, full_name, university_code, group_id, section_id)
    VALUES (v_uid, v_name, v_code, p_group_id, p_section_id)
    ON CONFLICT (id) DO UPDATE
      SET full_name       = EXCLUDED.full_name,
          university_code = EXCLUDED.university_code,
          group_id        = EXCLUDED.group_id,
          section_id      = EXCLUDED.section_id;
  EXCEPTION
    WHEN unique_violation THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'CODE_TAKEN',
        'message', 'هذا الكود الجامعي مسجل لطالب آخر بالفعل.'
      );
    WHEN check_violation OR foreign_key_violation THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'INVALID_DATA',
        'message', 'البيانات المدخلة غير صالحة.'
      );
  END;

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.enroll_internal(p_student uuid, p_slot uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slot        public.slots%rowtype;
  v_conflict    text;
  v_access_role text;
  v_is_active   boolean;
BEGIN
  SELECT s.access_role, COALESCE(s.is_active, true)
    INTO v_access_role, v_is_active
    FROM public.students s
   WHERE s.id = p_student;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'STUDENT_NOT_FOUND',
      'message', 'سجّل بياناتك الأول من الصفحة الرئيسية.');
  END IF;

  IF v_access_role = 'restricted' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ACCOUNT_RESTRICTED',
      'message', 'مقيّد عن التسجيل، تواصل مع الأدمن سلطان باشا');
  END IF;

  IF NOT v_is_active THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ACCOUNT_INACTIVE',
      'message', 'تم إيقاف هذا الحساب مؤقتاً. تواصل مع الإدارة.');
  END IF;

  SELECT * INTO v_slot FROM public.slots WHERE id = p_slot FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'SLOT_NOT_FOUND',
      'message', 'الميعاد ده لم يعد متاحاً.');
  END IF;

  IF NOT v_slot.is_open THEN
    RETURN jsonb_build_object('ok', false, 'code', 'SLOT_CLOSED',
      'message', 'التسجيل في الميعاد ده مغلق من الإدارة.');
  END IF;

  IF EXISTS (SELECT 1 FROM public.enrollments e
              WHERE e.student_id = p_student
                AND e.subject_id = v_slot.subject_id
                AND e.kind = v_slot.kind) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_ENROLLED',
      'message', 'أنت مسجل في المادة دي بالفعل. احذفها الأول لو عايز تغيّر الميعاد.');
  END IF;

  SELECT sub.name INTO v_conflict
    FROM public.enrollments e
    JOIN public.subjects sub ON sub.id = e.subject_id
   WHERE e.student_id = p_student AND e.day = v_slot.day AND e.period = v_slot.period
   LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'TIME_CONFLICT',
      'message', 'الميعاد ده يتعارض مع مادة ' || v_conflict || ' في جدولك.',
      'conflicts_with', v_conflict);
  END IF;

  IF v_slot.enrolled_count >= v_slot.capacity THEN
    RETURN jsonb_build_object('ok', false, 'code', 'SLOT_FULL',
      'message', 'الميعاد وصل للحد الأقصى (' || v_slot.capacity || ' طالب).');
  END IF;

  BEGIN
    INSERT INTO public.enrollments (student_id, slot_id)
    VALUES (p_student, p_slot);
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'code', 'CONCURRENT_CONFLICT',
      'message', 'حصل تعارض أثناء الحفظ، جرّب تاني.');
  END;

  RETURN jsonb_build_object('ok', true, 'slot_id', p_slot);
END;
$$;

CREATE OR REPLACE FUNCTION public.quick_enroll(
  p_subject_id smallint,
  p_kind       public.slot_kind,
  p_free       jsonb DEFAULT NULL::jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid         uuid := (SELECT auth.uid());
  v_candidate   record;
  v_res         jsonb;
  v_access_role text;
  v_is_active   boolean;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'NOT_SIGNED_IN',
      'message', 'الجلسة غير مفعلة. أعد فتح الصفحة وحاول مرة أخرى.'
    );
  END IF;

  SELECT s.access_role, COALESCE(s.is_active, true)
    INTO v_access_role, v_is_active
    FROM public.students s
   WHERE s.id = v_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'STUDENT_NOT_FOUND',
      'message', 'سجّل بياناتك الأول من الصفحة الرئيسية.'
    );
  END IF;

  IF v_access_role = 'restricted' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'ACCOUNT_RESTRICTED',
      'message', 'مقيّد عن التسجيل، تواصل مع الأدمن سلطان باشا'
    );
  END IF;

  IF NOT v_is_active THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'ACCOUNT_INACTIVE',
      'message', 'تم إيقاف هذا الحساب مؤقتاً. تواصل مع الإدارة.'
    );
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.enrollments e
    WHERE e.student_id = v_uid
      AND e.subject_id = p_subject_id
      AND e.kind = p_kind
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'ALREADY_ENROLLED',
      'message', 'أنت مسجل في المادة دي بالفعل. احذفها الأول لو عايز تغيّر الميعاد.'
    );
  END IF;

  FOR v_candidate IN
    SELECT s.slot_id
    FROM public.suggest_slots(p_subject_id, p_kind, p_free, 15) s
    WHERE s.status = 'available'
  LOOP
    v_res := public.enroll_internal(v_uid, v_candidate.slot_id);
    IF COALESCE((v_res->>'ok')::boolean, false) THEN
      RETURN v_res;
    END IF;
    IF v_res->>'code' NOT IN ('SLOT_FULL', 'CONCURRENT_CONFLICT', 'SLOT_CLOSED') THEN
      RETURN v_res;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', false,
    'code', 'NO_SLOT_AVAILABLE',
    'message', 'لا يوجد ميعاد متاح حالياً ضمن اختياراتك.'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.drop_enrollment(p_enrollment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid         uuid := (SELECT auth.uid());
  v_access_role text;
  v_is_active   boolean;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'NOT_FOUND',
      'message', 'الجلسة غير مفعلة.'
    );
  END IF;

  SELECT s.access_role, COALESCE(s.is_active, true)
    INTO v_access_role, v_is_active
    FROM public.students s
   WHERE s.id = v_uid;

  IF FOUND THEN
    IF v_access_role = 'restricted' THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'ACCOUNT_RESTRICTED',
        'message', 'مقيّد عن التسجيل، تواصل مع الأدمن سلطان باشا'
      );
    END IF;
    IF NOT v_is_active THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'ACCOUNT_INACTIVE',
        'message', 'تم إيقاف هذا الحساب مؤقتاً. تواصل مع الإدارة.'
      );
    END IF;
  END IF;

  DELETE FROM public.enrollments
  WHERE id = p_enrollment_id AND student_id = v_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'NOT_FOUND',
      'message', 'التسجيل المطلوب غير موجود في جدولك.'
    );
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.enroll_internal(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enroll_internal(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.register_student(text, text, smallint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_student(text, text, smallint, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.quick_enroll(smallint, public.slot_kind, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quick_enroll(smallint, public.slot_kind, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.drop_enrollment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.drop_enrollment(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
