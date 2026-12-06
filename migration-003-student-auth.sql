-- ============================================================================
-- مسودة مصادقة الطلاب وكلمات السر (migration-003-student-auth.sql)
-- شغّله في Supabase SQL Editor (بأمان وإمكانية إعادة التشغيل Idempotent).
--
-- متغيرات البيئة المطلوبة على الخادم (Vercel / .env.local):
--   NEXT_PUBLIC_SUPABASE_URL
--   NEXT_PUBLIC_SUPABASE_ANON_KEY
--   SUPABASE_SERVICE_ROLE_KEY   (سري — على الخادم فقط)
--   ADMIN_SESSION_SECRET        (32+ حرفاً)
--   STUDENT_SESSION_SECRET      (اختياري 32+ حرفاً؛ يُشتق تلقائياً من ADMIN_SESSION_SECRET إن لم يُحدد)
-- ============================================================================

-- 1) ضمان وجود أعمدة التفعيل والصلاحية على students عند الحاجة دون مساس بأي بيانات حالية
ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS access_role text NOT NULL DEFAULT 'student';

DO $$
BEGIN
  ALTER TABLE public.students
    ADD CONSTRAINT students_access_role_check
    CHECK (access_role IN ('student', 'delegate', 'restricted'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2) جدول معزول تماماً لبيانات المصادقة وتشفير كلمات السر وإبطال الجلسات
--    مفصول عن public.students لحماية password_hash من أي استعلام عام أو RLS من المتصفح.
CREATE TABLE IF NOT EXISTS public.student_credentials (
  student_id          uuid PRIMARY KEY REFERENCES public.students(id) ON DELETE CASCADE,
  university_code     text NOT NULL UNIQUE CHECK (university_code ~ '^[0-9]{9}$'),
  password_hash       text NULL,
  session_version     integer NOT NULL DEFAULT 1 CHECK (session_version >= 1),
  failed_attempts     integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  first_failed_at     timestamptz NULL,
  locked_until        timestamptz NULL,
  password_updated_at timestamptz NULL,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- فهرس للبحث السريع وتدقيق حالات الأمان
CREATE INDEX IF NOT EXISTS student_credentials_locked_until_idx
  ON public.student_credentials (locked_until)
  WHERE locked_until IS NOT NULL;

-- 3) تفعيل RLS الصارم ومنع أي قراءة أو كتابة من المتصفح (anon / authenticated)
ALTER TABLE public.student_credentials ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.student_credentials FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.student_credentials TO service_role;

-- ملاحظة أمنية:
-- لا توجد أي سياسة (POLICY) تسمح لـ anon أو authenticated بالوصول إلى public.student_credentials.
-- جميع عمليات الفحص والتشفير والتحقق وإبطال الجلسات تمر حصراً عبر مسارات الخادم (Route Handlers)
-- باستخدام SUPABASE_SERVICE_ROLE_KEY.
