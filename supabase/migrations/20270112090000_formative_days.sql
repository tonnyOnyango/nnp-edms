-- Formative assessments, Stage E1: PDF papers, day slots, the HOD's day plan.
--
-- * New and replaced papers are PDFs (they print from the browser). Word
--   papers already uploaded stay as they are.
-- * The day's slots (Morning, Mid-morning, Afternoon by default) are set by
--   the Assessment Officer or the system admin.
-- * Each paper may have a day and a slot. The HOD picks them from the list of
--   the department's papers for a round (the unit codes come from the
--   papers, checked at validation, so nothing is typed); the Assessment
--   Officer may also set them. The app makes the department timetable (PDF)
--   from this plan; uploading one stays possible.
-- * Trainers see "your paper is today / tomorrow" on the home page (and in
--   the morning email).

BEGIN;

-- ---------------------------------------------------------------- PDF papers
CREATE OR REPLACE FUNCTION public.assessment_tool_files_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cat text;
BEGIN
  IF split_part(NEW.storage_path, '/', 1) <> NEW.tool_id::text THEN
    RAISE EXCEPTION 'The paper must be stored in its tool''s folder.' USING ERRCODE = '23514';
  END IF;
  -- A new or replaced file is a PDF; Word files uploaded before stay.
  IF (TG_OP = 'INSERT' OR NEW.storage_path IS DISTINCT FROM OLD.storage_path) AND lower(NEW.file_name) !~ '\.pdf$' THEN
    RAISE EXCEPTION 'Attach the paper as a PDF. In Word: File, Save As, then choose PDF.' USING ERRCODE = '23514';
  END IF;
  IF lower(NEW.file_name) !~ '\.(pdf|docx)$' THEN
    RAISE EXCEPTION 'Attach the paper as a PDF.' USING ERRCODE = '23514';
  END IF;
  SELECT category INTO cat FROM public.assessment_tools WHERE id = NEW.tool_id;
  IF NEW.kind = 'ASSESSOR_GUIDE' AND cat <> 'WRITTEN' THEN
    RAISE EXCEPTION 'An assessor''s guide goes with written assessments only.' USING ERRCODE = '23514';
  ELSIF NEW.kind = 'CHECKLIST' AND cat = 'WRITTEN' THEN
    RAISE EXCEPTION 'Written assessments take an assessor''s guide, not a checklist.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.tool_id := OLD.tool_id; NEW.kind := OLD.kind; NEW.created_at := OLD.created_at;
    IF NEW.storage_path IS DISTINCT FROM OLD.storage_path THEN NEW.version := OLD.version + 1; END IF;
  ELSE
    NEW.version := 1;
  END IF;
  NEW.uploaded_by := coalesce(auth.uid(), NEW.uploaded_by);
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------- the day's slots
ALTER TABLE public.assessment_settings ADD COLUMN IF NOT EXISTS slots jsonb NOT NULL DEFAULT
  '[{"name":"Morning","starts":"08:00"},{"name":"Mid-morning","starts":"11:00"},{"name":"Afternoon","starts":"14:00"}]'::jsonb;

-- "Morning (8:00)", or "Slot 4" when a slot was removed later.
CREATE OR REPLACE FUNCTION public.formative_slot_name(_n integer, _with_time boolean DEFAULT true)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN _n IS NULL THEN NULL ELSE coalesce(
    (SELECT s->>'name' || CASE WHEN _with_time AND coalesce(s->>'starts', '') <> ''
                               THEN ' (' || regexp_replace(s->>'starts', '^0(\d)', '\1') || ')' ELSE '' END
       FROM public.assessment_settings a, LATERAL (SELECT a.slots->(_n - 1) AS s) x
      WHERE a.id = 1 AND x.s IS NOT NULL),
    'Slot ' || _n) END;
$$;
GRANT EXECUTE ON FUNCTION public.formative_slot_name(integer, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_assessment_slots(p_slots jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s jsonb;
  clean jsonb := '[]';
BEGIN
  IF NOT public.is_assessment_officer() OR public.demo_caller() THEN
    RAISE EXCEPTION 'Only the % or the system admin sets the day''s slots.', public.assessment_word('AO', 'office') USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_slots) <> 'array' OR jsonb_array_length(p_slots) NOT BETWEEN 1 AND 6 THEN
    RAISE EXCEPTION 'Give between 1 and 6 slots.' USING ERRCODE = '23514';
  END IF;
  FOR s IN SELECT * FROM jsonb_array_elements(p_slots) LOOP
    IF coalesce(trim(s->>'name'), '') = '' THEN
      RAISE EXCEPTION 'Give each slot a name.' USING ERRCODE = '23514';
    END IF;
    IF coalesce(s->>'starts', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
      RAISE EXCEPTION 'Give % a start time.', trim(s->>'name') USING ERRCODE = '23514';
    END IF;
    clean := clean || jsonb_build_object('name', left(trim(s->>'name'), 30), 'starts', s->>'starts');
  END LOOP;
  UPDATE public.assessment_settings SET slots = clean WHERE id = 1;
  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('ASSESSMENT_SLOTS_SET', auth.uid(), jsonb_build_object('slots', clean));
  RETURN clean;
END;
$$;
REVOKE ALL ON FUNCTION public.set_assessment_slots(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_assessment_slots(jsonb) TO authenticated;

-- ---------------------------------------------------------------- each paper's day and slot
ALTER TABLE public.assessment_tools
  ADD COLUMN IF NOT EXISTS administer_slot smallint CHECK (administer_slot BETWEEN 1 AND 6),
  ADD COLUMN IF NOT EXISTS planned_at timestamptz;

-- The slot (like the date) is set only through plan_paper_days().
CREATE OR REPLACE FUNCTION public.assessment_tools_slot_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF coalesce(current_setting('nnp.print_room', true), '') <> 'on' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.administer_slot := NULL; NEW.planned_at := NULL;
    ELSE
      NEW.administer_slot := OLD.administer_slot; NEW.planned_at := OLD.planned_at;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_zz_slot ON public.assessment_tools;
CREATE TRIGGER guard_zz_slot BEFORE INSERT OR UPDATE ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_slot_guard();

-- Generated timetables are marked, so a later change to the plan shows.
ALTER TABLE public.assessment_timetables ADD COLUMN IF NOT EXISTS generated boolean NOT NULL DEFAULT false;

-- The department's papers for one round, to give each a day and a slot.
CREATE OR REPLACE FUNCTION public.department_round_plan(p_department text, p_year integer, p_term text, p_round integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d boolean := public.demo_caller();
  per public.assessment_periods%ROWTYPE;
  rnd public.assessment_rounds%ROWTYPE;
  tt public.assessment_timetables%ROWTYPE;
BEGIN
  IF NOT (public.hod_manages(auth.uid(), p_department) OR public.is_assessment_officer()) THEN
    RAISE EXCEPTION 'Only the HOD of %, the % or the system admin plans its days.', p_department,
      public.assessment_word('AO', 'office') USING ERRCODE = '42501';
  END IF;
  SELECT * INTO per FROM public.assessment_periods
   WHERE demo = d AND kind = 'FORMATIVE' AND session_year = p_year AND session_term = p_term;
  SELECT * INTO rnd FROM public.assessment_rounds WHERE period_id = per.id AND round_no = p_round;
  IF rnd.id IS NULL THEN
    RAISE EXCEPTION '% is not on the formative schedule.', public.formative_round_title(p_round) USING ERRCODE = '23514';
  END IF;
  SELECT * INTO tt FROM public.assessment_timetables
   WHERE demo = d AND department = p_department AND session_year = p_year AND session_term = p_term AND round_no = p_round;
  RETURN jsonb_build_object(
    'department', p_department,
    'round', jsonb_build_object('round_no', rnd.round_no, 'title', public.formative_round_title(rnd.round_no),
                                'starts_on', rnd.starts_on, 'ends_on', rnd.ends_on),
    'slots', (SELECT slots FROM public.assessment_settings WHERE id = 1),
    'is_officer', public.is_assessment_officer(),
    'timetable', CASE WHEN tt.id IS NULL THEN NULL ELSE jsonb_build_object(
        'storage_path', tt.storage_path, 'file_name', tt.file_name, 'uploaded_at', tt.uploaded_at,
        'uploaded_by', tt.uploaded_by_name, 'generated', tt.generated) END,
    'papers', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', t.id, 'label', t.code || t.number, 'category', t.category, 'end_of_session', t.end_of_session,
        'unit_code', t.unit_code, 'unit_name', t.unit_name, 'class_code', t.class_code, 'section', t.section,
        'candidates', t.candidates, 'trainer_id', t.trainer_id,
        'trainer', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id),
        'status', t.status, 'print_status', t.print_status,
        'administer_on', t.administer_on, 'administer_slot', t.administer_slot, 'planned_at', t.planned_at)
        ORDER BY t.section NULLS LAST, t.class_code, t.unit_code, t.code)
      FROM public.assessment_tools t
     WHERE t.demo = d AND t.department = p_department AND t.session_year = p_year AND t.session_term = p_term
       AND public.paper_round(t) = p_round), '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.department_round_plan(text, integer, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.department_round_plan(text, integer, text, integer) TO authenticated;

-- Days and slots for many papers at once: [{id, date, slot}] (null clears).
-- HODs pick from the round's days; the Assessment Officer may pick any day.
-- Once the round's timetable is out, the trainer is told of a change.
CREATE OR REPLACE FUNCTION public.plan_paper_days(p_items jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d boolean := public.demo_caller();
  officer boolean := public.is_assessment_officer();
  today date := (now() AT TIME ZONE 'Africa/Nairobi')::date;
  nslots integer := (SELECT jsonb_array_length(slots) FROM public.assessment_settings WHERE id = 1);
  it jsonb;
  t public.assessment_tools%ROWTYPE;
  rnd public.assessment_rounds%ROWTYPE;
  v_date date;
  v_slot smallint;
  n integer := 0;
  told boolean;
BEGIN
  IF jsonb_typeof(p_items) <> 'array' THEN RAISE EXCEPTION 'Nothing to save.' USING ERRCODE = '22023'; END IF;
  PERFORM set_config('nnp.print_room', 'on', true);
  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO t FROM public.assessment_tools WHERE id = (it->>'id')::uuid FOR UPDATE;
    IF NOT FOUND OR t.demo IS DISTINCT FROM d THEN
      RAISE EXCEPTION 'A paper in the list was not found.' USING ERRCODE = '23514';
    END IF;
    IF NOT (officer OR public.hod_manages(auth.uid(), t.department)) THEN
      RAISE EXCEPTION 'Only the HOD of %, the % or the system admin plans its days.', t.department,
        public.assessment_word('AO', 'office') USING ERRCODE = '42501';
    END IF;
    IF t.print_status = 'ISSUED' THEN
      RAISE EXCEPTION '% · % is already issued; its day can''t change.', t.code || t.number, t.unit_code USING ERRCODE = '23514';
    END IF;
    v_date := NULLIF(it->>'date', '')::date;
    v_slot := NULLIF(it->>'slot', '')::smallint;
    IF v_date IS NULL THEN v_slot := NULL; END IF;
    IF v_slot IS NOT NULL AND (v_slot < 1 OR v_slot > nslots) THEN
      RAISE EXCEPTION 'Choose one of the day''s slots.' USING ERRCODE = '23514';
    END IF;
    IF t.administer_on IS NOT DISTINCT FROM v_date AND t.administer_slot IS NOT DISTINCT FROM v_slot THEN CONTINUE; END IF;
    IF v_date IS NOT NULL AND v_date < today AND v_date IS DISTINCT FROM t.administer_on THEN
      RAISE EXCEPTION 'That day has passed (% · %).', t.unit_code, t.code || t.number USING ERRCODE = '23514';
    END IF;
    SELECT r.* INTO rnd FROM public.assessment_rounds r JOIN public.assessment_periods p ON p.id = r.period_id
     WHERE p.demo = d AND p.kind = 'FORMATIVE' AND p.session_year = t.session_year AND p.session_term = t.session_term
       AND r.round_no = public.paper_round(t);
    IF v_date IS NOT NULL AND NOT officer AND rnd.id IS NOT NULL AND v_date NOT BETWEEN rnd.starts_on AND rnd.ends_on THEN
      RAISE EXCEPTION 'Pick a day within % (% to %).', public.formative_round_title(rnd.round_no),
        to_char(rnd.starts_on, 'FMDD FMMon'), to_char(rnd.ends_on, 'FMDD FMMon') USING ERRCODE = '23514';
    END IF;
    UPDATE public.assessment_tools SET administer_on = v_date, administer_slot = v_slot, planned_at = now() WHERE id = t.id;
    INSERT INTO public.assessment_print_log (tool_id, demo, action, detail, actor, actor_name)
    VALUES (t.id, t.demo, 'DATE_SET', jsonb_build_object('date', v_date, 'slot', public.formative_slot_name(v_slot), 'was', t.administer_on),
            auth.uid(), (SELECT full_name FROM public.profiles WHERE user_id = auth.uid()));
    told := EXISTS (SELECT 1 FROM public.assessment_timetables x WHERE x.demo = d AND x.department = t.department
                      AND x.session_year = t.session_year AND x.session_term = t.session_term AND x.round_no = public.paper_round(t));
    IF v_date IS NOT NULL AND told AND t.trainer_id <> auth.uid() THEN
      PERFORM public.notify_assessment(t.trainer_id,
        format('%s%s: %s', t.code, t.number, to_char(v_date, 'FMDay FMDD FMMonth') || coalesce(' · ' || public.formative_slot_name(v_slot), '')),
        format('%s · class %s %s. Collect the sealed paper from the %s on the day.', t.unit_code, t.class_code,
               CASE WHEN t.administer_on IS NULL THEN 'now has its day' ELSE 'moved' END, public.assessment_word('AO', 'office')),
        '/assessments/mine');
    END IF;
    n := n + 1;
  END LOOP;
  PERFORM set_config('nnp.print_room', '', true);
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.plan_paper_days(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.plan_paper_days(jsonb) TO authenticated;

-- The timetable the app made from the plan: saved like an upload, then marked.
CREATE OR REPLACE FUNCTION public.set_generated_timetable(p_department text, p_year integer, p_term text, p_round integer,
                                                          p_path text, p_file_name text)
RETURNS public.assessment_timetables LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r public.assessment_timetables%ROWTYPE;
BEGIN
  r := public.set_assessment_timetable(p_department, p_year, p_term, p_round, p_path, p_file_name);
  UPDATE public.assessment_timetables SET generated = true WHERE id = r.id RETURNING * INTO r;
  RETURN r;
END;
$$;
REVOKE ALL ON FUNCTION public.set_generated_timetable(text, integer, text, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_generated_timetable(text, integer, text, integer, text, text) TO authenticated;

-- An uploaded file is not generated.
CREATE OR REPLACE FUNCTION public.assessment_timetables_generated_reset()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.storage_path IS DISTINCT FROM OLD.storage_path THEN NEW.generated := false; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS generated_reset ON public.assessment_timetables;
CREATE TRIGGER generated_reset BEFORE UPDATE ON public.assessment_timetables
  FOR EACH ROW EXECUTE FUNCTION public.assessment_timetables_generated_reset();

-- ---------------------------------------------------------------- the print room and labels see the slot
CREATE OR REPLACE FUNCTION public.print_room_json(_t assessment_tools)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'id', _t.id, 'label', _t.code || _t.number, 'correction_round', _t.correction_round, 'category', _t.category, 'end_of_session', _t.end_of_session, 'round', public.paper_round(_t),
    'unit_code', _t.unit_code, 'unit_name', _t.unit_name, 'class_code', _t.class_code, 'level', _t.level, 'section', _t.section,
    'department', _t.department, 'session_year', _t.session_year, 'session_term', _t.session_term,
    'candidates', _t.candidates, 'special_printing', _t.special_printing, 'printing_notes', _t.printing_notes,
    'covers', _t.covers, 'trainer_id', _t.trainer_id,
    'trainer', (SELECT full_name FROM public.profiles WHERE user_id = _t.trainer_id),
    'administer_on', _t.administer_on, 'administer_slot', _t.administer_slot, 'slot', public.formative_slot_name(_t.administer_slot),
    'approved_at', _t.endorsed_at, 'last_review_id', _t.last_review_id,
    'print_status', _t.print_status, 'issue_code', _t.issue_code, 'print_count', _t.print_count,
    'stored_at', _t.stored_at, 'stored_by_name', _t.stored_by_name, 'store_location', _t.store_location,
    'issued_at', _t.issued_at, 'issued_by_name', _t.issued_by_name, 'issued_to', _t.issued_to,
    'issued_to_name', _t.issued_to_name, 'stand_in_reason', _t.stand_in_reason, 'received_at', _t.received_at,
    'files', (SELECT jsonb_agg(jsonb_build_object('kind', f.kind, 'storage_path', f.storage_path,
                        'file_name', f.file_name, 'pages', f.pages, 'copies', f.copies) ORDER BY f.kind)
                FROM public.assessment_tool_files f WHERE f.tool_id = _t.id));
$function$;

CREATE OR REPLACE FUNCTION public.print_room_papers(p_tool_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_assessment_officer() THEN
    RAISE EXCEPTION 'Only the Assessment Officer handles printing.' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(public.print_room_json(t)
                                    ORDER BY t.department, t.administer_on NULLS LAST, t.administer_slot NULLS LAST,
                                             t.section NULLS LAST, t.unit_code, t.class_code, t.code, t.number)
                     FROM public.assessment_tools t
                    WHERE t.id = ANY (p_tool_ids) AND t.demo = public.demo_caller() AND t.status = 'ENDORSED'), '[]'::jsonb);
END;
$$;

-- ---------------------------------------------------------------- home page: today and tomorrow
-- The round items stay as they were; the trainer's papers of today and
-- tomorrow are added after them.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'formative_round_items_base' AND pronamespace = 'public'::regnamespace) THEN
    ALTER FUNCTION public.formative_round_items(uuid, text, boolean) RENAME TO formative_round_items_base;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.formative_round_items_base(uuid, text, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.formative_round_items(p_user uuid, p_role text, p_demo boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  items jsonb := public.formative_round_items_base(p_user, p_role, p_demo);
  today date := (now() AT TIME ZONE 'Africa/Nairobi')::date;
  item jsonb;
BEGIN
  IF p_role = 'TRAINER' THEN
    SELECT coalesce(jsonb_agg(x), '[]') INTO item FROM (
      SELECT jsonb_build_object('key', 'soon', 'tone', 'action',
               'title', CASE WHEN bool_or(t.administer_on = today)
                             THEN CASE WHEN count(*) = 1 THEN 'You have a paper today' ELSE 'Your papers today and tomorrow' END
                             ELSE CASE WHEN count(*) = 1 THEN 'Your paper is tomorrow' ELSE count(*) || ' papers tomorrow' END END,
               'detail', 'Collect each sealed paper from the ' || public.assessment_word('AO', 'office')
                         || ' on its day, and open it in front of the candidates.',
               'to', '/assessments/mine', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                  'sub', concat_ws(' · ', CASE WHEN t.administer_on = today THEN 'Today' ELSE 'Tomorrow' END,
                                   public.formative_slot_name(t.administer_slot),
                                   CASE WHEN t.status <> 'ENDORSED' THEN 'not yet approved: tell your HOD'
                                        WHEN t.print_status IS NULL THEN 'not yet printed' END))
                  ORDER BY t.administer_on, t.administer_slot NULLS LAST)) x
        FROM public.assessment_tools t
       WHERE t.trainer_id = p_user AND t.demo = p_demo AND t.administer_on IN (today, today + 1)
         AND t.status <> 'DRAFT' AND t.print_status IS DISTINCT FROM 'ISSUED'
      HAVING count(*) > 0) s;
    items := items || item;
  END IF;
  RETURN items;
END;
$$;
REVOKE ALL ON FUNCTION public.formative_round_items(uuid, text, boolean) FROM PUBLIC, anon, authenticated;

COMMIT;
