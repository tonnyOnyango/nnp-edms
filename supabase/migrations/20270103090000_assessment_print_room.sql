-- Formative assessments, step 5: the Assessment Officer's print room.
--
-- Following the TVET CDACC Assessment Centre Guide: the Assessment Officer
-- (2.2) notifies interested parties of assessment dates, keeps written papers
-- secure and stored; the responsible assessor collects the sealed papers from
-- the secure store on the day of the assessment (rule 21).
--
-- * Approved papers wait in the print room, by department, with the
--   department timetable first. The Assessment Officer may set each paper's
--   date (read from the timetable); the trainer is told.
-- * Papers are printed ahead, sealed and stored, in batches. Each paper has a
--   short issue code (and a QR code on its issue card) to find it again.
-- * On the day the paper is issued to the trainer, or to a named stand-in with
--   a reason; the collector confirms receipt in the system as well as signing
--   the card. Reprints need a reason. Everything is kept in a print log.
-- * Scripts are not tracked back: the assessor keeps candidates' evidence.

BEGIN;

-- 1. Paper state in the print room -------------------------------------------------------------
ALTER TABLE public.assessment_tools
  ADD COLUMN IF NOT EXISTS print_status text CHECK (print_status IN ('STORED', 'ISSUED')),
  ADD COLUMN IF NOT EXISTS issue_code text,
  ADD COLUMN IF NOT EXISTS print_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stored_at timestamptz,
  ADD COLUMN IF NOT EXISTS stored_by uuid,
  ADD COLUMN IF NOT EXISTS stored_by_name text,
  ADD COLUMN IF NOT EXISTS store_location text,
  ADD COLUMN IF NOT EXISTS issued_at timestamptz,
  ADD COLUMN IF NOT EXISTS issued_by uuid,
  ADD COLUMN IF NOT EXISTS issued_by_name text,
  ADD COLUMN IF NOT EXISTS issued_to uuid,
  ADD COLUMN IF NOT EXISTS issued_to_name text,
  ADD COLUMN IF NOT EXISTS stand_in_reason text,
  ADD COLUMN IF NOT EXISTS received_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS assessment_tools_issue_code ON public.assessment_tools (issue_code) WHERE issue_code IS NOT NULL;

-- A short code that reads well aloud and on paper (no 0/O, 1/I/L).
CREATE OR REPLACE FUNCTION public.new_issue_code(_prefix text)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  alphabet text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  c text;
BEGIN
  LOOP
    c := _prefix || '-';
    FOR i IN 1..5 LOOP
      c := c || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.assessment_tools WHERE issue_code = c);
  END LOOP;
  RETURN c;
END;
$$;

-- Print-room fields change only through the functions below. An approved
-- paper gets its issue code; a paper that leaves approval loses its place.
CREATE OR REPLACE FUNCTION public.assessment_tools_print_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF coalesce(current_setting('nnp.print_room', true), '') <> 'on' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.print_status := NULL; NEW.issue_code := NULL; NEW.print_count := 0;
      NEW.stored_at := NULL; NEW.stored_by := NULL; NEW.stored_by_name := NULL; NEW.store_location := NULL;
      NEW.issued_at := NULL; NEW.issued_by := NULL; NEW.issued_by_name := NULL; NEW.issued_to := NULL;
      NEW.issued_to_name := NULL; NEW.stand_in_reason := NULL; NEW.received_at := NULL;
    ELSE
      NEW.print_status := OLD.print_status; NEW.issue_code := OLD.issue_code; NEW.print_count := OLD.print_count;
      NEW.stored_at := OLD.stored_at; NEW.stored_by := OLD.stored_by; NEW.stored_by_name := OLD.stored_by_name;
      NEW.store_location := OLD.store_location; NEW.issued_at := OLD.issued_at; NEW.issued_by := OLD.issued_by;
      NEW.issued_by_name := OLD.issued_by_name; NEW.issued_to := OLD.issued_to; NEW.issued_to_name := OLD.issued_to_name;
      NEW.stand_in_reason := OLD.stand_in_reason; NEW.received_at := OLD.received_at;
      -- The date of an approved paper is the Assessment Officer's.
      IF OLD.status = 'ENDORSED' THEN NEW.administer_on := OLD.administer_on; END IF;
    END IF;
  END IF;
  IF NEW.status = 'ENDORSED' AND NEW.issue_code IS NULL THEN
    NEW.issue_code := public.new_issue_code(NEW.code || NEW.number);
  ELSIF NEW.status <> 'ENDORSED' AND TG_OP = 'UPDATE' AND OLD.status = 'ENDORSED' THEN
    NEW.print_status := NULL; NEW.received_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_zz_print ON public.assessment_tools;
CREATE TRIGGER guard_zz_print BEFORE INSERT OR UPDATE ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_print_guard();

-- Papers approved before this step get their codes now.
SELECT set_config('nnp.print_room', 'on', true);
UPDATE public.assessment_tools SET issue_code = public.new_issue_code(code || number)
 WHERE status = 'ENDORSED' AND issue_code IS NULL;
SELECT set_config('nnp.print_room', '', true);

-- 2. The print log ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.assessment_print_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tool_id uuid NOT NULL REFERENCES public.assessment_tools(id) ON DELETE CASCADE,
  demo boolean NOT NULL,
  action text NOT NULL CHECK (action IN ('DATE_SET', 'DOWNLOADED', 'PRINTED', 'REPRINTED', 'ISSUED', 'ISSUE_UNDONE', 'RECEIVED')),
  reason text,
  detail jsonb NOT NULL DEFAULT '{}',
  actor uuid,
  actor_name text,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS assessment_print_log_tool ON public.assessment_print_log (tool_id, at);
ALTER TABLE public.assessment_print_log ENABLE ROW LEVEL SECURITY;

-- The Assessment Officer (role EXAM_OFFICER) or the administrator.
CREATE OR REPLACE FUNCTION public.is_assessment_officer()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
     AND (public.has_role(auth.uid(), 'SUPER_ADMIN'::app_role) OR public.has_role_name(auth.uid(), 'EXAM_OFFICER'));
$$;
REVOKE ALL ON FUNCTION public.is_assessment_officer() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_assessment_officer() TO authenticated;

DROP POLICY IF EXISTS "print log: assessment officer" ON public.assessment_print_log;
CREATE POLICY "print log: assessment officer" ON public.assessment_print_log
  FOR SELECT TO authenticated USING (demo = public.demo_caller() AND public.is_assessment_officer());
GRANT SELECT ON public.assessment_print_log TO authenticated;

CREATE OR REPLACE FUNCTION public.print_log_add(_t public.assessment_tools, _action text, _reason text, _detail jsonb)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.assessment_print_log (tool_id, demo, action, reason, detail, actor, actor_name)
  VALUES (_t.id, _t.demo, _action, NULLIF(trim(_reason), ''), coalesce(_detail, '{}'),
          auth.uid(), (SELECT full_name FROM public.profiles WHERE user_id = auth.uid()));
$$;
REVOKE ALL ON FUNCTION public.print_log_add(public.assessment_tools, text, text, jsonb) FROM public, anon, authenticated;

-- An approved paper the caller may handle as Assessment Officer (locked for the change).
CREATE OR REPLACE FUNCTION public.print_room_paper(_id uuid)
RETURNS public.assessment_tools
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
BEGIN
  IF NOT public.is_assessment_officer() THEN
    RAISE EXCEPTION 'Only the Assessment Officer handles printing.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.assessment_tools WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR t.demo IS DISTINCT FROM public.demo_caller() OR t.status <> 'ENDORSED' THEN
    RAISE EXCEPTION 'That paper is not in the print room.' USING ERRCODE = '23514';
  END IF;
  RETURN t;
END;
$$;
REVOKE ALL ON FUNCTION public.print_room_paper(uuid) FROM public, anon, authenticated;

-- 3. The office's name ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assessment_word(_stage text, _field text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    NULLIF(trim((SELECT wording->_stage->>_field FROM public.assessment_settings WHERE id = 1)), ''),
    CASE _stage || '.' || _field
      WHEN 'HOD.office' THEN 'HOD' WHEN 'HOD.verb' THEN 'Recommend' WHEN 'HOD.done' THEN 'Recommended'
      WHEN 'IQA.office' THEN 'IQAO' WHEN 'IQA.verb' THEN 'Verify' WHEN 'IQA.done' THEN 'Verified'
      WHEN 'DP.office' THEN 'Deputy Principal' WHEN 'DP.verb' THEN 'Approve' WHEN 'DP.done' THEN 'Approved'
      WHEN 'AO.office' THEN 'Assessment Officer'
    END);
$$;

-- An approved paper reaches the trainer and the Assessment Officer.
CREATE OR REPLACE FUNCTION public.assessment_tools_next_office()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  last_stage text;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  IF NEW.status IN ('VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED') THEN
    FOR r IN SELECT DISTINCT ur.user_id FROM public.user_roles ur
              WHERE coalesce(public.is_demo_user(ur.user_id), false) = NEW.demo
                AND CASE NEW.status
                      WHEN 'VALIDATED' THEN ur.role = 'HOD'::app_role AND public.hod_manages(ur.user_id, NEW.department)
                      WHEN 'HOD_ENDORSED' THEN ur.role = 'IQA'::app_role
                      ELSE ur.role = 'DP_ACADEMICS'::app_role END LOOP
      PERFORM public.notify_once(r.user_id, 'Assessment papers waiting for you',
        format('Formative assessment papers are waiting for you to %s them.',
               lower(public.assessment_word(CASE NEW.status WHEN 'VALIDATED' THEN 'HOD' WHEN 'HOD_ENDORSED' THEN 'IQA' ELSE 'DP' END, 'verb'))),
        '/assessments/endorse');
    END LOOP;
  ELSIF NEW.status = 'ENDORSED' THEN
    last_stage := CASE WHEN NEW.dp_endorsed_at IS NULL THEN 'IQA' ELSE 'DP' END;
    PERFORM public.notify_assessment(NEW.trainer_id,
      format('%s%s %s', NEW.code, NEW.number, lower(public.assessment_word(last_stage, 'done'))),
      format('%s · class %s is %s and with the %s for printing.', NEW.unit_code, NEW.class_code,
             lower(public.assessment_word(last_stage, 'done')), public.assessment_word('AO', 'office')), '/assessments/mine');
    FOR r IN SELECT DISTINCT ur.user_id FROM public.user_roles ur
              WHERE coalesce(public.is_demo_user(ur.user_id), false) = NEW.demo AND ur.role = 'EXAM_OFFICER'::app_role LOOP
      PERFORM public.notify_once(r.user_id, 'Assessment papers to print',
        'Approved formative assessment papers are waiting in the print room.', '/assessments/print-room');
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

-- 4. What the print room shows ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.print_room_json(_t public.assessment_tools)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id', _t.id, 'label', _t.code || _t.number, 'category', _t.category, 'end_of_session', _t.end_of_session,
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
$$;
REVOKE ALL ON FUNCTION public.print_room_json(public.assessment_tools) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.print_room(p_year integer, p_term text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d boolean := public.demo_caller();
BEGIN
  IF NOT public.is_assessment_officer() THEN
    RAISE EXCEPTION 'The print room is for the Assessment Officer.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'period', (SELECT jsonb_build_object('id', id, 'timetable_mode', timetable_mode, 'status', status)
                 FROM public.assessment_periods
                WHERE demo = d AND kind = 'FORMATIVE' AND session_year = p_year AND session_term = p_term),
    'departments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'department', dep,
        'timetable', (SELECT jsonb_build_object('storage_path', x.storage_path, 'file_name', x.file_name,
                                                'uploaded_at', x.uploaded_at, 'uploaded_by', x.uploaded_by_name)
                        FROM public.assessment_timetables x
                       WHERE x.demo = d AND x.department = dep AND x.session_year = p_year AND x.session_term = p_term),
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
$$;
REVOKE ALL ON FUNCTION public.print_room(integer, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.print_room(integer, text) TO authenticated;

-- The chosen papers, for the print list and issue cards.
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
                                    ORDER BY t.department, t.administer_on NULLS LAST, t.unit_code, t.class_code, t.code, t.number)
                     FROM public.assessment_tools t
                    WHERE t.id = ANY (p_tool_ids) AND t.demo = public.demo_caller() AND t.status = 'ENDORSED'), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.print_room_papers(uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.print_room_papers(uuid[]) TO authenticated;

-- 5. What the Assessment Officer does ----------------------------------------------------------
-- The date of the assessment, read from the department timetable. The trainer is told.
CREATE OR REPLACE FUNCTION public.set_paper_dates(p_tool_ids uuid[], p_date date)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
  tid uuid;
  n integer := 0;
BEGIN
  IF p_date IS NOT NULL AND p_date < (now() AT TIME ZONE 'Africa/Nairobi')::date THEN
    RAISE EXCEPTION 'That date has passed. Choose today or a later date.' USING ERRCODE = '23514';
  END IF;
  PERFORM set_config('nnp.print_room', 'on', true);
  FOREACH tid IN ARRAY p_tool_ids LOOP
    t := public.print_room_paper(tid);
    IF t.administer_on IS NOT DISTINCT FROM p_date THEN CONTINUE; END IF;
    UPDATE public.assessment_tools SET administer_on = p_date WHERE id = t.id;
    PERFORM public.print_log_add(t, 'DATE_SET', NULL, jsonb_build_object('date', p_date, 'was', t.administer_on));
    IF p_date IS NOT NULL THEN
      PERFORM public.notify_assessment(t.trainer_id, format('%s%s is on %s', t.code, t.number, to_char(p_date, 'FMDay FMDD FMMonth')),
        format('%s · class %s: collect the sealed papers from the %s on the day.', t.unit_code, t.class_code,
               public.assessment_word('AO', 'office')), '/assessments/mine');
    END IF;
    n := n + 1;
  END LOOP;
  PERFORM set_config('nnp.print_room', '', true);
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.set_paper_dates(uuid[], date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_paper_dates(uuid[], date) TO authenticated;

-- Printed, sealed and stored. A paper printed before is printed again only with a reason.
CREATE OR REPLACE FUNCTION public.record_paper_printing(p_tool_ids uuid[], p_location text DEFAULT NULL, p_reprint_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
  tid uuid;
  who text;
  done integer := 0;
  skipped jsonb := '[]';
  reprint text := NULLIF(trim(p_reprint_reason), '');
  files jsonb;
BEGIN
  SELECT full_name INTO who FROM public.profiles WHERE user_id = auth.uid();
  PERFORM set_config('nnp.print_room', 'on', true);
  FOREACH tid IN ARRAY p_tool_ids LOOP
    t := public.print_room_paper(tid);
    SELECT jsonb_agg(jsonb_build_object('kind', f.kind, 'copies', f.copies, 'pages', f.pages)) INTO files
      FROM public.assessment_tool_files f WHERE f.tool_id = t.id;
    IF t.print_status IS NULL THEN
      UPDATE public.assessment_tools SET print_status = 'STORED', print_count = print_count + 1,
             stored_at = now(), stored_by = auth.uid(), stored_by_name = who,
             store_location = NULLIF(trim(p_location), '')
       WHERE id = t.id;
      PERFORM public.print_log_add(t, 'PRINTED', NULL, jsonb_build_object('files', files, 'location', NULLIF(trim(p_location), '')));
      PERFORM public.notify_assessment(t.trainer_id, format('%s%s printed and sealed', t.code, t.number),
        format('%s · class %s is printed, sealed and stored by the %s. Collect it on the day of the assessment%s.',
               t.unit_code, t.class_code, public.assessment_word('AO', 'office'),
               CASE WHEN t.administer_on IS NOT NULL THEN ' (' || to_char(t.administer_on, 'FMDay FMDD FMMonth') || ')' ELSE '' END),
        '/assessments/mine');
      done := done + 1;
    ELSIF reprint IS NULL THEN
      skipped := skipped || jsonb_build_object('tool', t.code || t.number || ' ' || t.unit_code, 'reason', 'already printed; a reprint needs a reason');
    ELSE
      UPDATE public.assessment_tools SET print_count = print_count + 1,
             store_location = coalesce(NULLIF(trim(p_location), ''), store_location)
       WHERE id = t.id;
      PERFORM public.print_log_add(t, 'REPRINTED', reprint, jsonb_build_object('files', files));
      done := done + 1;
    END IF;
  END LOOP;
  PERFORM set_config('nnp.print_room', '', true);
  RETURN jsonb_build_object('done', done, 'skipped', skipped);
END;
$$;
REVOKE ALL ON FUNCTION public.record_paper_printing(uuid[], text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.record_paper_printing(uuid[], text, text) TO authenticated;

-- Who may collect in place of the trainer: active staff of the same department (and same demo side).
CREATE OR REPLACE FUNCTION public.paper_stand_ins(p_tool_id uuid)
RETURNS TABLE (user_id uuid, full_name text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
BEGIN
  IF NOT public.is_assessment_officer() THEN
    RAISE EXCEPTION 'Only the Assessment Officer issues papers.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.assessment_tools WHERE id = p_tool_id AND demo = public.demo_caller();
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY
    SELECT p.user_id, p.full_name FROM public.profiles p
     WHERE p.department = t.department AND p.user_id <> t.trainer_id
       AND coalesce(p.account_status, 'APPROVED') = 'APPROVED'
       AND coalesce(public.is_demo_user(p.user_id), false) = t.demo
     ORDER BY p.full_name;
END;
$$;
REVOKE ALL ON FUNCTION public.paper_stand_ins(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.paper_stand_ins(uuid) TO authenticated;

-- Issued on the day to the trainer, or to a named stand-in with a reason.
CREATE OR REPLACE FUNCTION public.issue_paper(p_tool_id uuid, p_to uuid DEFAULT NULL, p_reason text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
  who text;
  to_user uuid;
  to_name text;
  reason text := NULLIF(trim(p_reason), '');
BEGIN
  t := public.print_room_paper(p_tool_id);
  IF t.print_status IS DISTINCT FROM 'STORED' THEN
    RAISE EXCEPTION '%: %', t.code || t.number,
      CASE WHEN t.print_status = 'ISSUED' THEN 'already issued.' ELSE 'print and store it first.' END USING ERRCODE = '23514';
  END IF;
  to_user := coalesce(p_to, t.trainer_id);
  IF to_user <> t.trainer_id THEN
    IF reason IS NULL THEN
      RAISE EXCEPTION 'Say why someone other than the trainer collects it.' USING ERRCODE = '23514';
    END IF;
    IF coalesce(public.is_demo_user(to_user), false) IS DISTINCT FROM t.demo THEN
      RAISE EXCEPTION 'Choose a member of staff.' USING ERRCODE = '23514';
    END IF;
  ELSE
    reason := NULL;
  END IF;
  SELECT full_name INTO to_name FROM public.profiles WHERE user_id = to_user;
  IF to_name IS NULL THEN RAISE EXCEPTION 'Choose a member of staff.' USING ERRCODE = '23514'; END IF;
  SELECT full_name INTO who FROM public.profiles WHERE user_id = auth.uid();

  PERFORM set_config('nnp.print_room', 'on', true);
  UPDATE public.assessment_tools SET print_status = 'ISSUED', issued_at = now(), issued_by = auth.uid(),
         issued_by_name = who, issued_to = to_user, issued_to_name = to_name, stand_in_reason = reason, received_at = NULL
   WHERE id = t.id;
  PERFORM set_config('nnp.print_room', '', true);
  PERFORM public.print_log_add(t, 'ISSUED', reason, jsonb_build_object('to', to_name, 'stand_in', to_user <> t.trainer_id));

  PERFORM public.notify_assessment(to_user, format('Confirm you received %s%s', t.code, t.number),
    format('%s · class %s: the %s issued you the sealed papers. Confirm you received them.', t.unit_code, t.class_code,
           public.assessment_word('AO', 'office')), '/assessments/received');
  IF to_user <> t.trainer_id THEN
    PERFORM public.notify_assessment(t.trainer_id, format('%s%s collected by %s', t.code, t.number, to_name),
      format('%s · class %s: %s collected the sealed papers for you (%s).', t.unit_code, t.class_code, to_name, reason),
      '/assessments/mine');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.issue_paper(uuid, uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.issue_paper(uuid, uuid, text) TO authenticated;

-- Issued by mistake: back to the store, until the collector has confirmed receipt.
CREATE OR REPLACE FUNCTION public.undo_paper_issue(p_tool_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
BEGIN
  t := public.print_room_paper(p_tool_id);
  IF t.print_status IS DISTINCT FROM 'ISSUED' THEN
    RAISE EXCEPTION 'That paper is not issued.' USING ERRCODE = '23514';
  END IF;
  IF t.received_at IS NOT NULL THEN
    RAISE EXCEPTION '% already confirmed receiving it.', t.issued_to_name USING ERRCODE = '23514';
  END IF;
  IF NULLIF(trim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Say why the issue is undone.' USING ERRCODE = '23514';
  END IF;
  PERFORM set_config('nnp.print_room', 'on', true);
  UPDATE public.assessment_tools SET print_status = 'STORED', issued_at = NULL, issued_by = NULL, issued_by_name = NULL,
         issued_to = NULL, issued_to_name = NULL, stand_in_reason = NULL
   WHERE id = t.id;
  PERFORM set_config('nnp.print_room', '', true);
  PERFORM public.print_log_add(t, 'ISSUE_UNDONE', p_reason, jsonb_build_object('was_to', t.issued_to_name));
END;
$$;
REVOKE ALL ON FUNCTION public.undo_paper_issue(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.undo_paper_issue(uuid, text) TO authenticated;

-- A file opened or downloaded for printing.
CREATE OR REPLACE FUNCTION public.log_paper_download(p_tool_id uuid, p_file text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
BEGIN
  t := public.print_room_paper(p_tool_id);
  PERFORM public.print_log_add(t, 'DOWNLOADED', NULL, jsonb_build_object('file', p_file));
END;
$$;
REVOKE ALL ON FUNCTION public.log_paper_download(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.log_paper_download(uuid, text) TO authenticated;

-- 6. The collector's side ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_issued_papers()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'label', t.code || t.number, 'unit_code', t.unit_code, 'unit_name', t.unit_name,
    'class_code', t.class_code, 'candidates', t.candidates, 'issue_code', t.issue_code,
    'administer_on', t.administer_on, 'issued_at', t.issued_at, 'issued_by_name', t.issued_by_name,
    'received_at', t.received_at, 'stand_in', t.issued_to <> t.trainer_id,
    'trainer', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id))
    ORDER BY t.received_at NULLS FIRST, t.issued_at DESC), '[]'::jsonb)
    FROM public.assessment_tools t
   WHERE t.issued_to = auth.uid() AND t.print_status = 'ISSUED'
     AND (t.received_at IS NULL OR t.received_at > now() - interval '30 days');
$$;
REVOKE ALL ON FUNCTION public.my_issued_papers() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_issued_papers() TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_paper_received(p_tool_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.assessment_tools WHERE id = p_tool_id FOR UPDATE;
  IF NOT FOUND OR t.print_status IS DISTINCT FROM 'ISSUED' OR t.issued_to IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'That paper was not issued to you.' USING ERRCODE = '42501';
  END IF;
  IF t.received_at IS NOT NULL THEN RETURN; END IF;
  PERFORM set_config('nnp.print_room', 'on', true);
  UPDATE public.assessment_tools SET received_at = now() WHERE id = t.id;
  PERFORM set_config('nnp.print_room', '', true);
  PERFORM public.print_log_add(t, 'RECEIVED', NULL, '{}');
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_paper_received(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.confirm_paper_received(uuid) TO authenticated;

COMMIT;
