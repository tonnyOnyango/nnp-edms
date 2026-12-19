-- Stage D: formative rounds.
--
-- The Assessment Officer sets the training session's formative schedule:
-- rounds (Formative 1, 2, 3 …, at least 3, plus the End of Training Session
-- round) with their dates, the date papers are due, and the approved schedule
-- memo (PDF). Publishing it tells every member of staff.
-- A paper's round is its number (FT1, FO1, FP1 = Formative 1); End of Training
-- Session papers are round 0, shown last. They are formative papers like any other.
-- Department timetables are one file per department per round, uploaded by the
-- HOD, the Assessment Officer or the system admin. They never hold up approval.
-- Before each round trainers are reminded (notification and email) to download
-- their department's timetable; HODs without one are reminded to upload it.

BEGIN;

-- ---------------------------------------------------------------- rounds
CREATE OR REPLACE FUNCTION public.formative_round_title(_n integer)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN _n = 0 THEN 'End of Training Session' ELSE 'Formative ' || _n END;
$$;
CREATE OR REPLACE FUNCTION public.formative_round_order(_n integer)
RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN _n = 0 THEN 1000 ELSE _n END;
$$;
CREATE OR REPLACE FUNCTION public.paper_round(_t public.assessment_tools)
RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN _t.end_of_session THEN 0 ELSE _t.number END;
$$;

ALTER TABLE public.assessment_periods
  ADD COLUMN IF NOT EXISTS papers_due_on date,
  ADD COLUMN IF NOT EXISTS reminder_days integer NOT NULL DEFAULT 7 CHECK (reminder_days BETWEEN 1 AND 30),
  ADD COLUMN IF NOT EXISTS schedule_path text,
  ADD COLUMN IF NOT EXISTS schedule_file_name text,
  ADD COLUMN IF NOT EXISTS schedule_uploaded_at timestamptz,
  ADD COLUMN IF NOT EXISTS schedule_uploaded_by_name text,
  ADD COLUMN IF NOT EXISTS schedule_published_at timestamptz,
  ADD COLUMN IF NOT EXISTS schedule_published_by_name text;

CREATE TABLE IF NOT EXISTS public.assessment_rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id uuid NOT NULL REFERENCES public.assessment_periods(id) ON DELETE CASCADE,
  demo boolean NOT NULL DEFAULT false,
  round_no integer NOT NULL CHECK (round_no BETWEEN 0 AND 20),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  reminded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assessment_rounds_dates CHECK (ends_on >= starts_on),
  CONSTRAINT assessment_rounds_one UNIQUE (period_id, round_no)
);
ALTER TABLE public.assessment_rounds ENABLE ROW LEVEL SECURITY;

-- Demo side from the period; reminded_at is kept, except new dates (remind again) and the reminder job.
CREATE OR REPLACE FUNCTION public.assessment_rounds_fill()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT demo INTO NEW.demo FROM public.assessment_periods WHERE id = NEW.period_id;
  NEW.updated_at := now();
  IF TG_OP = 'INSERT' THEN
    NEW.reminded_at := NULL;
  ELSIF NEW.starts_on IS DISTINCT FROM OLD.starts_on OR NEW.ends_on IS DISTINCT FROM OLD.ends_on THEN
    NEW.reminded_at := NULL;          -- new dates: remind again
  ELSIF current_user NOT IN ('postgres', 'supabase_admin') AND auth.role() IS DISTINCT FROM 'service_role' THEN
    NEW.reminded_at := OLD.reminded_at;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS fill ON public.assessment_rounds;
CREATE TRIGGER fill BEFORE INSERT OR UPDATE ON public.assessment_rounds
  FOR EACH ROW EXECUTE FUNCTION public.assessment_rounds_fill();

DROP POLICY IF EXISTS "Read rounds on own side" ON public.assessment_rounds;
CREATE POLICY "Read rounds on own side" ON public.assessment_rounds FOR SELECT TO authenticated
  USING (demo = (SELECT public.demo_caller()));
DROP POLICY IF EXISTS "Assessment Officer manages rounds" ON public.assessment_rounds;
CREATE POLICY "Assessment Officer manages rounds" ON public.assessment_rounds FOR ALL TO authenticated
  USING (public.is_assessment_officer() AND demo = (SELECT public.demo_caller()))
  WITH CHECK (public.is_assessment_officer()
              AND EXISTS (SELECT 1 FROM public.assessment_periods p WHERE p.id = period_id AND p.demo = (SELECT public.demo_caller())));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assessment_rounds TO authenticated;

-- The schedule fields change only through the functions below.
CREATE OR REPLACE FUNCTION public.assessment_periods_schedule_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF coalesce(current_setting('nnp.schedule', true), '') <> 'on' THEN
    NEW.schedule_path := OLD.schedule_path; NEW.schedule_file_name := OLD.schedule_file_name;
    NEW.schedule_uploaded_at := OLD.schedule_uploaded_at; NEW.schedule_uploaded_by_name := OLD.schedule_uploaded_by_name;
    NEW.schedule_published_at := OLD.schedule_published_at; NEW.schedule_published_by_name := OLD.schedule_published_by_name;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_schedule ON public.assessment_periods;
CREATE TRIGGER guard_schedule BEFORE UPDATE ON public.assessment_periods
  FOR EACH ROW EXECUTE FUNCTION public.assessment_periods_schedule_guard();

-- ---------------------------------------------------------------- department timetables per round
ALTER TABLE public.assessment_timetables ADD COLUMN IF NOT EXISTS round_no integer NOT NULL DEFAULT 1
  CHECK (round_no BETWEEN 0 AND 20);
-- Earlier (one per term) timetables become Formative 1 timetables.
ALTER TABLE public.assessment_timetables DROP CONSTRAINT IF EXISTS assessment_timetables_one;
DROP INDEX IF EXISTS public.assessment_timetables_one;
ALTER TABLE public.assessment_timetables
  ADD CONSTRAINT assessment_timetables_one UNIQUE (demo, department, session_year, session_term, round_no);

-- Trainers of the department may read its timetables too.
CREATE OR REPLACE FUNCTION public.can_see_timetable(_department text, _demo boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND _demo = public.demo_caller()
     AND (public.hod_manages(auth.uid(), _department)
          OR public.has_role(auth.uid(), 'SUPER_ADMIN'::app_role)
          OR public.has_role(auth.uid(), 'IQA'::app_role)
          OR public.has_role(auth.uid(), 'DP_ACADEMICS'::app_role)
          OR public.has_role_name(auth.uid(), 'EXAM_OFFICER')
          OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.department = _department)
          OR EXISTS (SELECT 1 FROM public.unit_session_config c WHERE c.trainer_id = auth.uid() AND c.department = _department));
$$;

-- Uploads: HODs, the Assessment Officer and the system admin, into their own folder.
DROP POLICY IF EXISTS "Timetables: HODs upload" ON storage.objects;
CREATE POLICY "Timetables: HODs upload" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'assessment-timetables' AND split_part(name, '/', 1) = auth.uid()::text
              AND (public.has_role(auth.uid(), 'HOD'::app_role) OR public.is_assessment_officer()));
-- Reading: own uploads, timetables the person may see, and the published schedule memo.
DROP POLICY IF EXISTS "Timetables: read" ON storage.objects;
CREATE POLICY "Timetables: read" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'assessment-timetables' AND (
    split_part(name, '/', 1) = auth.uid()::text
    OR EXISTS (SELECT 1 FROM public.assessment_timetables x WHERE x.storage_path = objects.name AND public.can_see_timetable(x.department, x.demo))
    OR EXISTS (SELECT 1 FROM public.assessment_periods p WHERE p.schedule_path = objects.name AND p.demo = public.demo_caller())));

-- Role holders on one side (demo or real), for notifications.
CREATE OR REPLACE FUNCTION public.assessment_people(_roles text[], _demo boolean)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT r.user_id FROM public.user_roles r
    JOIN public.profiles p ON p.user_id = r.user_id
   WHERE r.role::text = ANY (_roles) AND coalesce(p.account_status, 'APPROVED') IN ('APPROVED', 'ACTIVE')
     AND coalesce(public.is_demo_user(r.user_id), false) = _demo;
$$;
REVOKE ALL ON FUNCTION public.assessment_people(text[], boolean) FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public.set_assessment_timetable(text, integer, text, text, text);
CREATE OR REPLACE FUNCTION public.set_assessment_timetable(p_department text, p_year integer, p_term text, p_round integer,
                                                           p_path text, p_file_name text)
RETURNS public.assessment_timetables
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d boolean := public.demo_caller();
  per public.assessment_periods%ROWTYPE;
  rnd public.assessment_rounds%ROWTYPE;
  r public.assessment_timetables%ROWTYPE;
  replaced boolean;
  title text := public.formative_round_title(p_round);
  who text := (SELECT full_name FROM public.profiles WHERE user_id = auth.uid());
  u uuid;
BEGIN
  IF NOT (public.hod_manages(auth.uid(), p_department) OR public.is_assessment_officer()) THEN
    RAISE EXCEPTION 'Only the HOD of %, the % or the system admin uploads its timetable.', p_department,
      public.assessment_word('AO', 'office') USING ERRCODE = '42501';
  END IF;
  SELECT * INTO per FROM public.assessment_periods
   WHERE demo = d AND kind = 'FORMATIVE' AND session_year = p_year AND session_term = p_term;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Formative assessments are not open for that training session.' USING ERRCODE = '23514';
  END IF;
  IF per.timetable_mode = 'OFF' THEN
    RAISE EXCEPTION 'Department timetables are not collected this training session.' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO rnd FROM public.assessment_rounds WHERE period_id = per.id AND round_no = p_round;
  IF NOT FOUND THEN
    RAISE EXCEPTION '% is not on the formative schedule. The % adds it first.', title,
      public.assessment_word('AO', 'office') USING ERRCODE = '23514';
  END IF;
  IF split_part(p_path, '/', 1) <> auth.uid()::text
     OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'assessment-timetables' AND o.name = p_path) THEN
    RAISE EXCEPTION 'Upload the file first.' USING ERRCODE = '23514';
  END IF;
  replaced := EXISTS (SELECT 1 FROM public.assessment_timetables WHERE demo = d AND department = p_department
                        AND session_year = p_year AND session_term = p_term AND round_no = p_round);
  INSERT INTO public.assessment_timetables (demo, department, session_year, session_term, round_no, storage_path, file_name,
                                            uploaded_by, uploaded_by_name)
  VALUES (d, p_department, p_year, p_term, p_round, p_path, coalesce(NULLIF(trim(p_file_name), ''), 'timetable'), auth.uid(), who)
  ON CONFLICT (demo, department, session_year, session_term, round_no) DO UPDATE
    SET storage_path = EXCLUDED.storage_path, file_name = EXCLUDED.file_name, uploaded_by = EXCLUDED.uploaded_by,
        uploaded_by_name = EXCLUDED.uploaded_by_name, uploaded_at = now()
  RETURNING * INTO r;
  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('ASSESSMENT_TIMETABLE_UPLOADED', auth.uid(), jsonb_build_object('department', p_department,
          'session_year', p_year, 'session_term', p_term, 'round', title, 'file', r.file_name, 'replaced', replaced, 'demo', d));

  -- Tell the offices, and the department's trainers.
  FOR u IN SELECT public.assessment_people(ARRAY['IQA', 'DP_ACADEMICS', 'EXAM_OFFICER'], d) LOOP
    CONTINUE WHEN u = auth.uid();
    PERFORM public.notify_assessment(u, format('%s timetable: %s', title, p_department),
      format('%s %s the %s timetable for %s.', coalesce(who, 'Someone'), CASE WHEN replaced THEN 'replaced' ELSE 'uploaded' END, title, p_department),
      '/assessments/timetables');
  END LOOP;
  FOR u IN SELECT DISTINCT x FROM (
             SELECT t.trainer_id AS x FROM public.assessment_tools t
              WHERE t.demo = d AND t.department = p_department AND t.session_year = p_year AND t.session_term = p_term
                AND public.paper_round(t) = p_round
             UNION SELECT c.trainer_id FROM public.unit_session_config c
              WHERE c.department = p_department AND c.session_year = p_year AND c.session_term = p_term
                AND coalesce(public.is_demo_user(c.trainer_id), false) = d) s
            WHERE x IS NOT NULL AND x <> auth.uid() LOOP
    PERFORM public.notify_assessment(u, format('%s timetable is out', title),
      format('The %s timetable for %s is %s. Download it and check the day for each of your papers; if one is missing, contact your HOD.',
             title, p_department, CASE WHEN replaced THEN 'updated' ELSE 'out' END),
      '/assessments/timetables');
    -- Once the round's reminder has gone out, the timetable also comes by email.
    IF rnd.reminded_at IS NOT NULL AND EXISTS (SELECT 1 FROM public.assessment_tools t
         WHERE t.trainer_id = u AND t.demo = d AND t.department = p_department AND t.session_year = p_year
           AND t.session_term = p_term AND public.paper_round(t) = p_round) THEN
      INSERT INTO public.assessment_mail_outbox (demo, to_user, kind, payload)
      VALUES (d, u, 'TIMETABLE', jsonb_build_object('round', title, 'department', p_department, 'replaced', replaced,
              'starts_on', rnd.starts_on, 'ends_on', rnd.ends_on));
    END IF;
  END LOOP;
  RETURN r;
END;
$$;
REVOKE ALL ON FUNCTION public.set_assessment_timetable(text, integer, text, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_assessment_timetable(text, integer, text, integer, text, text) TO authenticated;

-- Approval no longer waits for a timetable.
DROP FUNCTION IF EXISTS public.timetable_missing(public.assessment_tools);

-- ---------------------------------------------------------------- the schedule memo and publishing
CREATE OR REPLACE FUNCTION public.set_schedule_memo(p_period uuid, p_path text, p_file_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d boolean := public.demo_caller();
BEGIN
  IF NOT public.is_assessment_officer() THEN
    RAISE EXCEPTION 'Only the % or the system admin sets the formative schedule.', public.assessment_word('AO', 'office') USING ERRCODE = '42501';
  END IF;
  IF p_path IS NOT NULL AND (split_part(p_path, '/', 1) <> auth.uid()::text
     OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'assessment-timetables' AND o.name = p_path)) THEN
    RAISE EXCEPTION 'Upload the file first.' USING ERRCODE = '23514';
  END IF;
  PERFORM set_config('nnp.schedule', 'on', true);
  UPDATE public.assessment_periods
     SET schedule_path = p_path, schedule_file_name = CASE WHEN p_path IS NULL THEN NULL ELSE coalesce(NULLIF(trim(p_file_name), ''), 'schedule.pdf') END,
         schedule_uploaded_at = CASE WHEN p_path IS NULL THEN NULL ELSE now() END,
         schedule_uploaded_by_name = CASE WHEN p_path IS NULL THEN NULL ELSE (SELECT full_name FROM public.profiles WHERE user_id = auth.uid()) END
   WHERE id = p_period AND demo = d;
  IF NOT FOUND THEN RAISE EXCEPTION 'Formative period not found.' USING ERRCODE = '23514'; END IF;
  PERFORM set_config('nnp.schedule', '', true);
END;
$$;
REVOKE ALL ON FUNCTION public.set_schedule_memo(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_schedule_memo(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.publish_formative_schedule(p_period uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d boolean := public.demo_caller();
  per public.assessment_periods%ROWTYPE;
  n integer;
  again boolean;
  rounds jsonb;
  lines text;
  label text;
  u uuid;
  sent integer := 0;
BEGIN
  IF NOT public.is_assessment_officer() THEN
    RAISE EXCEPTION 'Only the % or the system admin publishes the formative schedule.', public.assessment_word('AO', 'office') USING ERRCODE = '42501';
  END IF;
  SELECT * INTO per FROM public.assessment_periods WHERE id = p_period AND demo = d;
  IF NOT FOUND THEN RAISE EXCEPTION 'Formative period not found.' USING ERRCODE = '23514'; END IF;
  SELECT count(*) INTO n FROM public.assessment_rounds WHERE period_id = per.id AND round_no > 0;
  IF n < 3 THEN
    RAISE EXCEPTION 'Add at least 3 formative rounds, each with its dates, before publishing.' USING ERRCODE = '23514';
  END IF;
  again := per.schedule_published_at IS NOT NULL;
  PERFORM set_config('nnp.schedule', 'on', true);
  UPDATE public.assessment_periods SET schedule_published_at = now(),
         schedule_published_by_name = (SELECT full_name FROM public.profiles WHERE user_id = auth.uid())
   WHERE id = per.id;
  PERFORM set_config('nnp.schedule', '', true);

  SELECT jsonb_agg(jsonb_build_object('round', public.formative_round_title(round_no), 'starts_on', starts_on, 'ends_on', ends_on)
                   ORDER BY public.formative_round_order(round_no)),
         string_agg(public.formative_round_title(round_no) || ': ' || to_char(starts_on, 'FMDD FMMon') || ' to ' || to_char(ends_on, 'FMDD FMMon'),
                    '; ' ORDER BY public.formative_round_order(round_no))
    INTO rounds, lines
    FROM public.assessment_rounds WHERE period_id = per.id;
  label := per.title;
  -- Everyone on this side (demo or real) with an approved account.
  FOR u IN SELECT p.user_id FROM public.profiles p
            WHERE coalesce(p.account_status, 'APPROVED') IN ('APPROVED', 'ACTIVE')
              AND coalesce(public.is_demo_user(p.user_id), false) = d LOOP
    PERFORM public.notify_assessment(u, CASE WHEN again THEN 'Formative schedule updated' ELSE 'Formative schedule published' END,
      lines || CASE WHEN per.papers_due_on IS NOT NULL THEN '. Papers due by ' || to_char(per.papers_due_on, 'FMDD FMMonth') ELSE '' END || '.',
      '/assessments/timetables');
    INSERT INTO public.assessment_mail_outbox (demo, to_user, kind, payload)
    VALUES (d, u, 'SCHEDULE', jsonb_build_object('title', label, 'again', again, 'rounds', rounds,
            'papers_due_on', per.papers_due_on, 'memo', per.schedule_path IS NOT NULL));
    sent := sent + 1;
  END LOOP;
  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('FORMATIVE_SCHEDULE_PUBLISHED', auth.uid(), jsonb_build_object('period', per.id, 'rounds', rounds,
          'papers_due_on', per.papers_due_on, 'again', again, 'told', sent, 'demo', d));
  RETURN sent;
END;
$$;
REVOKE ALL ON FUNCTION public.publish_formative_schedule(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_formative_schedule(uuid) TO authenticated;

-- ---------------------------------------------------------------- reminders before each round
-- Run by the mail sender (service role): once per round, when it is reminder_days away.
CREATE OR REPLACE FUNCTION public.queue_round_reminders()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Africa/Nairobi')::date;
  rnd record;
  tr record;
  dep text;
  u uuid;
  title text;
  n integer := 0;
BEGIN
  FOR rnd IN SELECT r.*, p.session_year, p.session_term, p.timetable_mode, p.title AS period_title
               FROM public.assessment_rounds r JOIN public.assessment_periods p ON p.id = r.period_id
              WHERE p.schedule_published_at IS NOT NULL AND r.reminded_at IS NULL
                AND today >= r.starts_on - p.reminder_days AND today <= r.ends_on
              FOR UPDATE OF r LOOP
    title := public.formative_round_title(rnd.round_no);
    -- Each trainer with papers in this round.
    FOR tr IN SELECT t.trainer_id,
                     jsonb_agg(jsonb_build_object('label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                               'status', public.paper_round_status(t)) ORDER BY t.unit_code, t.class_code, t.code) AS papers,
                     jsonb_agg(DISTINCT jsonb_build_object('department', t.department, 'ready', EXISTS (
                       SELECT 1 FROM public.assessment_timetables x WHERE x.demo = rnd.demo AND x.department = t.department
                          AND x.session_year = rnd.session_year AND x.session_term = rnd.session_term AND x.round_no = rnd.round_no))) AS depts
                FROM public.assessment_tools t
               WHERE t.demo = rnd.demo AND t.session_year = rnd.session_year AND t.session_term = rnd.session_term
                 AND public.paper_round(t) = rnd.round_no
               GROUP BY t.trainer_id LOOP
      PERFORM public.notify_assessment(tr.trainer_id, format('%s starts %s', title, to_char(rnd.starts_on, 'FMDay FMDD FMMonth')),
        CASE WHEN rnd.timetable_mode = 'OFF' THEN 'Your HOD will tell you the day for each of your papers.'
             ELSE 'Download your department''s timetable and check the day for each of your papers. If a paper is missing from it, contact your HOD.' END,
        '/assessments/timetables');
      INSERT INTO public.assessment_mail_outbox (demo, to_user, kind, payload)
      VALUES (rnd.demo, tr.trainer_id, 'ROUND', jsonb_build_object('round', title, 'starts_on', rnd.starts_on, 'ends_on', rnd.ends_on,
              'papers', tr.papers, 'departments', tr.depts, 'timetables', rnd.timetable_mode <> 'OFF'));
      n := n + 1;
    END LOOP;
    -- HODs of departments with papers in the round and no timetable yet (when timetables are expected).
    IF rnd.timetable_mode = 'MANDATORY' THEN
      FOR dep IN SELECT DISTINCT t.department FROM public.assessment_tools t
                  WHERE t.demo = rnd.demo AND t.session_year = rnd.session_year AND t.session_term = rnd.session_term
                    AND public.paper_round(t) = rnd.round_no
                    AND NOT EXISTS (SELECT 1 FROM public.assessment_timetables x WHERE x.demo = rnd.demo AND x.department = t.department
                                      AND x.session_year = rnd.session_year AND x.session_term = rnd.session_term AND x.round_no = rnd.round_no) LOOP
        FOR u IN SELECT x FROM public.assessment_people(ARRAY['HOD'], rnd.demo) x WHERE public.hod_manages(x, dep) LOOP
          PERFORM public.notify_assessment(u, format('Upload the %s timetable', title),
            format('%s runs %s to %s. Upload the %s timetable so trainers can see the day for each paper.', title,
                   to_char(rnd.starts_on, 'FMDay FMDD FMMonth'), to_char(rnd.ends_on, 'FMDay FMDD FMMonth'), dep),
            '/assessments/timetables');
        END LOOP;
      END LOOP;
    END IF;
    UPDATE public.assessment_rounds SET reminded_at = now() WHERE id = rnd.id;
  END LOOP;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.queue_round_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_round_reminders() TO service_role;


-- Where a paper is, in a trainer's words.
CREATE OR REPLACE FUNCTION public.paper_round_status(_t public.assessment_tools)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN _t.print_status = 'ISSUED' THEN 'Issued'
    WHEN _t.print_status = 'STORED' THEN 'Printed and stored: collect it on the day'
    WHEN _t.status = 'ENDORSED' THEN 'Approved: waiting to be printed'
    WHEN _t.status = 'DRAFT' THEN 'Draft: not submitted'
    WHEN _t.status = 'RETURNED' THEN 'Returned for correction'
    WHEN _t.status = 'SUBMITTED' THEN 'Waiting for validation'
    ELSE 'Being approved' END;
$$;

-- ---------------------------------------------------------------- papers short of the minimum
-- Per trainer, unit and class this training session: papers submitted and needed.
CREATE OR REPLACE FUNCTION public.formative_shortfall(p_year integer, p_term text, p_demo boolean)
RETURNS TABLE (trainer_id uuid, department text, unit_code text, class_code text, submitted integer, needed integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH s AS (SELECT coalesce(minimum_per_category, 3) AS m FROM public.assessment_settings WHERE id = 1)
  SELECT c.trainer_id, c.department, c.unit_code, c.class_code,
         (SELECT count(*)::int FROM public.assessment_tools t WHERE t.unit_config_id = c.id AND t.status <> 'DRAFT'),
         (SELECT m FROM s) * CASE WHEN ud.level > 4 AND ud.unit_type = 'CORE' THEN 2 ELSE 1 END
    FROM public.unit_session_config c
    JOIN public.unit_details ud ON ud.unit_code = public.normalize_unit_code(c.unit_code) AND ud.demo = p_demo
   WHERE c.session_year = p_year AND c.session_term = p_term AND coalesce(trim(c.class_code), '') <> ''
     AND coalesce(public.is_demo_user(c.trainer_id), false) = p_demo
     AND (SELECT count(*) FROM public.assessment_tools t WHERE t.unit_config_id = c.id AND t.status <> 'DRAFT')
         < (SELECT m FROM s) * CASE WHEN ud.level > 4 AND ud.unit_type = 'CORE' THEN 2 ELSE 1 END;
$$;
REVOKE ALL ON FUNCTION public.formative_shortfall(integer, text, boolean) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- the timetables page
CREATE OR REPLACE FUNCTION public.timetables_overview(p_year integer, p_term text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d boolean := public.demo_caller();
  me uuid := auth.uid();
  officer boolean := public.is_assessment_officer();
  wide boolean := officer OR public.has_role(auth.uid(), 'IQA'::app_role) OR public.has_role(auth.uid(), 'DP_ACADEMICS'::app_role);
  per public.assessment_periods%ROWTYPE;
  depts text[];
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Sign in first.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO per FROM public.assessment_periods
   WHERE demo = d AND kind = 'FORMATIVE' AND session_year = p_year AND session_term = p_term;
  SELECT array_agg(DISTINCT x ORDER BY x) INTO depts FROM (
    SELECT name AS x FROM public.departments WHERE wide AND NOT d AND active
    UNION SELECT t.department FROM public.assessment_tools t
           WHERE wide AND t.demo = d AND t.session_year = p_year AND t.session_term = p_term
    UNION SELECT unnest(public.hod_departments_of(me))
    UNION SELECT department FROM public.profiles WHERE user_id = me
    UNION SELECT c.department FROM public.unit_session_config c
           WHERE c.trainer_id = me AND c.session_year = p_year AND c.session_term = p_term) s
   WHERE x IS NOT NULL AND trim(x) <> '' AND public.can_see_timetable(x, d);
  RETURN jsonb_build_object(
    'period', CASE WHEN per.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', per.id, 'title', per.title, 'timetable_mode', per.timetable_mode, 'papers_due_on', per.papers_due_on,
      'reminder_days', per.reminder_days, 'schedule_path', per.schedule_path, 'schedule_file_name', per.schedule_file_name,
      'schedule_uploaded_at', per.schedule_uploaded_at, 'schedule_uploaded_by', per.schedule_uploaded_by_name,
      'published_at', per.schedule_published_at, 'published_by', per.schedule_published_by_name) END,
    'can_manage', officer,
    'rounds', coalesce((SELECT jsonb_agg(jsonb_build_object('round_no', r.round_no, 'title', public.formative_round_title(r.round_no),
                          'starts_on', r.starts_on, 'ends_on', r.ends_on) ORDER BY public.formative_round_order(r.round_no))
                        FROM public.assessment_rounds r WHERE r.period_id = per.id), '[]'::jsonb),
    'departments', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'department', dep,
        'can_upload', officer OR public.hod_manages(me, dep),
        'papers', coalesce((SELECT jsonb_object_agg(k, n) FROM (
                    SELECT public.paper_round(t)::text AS k, count(*) AS n FROM public.assessment_tools t
                     WHERE t.demo = d AND t.department = dep AND t.session_year = p_year AND t.session_term = p_term AND t.status <> 'DRAFT'
                     GROUP BY 1) c), '{}'::jsonb),
        'timetables', coalesce((SELECT jsonb_agg(jsonb_build_object('round_no', x.round_no, 'storage_path', x.storage_path,
                          'file_name', x.file_name, 'uploaded_at', x.uploaded_at, 'uploaded_by', x.uploaded_by_name))
                        FROM public.assessment_timetables x
                       WHERE x.demo = d AND x.department = dep AND x.session_year = p_year AND x.session_term = p_term), '[]'::jsonb))
        ORDER BY dep) FROM unnest(depts) dep), '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.timetables_overview(integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.timetables_overview(integer, text) TO authenticated;

-- ---------------------------------------------------------------- emails
ALTER TABLE public.assessment_mail_outbox DROP CONSTRAINT IF EXISTS assessment_mail_outbox_kind_check;
ALTER TABLE public.assessment_mail_outbox ADD CONSTRAINT assessment_mail_outbox_kind_check
  CHECK (kind IN ('RETURNED', 'PASSED', 'PRINTED', 'SCHEDULE', 'ROUND', 'TIMETABLE'));

-- ---------------------------------------------------------------- home page: rounds and late papers
-- Added to formative_attention_for: the schedule to publish, each round from
-- reminder_days before it starts until it ends, and papers past the due date.
CREATE OR REPLACE FUNCTION public.formative_round_items(p_user uuid, p_role text, p_demo boolean)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Africa/Nairobi')::date;
  depts text[] := coalesce(public.hod_departments_of(p_user), '{}');
  wide boolean := p_role IN ('EXAM_OFFICER', 'SUPER_ADMIN', 'IQA');
  officer boolean := p_role IN ('EXAM_OFFICER', 'SUPER_ADMIN');
  per public.assessment_periods%ROWTYPE;
  r public.assessment_rounds%ROWTYPE;
  items jsonb := '[]';
  item jsonb;
  title text;
  whn text;
  due text;
BEGIN
  SELECT * INTO per FROM public.assessment_periods
   WHERE demo = p_demo AND kind = 'FORMATIVE' AND status = 'OPEN' ORDER BY opens_at DESC LIMIT 1;
  IF per.id IS NULL THEN RETURN items; END IF;

  IF officer AND per.schedule_published_at IS NULL THEN
    items := items || jsonb_build_object('key', 'schedule', 'tone', 'action',
      'title', 'Publish the formative schedule',
      'detail', 'Add the rounds (at least 3) with their dates, the date papers are due and the approved memo, then publish it to all staff.',
      'to', '/assessments', 'count', 1, 'rows', '[]'::jsonb);
  END IF;

  FOR r IN SELECT * FROM public.assessment_rounds
            WHERE period_id = per.id AND today BETWEEN starts_on - per.reminder_days AND ends_on
            ORDER BY starts_on, public.formative_round_order(round_no) LOOP
    title := public.formative_round_title(r.round_no);
    whn := CASE WHEN today < r.starts_on THEN 'starts ' || to_char(r.starts_on, 'FMDay FMDD FMMonth')
                ELSE 'is on, until ' || to_char(r.ends_on, 'FMDay FMDD FMMonth') END;

    IF p_role = 'TRAINER' THEN
      SELECT jsonb_build_object('key', 'round-' || r.round_no, 'tone', 'action',
               'title', title || ' ' || whn,
               'detail', CASE WHEN per.timetable_mode = 'OFF' THEN 'Your HOD will tell you the day for each of your papers.'
                              WHEN bool_and(p.tt) THEN 'Download your department''s timetable and check the day for each of your papers. If a paper is missing from it, contact your HOD.'
                              ELSE 'Your department''s timetable is not uploaded yet: ask your HOD for the day of each paper.' END,
               'to', '/assessments/timetables', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object('label', p.label, 'sub', p.st) ORDER BY p.label),
               'files', (SELECT coalesce(jsonb_agg(jsonb_build_object('label', title || ' timetable · ' || x.department,
                                   'path', x.storage_path, 'name', x.file_name)), '[]'::jsonb)
                           FROM public.assessment_timetables x
                          WHERE x.demo = p_demo AND x.session_year = per.session_year AND x.session_term = per.session_term
                            AND x.round_no = r.round_no AND x.department = ANY (array_agg(DISTINCT p.department))))
        INTO item
        FROM (SELECT t.department, t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code AS label,
                     public.paper_round_status(t) AS st,
                     EXISTS (SELECT 1 FROM public.assessment_timetables x
                              WHERE x.demo = p_demo AND x.department = t.department AND x.session_year = per.session_year
                                AND x.session_term = per.session_term AND x.round_no = r.round_no) AS tt
                FROM public.assessment_tools t
               WHERE t.trainer_id = p_user AND t.demo = p_demo AND t.session_year = per.session_year
                 AND t.session_term = per.session_term AND public.paper_round(t) = r.round_no) p
      HAVING count(*) > 0;
      IF item IS NOT NULL THEN items := items || item; END IF;
      CONTINUE;
    END IF;

    -- Departments with papers in this round and no timetable for it yet (when timetables are expected).
    IF per.timetable_mode = 'MANDATORY' AND (officer OR p_role = 'HOD') THEN
      SELECT jsonb_build_object('key', 'tt-' || r.round_no, 'tone', 'action',
               'title', CASE WHEN p_role = 'HOD' THEN 'Upload the ' || title || ' timetable'
                             ELSE count(*) || CASE WHEN count(*) = 1 THEN ' department has' ELSE ' departments have' END
                                  || ' no ' || title || ' timetable yet' END,
               'detail', title || ' ' || whn || '. ' || CASE WHEN p_role = 'HOD' THEN 'Trainers check the day for each paper on it.'
                                                            ELSE 'You can upload one on a department''s behalf.' END,
               'to', '/assessments/timetables', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object('label', s.department,
                         'sub', s.n || CASE WHEN s.n = 1 THEN ' paper' ELSE ' papers' END || ' in ' || title) ORDER BY s.department))
        INTO item
        FROM (SELECT t.department, count(*) AS n FROM public.assessment_tools t
               WHERE t.demo = p_demo AND t.session_year = per.session_year AND t.session_term = per.session_term
                 AND public.paper_round(t) = r.round_no AND (officer OR t.department = ANY (depts))
                 AND NOT EXISTS (SELECT 1 FROM public.assessment_timetables x
                                  WHERE x.demo = p_demo AND x.department = t.department AND x.session_year = per.session_year
                                    AND x.session_term = per.session_term AND x.round_no = r.round_no)
               GROUP BY t.department) s
      HAVING count(*) > 0;
      IF item IS NOT NULL THEN items := items || item; END IF;
    END IF;

    -- Papers of this round not approved yet.
    IF p_role = 'HOD' OR wide THEN
      SELECT jsonb_build_object('key', 'unready-' || r.round_no, 'tone', 'info',
               'title', sum(s.n) || CASE WHEN sum(s.n) = 1 THEN ' paper' ELSE ' papers' END || ' for ' || title || ' not approved yet',
               'detail', title || ' ' || whn || '. Papers are validated and approved before they are printed.',
               'to', CASE WHEN p_role = 'HOD' THEN '/assessments/endorse' WHEN officer THEN '/assessments/print-room' ELSE '/assessments/endorse' END,
               'count', sum(s.n),
               'rows', jsonb_agg(jsonb_build_object('label', s.label, 'sub', s.sub) ORDER BY s.label))
        INTO item
        FROM (SELECT CASE WHEN p_role = 'HOD' THEN t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code ELSE t.department END AS label,
                     CASE WHEN p_role = 'HOD' THEN min((SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id)) || ' · ' || min(public.paper_round_status(t))
                          ELSE count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END END AS sub,
                     count(*) AS n
                FROM public.assessment_tools t
               WHERE t.demo = p_demo AND t.session_year = per.session_year AND t.session_term = per.session_term
                 AND public.paper_round(t) = r.round_no AND t.status <> 'ENDORSED'
                 AND (wide OR t.department = ANY (depts))
               GROUP BY 1, CASE WHEN p_role = 'HOD' THEN t.id END) s
      HAVING count(*) > 0;
      IF item IS NOT NULL THEN items := items || item; END IF;
    END IF;

    -- During the round: stored papers to issue, by department.
    IF officer AND today >= r.starts_on THEN
      SELECT jsonb_build_object('key', 'issue-' || r.round_no, 'tone', 'action',
               'title', title || ' is on: ' || sum(s.n) || CASE WHEN sum(s.n) = 1 THEN ' paper' ELSE ' papers' END || ' to issue',
               'detail', 'Check each department''s timetable for the day, then issue the paper to its trainer.',
               'to', '/assessments/print-room', 'count', sum(s.n),
               'rows', jsonb_agg(jsonb_build_object('label', s.department,
                         'sub', s.n || ' stored · ' || CASE WHEN s.tt THEN 'timetable uploaded' ELSE 'no timetable yet' END) ORDER BY s.department))
        INTO item
        FROM (SELECT t.department, count(*) AS n,
                     EXISTS (SELECT 1 FROM public.assessment_timetables x
                              WHERE x.demo = p_demo AND x.department = t.department AND x.session_year = per.session_year
                                AND x.session_term = per.session_term AND x.round_no = r.round_no) AS tt
                FROM public.assessment_tools t
               WHERE t.demo = p_demo AND t.session_year = per.session_year AND t.session_term = per.session_term
                 AND public.paper_round(t) = r.round_no AND t.print_status = 'STORED'
               GROUP BY t.department) s
      HAVING count(*) > 0;
      IF item IS NOT NULL THEN items := items || item; END IF;
    END IF;
  END LOOP;

  -- Papers due: a reminder in the two weeks before, flagged as late after.
  IF per.papers_due_on IS NOT NULL AND today >= per.papers_due_on - 14 THEN
    due := to_char(per.papers_due_on, 'FMDay FMDD FMMonth');
    IF p_role = 'TRAINER' THEN
      SELECT jsonb_build_object('key', CASE WHEN today > per.papers_due_on THEN 'late' ELSE 'due' END,
               'tone', CASE WHEN today > per.papers_due_on THEN 'action' ELSE 'info' END,
               'title', CASE WHEN today > per.papers_due_on THEN 'Formative papers were due on ' ELSE 'Formative papers are due by ' END || due,
               'detail', count(*) || CASE WHEN count(*) = 1 THEN ' unit and class is' ELSE ' units and classes are' END
                         || ' short of the papers needed this training session. Add and submit them.',
               'to', '/assessments/mine', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object('label', f.unit_code || ' · ' || f.class_code,
                         'sub', f.submitted || ' of ' || f.needed || ' submitted') ORDER BY f.unit_code, f.class_code))
        INTO item
        FROM public.formative_shortfall(per.session_year, per.session_term, p_demo) f
       WHERE f.trainer_id = p_user
      HAVING count(*) > 0;
      IF item IS NOT NULL THEN items := items || item; END IF;
    ELSIF today > per.papers_due_on AND (p_role = 'HOD' OR wide) THEN
      SELECT jsonb_build_object('key', 'late', 'tone', 'info',
               'title', count(DISTINCT f.trainer_id) || CASE WHEN count(DISTINCT f.trainer_id) = 1 THEN ' trainer has' ELSE ' trainers have' END
                        || ' formative papers outstanding',
               'detail', 'Papers were due on ' || due || '.',
               'to', NULL, 'count', count(DISTINCT f.trainer_id),
               'rows', CASE WHEN p_role = 'HOD'
                 THEN (SELECT jsonb_agg(jsonb_build_object('label', g.name, 'sub', g.units) ORDER BY g.name) FROM (
                         SELECT coalesce((SELECT full_name FROM public.profiles WHERE user_id = f2.trainer_id), 'Trainer') AS name,
                                string_agg(f2.unit_code || ' ' || f2.class_code || ' (' || f2.submitted || ' of ' || f2.needed || ')', ', ' ORDER BY f2.unit_code) AS units
                           FROM public.formative_shortfall(per.session_year, per.session_term, p_demo) f2
                          WHERE f2.department = ANY (depts) GROUP BY f2.trainer_id LIMIT 30) g)
                 ELSE (SELECT jsonb_agg(jsonb_build_object('label', g.department, 'sub', g.n || CASE WHEN g.n = 1 THEN ' trainer' ELSE ' trainers' END) ORDER BY g.department)
                         FROM (SELECT f2.department, count(DISTINCT f2.trainer_id) AS n
                                 FROM public.formative_shortfall(per.session_year, per.session_term, p_demo) f2 GROUP BY 1) g) END)
        INTO item
        FROM public.formative_shortfall(per.session_year, per.session_term, p_demo) f
       WHERE wide OR f.department = ANY (depts)
      HAVING count(*) > 0;
      IF item IS NOT NULL THEN items := items || item; END IF;
    END IF;
  END IF;

  RETURN items;
END;
$$;
REVOKE ALL ON FUNCTION public.formative_round_items(uuid, text, boolean) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- home page (Stage C), with rounds
CREATE OR REPLACE FUNCTION public.formative_attention_for(p_user uuid, p_role text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_demo boolean := coalesce(public.is_demo_user(p_user), false);
  today date := (now() AT TIME ZONE 'Africa/Nairobi')::date;
  depts text[] := coalesce(public.hod_departments_of(p_user), '{}');
  items jsonb := '[]';
  item jsonb;
  per public.assessment_periods%ROWTYPE;
BEGIN
  IF p_user IS NULL THEN RETURN '[]'; END IF;

  SELECT * INTO per FROM public.assessment_periods
   WHERE assessment_periods.demo = v_demo AND kind = 'FORMATIVE' AND status = 'OPEN'
   ORDER BY opens_at DESC LIMIT 1;

  -- ---------------------------------------------------------------- committee work (any role)
  FOR item IN
    SELECT jsonb_build_object('key', 'sitting-' || s.id, 'tone', 'action',
             'title', 'Validation sitting in progress: ' || c.name,
             'detail', concat_ws(' · ', 'Opened ' || to_char(s.opened_at AT TIME ZONE 'Africa/Nairobi', 'FMDD FMMon HH24:MI'), s.venue),
             'to', '/committee/sitting/' || s.id, 'count', 1, 'rows', '[]'::jsonb)
      FROM public.validation_sittings s
      JOIN public.validation_committees c ON c.id = s.committee_id
      JOIN public.validation_committee_members m ON m.committee_id = c.id AND m.user_id = p_user
     WHERE s.status = 'OPEN' AND s.demo = v_demo
  LOOP items := items || item; END LOOP;

  FOR item IN
    SELECT jsonb_build_object('key', 'confirm-' || s.id, 'tone', 'action',
             'title', 'Confirm the record of the validation sitting',
             'detail', c.name || ' · ' || to_char(s.held_on, 'FMDD FMMonth'),
             'to', '/committee/sitting/' || s.id, 'count', 1, 'rows', '[]'::jsonb)
      FROM public.validation_sittings s
      JOIN public.validation_committees c ON c.id = s.committee_id
      JOIN public.validation_sitting_members sm ON sm.sitting_id = s.id AND sm.user_id = p_user
     WHERE s.status = 'CLOSED' AND sm.present AND sm.confirmed_at IS NULL AND s.demo = v_demo
  LOOP items := items || item; END LOOP;

  -- Chair and Secretary: papers waiting for a sitting, and corrections to check.
  WITH mine AS (
    SELECT c.id, c.name FROM public.validation_committees c
      JOIN public.validation_committee_members m ON m.committee_id = c.id AND m.user_id = p_user
     WHERE c.active AND m.role IN ('CHAIR', 'SECRETARY')
  ), waiting AS (
    SELECT t.*, (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id) AS trainer
      FROM public.assessment_tools t JOIN mine ON mine.id = t.committee_id
     WHERE t.status = 'SUBMITTED' AND t.demo = v_demo
  )
  SELECT coalesce(jsonb_agg(x), '[]') INTO item FROM (
    SELECT jsonb_build_object('key', 'committee-full', 'tone', 'action',
             'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper waits' ELSE ' papers wait' END || ' for validation',
             'detail', 'Open a sitting for your committee when the members are together.',
             'to', '/committee', 'count', count(*),
             'rows', (SELECT jsonb_agg(r) FROM (SELECT jsonb_build_object(
                        'label', w.code || w.number || ' · ' || w.unit_code || ' · ' || w.class_code
                                 || CASE WHEN w.correction_round > 0 THEN ' · Correction ' || w.correction_round ELSE '' END,
                        'sub', concat_ws(' · ', w.trainer, 'submitted ' || to_char(w.submitted_at AT TIME ZONE 'Africa/Nairobi', 'FMDD FMMon'))) r
                        FROM waiting w WHERE w.review_mode = 'FULL' ORDER BY w.submitted_at LIMIT 5) z)) x
      FROM waiting WHERE review_mode = 'FULL' HAVING count(*) > 0
    UNION ALL
    SELECT jsonb_build_object('key', 'committee-minor', 'tone', 'action',
             'title', count(*) || CASE WHEN count(*) = 1 THEN ' corrected paper' ELSE ' corrected papers' END || ' to check',
             'detail', 'Minor corrections: the Chair or Secretary checks them, no sitting needed.',
             'to', '/committee', 'count', count(*),
             'rows', (SELECT jsonb_agg(r) FROM (SELECT jsonb_build_object(
                        'label', w.code || w.number || ' · ' || w.unit_code || ' · Correction ' || w.correction_round,
                        'sub', w.trainer) r
                        FROM waiting w WHERE w.review_mode = 'MINOR_CHECK' ORDER BY w.submitted_at LIMIT 5) z)) x
      FROM waiting WHERE review_mode = 'MINOR_CHECK' HAVING count(*) > 0
  ) s;
  items := items || item;

  -- ---------------------------------------------------------------- per role
  IF p_role = 'TRAINER' THEN
    SELECT coalesce(jsonb_agg(x), '[]') INTO item FROM (
      SELECT jsonb_build_object('key', 'returned', 'tone', 'action',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' to correct',
               'detail', 'Tick each correction as you make it, then submit again.',
               'to', '/assessments/mine', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code || ' · Correction ' || greatest(t.correction_round, 1),
                  'sub', coalesce('Due ' || to_char(v.due_on, 'FMDD FMMonth'), 'Returned')) ORDER BY t.updated_at)) x
        FROM public.assessment_tools t LEFT JOIN public.validation_reviews v ON v.id = t.last_review_id
       WHERE t.trainer_id = p_user AND t.status = 'RETURNED' HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'drafts', 'tone', 'action',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' not submitted yet',
               'detail', 'Drafts are only seen by you until you submit them for validation.',
               'to', '/assessments/mine', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object('label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                                                    'sub', 'Draft') ORDER BY t.created_at)) x
        FROM public.assessment_tools t
       WHERE t.trainer_id = p_user AND t.status = 'DRAFT' AND t.demo = v_demo HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'collect', 'tone', 'done',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper printed' ELSE ' papers printed' END || ' and ready for collection',
               'detail', 'Collect from the ' || public.assessment_word('AO', 'office') || ' on the day of the assessment.',
               'to', '/assessments/mine', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                  'sub', concat_ws(' · ', CASE WHEN t.administer_on IS NOT NULL THEN 'Collect ' || to_char(t.administer_on, 'FMDay FMDD FMMonth') END,
                                   CASE WHEN t.store_location IS NOT NULL THEN 'Stored: ' || t.store_location END))
                  ORDER BY t.administer_on NULLS LAST)) x
        FROM public.assessment_tools t
       WHERE t.trainer_id = p_user AND t.print_status = 'STORED' AND (t.administer_on IS NULL OR t.administer_on >= today)
      HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'received', 'tone', 'action',
               'title', 'Confirm you received ' || count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END,
               'detail', 'Issued to you by the ' || public.assessment_word('AO', 'office') || '.',
               'to', '/assessments/received', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object('label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                                                    'sub', 'Issued ' || to_char(t.issued_at AT TIME ZONE 'Africa/Nairobi', 'FMDD FMMon HH24:MI')) ORDER BY t.issued_at)) x
        FROM public.assessment_tools t
       WHERE coalesce(t.issued_to, t.trainer_id) = p_user AND t.print_status = 'ISSUED' AND t.received_at IS NULL
      HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'progress', 'tone', 'info',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' on the way',
               'detail', 'No action needed from you.',
               'to', '/assessments/mine', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code
                           || CASE WHEN t.correction_round > 0 THEN ' · Correction ' || t.correction_round ELSE '' END,
                  'sub', CASE t.status
                           WHEN 'SUBMITTED' THEN CASE WHEN t.review_mode = 'MINOR_CHECK' THEN 'Corrections being checked' ELSE 'Waiting for validation' END
                           WHEN 'VALIDATED' THEN 'Validated · with the ' || public.assessment_word('HOD', 'office')
                           WHEN 'HOD_ENDORSED' THEN 'With the ' || public.assessment_word('IQA', 'office')
                           WHEN 'IQA_ENDORSED' THEN 'With the ' || public.assessment_word('DP', 'office')
                           ELSE 'Approved · waiting to be printed' END) ORDER BY t.updated_at DESC)) x
        FROM public.assessment_tools t
       WHERE t.trainer_id = p_user AND t.demo = v_demo
         AND (t.status IN ('SUBMITTED', 'VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED')
              OR (t.status = 'ENDORSED' AND t.print_status IS NULL))
      HAVING count(*) > 0
    ) s;
    items := items || item;

  ELSIF p_role IN ('HOD', 'IQA', 'DP_ACADEMICS') THEN
    SELECT coalesce(jsonb_agg(x), '[]') INTO item FROM (
      SELECT jsonb_build_object('key', 'endorse', 'tone', 'action',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' waiting for you to '
                        || lower(public.assessment_word(st, 'verb')),
               'detail', 'Validated papers: open each one, read the validation report, then ' || lower(public.assessment_word(st, 'verb')) || ' or send back.',
               'to', '/assessments/endorse', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code
                           || CASE WHEN t.correction_round > 0 THEN ' · Correction ' || t.correction_round ELSE '' END,
                  'sub', concat_ws(' · ', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id), t.department,
                                   CASE WHEN t.administer_on IS NOT NULL THEN 'assessment ' || to_char(t.administer_on, 'FMDD FMMon') END))
                  ORDER BY t.administer_on NULLS LAST, t.updated_at)) x
        FROM public.assessment_tools t,
             LATERAL (SELECT CASE p_role WHEN 'HOD' THEN 'HOD' WHEN 'IQA' THEN 'IQA' ELSE 'DP' END AS st) w
       WHERE t.demo = v_demo
         AND ((p_role = 'HOD' AND t.status = 'VALIDATED' AND t.department = ANY (depts))
           OR (p_role = 'IQA' AND t.status = 'HOD_ENDORSED')
           OR (p_role = 'DP_ACADEMICS' AND t.status = 'IQA_ENDORSED'))
       GROUP BY w.st HAVING count(*) > 0
    ) s;
    items := items || item;

  ELSIF p_role = 'EXAM_OFFICER' THEN
    SELECT coalesce(jsonb_agg(x), '[]') INTO item FROM (
      SELECT jsonb_build_object('key', 'to-print', 'tone', 'action',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' to print',
               'detail', 'Approved papers: print, seal and store them; the trainer is emailed when each is stored.',
               'to', '/assessments/print-room', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                  'sub', concat_ws(' · ', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id), t.department,
                                   coalesce('assessment ' || to_char(t.administer_on, 'FMDay FMDD FMMonth'), 'no date yet')))
                  ORDER BY t.administer_on NULLS LAST, t.endorsed_at)) x
        FROM public.assessment_tools t
       WHERE t.demo = v_demo AND t.status = 'ENDORSED' AND t.print_status IS NULL
      HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'to-issue', 'tone', 'action',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' to issue in the next 3 days',
               'detail', 'Printed and stored: issue each one to its trainer on the day.',
               'to', '/assessments/print-room', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                  'sub', concat_ws(' · ', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id),
                                   CASE WHEN t.administer_on = today THEN 'TODAY' ELSE to_char(t.administer_on, 'FMDay FMDD FMMonth') END,
                                   t.store_location))
                  ORDER BY t.administer_on)) x
        FROM public.assessment_tools t
       WHERE t.demo = v_demo AND t.print_status = 'STORED'
         AND t.administer_on BETWEEN today AND today + 2
      HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'overdue-issue', 'tone', 'action',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' stored paper is' ELSE ' stored papers are' END || ' past the assessment date',
               'detail', 'Issue them, or check with the trainer whether the assessment moved.',
               'to', '/assessments/print-room', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                  'sub', concat_ws(' · ', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id), 'was ' || to_char(t.administer_on, 'FMDD FMMon')))
                  ORDER BY t.administer_on)) x
        FROM public.assessment_tools t
       WHERE t.demo = v_demo AND t.print_status = 'STORED' AND t.administer_on < today
      HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'not-received', 'tone', 'info',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' issued paper' ELSE ' issued papers' END || ' not yet confirmed by the trainer',
               'detail', 'Trainers confirm in the app that they received the paper.',
               'to', '/assessments/print-room', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                  'sub', concat_ws(' · ', coalesce(t.issued_to_name, (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id)),
                                   'issued ' || to_char(t.issued_at AT TIME ZONE 'Africa/Nairobi', 'FMDD FMMon')))
                  ORDER BY t.issued_at)) x
        FROM public.assessment_tools t
       WHERE t.demo = v_demo AND t.print_status = 'ISSUED' AND t.received_at IS NULL
         AND t.issued_at < now() - interval '1 day'
      HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'coming', 'tone', 'info',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' still in validation or approval',
               'detail', 'They reach the print room once approved.',
               'to', '/assessments', 'count', count(*),
               'rows', '[]'::jsonb) x
        FROM public.assessment_tools t
       WHERE t.demo = v_demo AND t.status IN ('SUBMITTED', 'RETURNED', 'VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED')
      HAVING count(*) > 0
    ) s;
    items := items || item;

  ELSIF p_role = 'SUPER_ADMIN' THEN
    SELECT coalesce(jsonb_agg(x), '[]') INTO item FROM (
      SELECT jsonb_build_object('key', 'pipeline', 'tone', 'info',
               'title', 'Formative papers this term',
               'detail', 'Where every paper is in the workflow.',
               'to', '/assessments', 'count', count(*),
               'rows', (SELECT jsonb_agg(jsonb_build_object('label', lbl, 'sub', n::text) ORDER BY ord) FROM (
                          SELECT ord, lbl, count(*) AS n FROM (
                            SELECT CASE
                                     WHEN t.status = 'DRAFT' THEN 1 WHEN t.status IN ('SUBMITTED') THEN 2
                                     WHEN t.status = 'RETURNED' THEN 3 WHEN t.status IN ('VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED') THEN 4
                                     WHEN t.print_status IS NULL THEN 5 WHEN t.print_status = 'STORED' THEN 6 ELSE 7 END AS ord,
                                   CASE
                                     WHEN t.status = 'DRAFT' THEN 'Drafts' WHEN t.status = 'SUBMITTED' THEN 'In validation'
                                     WHEN t.status = 'RETURNED' THEN 'Returned for correction'
                                     WHEN t.status IN ('VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED') THEN 'Being approved'
                                     WHEN t.print_status IS NULL THEN 'To print' WHEN t.print_status = 'STORED' THEN 'Printed and stored'
                                     ELSE 'Issued' END AS lbl
                              FROM public.assessment_tools t
                             WHERE t.demo = v_demo
                               AND (per.id IS NULL OR (t.session_year = per.session_year AND t.session_term = per.session_term))) a
                          GROUP BY ord, lbl) b)) x
        FROM public.assessment_tools t
       WHERE t.demo = v_demo
         AND (per.id IS NULL OR (t.session_year = per.session_year AND t.session_term = per.session_term))
      HAVING count(*) > 0
    ) s;
    items := items || item;
  END IF;

  -- Rounds of the formative schedule, and papers past the due date (Stage D).
  items := items || public.formative_round_items(p_user, p_role, v_demo);

  RETURN items;
END;
$$;


-- ---------------------------------------------------------------- overviews with rounds
-- Approval no longer waits for the department timetable.
CREATE OR REPLACE FUNCTION public.endorse_assessment_tools(p_tool_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t public.assessment_tools%ROWTYPE;
  stage text;
  who text;
  dp_on boolean;
  done integer := 0;
  skipped jsonb := '[]';
BEGIN
  SELECT full_name INTO who FROM public.profiles WHERE user_id = auth.uid();
  SELECT dp_stage_enabled INTO dp_on FROM public.assessment_settings WHERE id = 1;
  PERFORM set_config('nnp.assessment_status', 'on', true);
  FOR t IN SELECT * FROM public.assessment_tools WHERE id = ANY (p_tool_ids) ORDER BY id FOR UPDATE LOOP
    stage := public.endorse_stage_for(t);
    IF stage IS NULL THEN
      skipped := skipped || jsonb_build_object('tool', t.code || t.number || ' ' || t.unit_code, 'reason', 'not waiting for you');
      CONTINUE;
    END IF;
    IF stage = 'HOD' THEN
      UPDATE public.assessment_tools SET status = 'HOD_ENDORSED', hod_endorsed_by = auth.uid(), hod_endorsed_at = now()
       WHERE id = t.id;
    ELSIF stage = 'IQA' THEN
      UPDATE public.assessment_tools SET status = CASE WHEN coalesce(dp_on, true) THEN 'IQA_ENDORSED' ELSE 'ENDORSED' END,
             iqa_endorsed_by = auth.uid(), iqa_endorsed_at = now(),
             endorsed_at = CASE WHEN coalesce(dp_on, true) THEN NULL ELSE now() END
       WHERE id = t.id;
    ELSE
      UPDATE public.assessment_tools SET status = 'ENDORSED', dp_endorsed_by = auth.uid(), dp_endorsed_at = now(),
             endorsed_at = now()
       WHERE id = t.id;
    END IF;
    INSERT INTO public.assessment_endorsements (tool_id, review_id, stage, action, acted_by, acted_by_name)
    VALUES (t.id, t.last_review_id, stage, 'ENDORSED', auth.uid(), who);
    done := done + 1;
  END LOOP;
  PERFORM set_config('nnp.assessment_status', '', true);
  IF done > 0 THEN
    INSERT INTO public.audit_logs (action, performed_by, details)
    VALUES ('ASSESSMENT_TOOLS_ENDORSED', auth.uid(), jsonb_build_object('count', done, 'demo', public.demo_caller()));
  END IF;
  RETURN jsonb_build_object('endorsed', done, 'skipped', skipped);
END;
$function$;

-- Department timetables per round.
CREATE OR REPLACE FUNCTION public.endorsement_overview(p_year integer, p_term text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH per AS (
    SELECT * FROM public.assessment_periods
     WHERE demo = public.demo_caller() AND kind = 'FORMATIVE' AND session_year = p_year AND session_term = p_term
  ), papers AS (
    SELECT t.*, public.endorse_stage_for(t) AS my_stage,
           (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id) AS trainer
      FROM public.assessment_tools t
     WHERE t.demo = public.demo_caller() AND t.session_year = p_year AND t.session_term = p_term
       AND t.status IN ('VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED', 'ENDORSED')
       AND public.can_view_assessment_tool(t.id)
  ), depts AS (
    SELECT DISTINCT d FROM (
      SELECT department AS d FROM papers
      UNION SELECT unnest(public.hod_departments_of(auth.uid()))
      UNION SELECT x.department FROM public.assessment_timetables x
             WHERE x.demo = public.demo_caller() AND x.session_year = p_year AND x.session_term = p_term
               AND public.can_see_timetable(x.department, x.demo)) s
     WHERE d IS NOT NULL AND public.can_see_timetable(d, public.demo_caller())
  )
  SELECT jsonb_build_object(
    'period', (SELECT jsonb_build_object('id', id, 'timetable_mode', timetable_mode, 'eots_enabled', eots_enabled,
                                         'eots_from', eots_from, 'eots_to', eots_to, 'status', status) FROM per),
    'dp_stage', (SELECT dp_stage_enabled FROM public.assessment_settings WHERE id = 1),
    'departments', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'department', d,
      'i_head', public.hod_manages(auth.uid(), d),
      'timetables', coalesce((SELECT jsonb_agg(jsonb_build_object('round_no', x.round_no, 'round', public.formative_round_title(x.round_no),
                          'storage_path', x.storage_path, 'file_name', x.file_name, 'uploaded_at', x.uploaded_at, 'uploaded_by', x.uploaded_by_name)
                          ORDER BY public.formative_round_order(x.round_no))
                        FROM public.assessment_timetables x
                       WHERE x.demo = public.demo_caller() AND x.department = d AND x.session_year = p_year AND x.session_term = p_term), '[]'::jsonb),
      'papers', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id', p.id, 'label', p.code || p.number, 'correction_round', p.correction_round, 'category', p.category, 'end_of_session', p.end_of_session, 'round', CASE WHEN p.end_of_session THEN 0 ELSE p.number END,
          'unit_code', p.unit_code, 'unit_name', p.unit_name, 'class_code', p.class_code, 'level', p.level,
          'candidates', p.candidates, 'special_printing', p.special_printing, 'printing_notes', p.printing_notes,
          'trainer', p.trainer, 'status', p.status, 'my_stage', p.my_stage, 'last_review_id', p.last_review_id,
          'validated_at', p.validated_at,
          'files', (SELECT jsonb_agg(jsonb_build_object('kind', f.kind, 'storage_path', f.storage_path,
                              'file_name', f.file_name, 'pages', f.pages, 'copies', f.copies) ORDER BY f.kind)
                      FROM public.assessment_tool_files f WHERE f.tool_id = p.id))
          ORDER BY p.trainer, p.unit_code, p.class_code, p.code, p.number)
        FROM papers p WHERE p.department = d), '[]'::jsonb))
      ORDER BY d) FROM depts), '[]'::jsonb));
$function$;

CREATE OR REPLACE FUNCTION public.print_room_json(_t assessment_tools)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'id', _t.id, 'label', _t.code || _t.number, 'correction_round', _t.correction_round, 'category', _t.category, 'end_of_session', _t.end_of_session, 'round', public.paper_round(_t),
    'unit_code', _t.unit_code, 'unit_name', _t.unit_name, 'class_code', _t.class_code, 'level', _t.level,
    'department', _t.department, 'session_year', _t.session_year, 'session_term', _t.session_term,
    'candidates', _t.candidates, 'special_printing', _t.special_printing, 'printing_notes', _t.printing_notes,
    'covers', _t.covers, 'trainer_id', _t.trainer_id,
    'trainer', (SELECT full_name FROM public.profiles WHERE user_id = _t.trainer_id),
    'administer_on', _t.administer_on, 'approved_at', _t.endorsed_at, 'last_review_id', _t.last_review_id,
    'print_status', _t.print_status, 'issue_code', _t.issue_code, 'print_count', _t.print_count,
    'stored_at', _t.stored_at, 'stored_by_name', _t.stored_by_name, 'store_location', _t.store_location,
    'issued_at', _t.issued_at, 'issued_by_name', _t.issued_by_name, 'issued_to', _t.issued_to,
    'issued_to_name', _t.issued_to_name, 'stand_in_reason', _t.stand_in_reason, 'received_at', _t.received_at,
    'files', (SELECT jsonb_agg(jsonb_build_object('kind', f.kind, 'storage_path', f.storage_path,
                        'file_name', f.file_name, 'pages', f.pages, 'copies', f.copies) ORDER BY f.kind)
                FROM public.assessment_tool_files f WHERE f.tool_id = _t.id));
$function$;

CREATE OR REPLACE FUNCTION public.print_room(p_year integer, p_term text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  d boolean := public.demo_caller();
BEGIN
  IF NOT public.is_assessment_officer() THEN
    RAISE EXCEPTION 'The print room is for the Assessment Officer.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    -- The schedule's rounds: papers in each, and how many are approved.
    'rounds', coalesce((SELECT jsonb_agg(jsonb_build_object('round_no', r.round_no, 'title', public.formative_round_title(r.round_no),
                         'starts_on', r.starts_on, 'ends_on', r.ends_on,
                         'papers', (SELECT count(*) FROM public.assessment_tools t WHERE t.demo = d AND t.session_year = p_year
                                      AND t.session_term = p_term AND t.status <> 'DRAFT' AND public.paper_round(t) = r.round_no),
                         'approved', (SELECT count(*) FROM public.assessment_tools t WHERE t.demo = d AND t.session_year = p_year
                                      AND t.session_term = p_term AND t.status = 'ENDORSED' AND public.paper_round(t) = r.round_no))
                         ORDER BY public.formative_round_order(r.round_no))
                         FROM public.assessment_rounds r JOIN public.assessment_periods pp ON pp.id = r.period_id
                        WHERE pp.demo = d AND pp.kind = 'FORMATIVE' AND pp.session_year = p_year AND pp.session_term = p_term), '[]'::jsonb),
    'period', (SELECT jsonb_build_object('id', id, 'timetable_mode', timetable_mode, 'status', status)
                 FROM public.assessment_periods
                WHERE demo = d AND kind = 'FORMATIVE' AND session_year = p_year AND session_term = p_term),
    'departments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'department', dep,
        'timetables', coalesce((SELECT jsonb_agg(jsonb_build_object('round_no', x.round_no, 'round', public.formative_round_title(x.round_no),
                          'storage_path', x.storage_path, 'file_name', x.file_name, 'uploaded_at', x.uploaded_at, 'uploaded_by', x.uploaded_by_name)
                          ORDER BY public.formative_round_order(x.round_no))
                        FROM public.assessment_timetables x
                       WHERE x.demo = d AND x.department = dep AND x.session_year = p_year AND x.session_term = p_term), '[]'::jsonb),
        'papers', coalesce((SELECT jsonb_agg(public.print_room_json(t)
                                     ORDER BY t.administer_on NULLS LAST, t.unit_code, t.class_code, t.code, t.number)
                              FROM public.assessment_tools t
                             WHERE t.demo = d AND t.status = 'ENDORSED' AND t.department = dep
                               AND t.session_year = p_year AND t.session_term = p_term), '[]'::jsonb))
        ORDER BY dep)
      FROM (SELECT DISTINCT department AS dep FROM public.assessment_tools
             WHERE demo = d AND status = 'ENDORSED' AND session_year = p_year AND session_term = p_term
            UNION
            SELECT department FROM public.assessment_timetables
             WHERE demo = d AND session_year = p_year AND session_term = p_term) s
      WHERE dep IS NOT NULL), '[]'::jsonb));
END;
$function$;

COMMIT;
