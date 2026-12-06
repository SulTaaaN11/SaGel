// الأنواع هنا مطابقة لهيكلة Supabase الفعلية + توسعات migration-002 الاختيارية.
// ملاحظة: نستخدم type aliases (وليس interfaces) لأن supabase-js يتطلب ذلك.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type SlotKind = 'lecture' | 'section';
export type StaffRole = 'doctor' | 'assistant';
export type SlotStatus = 'available' | 'full' | 'closed' | 'conflict' | 'not_free' | 'already_enrolled';
export type Tier = 1 | 2 | 3;
export type StudentAccessRole = 'student' | 'delegate' | 'restricted';

// ---------- Rows ----------
export type PeriodRow = { id: number; starts_at: string; ends_at: string };
export type GroupRow = { id: number; name: string; sort_order: number; is_active?: boolean };
export type SectionRow = { id: number; group_id: number; number: number; is_active?: boolean };
export type SubjectRow = { id: number; name: string };
export type StaffRow = { id: number; full_name: string; role: StaffRole };
export type StudentRow = {
  id: string;
  full_name: string;
  university_code: string;
  group_id: number;
  section_id: number;
  created_at: string;
  is_active?: boolean;
  access_role?: StudentAccessRole;
};
export type SlotRow = {
  id: string;
  subject_id: number;
  kind: SlotKind;
  group_id: number;
  section_id: number | null;
  staff_id: number;
  room: string;
  day: number; // 0=السبت ... 5=الخميس
  period: number; // 1..8
  capacity: number;
  enrolled_count: number;
  is_open: boolean;
  created_at: string;
};
export type EnrollmentRow = {
  id: string;
  student_id: string;
  slot_id: string;
  subject_id: number;
  kind: SlotKind;
  day: number;
  period: number;
  created_at: string;
};
export type AdminLoginAttemptRow = {
  client_key: string;
  attempts: number;
  first_failed_at: string | null;
  locked_until: string | null;
  updated_at: string;
};
export type AdminAuditLogRow = {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string;
  before_data: Json | null;
  after_data: Json | null;
  actor_label: string;
  client_hash: string | null;
  created_at: string;
};
export type StudentCredentialRow = {
  student_id: string;
  university_code: string;
  password_hash: string | null;
  reset_token_hash: string | null;
  reset_token_expires_at: string | null;
  session_version: number;
  failed_attempts: number;
  first_failed_at: string | null;
  locked_until: string | null;
  password_updated_at: string | null;
  updated_at: string;
};
export type ApiRateLimitRow = {
  rate_key: string;
  attempts: number;
  window_start: string;
  locked_until: string | null;
  updated_at: string;
};
export type SultexDailyUsageRow = {
  university_code: string;
  usage_date: string;
  message_count: number;
  updated_at: string;
};
export type SultexUserQuotaRow = {
  university_code: string;
  daily_limit: number | null;
  no_limit: boolean;
  updated_at: string;
};

// ---------- نتائج الدوال (RETURNS TABLE) ----------
export type SuggestedSlotRow = {
  slot_id: string;
  group_name: string;
  section_number: number | null;
  staff_name: string;
  room: string;
  day_no: number;
  period_no: number;
  starts_at: string;
  ends_at: string;
  enrolled_count: number;
  capacity: number;
  tier: Tier;
  status: SlotStatus;
  reason: string;
};

export type MyScheduleRow = {
  enrollment_id: string;
  subject_name: string;
  kind: SlotKind;
  group_name: string;
  section_number: number | null;
  staff_name: string;
  room: string;
  day_no: number;
  period_no: number;
  starts_at: string;
  ends_at: string;
};

export type RosterRow = {
  enrollment_id: string;
  full_name: string;
  university_code: string;
  group_name: string;
  section_number: number;
  enrolled_at: string;
};

type Table<R, I, U = Partial<I>> = { Row: R; Insert: I; Update: U; Relationships: [] };

export type Database = {
  public: {
    Tables: {
      periods: Table<PeriodRow, PeriodRow>;
      groups: Table<GroupRow, { id?: number; name: string; sort_order?: number; is_active?: boolean }>;
      sections: Table<SectionRow, { id?: number; group_id: number; number: number; is_active?: boolean }>;
      subjects: Table<SubjectRow, { id?: number; name: string }>;
      staff: Table<StaffRow, { id?: number; full_name: string; role: StaffRole }>;
      students: Table<
        StudentRow,
        {
          id: string;
          full_name: string;
          university_code: string;
          group_id: number;
          section_id: number;
          created_at?: string;
          is_active?: boolean;
          access_role?: StudentAccessRole;
        }
      >;
      slots: Table<
        SlotRow,
        {
          id?: string;
          subject_id: number;
          kind: SlotKind;
          group_id: number;
          section_id?: number | null;
          staff_id: number;
          room: string;
          day: number;
          period: number;
          capacity?: number;
          is_open?: boolean;
          created_at?: string;
        }
      >;
      enrollments: Table<
        EnrollmentRow,
        {
          id?: string;
          student_id: string;
          slot_id: string;
          subject_id?: number;
          kind?: SlotKind;
          day?: number;
          period?: number;
          created_at?: string;
        }
      >;
      admin_login_attempts: Table<
        AdminLoginAttemptRow,
        {
          client_key: string;
          attempts?: number;
          first_failed_at?: string | null;
          locked_until?: string | null;
          updated_at?: string;
        }
      >;
      admin_audit_logs: Table<
        AdminAuditLogRow,
        {
          id?: string;
          action: string;
          entity_type: string;
          entity_id?: string | null;
          summary: string;
          before_data?: Json | null;
          after_data?: Json | null;
          actor_label?: string;
          client_hash?: string | null;
          created_at?: string;
        }
      >;
      student_credentials: Table<
        StudentCredentialRow,
        {
          student_id: string;
          university_code: string;
          password_hash?: string | null;
          reset_token_hash?: string | null;
          reset_token_expires_at?: string | null;
          session_version?: number;
          failed_attempts?: number;
          first_failed_at?: string | null;
          locked_until?: string | null;
          password_updated_at?: string | null;
          updated_at?: string;
        }
      >;
      api_rate_limits: Table<
        ApiRateLimitRow,
        {
          rate_key: string;
          attempts?: number;
          window_start?: string;
          locked_until?: string | null;
          updated_at?: string;
        }
      >;
      sultex_daily_usage: Table<
        SultexDailyUsageRow,
        {
          university_code: string;
          usage_date: string;
          message_count?: number;
          updated_at?: string;
        }
      >;
      sultex_user_quotas: Table<
        SultexUserQuotaRow,
        {
          university_code: string;
          daily_limit?: number | null;
          no_limit?: boolean;
          updated_at?: string;
        }
      >;
    };
    Views: { [_ in never]: never };
    Functions: {
      register_student: {
        Args: { p_full_name: string; p_code: string; p_group_id: number; p_section_id: number };
        Returns: Json;
      };
      enroll_student: { Args: { p_slot_id: string }; Returns: Json };
      suggest_slots: {
        Args: { p_subject_id: number; p_kind: SlotKind; p_free?: Json | null; p_limit?: number };
        Returns: SuggestedSlotRow[];
      };
      quick_enroll: {
        Args: { p_subject_id: number; p_kind: SlotKind; p_free?: Json | null };
        Returns: Json;
      };
      drop_enrollment: { Args: { p_enrollment_id: string }; Returns: Json };
      my_schedule: { Args: Record<PropertyKey, never>; Returns: MyScheduleRow[] };
      doctor_roster: {
        Args: {
          p_slot_id: string;
          p_group_id?: number | null;
          p_section_id?: number | null;
          p_query?: string | null;
        };
        Returns: RosterRow[];
      };
      // service_role فقط (من Route Handlers في السيرفر)
      admin_delete_slot: { Args: { p_slot_id: string; p_force?: boolean }; Returns: Json };
      admin_swap_slots: { Args: { p_slot_a: string; p_slot_b: string }; Returns: Json };
      sultex_consume_quota: {
        Args: { p_university_code: string; p_usage_date: string; p_daily_limit?: number };
        Returns: Json;
      };
      consume_rate_limit: {
        Args: { p_key: string; p_max: number; p_window_seconds: number; p_lock_seconds?: number };
        Returns: Json;
      };
    };
    Enums: { slot_kind: SlotKind; staff_role: StaffRole };
    CompositeTypes: { [_ in never]: never };
  };
};
