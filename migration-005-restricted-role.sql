-- SaGel - التفعيل الصارم لحالة "مقيّد عن التسجيل" على مستوى قاعدة البيانات والـ RPCs
-- يحمي دوال التسجيل، التسكين السريع، الحذف، الاقتراحات، والجدول من أي تجاوز عبر الواجهة أو الأدوات.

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
        'message', 'مقيّد عن التسجيل، تواصل مع الأدمن'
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
      'message', 'مقيّد عن التسجيل، تواصل مع الأدمن');
  END IF;

  IF NOT v_is_active THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ACCOUNT_INACTIVE',
      'message', 'تم إيقاف هذا الحساب مؤقتاً. تواصل مع الإدارة.');
  END IF;

  -- القفل يسلسل الطلبات المتزامنة على نفس الميعاد فلا يمكن تجاوز السعة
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
      'message', 'مقيّد عن التسجيل، تواصل مع الأدمن'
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
        'message', 'مقيّد عن التسجيل، تواصل مع الأدمن'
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

CREATE OR REPLACE FUNCTION public.suggest_slots(
  p_subject_id smallint,
  p_kind       public.slot_kind,
  p_free       jsonb DEFAULT NULL::jsonb,
  p_limit      integer DEFAULT 30
) RETURNS TABLE (
  slot_id        uuid,
  group_name     text,
  section_number smallint,
  staff_name     text,
  room           text,
  day_no         smallint,
  period_no      smallint,
  starts_at      time without time zone,
  ends_at        time without time zone,
  enrolled_count integer,
  capacity       integer,
  tier           smallint,
  status         text,
  reason         text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT * FROM (
    SELECT
      s.id             AS slot_id,
      g.name           AS group_name,
      sec.number       AS section_number,
      st.full_name     AS staff_name,
      s.room           AS room,
      s.day            AS day_no,
      s.period         AS period_no,
      p.starts_at      AS starts_at,
      p.ends_at        AS ends_at,
      s.enrolled_count AS enrolled_count,
      s.capacity       AS capacity,
      (CASE
         WHEN s.group_id = me.group_id AND s.kind = 'lecture' THEN 1
         WHEN s.group_id = me.group_id AND s.section_id = me.section_id THEN 1
         WHEN s.group_id = me.group_id THEN 2
         ELSE 3
       END)::smallint AS tier,
      (CASE
         WHEN mine.id IS NOT NULL THEN 'already_enrolled'
         WHEN NOT s.is_open THEN 'closed'
         WHEN clash.subject_name IS NOT NULL THEN 'conflict'
         WHEN p_free IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM jsonb_to_recordset(p_free) AS f(day smallint, period smallint)
                 WHERE f.day = s.day AND f.period = s.period) THEN 'not_free'
         WHEN s.enrolled_count >= s.capacity THEN 'full'
         ELSE 'available'
       END) AS status,
      (CASE
         WHEN mine.id IS NOT NULL THEN 'مسجل في المادة دي بالفعل'
         WHEN NOT s.is_open THEN 'الميعاد مغلق من الإدارة'
         WHEN clash.subject_name IS NOT NULL THEN 'يتعارض مع مادة ' || clash.subject_name
         WHEN p_free IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM jsonb_to_recordset(p_free) AS f(day smallint, period smallint)
                 WHERE f.day = s.day AND f.period = s.period) THEN 'خارج أوقات فراغك'
         WHEN s.enrolled_count >= s.capacity THEN 'مكتمل العدد (' || s.capacity || ')'
         ELSE 'متاح'
       END) AS reason
    FROM public.students me
    JOIN public.slots s           ON s.subject_id = p_subject_id AND s.kind = p_kind
    JOIN public.groups g          ON g.id = s.group_id
    LEFT JOIN public.sections sec ON sec.id = s.section_id
    JOIN public.staff st          ON st.id = s.staff_id
    JOIN public.periods p         ON p.id = s.period
    LEFT JOIN public.enrollments mine
           ON mine.student_id = me.id AND mine.subject_id = s.subject_id AND mine.kind = s.kind
    LEFT JOIN LATERAL (
      SELECT sub.name AS subject_name
        FROM public.enrollments e
        JOIN public.subjects sub ON sub.id = e.subject_id
       WHERE e.student_id = me.id AND e.day = s.day AND e.period = s.period
       LIMIT 1
    ) clash ON true
    WHERE me.id = (SELECT auth.uid())
      AND me.access_role <> 'restricted'
      AND COALESCE(me.is_active, true) = true
  ) x
  ORDER BY (x.status <> 'available'), x.tier, x.day_no, x.period_no
  LIMIT p_limit;
$$;

CREATE OR REPLACE FUNCTION public.my_schedule()
RETURNS TABLE (
  enrollment_id  uuid,
  subject_name   text,
  kind           public.slot_kind,
  group_name     text,
  section_number smallint,
  staff_name     text,
  room           text,
  day_no         smallint,
  period_no      smallint,
  starts_at      time without time zone,
  ends_at        time without time zone
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    e.id         AS enrollment_id,
    sub.name     AS subject_name,
    s.kind       AS kind,
    g.name       AS group_name,
    sec.number   AS section_number,
    st.full_name AS staff_name,
    s.room       AS room,
    s.day        AS day_no,
    s.period     AS period_no,
    p.starts_at  AS starts_at,
    p.ends_at    AS ends_at
  FROM public.enrollments e
  JOIN public.students me       ON me.id = e.student_id
  JOIN public.slots s           ON s.id = e.slot_id
  JOIN public.subjects sub      ON sub.id = s.subject_id
  JOIN public.groups g          ON g.id = s.group_id
  LEFT JOIN public.sections sec ON sec.id = s.section_id
  JOIN public.staff st          ON st.id = s.staff_id
  JOIN public.periods p         ON p.id = s.period
  WHERE e.student_id = (SELECT auth.uid())
    AND me.access_role <> 'restricted'
    AND COALESCE(me.is_active, true) = true
  ORDER BY s.day ASC, s.period ASC;
$$;

REVOKE ALL ON FUNCTION public.enroll_internal(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enroll_internal(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.register_student(text, text, smallint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_student(text, text, smallint, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.quick_enroll(smallint, public.slot_kind, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quick_enroll(smallint, public.slot_kind, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.drop_enrollment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.drop_enrollment(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.suggest_slots(smallint, public.slot_kind, jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suggest_slots(smallint, public.slot_kind, jsonb, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.my_schedule() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_schedule() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
