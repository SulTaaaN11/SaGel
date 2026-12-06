-- migration-008-official-schedule-d-w.sql
-- Syncs official 2026/2027 schedules for Group د (sections 37-48) and Group و (sections 61-73)
-- Guards strictly against touching any slot with active enrollments or other groups (أ, ب, ج, هـ).

DO $$
DECLARE
  v_enrolled_count integer;
  v_before_d integer;
  v_before_w integer;
BEGIN
  SELECT count(*) INTO v_enrolled_count
  FROM public.enrollments e
  JOIN public.slots s ON s.id = e.slot_id
  WHERE s.group_id IN (4, 6);

  IF v_enrolled_count > 0 THEN
    RAISE EXCEPTION 'Aborted: % active enrollment(s) exist on Group د / و slots.', v_enrolled_count;
  END IF;

  SELECT count(*) INTO v_before_d FROM public.slots WHERE group_id = 4;
  SELECT count(*) INTO v_before_w FROM public.slots WHERE group_id = 6;

  DELETE FROM public.slots WHERE group_id IN (4, 6);

  INSERT INTO public.slots (subject_id, kind, group_id, section_id, staff_id, room, day, period, capacity, enrolled_count, is_open)
  VALUES
  (3, 'lecture'::public.slot_kind, 4, NULL, 21, 'مدرج ٦ هـ', 1, 3, 250, 0, true),
  (3, 'lecture'::public.slot_kind, 4, NULL, 21, 'مدرج ٦ هـ', 1, 4, 250, 0, true),
  (4, 'lecture'::public.slot_kind, 4, NULL, 12, 'مدرج ٢ د', 1, 5, 250, 0, true),
  (4, 'lecture'::public.slot_kind, 4, NULL, 12, 'مدرج ٢ د', 1, 6, 250, 0, true),
  (1, 'lecture'::public.slot_kind, 4, NULL, 14, 'مدرج ٣ د', 4, 1, 250, 0, true),
  (1, 'lecture'::public.slot_kind, 4, NULL, 14, 'مدرج ٣ د', 4, 2, 250, 0, true),
  (2, 'lecture'::public.slot_kind, 4, NULL, 19, 'مدرج ٧ هـ', 4, 3, 250, 0, true),
  (2, 'lecture'::public.slot_kind, 4, NULL, 19, 'مدرج ٧ هـ', 4, 4, 250, 0, true),
  (5, 'lecture'::public.slot_kind, 4, NULL, 31, 'مدرج ٣ هـ', 5, 3, 250, 0, true),
  (5, 'lecture'::public.slot_kind, 4, NULL, 31, 'مدرج ٣ هـ', 5, 4, 250, 0, true),
  (2, 'section'::public.slot_kind, 4, 37, 15, 'مدرج ٥ و', 1, 1, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 37, 15, 'مدرج ٥ و', 1, 2, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 37, 34, 'مدرج ٧ و', 4, 7, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 37, 34, 'مدرج ٧ و', 4, 8, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 37, 26, 'قاعة ٠٠٧ د', 5, 1, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 37, 26, 'قاعة ٠٠٧ د', 5, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 37, 29, 'مدرج ٣ و', 5, 5, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 37, 29, 'مدرج ٣ و', 5, 6, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 38, 15, 'مدرج ٥ و', 1, 1, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 38, 15, 'مدرج ٥ و', 1, 2, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 38, 34, 'مدرج ٧ و', 4, 7, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 38, 34, 'مدرج ٧ و', 4, 8, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 38, 26, 'قاعة ٠٠٧ د', 5, 1, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 38, 26, 'قاعة ٠٠٧ د', 5, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 38, 29, 'مدرج ٣ و', 5, 7, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 38, 29, 'مدرج ٣ و', 5, 8, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 39, 15, 'مدرج ٥ و', 1, 1, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 39, 15, 'مدرج ٥ و', 1, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 39, 24, 'مدرج ٩ و', 1, 7, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 39, 24, 'مدرج ٩ و', 1, 8, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 39, 34, 'مدرج ٧ و', 4, 7, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 39, 34, 'مدرج ٧ و', 4, 8, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 39, 10, 'مدرج ٤ د', 5, 1, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 39, 10, 'مدرج ٤ د', 5, 2, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 40, 25, 'قاعة ٢١١ هـ', 1, 1, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 40, 25, 'قاعة ٢١١ هـ', 1, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 40, 24, 'مدرج ٩ و', 1, 7, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 40, 24, 'مدرج ٩ و', 1, 8, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 40, 34, 'مدرج ٧ و', 4, 7, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 40, 34, 'مدرج ٧ و', 4, 8, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 40, 10, 'مدرج ٤ د', 5, 1, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 40, 10, 'مدرج ٤ د', 5, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 41, 24, 'مدرج ١٢ و', 1, 1, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 41, 24, 'مدرج ١٢ و', 1, 2, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 41, 34, 'مدرج ٧ و', 4, 5, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 41, 34, 'مدرج ٧ و', 4, 6, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 41, 10, 'مدرج ٤ د', 5, 1, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 41, 10, 'مدرج ٤ د', 5, 2, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 41, 33, 'قاعة ٠١١ هـ', 5, 5, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 41, 33, 'قاعة ٠١١ هـ', 5, 6, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 42, 24, 'مدرج ١٢ و', 1, 1, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 42, 24, 'مدرج ١٢ و', 1, 2, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 42, 34, 'مدرج ٧ و', 4, 5, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 42, 34, 'مدرج ٧ و', 4, 6, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 42, 33, 'قاعة ٠١١ هـ', 4, 7, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 42, 33, 'قاعة ٠١١ هـ', 4, 8, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 42, 10, 'مدرج ٤ د', 5, 1, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 42, 10, 'مدرج ٤ د', 5, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 43, 24, 'مدرج ١٢ و', 1, 1, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 43, 24, 'مدرج ١٢ و', 1, 2, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 43, 34, 'مدرج ٧ و', 4, 5, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 43, 34, 'مدرج ٧ و', 4, 6, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 43, 10, 'مدرج ٤ د', 5, 1, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 43, 10, 'مدرج ٤ د', 5, 2, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 43, 33, 'قاعة ٠١١ هـ', 5, 7, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 43, 33, 'قاعة ٠١١ هـ', 5, 8, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 44, 24, 'مدرج ١٢ و', 1, 1, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 44, 24, 'مدرج ١٢ و', 1, 2, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 44, 33, 'قاعة ٣١٠ هـ', 4, 5, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 44, 33, 'قاعة ٣١٠ هـ', 4, 6, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 44, 34, 'مدرج ٧ و', 4, 7, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 44, 34, 'مدرج ٧ و', 4, 8, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 44, 10, 'مدرج ٤ د', 5, 1, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 44, 10, 'مدرج ٤ د', 5, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 45, 24, 'مدرج ١٢ و', 1, 1, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 45, 24, 'مدرج ١٢ و', 1, 2, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 45, 33, 'قاعة ٣١٠ هـ', 4, 5, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 45, 33, 'قاعة ٣١٠ هـ', 4, 6, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 45, 34, 'مدرج ٧ و', 4, 7, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 45, 34, 'مدرج ٧ و', 4, 8, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 45, 10, 'مدرج ٤ د', 5, 1, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 45, 10, 'مدرج ٤ د', 5, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 46, 24, 'مدرج ١٢ و', 1, 1, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 46, 24, 'مدرج ١٢ و', 1, 2, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 46, 34, 'مدرج ٧ و', 4, 5, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 46, 34, 'مدرج ٧ و', 4, 6, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 46, 32, 'مدرج ٧ و', 4, 7, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 46, 32, 'مدرج ٧ و', 4, 8, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 46, 10, 'مدرج ٤ د', 5, 1, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 46, 10, 'مدرج ٤ د', 5, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 47, 24, 'مدرج ١٢ و', 1, 1, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 47, 24, 'مدرج ١٢ و', 1, 2, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 47, 34, 'مدرج ٧ و', 4, 5, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 47, 34, 'مدرج ٧ و', 4, 6, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 47, 32, 'مدرج ٧ و', 4, 7, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 47, 32, 'مدرج ٧ و', 4, 8, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 47, 10, 'مدرج ٤ د', 5, 7, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 47, 10, 'مدرج ٤ د', 5, 8, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 48, 24, 'مدرج ١٢ و', 1, 1, 100, 0, true),
  (3, 'section'::public.slot_kind, 4, 48, 24, 'مدرج ١٢ و', 1, 2, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 48, 34, 'مدرج ٧ و', 4, 5, 100, 0, true),
  (4, 'section'::public.slot_kind, 4, 48, 34, 'مدرج ٧ و', 4, 6, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 48, 32, 'مدرج ٧ و', 5, 5, 100, 0, true),
  (2, 'section'::public.slot_kind, 4, 48, 32, 'مدرج ٧ و', 5, 6, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 48, 10, 'مدرج ٤ د', 5, 7, 100, 0, true),
  (1, 'section'::public.slot_kind, 4, 48, 10, 'مدرج ٤ د', 5, 8, 100, 0, true),
  (4, 'lecture'::public.slot_kind, 6, NULL, 12, 'مدرج ٢ د', 1, 1, 250, 0, true),
  (4, 'lecture'::public.slot_kind, 6, NULL, 12, 'مدرج ٢ د', 1, 2, 250, 0, true),
  (3, 'lecture'::public.slot_kind, 6, NULL, 21, 'مدرج ٧ هـ', 2, 3, 250, 0, true),
  (3, 'lecture'::public.slot_kind, 6, NULL, 21, 'مدرج ٧ هـ', 2, 4, 250, 0, true),
  (1, 'lecture'::public.slot_kind, 6, NULL, 14, 'مدرج ٣ د', 4, 5, 250, 0, true),
  (1, 'lecture'::public.slot_kind, 6, NULL, 14, 'مدرج ٣ د', 4, 6, 250, 0, true),
  (2, 'lecture'::public.slot_kind, 6, NULL, 19, 'مدرج ٧ هـ', 4, 7, 250, 0, true),
  (2, 'lecture'::public.slot_kind, 6, NULL, 19, 'مدرج ٧ هـ', 4, 8, 250, 0, true),
  (5, 'lecture'::public.slot_kind, 6, NULL, 22, 'مدرج ٣ هـ', 5, 7, 250, 0, true),
  (5, 'lecture'::public.slot_kind, 6, NULL, 22, 'مدرج ٣ هـ', 5, 8, 250, 0, true),
  (1, 'section'::public.slot_kind, 6, 61, 10, 'مدرج ١١ و', 1, 5, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 61, 10, 'مدرج ١١ و', 1, 6, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 61, 25, 'قاعة ٤٠٤ د', 2, 7, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 61, 25, 'قاعة ٤٠٤ د', 2, 8, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 61, 34, 'مدرج ٤ و', 4, 1, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 61, 34, 'مدرج ٤ و', 4, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 61, 24, 'مدرج ٢ د', 5, 5, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 61, 24, 'مدرج ٢ د', 5, 6, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 62, 10, 'مدرج ١١ و', 1, 5, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 62, 10, 'مدرج ١١ و', 1, 6, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 62, 25, 'قاعة ٤٠٤ د', 2, 7, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 62, 25, 'قاعة ٤٠٤ د', 2, 8, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 62, 34, 'مدرج ٤ و', 4, 1, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 62, 34, 'مدرج ٤ و', 4, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 62, 24, 'مدرج ٢ د', 5, 5, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 62, 24, 'مدرج ٢ د', 5, 6, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 63, 10, 'مدرج ١١ و', 1, 5, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 63, 10, 'مدرج ١١ و', 1, 6, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 63, 34, 'مدرج ٤ و', 4, 1, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 63, 34, 'مدرج ٤ و', 4, 2, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 63, 15, 'مدرج ٢ هـ', 5, 1, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 63, 15, 'مدرج ٢ هـ', 5, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 63, 24, 'مدرج ٢ د', 5, 5, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 63, 24, 'مدرج ٢ د', 5, 6, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 64, 10, 'مدرج ١١ و', 1, 5, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 64, 10, 'مدرج ١١ و', 1, 6, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 64, 34, 'مدرج ٤ و', 4, 1, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 64, 34, 'مدرج ٤ و', 4, 2, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 64, 15, 'مدرج ٢ هـ', 5, 1, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 64, 15, 'مدرج ٢ هـ', 5, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 64, 24, 'مدرج ٢ د', 5, 5, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 64, 24, 'مدرج ٢ د', 5, 6, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 65, 10, 'مدرج ١١ و', 1, 5, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 65, 10, 'مدرج ١١ و', 1, 6, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 65, 34, 'مدرج ٤ و', 4, 1, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 65, 34, 'مدرج ٤ و', 4, 2, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 65, 15, 'مدرج ٢ هـ', 5, 1, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 65, 15, 'مدرج ٢ هـ', 5, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 65, 24, 'مدرج ٢ د', 5, 5, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 65, 24, 'مدرج ٢ د', 5, 6, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 66, 10, 'مدرج ١٢ و', 2, 5, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 66, 10, 'مدرج ١٢ و', 2, 6, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 66, 34, 'مدرج ٤ و', 4, 1, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 66, 34, 'مدرج ٤ و', 4, 2, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 66, 15, 'مدرج ٢ هـ', 5, 3, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 66, 15, 'مدرج ٢ هـ', 5, 4, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 66, 24, 'مدرج ٢ د', 5, 5, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 66, 24, 'مدرج ٢ د', 5, 6, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 67, 10, 'مدرج ١٢ و', 2, 5, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 67, 10, 'مدرج ١٢ و', 2, 6, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 67, 34, 'مدرج ٤ و', 4, 1, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 67, 34, 'مدرج ٤ و', 4, 2, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 67, 15, 'مدرج ٢ هـ', 5, 3, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 67, 15, 'مدرج ٢ هـ', 5, 4, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 67, 24, 'مدرج ٢ د', 5, 5, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 67, 24, 'مدرج ٢ د', 5, 6, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 68, 24, 'مدرج ٩ و', 1, 7, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 68, 24, 'مدرج ٩ و', 1, 8, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 68, 10, 'مدرج ١٢ و', 2, 5, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 68, 10, 'مدرج ١٢ و', 2, 6, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 68, 34, 'مدرج ٤ و', 4, 1, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 68, 34, 'مدرج ٤ و', 4, 2, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 68, 15, 'مدرج ٢ هـ', 5, 3, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 68, 15, 'مدرج ٢ هـ', 5, 4, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 69, 24, 'مدرج ٩ و', 1, 7, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 69, 24, 'مدرج ٩ و', 1, 8, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 69, 15, 'مدرج ٥ هـ', 2, 5, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 69, 15, 'مدرج ٥ هـ', 2, 6, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 69, 10, 'مدرج ١٢ و', 2, 7, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 69, 10, 'مدرج ١٢ و', 2, 8, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 69, 34, 'مدرج ٤ و', 4, 1, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 69, 34, 'مدرج ٤ و', 4, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 70, 24, 'مدرج ٩ و', 1, 7, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 70, 24, 'مدرج ٩ و', 1, 8, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 70, 15, 'مدرج ٥ هـ', 2, 5, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 70, 15, 'مدرج ٥ هـ', 2, 6, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 70, 10, 'مدرج ١٢ و', 2, 7, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 70, 10, 'مدرج ١٢ و', 2, 8, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 70, 34, 'مدرج ٤ و', 4, 1, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 70, 34, 'مدرج ٤ و', 4, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 71, 24, 'مدرج ٩ و', 1, 7, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 71, 24, 'مدرج ٩ و', 1, 8, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 71, 15, 'مدرج ٥ هـ', 2, 5, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 71, 15, 'مدرج ٥ هـ', 2, 6, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 71, 10, 'مدرج ١٢ و', 2, 7, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 71, 10, 'مدرج ١٢ و', 2, 8, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 71, 34, 'مدرج ٤ و', 4, 1, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 71, 34, 'مدرج ٤ و', 4, 2, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 72, 24, 'مدرج ٩ و', 1, 7, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 72, 24, 'مدرج ٩ و', 1, 8, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 72, 10, 'مدرج ١٢ و', 2, 7, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 72, 10, 'مدرج ١٢ و', 2, 8, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 72, 34, 'مدرج ٤ و', 4, 1, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 72, 34, 'مدرج ٤ و', 4, 2, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 72, 25, 'قاعة ٢١١ هـ', 5, 5, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 72, 25, 'قاعة ٢١١ هـ', 5, 6, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 73, 24, 'مدرج ٩ و', 1, 7, 100, 0, true),
  (3, 'section'::public.slot_kind, 6, 73, 24, 'مدرج ٩ و', 1, 8, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 73, 10, 'مدرج ١٢ و', 2, 7, 100, 0, true),
  (1, 'section'::public.slot_kind, 6, 73, 10, 'مدرج ١٢ و', 2, 8, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 73, 34, 'مدرج ٤ و', 4, 1, 100, 0, true),
  (4, 'section'::public.slot_kind, 6, 73, 34, 'مدرج ٤ و', 4, 2, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 73, 25, 'قاعة ٢١١ هـ', 5, 5, 100, 0, true),
  (2, 'section'::public.slot_kind, 6, 73, 25, 'قاعة ٢١١ هـ', 5, 6, 100, 0, true);

  -- Verify no internal section conflicts or group lecture/section overlaps exist in Group د & و
  IF EXISTS (
    SELECT 1 FROM public.slots s1
    WHERE s1.group_id IN (4, 6) AND s1.kind = 'section'
    GROUP BY s1.section_id, s1.day, s1.period
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Conflict detected: duplicate (section_id, day, period) in Group د / و.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.slots lec
    JOIN public.slots sec ON sec.group_id = lec.group_id AND sec.day = lec.day AND sec.period = lec.period
    WHERE lec.group_id IN (4, 6) AND lec.kind = 'lecture' AND sec.kind = 'section'
  ) THEN
    RAISE EXCEPTION 'Conflict detected: lecture overlaps section within Group د / و.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.slots s1
    WHERE s1.group_id IN (4, 6) AND s1.kind = 'lecture'
    GROUP BY s1.group_id, s1.day, s1.period
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Conflict detected: overlapping lectures within Group د / و.';
  END IF;

  INSERT INTO public.admin_audit_logs (action, entity_type, entity_id, summary, before_data, after_data, actor_label)
  VALUES (
    'OFFICIAL_SCHEDULE_SYNC',
    'slots',
    'groups:4,6',
    'اعتماد الجداول الرسمية للمجموعة د (سكشن 37-48) والمجموعة و (سكشن 61-73)',
    jsonb_build_object('group_d_slots', v_before_d, 'group_w_slots', v_before_w),
    jsonb_build_object('group_d_slots', 106, 'group_w_slots', 114),
    'system-migration'
  );
END
$$;
