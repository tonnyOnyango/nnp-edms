-- Formative assessments, step 3b: validation sittings, reviews and decisions.
--
-- Follows the CDACC validation report (one report per paper):
--   A1 header (institution, date, level, unit, venue)   from the sitting and paper
--   A2 panel (name, designation, contact, signature)     from attendance
--   A3 documents availed (yes/no)                        documents
--   checklist Part A 1.1-1.6, Part B 2.1-2.5 (yes/no)    checklist
--   A4 validity, reliability, sufficiency, currency,
--      authenticity (one line each)                       dimensions
--   B comments and recommendations                       comments
--   C decision, person responsible, due date             decision, due_on
--   D action plan                                         actions
--
-- How it runs:
-- * The Chair or Secretary opens a sitting (date, venue) and takes attendance.
--   Papers open only while the sitting is open and the whole committee is
--   present. Everyone sees the paper the Chair or Secretary has on screen.
-- * Only the Chair or Secretary records; never on their own paper.
-- * Closing the sitting asks every member present to confirm (this places
--   their name and signature on the reports). When all have confirmed:
--     No change           -> VALIDATED, on to the HOD for endorsement
--     Minor change        -> RETURNED; once corrected and resubmitted, the
--                            Chair or Secretary checks the actions and sends it
--                            on (no sitting needed)
--     Significant change  -> RETURNED; once resubmitted, validated again in full
--   Trainers are emailed: one email per returned paper (comments and action
--   plan), one summary of the papers that passed.

BEGIN;

-- 1. Paper states -------------------------------------------------------------------
ALTER TABLE public.assessment_tools DROP CONSTRAINT IF EXISTS assessment_tools_status_check;
ALTER TABLE public.assessment_tools ADD CONSTRAINT assessment_tools_status_check
  CHECK (status IN ('DRAFT', 'SUBMITTED', 'RETURNED', 'VALIDATED'));
ALTER TABLE public.assessment_tools
  ADD COLUMN IF NOT EXISTS review_mode text NOT NULL DEFAULT 'FULL' CHECK (review_mode IN ('FULL', 'MINOR_CHECK')),
  ADD COLUMN IF NOT EXISTS last_review_id uuid,
  ADD COLUMN IF NOT EXISTS validated_at timestamptz;

-- Only the committee's functions (which raise nnp.assessment_status) change
-- how a paper is checked next and its last review.
CREATE OR REPLACE FUNCTION public.assessment_tools_review_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF coalesce(current_setting('nnp.assessment_status', true), '') <> 'on' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.review_mode := 'FULL'; NEW.last_review_id := NULL; NEW.validated_at := NULL;
    ELSE
      NEW.review_mode := OLD.review_mode; NEW.last_review_id := OLD.last_review_id; NEW.validated_at := OLD.validated_at;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_review ON public.assessment_tools;
CREATE TRIGGER guard_review BEFORE INSERT OR UPDATE ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_review_guard();

-- 2. Sittings -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.validation_sittings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_id uuid NOT NULL REFERENCES public.validation_committees(id),
  demo boolean NOT NULL,
  department text NOT NULL,
  held_on date NOT NULL DEFAULT ((now() AT TIME ZONE 'Africa/Nairobi')::date),
  venue text NOT NULL CHECK (length(trim(venue)) > 0),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED', 'FINAL')),
  current_tool_id uuid REFERENCES public.assessment_tools(id) ON DELETE SET NULL,
  opened_by uuid,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  finalised_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS validation_sittings_one_unfinished
  ON public.validation_sittings (committee_id) WHERE status <> 'FINAL';
ALTER TABLE public.validation_sittings ENABLE ROW LEVEL SECURITY;

-- Who sat: a copy of the committee at the time, with attendance and confirmation.
CREATE TABLE IF NOT EXISTS public.validation_sitting_members (
  sitting_id uuid NOT NULL REFERENCES public.validation_sittings(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('CHAIR', 'SECRETARY', 'MEMBER')),
  full_name text NOT NULL,
  email text,
  present boolean NOT NULL DEFAULT false,
  confirmed_at timestamptz,
  PRIMARY KEY (sitting_id, user_id)
);
ALTER TABLE public.validation_sitting_members ENABLE ROW LEVEL SECURITY;

-- One review (validation report) per paper per sitting.
CREATE TABLE IF NOT EXISTS public.validation_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sitting_id uuid NOT NULL REFERENCES public.validation_sittings(id) ON DELETE CASCADE,
  tool_id uuid NOT NULL REFERENCES public.assessment_tools(id) ON DELETE CASCADE,
  documents jsonb NOT NULL DEFAULT '{}',
  checklist jsonb NOT NULL DEFAULT '{}',
  dimensions jsonb NOT NULL DEFAULT '{}',
  comments jsonb NOT NULL DEFAULT '[]',
  decision text CHECK (decision IN ('NO_CHANGE', 'MINOR', 'SIGNIFICANT')),
  due_on date,
  actions jsonb NOT NULL DEFAULT '[]',
  marked_copy_path text,
  marked_copy_name text,
  decided_by uuid,
  decided_at timestamptz,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT validation_reviews_one_per_sitting UNIQUE (sitting_id, tool_id)
);
CREATE INDEX IF NOT EXISTS validation_reviews_tool ON public.validation_reviews (tool_id);
ALTER TABLE public.validation_reviews ENABLE ROW LEVEL SECURITY;

-- The Chair's or Secretary's check of minor corrections (no sitting).
CREATE TABLE IF NOT EXISTS public.validation_followups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tool_id uuid NOT NULL REFERENCES public.assessment_tools(id) ON DELETE CASCADE,
  review_id uuid REFERENCES public.validation_reviews(id) ON DELETE SET NULL,
  outcome text NOT NULL CHECK (outcome IN ('PASSED', 'RETURNED', 'FULL')),
  note text,
  checked_by uuid NOT NULL,
  checked_by_name text,
  checked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.validation_followups ENABLE ROW LEVEL SECURITY;

-- Emails waiting to be sent by the assessment-mail function.
CREATE TABLE IF NOT EXISTS public.assessment_mail_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  demo boolean NOT NULL,
  to_user uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('RETURNED', 'PASSED')),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  error text
);
ALTER TABLE public.assessment_mail_outbox ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.assessment_mail_outbox TO service_role;

-- 3. Who can see what ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.committee_role_of(_committee_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.validation_committee_members WHERE committee_id = _committee_id AND user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.committee_role_of(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.committee_role_of(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_see_sitting(_sitting_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.validation_sittings s
                  WHERE s.id = _sitting_id
                    AND (public.is_committee_member(s.committee_id)
                         OR EXISTS (SELECT 1 FROM public.validation_sitting_members m WHERE m.sitting_id = s.id AND m.user_id = auth.uid())
                         OR public.can_manage_committees(s.department, s.demo)));
$$;
REVOKE ALL ON FUNCTION public.can_see_sitting(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_see_sitting(uuid) TO authenticated, service_role;

-- True when the sitting is open and everyone on it is present.
CREATE OR REPLACE FUNCTION public.sitting_in_session(_sitting_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.validation_sittings s WHERE s.id = _sitting_id AND s.status = 'OPEN')
     AND NOT EXISTS (SELECT 1 FROM public.validation_sitting_members m WHERE m.sitting_id = _sitting_id AND NOT m.present);
$$;
REVOKE ALL ON FUNCTION public.sitting_in_session(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.sitting_in_session(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "See sittings" ON public.validation_sittings;
CREATE POLICY "See sittings" ON public.validation_sittings
  FOR SELECT TO authenticated USING ((SELECT public.can_see_sitting(id)));
DROP POLICY IF EXISTS "See sitting members" ON public.validation_sitting_members;
CREATE POLICY "See sitting members" ON public.validation_sitting_members
  FOR SELECT TO authenticated USING ((SELECT public.can_see_sitting(sitting_id)));
-- Reviews: the committee and HOD; the paper's trainer once the sitting is final.
DROP POLICY IF EXISTS "See reviews" ON public.validation_reviews;
CREATE POLICY "See reviews" ON public.validation_reviews
  FOR SELECT TO authenticated USING (
    (SELECT public.can_see_sitting(sitting_id))
    OR EXISTS (SELECT 1 FROM public.assessment_tools t JOIN public.validation_sittings s ON s.id = sitting_id
                WHERE t.id = tool_id AND t.trainer_id = auth.uid() AND s.status = 'FINAL'));
DROP POLICY IF EXISTS "See follow-ups" ON public.validation_followups;
CREATE POLICY "See follow-ups" ON public.validation_followups
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.assessment_tools t WHERE t.id = tool_id
             AND (t.trainer_id = auth.uid() OR public.is_committee_member(t.committee_id)
                  OR public.can_manage_committees(t.department, t.demo))));
GRANT SELECT ON public.validation_sittings, public.validation_sitting_members,
                public.validation_reviews, public.validation_followups TO authenticated;
GRANT ALL ON public.validation_sittings, public.validation_sitting_members,
             public.validation_reviews, public.validation_followups TO service_role;

-- Papers: committee members may open them while a sitting of their committee
-- is in session (everyone present); the Chair and Secretary also while
-- checking minor corrections.
CREATE OR REPLACE FUNCTION public.can_view_assessment_tool(_tool_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.assessment_tools t
     WHERE t.id = _tool_id
       AND (
         t.trainer_id = auth.uid()
         OR (t.demo = public.demo_caller() AND (
               public.has_role(auth.uid(), 'SUPER_ADMIN'::app_role)
               OR (t.status <> 'DRAFT' AND public.hod_manages(auth.uid(), t.department))
             ))
         OR (t.status = 'SUBMITTED' AND t.committee_id IS NOT NULL AND public.is_committee_member(t.committee_id)
             AND EXISTS (SELECT 1 FROM public.validation_sittings s
                          WHERE s.committee_id = t.committee_id AND public.sitting_in_session(s.id)))
         OR (t.status = 'SUBMITTED' AND t.review_mode = 'MINOR_CHECK'
             AND public.committee_role_of(t.committee_id) IN ('CHAIR', 'SECRETARY'))
       )
  );
$$;

-- The Chair or Secretary may add a marked-up copy during the sitting.
DROP POLICY IF EXISTS "Vault: committee adds marked copies" ON storage.objects;
CREATE POLICY "Vault: committee adds marked copies" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'assessment-vault'
              AND split_part(name, '/', 2) LIKE 'marked-%'
              AND EXISTS (SELECT 1 FROM public.assessment_tools t
                           JOIN public.validation_sittings s ON s.committee_id = t.committee_id
                          WHERE t.id = public.vault_tool_of(name) AND t.status = 'SUBMITTED'
                            AND public.sitting_in_session(s.id)
                            AND public.committee_role_of(t.committee_id) IN ('CHAIR', 'SECRETARY')));
-- Marked copies are read by whoever may read the review.
DROP POLICY IF EXISTS "Vault: read marked copies" ON storage.objects;
CREATE POLICY "Vault: read marked copies" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'assessment-vault' AND split_part(name, '/', 2) LIKE 'marked-%'
         AND EXISTS (SELECT 1 FROM public.validation_reviews r WHERE r.marked_copy_path = name));

-- 4. Opening a sitting and attendance ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.open_sitting(p_committee_id uuid, p_venue text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c public.validation_committees%ROWTYPE;
  reason text;
  sid uuid;
BEGIN
  SELECT * INTO c FROM public.validation_committees WHERE id = p_committee_id;
  IF NOT FOUND OR coalesce(public.committee_role_of(c.id), '') NOT IN ('CHAIR', 'SECRETARY') THEN
    RAISE EXCEPTION 'Only the Chair or Secretary can start a sitting.' USING ERRCODE = '42501';
  END IF;
  reason := public.committee_not_ready_reason(c.id);
  IF reason IS NOT NULL THEN
    RAISE EXCEPTION '% is not ready: %. Ask your HOD.', c.name, lower(reason) USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.validation_sittings WHERE committee_id = c.id AND status <> 'FINAL') THEN
    RAISE EXCEPTION 'This committee already has a sitting in progress.' USING ERRCODE = '23514';
  END IF;
  INSERT INTO public.validation_sittings (committee_id, demo, department, venue, opened_by)
  VALUES (c.id, c.demo, c.department, regexp_replace(trim(p_venue), '\s+', ' ', 'g'), auth.uid())
  RETURNING id INTO sid;
  INSERT INTO public.validation_sitting_members (sitting_id, user_id, role, full_name, email, present)
  SELECT sid, m.user_id, m.role, coalesce(p.full_name, p.email, ''), p.email, m.user_id = auth.uid()
    FROM public.validation_committee_members m JOIN public.profiles p ON p.user_id = m.user_id
   WHERE m.committee_id = c.id;
  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('VALIDATION_SITTING_OPENED', auth.uid(), jsonb_build_object('sitting_id', sid, 'committee', c.name, 'demo', c.demo));
  RETURN sid;
END;
$$;
REVOKE ALL ON FUNCTION public.open_sitting(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.open_sitting(uuid, text) TO authenticated;

-- The Chair or Secretary of a sitting's committee, or an error.
CREATE OR REPLACE FUNCTION public.sitting_recorder(_sitting_id uuid, _need_status text)
RETURNS public.validation_sittings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.validation_sittings%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.validation_sittings WHERE id = _sitting_id FOR UPDATE;
  IF NOT FOUND OR coalesce(public.committee_role_of(s.committee_id), '') NOT IN ('CHAIR', 'SECRETARY') THEN
    RAISE EXCEPTION 'Only the Chair or Secretary can do this.' USING ERRCODE = '42501';
  END IF;
  IF s.status <> _need_status THEN
    RAISE EXCEPTION 'The sitting is %.', lower(CASE s.status WHEN 'FINAL' THEN 'finished' ELSE s.status END) USING ERRCODE = '23514';
  END IF;
  RETURN s;
END;
$$;
REVOKE ALL ON FUNCTION public.sitting_recorder(uuid, text) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_sitting_attendance(p_sitting_id uuid, p_user_id uuid, p_present boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.sitting_recorder(p_sitting_id, 'OPEN');
  UPDATE public.validation_sitting_members SET present = p_present
   WHERE sitting_id = p_sitting_id AND user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not on this committee.' USING ERRCODE = '23514'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.set_sitting_attendance(uuid, uuid, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_sitting_attendance(uuid, uuid, boolean) TO authenticated;

-- 5. The paper on screen and its review --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.show_sitting_paper(p_sitting_id uuid, p_tool_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.validation_sittings%ROWTYPE;
  t public.assessment_tools%ROWTYPE;
BEGIN
  s := public.sitting_recorder(p_sitting_id, 'OPEN');
  IF NOT public.sitting_in_session(s.id) THEN
    RAISE EXCEPTION 'Papers open once the whole committee is marked present.' USING ERRCODE = '23514';
  END IF;
  IF p_tool_id IS NOT NULL THEN
    SELECT * INTO t FROM public.assessment_tools WHERE id = p_tool_id;
    IF NOT FOUND OR t.committee_id <> s.committee_id OR t.status <> 'SUBMITTED' OR t.review_mode <> 'FULL' THEN
      RAISE EXCEPTION 'That paper is not waiting for this committee.' USING ERRCODE = '23514';
    END IF;
    INSERT INTO public.validation_reviews (sitting_id, tool_id, documents, updated_by)
    VALUES (s.id, t.id, '{"tools": true, "checklist": true}', auth.uid())
    ON CONFLICT (sitting_id, tool_id) DO NOTHING;
  END IF;
  UPDATE public.validation_sittings SET current_tool_id = p_tool_id WHERE id = s.id;
END;
$$;
REVOKE ALL ON FUNCTION public.show_sitting_paper(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.show_sitting_paper(uuid, uuid) TO authenticated;

-- Saves what the Chair or Secretary has entered for a paper (as they go).
-- p_data may hold documents, checklist, dimensions, comments, decision,
-- due_on, actions and marked_copy_path / marked_copy_name.
CREATE OR REPLACE FUNCTION public.save_validation_review(p_sitting_id uuid, p_tool_id uuid, p_data jsonb)
RETURNS public.validation_reviews
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.validation_sittings%ROWTYPE;
  t public.assessment_tools%ROWTYPE;
  r public.validation_reviews%ROWTYPE;
  dec text;
BEGIN
  s := public.sitting_recorder(p_sitting_id, 'OPEN');
  IF NOT public.sitting_in_session(s.id) THEN
    RAISE EXCEPTION 'Decisions are recorded with the whole committee present.' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO t FROM public.assessment_tools WHERE id = p_tool_id;
  IF NOT FOUND OR t.committee_id <> s.committee_id OR t.status <> 'SUBMITTED' THEN
    RAISE EXCEPTION 'That paper is not waiting for this committee.' USING ERRCODE = '23514';
  END IF;
  IF t.trainer_id = auth.uid() THEN
    RAISE EXCEPTION 'This is your own paper. The other recorder (Chair or Secretary) records it.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.validation_reviews WHERE sitting_id = s.id AND tool_id = t.id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Open the paper first.' USING ERRCODE = '23514';
  END IF;

  IF p_data ? 'documents' THEN r.documents := coalesce(p_data->'documents', '{}'); END IF;
  IF p_data ? 'checklist' THEN r.checklist := coalesce(p_data->'checklist', '{}'); END IF;
  IF p_data ? 'dimensions' THEN r.dimensions := coalesce(p_data->'dimensions', '{}'); END IF;
  IF p_data ? 'comments' THEN r.comments := coalesce(p_data->'comments', '[]'); END IF;
  IF p_data ? 'actions' THEN r.actions := coalesce(p_data->'actions', '[]'); END IF;
  IF p_data ? 'due_on' THEN r.due_on := NULLIF(p_data->>'due_on', '')::date; END IF;
  IF p_data ? 'marked_copy_path' THEN
    IF NULLIF(p_data->>'marked_copy_path', '') IS NOT NULL
       AND split_part(p_data->>'marked_copy_path', '/', 1) <> t.id::text THEN
      RAISE EXCEPTION 'The marked copy must belong to this paper.' USING ERRCODE = '23514';
    END IF;
    r.marked_copy_path := NULLIF(p_data->>'marked_copy_path', '');
    r.marked_copy_name := NULLIF(p_data->>'marked_copy_name', '');
  END IF;
  IF p_data ? 'decision' THEN
    dec := NULLIF(p_data->>'decision', '');
    IF dec IS NOT NULL THEN
      IF dec NOT IN ('NO_CHANGE', 'MINOR', 'SIGNIFICANT') THEN
        RAISE EXCEPTION 'Choose No change, Minor change or Significant change.' USING ERRCODE = '23514';
      END IF;
      IF dec <> 'NO_CHANGE' AND (r.due_on IS NULL OR jsonb_array_length(r.actions) = 0) THEN
        RAISE EXCEPTION 'A change needs at least one action and a due date.' USING ERRCODE = '23514';
      END IF;
      IF r.due_on IS NOT NULL AND r.due_on < (now() AT TIME ZONE 'Africa/Nairobi')::date THEN
        RAISE EXCEPTION 'The due date has passed.' USING ERRCODE = '23514';
      END IF;
      r.decided_by := auth.uid(); r.decided_at := now();
    ELSE
      r.decided_by := NULL; r.decided_at := NULL;
    END IF;
    r.decision := dec;
  END IF;
  IF r.decision = 'NO_CHANGE' THEN r.due_on := NULL; r.actions := '[]'; END IF;

  UPDATE public.validation_reviews SET
    documents = r.documents, checklist = r.checklist, dimensions = r.dimensions, comments = r.comments,
    actions = r.actions, due_on = r.due_on, decision = r.decision, decided_by = r.decided_by,
    decided_at = r.decided_at, marked_copy_path = r.marked_copy_path, marked_copy_name = r.marked_copy_name,
    updated_by = auth.uid(), updated_at = now()
   WHERE id = r.id RETURNING * INTO r;
  RETURN r;
END;
$$;
REVOKE ALL ON FUNCTION public.save_validation_review(uuid, uuid, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_validation_review(uuid, uuid, jsonb) TO authenticated;

-- 6. Closing, confirming and finishing ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public.close_sitting(p_sitting_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.validation_sittings%ROWTYPE;
  n integer;
  r record;
BEGIN
  s := public.sitting_recorder(p_sitting_id, 'OPEN');
  -- Papers looked at without a decision stay waiting for the next sitting.
  DELETE FROM public.validation_reviews WHERE sitting_id = s.id AND decision IS NULL;
  SELECT count(*) INTO n FROM public.validation_reviews WHERE sitting_id = s.id;
  IF n = 0 THEN
    DELETE FROM public.validation_sittings WHERE id = s.id;
    RETURN 'CANCELLED';
  END IF;
  UPDATE public.validation_sittings SET status = 'CLOSED', closed_at = now(), current_tool_id = NULL WHERE id = s.id;
  FOR r IN SELECT user_id FROM public.validation_sitting_members WHERE sitting_id = s.id AND present LOOP
    PERFORM public.notify_assessment(r.user_id, 'Confirm the validation sitting',
      format('%s paper%s decided on %s. Confirm to sign the validation reports.', n, CASE WHEN n > 1 THEN 's' ELSE '' END,
             to_char(s.held_on, 'DD Mon YYYY')),
      '/committee/sitting/' || s.id);
  END LOOP;
  RETURN 'CLOSED';
END;
$$;
REVOKE ALL ON FUNCTION public.close_sitting(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.close_sitting(uuid) TO authenticated;

-- Back to work before everyone has confirmed (e.g. a correction is needed).
CREATE OR REPLACE FUNCTION public.reopen_sitting(p_sitting_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.validation_sittings%ROWTYPE;
BEGIN
  s := public.sitting_recorder(p_sitting_id, 'CLOSED');
  UPDATE public.validation_sittings SET status = 'OPEN', closed_at = NULL WHERE id = s.id;
  UPDATE public.validation_sitting_members SET confirmed_at = NULL WHERE sitting_id = s.id;
END;
$$;
REVOKE ALL ON FUNCTION public.reopen_sitting(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.reopen_sitting(uuid) TO authenticated;

-- Applies the decisions once every member present has confirmed.
CREATE OR REPLACE FUNCTION public.finalise_sitting(_sitting_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.validation_sittings%ROWTYPE;
  r record;
  passed jsonb;
BEGIN
  SELECT * INTO s FROM public.validation_sittings WHERE id = _sitting_id FOR UPDATE;
  PERFORM set_config('nnp.assessment_status', 'on', true);
  FOR r IN SELECT v.*, t.trainer_id, t.code, t.number, t.unit_code, t.unit_name, t.class_code, t.demo AS tdemo
             FROM public.validation_reviews v JOIN public.assessment_tools t ON t.id = v.tool_id
            WHERE v.sitting_id = s.id LOOP
    IF r.decision = 'NO_CHANGE' THEN
      UPDATE public.assessment_tools SET status = 'VALIDATED', validated_at = now(), last_review_id = r.id,
             review_mode = 'FULL' WHERE id = r.tool_id;
    ELSE
      UPDATE public.assessment_tools SET status = 'RETURNED', last_review_id = r.id,
             review_mode = CASE WHEN r.decision = 'MINOR' THEN 'MINOR_CHECK' ELSE 'FULL' END WHERE id = r.tool_id;
      PERFORM public.notify_assessment(r.trainer_id,
        format('%s%s returned by the validation committee', r.code, r.number),
        format('%s change. Correct it by %s and submit it again.',
               CASE r.decision WHEN 'MINOR' THEN 'Minor' ELSE 'Significant' END, to_char(r.due_on, 'DD Mon YYYY')),
        '/assessments/mine');
      INSERT INTO public.assessment_mail_outbox (demo, to_user, kind, payload)
      VALUES (r.tdemo, r.trainer_id, 'RETURNED', jsonb_build_object(
        'review_id', r.id, 'tool', r.code || r.number, 'unit_code', r.unit_code, 'unit_name', r.unit_name,
        'class_code', r.class_code, 'decision', r.decision, 'due_on', r.due_on, 'comments', r.comments,
        'actions', r.actions, 'held_on', s.held_on));
    END IF;
  END LOOP;
  -- One summary per trainer of the papers that passed.
  FOR r IN SELECT t.trainer_id, t.demo AS tdemo,
                  jsonb_agg(jsonb_build_object('review_id', v.id, 'tool', t.code || t.number, 'unit_code', t.unit_code,
                                               'unit_name', t.unit_name, 'class_code', t.class_code)) AS papers
             FROM public.validation_reviews v JOIN public.assessment_tools t ON t.id = v.tool_id
            WHERE v.sitting_id = s.id AND v.decision = 'NO_CHANGE'
            GROUP BY t.trainer_id, t.demo LOOP
    PERFORM public.notify_assessment(r.trainer_id, 'Papers passed validation',
      format('%s paper%s passed validation and went to the HOD for endorsement.',
             jsonb_array_length(r.papers), CASE WHEN jsonb_array_length(r.papers) > 1 THEN 's' ELSE '' END),
      '/assessments/mine');
    INSERT INTO public.assessment_mail_outbox (demo, to_user, kind, payload)
    VALUES (r.tdemo, r.trainer_id, 'PASSED', jsonb_build_object('papers', r.papers, 'held_on', s.held_on));
  END LOOP;
  PERFORM set_config('nnp.assessment_status', '', true);
  UPDATE public.validation_sittings SET status = 'FINAL', finalised_at = now() WHERE id = s.id;
  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('VALIDATION_SITTING_FINAL', auth.uid(), jsonb_build_object('sitting_id', s.id, 'demo', s.demo,
          'decisions', (SELECT jsonb_object_agg(t.code || t.number || ' ' || t.unit_code, v.decision)
                          FROM public.validation_reviews v JOIN public.assessment_tools t ON t.id = v.tool_id
                         WHERE v.sitting_id = s.id)));
END;
$$;
REVOKE ALL ON FUNCTION public.finalise_sitting(uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.confirm_sitting(p_sitting_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.validation_sittings%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.validation_sittings WHERE id = p_sitting_id FOR UPDATE;
  IF NOT FOUND OR s.status <> 'CLOSED' THEN
    RAISE EXCEPTION 'This sitting is not waiting for confirmation.' USING ERRCODE = '23514';
  END IF;
  UPDATE public.validation_sitting_members SET confirmed_at = coalesce(confirmed_at, now())
   WHERE sitting_id = s.id AND user_id = auth.uid() AND present;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only members present at the sitting confirm it.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.validation_sitting_members
                  WHERE sitting_id = s.id AND present AND confirmed_at IS NULL) THEN
    PERFORM public.finalise_sitting(s.id);
    RETURN 'FINAL';
  END IF;
  RETURN 'CONFIRMED';
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_sitting(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.confirm_sitting(uuid) TO authenticated;

-- 7. Minor corrections: checked by the Chair or Secretary, no sitting ---------------------------
CREATE OR REPLACE FUNCTION public.check_minor_corrections(p_tool_id uuid, p_outcome text, p_note text)
RETURNS public.assessment_tools
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
  v public.validation_reviews%ROWTYPE;
  who text;
BEGIN
  SELECT * INTO t FROM public.assessment_tools WHERE id = p_tool_id FOR UPDATE;
  IF NOT FOUND OR coalesce(public.committee_role_of(t.committee_id), '') NOT IN ('CHAIR', 'SECRETARY') THEN
    RAISE EXCEPTION 'Only the Chair or Secretary can check corrections.' USING ERRCODE = '42501';
  END IF;
  IF t.trainer_id = auth.uid() THEN
    RAISE EXCEPTION 'This is your own paper. The other recorder (Chair or Secretary) checks it.' USING ERRCODE = '42501';
  END IF;
  IF t.status <> 'SUBMITTED' OR t.review_mode <> 'MINOR_CHECK' THEN
    RAISE EXCEPTION 'This paper is not waiting for a check of minor corrections.' USING ERRCODE = '23514';
  END IF;
  IF p_outcome NOT IN ('PASSED', 'RETURNED', 'FULL') THEN
    RAISE EXCEPTION 'Choose an outcome.' USING ERRCODE = '23514';
  END IF;
  IF p_outcome <> 'PASSED' AND coalesce(trim(p_note), '') = '' THEN
    RAISE EXCEPTION 'Say what still needs correcting.' USING ERRCODE = '23514';
  END IF;
  SELECT full_name INTO who FROM public.profiles WHERE user_id = auth.uid();
  SELECT * INTO v FROM public.validation_reviews WHERE id = t.last_review_id;
  INSERT INTO public.validation_followups (tool_id, review_id, outcome, note, checked_by, checked_by_name)
  VALUES (t.id, t.last_review_id, p_outcome, NULLIF(trim(p_note), ''), auth.uid(), who);

  PERFORM set_config('nnp.assessment_status', 'on', true);
  IF p_outcome = 'PASSED' THEN
    UPDATE public.assessment_tools SET status = 'VALIDATED', validated_at = now(), review_mode = 'FULL'
     WHERE id = t.id RETURNING * INTO t;
    PERFORM public.notify_assessment(t.trainer_id, 'Papers passed validation',
      format('%s%s: corrections accepted. It went to the HOD for endorsement.', t.code, t.number), '/assessments/mine');
    INSERT INTO public.assessment_mail_outbox (demo, to_user, kind, payload)
    VALUES (t.demo, t.trainer_id, 'PASSED', jsonb_build_object('papers', jsonb_build_array(jsonb_build_object(
      'review_id', t.last_review_id, 'tool', t.code || t.number, 'unit_code', t.unit_code,
      'unit_name', t.unit_name, 'class_code', t.class_code)), 'held_on', (now() AT TIME ZONE 'Africa/Nairobi')::date,
      'corrections', true));
  ELSIF p_outcome = 'RETURNED' THEN
    UPDATE public.assessment_tools SET status = 'RETURNED' WHERE id = t.id RETURNING * INTO t;
    PERFORM public.notify_assessment(t.trainer_id, format('%s%s returned again', t.code, t.number),
      trim(p_note), '/assessments/mine');
    INSERT INTO public.assessment_mail_outbox (demo, to_user, kind, payload)
    VALUES (t.demo, t.trainer_id, 'RETURNED', jsonb_build_object(
      'review_id', t.last_review_id, 'tool', t.code || t.number, 'unit_code', t.unit_code, 'unit_name', t.unit_name,
      'class_code', t.class_code, 'decision', 'MINOR', 'due_on', v.due_on, 'comments', jsonb_build_array(trim(p_note)),
      'actions', v.actions, 'held_on', (now() AT TIME ZONE 'Africa/Nairobi')::date, 'again', true));
  ELSE
    -- Needs the full committee after all: waits for the next sitting.
    UPDATE public.assessment_tools SET review_mode = 'FULL' WHERE id = t.id RETURNING * INTO t;
  END IF;
  PERFORM set_config('nnp.assessment_status', '', true);
  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('ASSESSMENT_MINOR_CHECK', auth.uid(), jsonb_build_object('tool_id', t.id, 'tool', t.code || t.number,
          'outcome', p_outcome, 'demo', t.demo));
  RETURN t;
END;
$$;
REVOKE ALL ON FUNCTION public.check_minor_corrections(uuid, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.check_minor_corrections(uuid, text, text) TO authenticated;

-- 8. Resubmitting a returned paper goes back to its committee --------------------------------
CREATE OR REPLACE FUNCTION public.submit_assessment_tool(p_tool_id uuid)
RETURNS public.assessment_tools
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
  missing text[] := '{}';
  has_tool boolean; has_guide boolean; has_list boolean;
  no_pages boolean;
  was_returned boolean;
  r record;
BEGIN
  SELECT * INTO t FROM public.assessment_tools WHERE id = p_tool_id FOR UPDATE;
  IF NOT FOUND OR t.trainer_id <> auth.uid() THEN
    RAISE EXCEPTION 'Assessment not found.' USING ERRCODE = '42501';
  END IF;
  IF t.status NOT IN ('DRAFT', 'RETURNED') THEN
    RAISE EXCEPTION '% is already submitted.', t.code || t.number USING ERRCODE = '23514';
  END IF;
  IF NOT public.can_edit_assessment_tool(t.id) THEN
    RAISE EXCEPTION 'Formative assessment submissions are not open for this term.' USING ERRCODE = '23514';
  END IF;
  was_returned := t.status = 'RETURNED';

  SELECT bool_or(kind = 'CANDIDATE_TOOL'), bool_or(kind = 'ASSESSOR_GUIDE'), bool_or(kind = 'CHECKLIST'),
         bool_or(pages IS NULL)
    INTO has_tool, has_guide, has_list, no_pages
    FROM public.assessment_tool_files WHERE tool_id = t.id;
  IF NOT coalesce(has_tool, false) THEN missing := array_append(missing, 'the candidate''s tool'); END IF;
  IF t.category = 'WRITTEN' AND NOT coalesce(has_guide, false) THEN missing := array_append(missing, 'the assessor''s guide'); END IF;
  IF t.category <> 'WRITTEN' AND NOT coalesce(has_list, false) THEN
    missing := array_append(missing, CASE WHEN t.category = 'ORAL' THEN 'the oral checklist' ELSE 'the observation checklist' END);
  END IF;
  IF cardinality(missing) > 0 THEN
    RAISE EXCEPTION 'Attach % before submitting.', array_to_string(missing, ' and ') USING ERRCODE = '23514';
  END IF;
  IF coalesce(no_pages, false) THEN
    RAISE EXCEPTION 'Enter the number of pages for each paper before submitting.' USING ERRCODE = '23514';
  END IF;

  PERFORM set_config('nnp.assessment_status', 'on', true);
  UPDATE public.assessment_tools SET status = 'SUBMITTED', submitted_at = now()
   WHERE id = t.id RETURNING * INTO t;
  PERFORM set_config('nnp.assessment_status', '', true);
  IF t.committee_id IS NULL THEN
    PERFORM public.route_assessment_tool(t.id);
  ELSIF was_returned THEN
    FOR r IN SELECT user_id FROM public.validation_committee_members
              WHERE committee_id = t.committee_id AND role IN ('CHAIR', 'SECRETARY') AND user_id <> t.trainer_id LOOP
      PERFORM public.notify_assessment(r.user_id,
        CASE WHEN t.review_mode = 'MINOR_CHECK' THEN 'Minor corrections to check' ELSE 'Corrected paper for validation' END,
        format('%s%s · %s · class %s is back with corrections.', t.code, t.number, t.unit_code, t.class_code), '/committee');
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES (CASE WHEN was_returned THEN 'ASSESSMENT_TOOL_RESUBMITTED' ELSE 'ASSESSMENT_TOOL_SUBMITTED' END, auth.uid(),
          jsonb_build_object('tool_id', t.id, 'tool', t.code || t.number, 'unit_code', t.unit_code,
                             'class_code', t.class_code, 'candidates', t.candidates, 'demo', t.demo));
  SELECT * INTO t FROM public.assessment_tools WHERE id = t.id;
  RETURN t;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_assessment_tool(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.submit_assessment_tool(uuid) TO authenticated;

-- 9. What the screens read ---------------------------------------------------------------------
-- A member's committees, now with the sitting in progress and minor checks.
CREATE OR REPLACE FUNCTION public.my_committees()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'department', c.department, 'sections', to_jsonb(c.sections),
    'my_role', me.role, 'not_ready', public.committee_not_ready_reason(c.id),
    'members', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role,
                            'full_name', p.full_name, 'section', p.section)
                          ORDER BY CASE m.role WHEN 'CHAIR' THEN 0 WHEN 'SECRETARY' THEN 1 ELSE 2 END, p.full_name)
                         FROM public.validation_committee_members m JOIN public.profiles p ON p.user_id = m.user_id
                        WHERE m.committee_id = c.id), '[]'::jsonb),
    'papers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'label', t.code || t.number,
                            'unit_code', t.unit_code, 'unit_name', t.unit_name, 'class_code', t.class_code,
                            'status', t.status, 'review_mode', t.review_mode, 'submitted_at', t.submitted_at,
                            'mine', t.trainer_id = auth.uid())
                          ORDER BY t.submitted_at)
                         FROM public.assessment_tools t
                        WHERE t.committee_id = c.id AND t.status = 'SUBMITTED'), '[]'::jsonb),
    'sitting', (SELECT jsonb_build_object('id', s.id, 'status', s.status, 'held_on', s.held_on, 'venue', s.venue,
                         'i_confirmed', (SELECT sm.confirmed_at IS NOT NULL FROM public.validation_sitting_members sm
                                          WHERE sm.sitting_id = s.id AND sm.user_id = auth.uid()),
                         'i_present', (SELECT sm.present FROM public.validation_sitting_members sm
                                        WHERE sm.sitting_id = s.id AND sm.user_id = auth.uid()))
                  FROM public.validation_sittings s WHERE s.committee_id = c.id AND s.status <> 'FINAL'),
    'last_venue', (SELECT s.venue FROM public.validation_sittings s WHERE s.committee_id = c.id
                    ORDER BY s.opened_at DESC LIMIT 1),
    'past', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'held_on', s.held_on, 'venue', s.venue,
                          'papers', (SELECT count(*) FROM public.validation_reviews v WHERE v.sitting_id = s.id))
                        ORDER BY s.held_on DESC)
                       FROM (SELECT * FROM public.validation_sittings WHERE committee_id = c.id AND status = 'FINAL'
                              ORDER BY held_on DESC LIMIT 10) s), '[]'::jsonb))
    ORDER BY c.name), '[]'::jsonb)
  FROM public.validation_committees c
  JOIN public.validation_committee_members me ON me.committee_id = c.id AND me.user_id = auth.uid()
  WHERE c.active;
$$;

-- Everything the sitting screen shows. Papers' files are listed only while
-- the sitting is in session (and the vault enforces the same).
CREATE OR REPLACE FUNCTION public.sitting_view(p_sitting_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.validation_sittings%ROWTYPE;
  live boolean;
BEGIN
  SELECT * INTO s FROM public.validation_sittings WHERE id = p_sitting_id;
  IF NOT FOUND OR NOT public.can_see_sitting(s.id) THEN
    RAISE EXCEPTION 'Sitting not found.' USING ERRCODE = '42501';
  END IF;
  live := public.sitting_in_session(s.id);
  RETURN jsonb_build_object(
    'id', s.id, 'status', s.status, 'held_on', s.held_on, 'venue', s.venue, 'in_session', live,
    'current_tool_id', s.current_tool_id, 'committee_id', s.committee_id,
    'committee', (SELECT name FROM public.validation_committees WHERE id = s.committee_id),
    'department', s.department,
    'my_role', public.committee_role_of(s.committee_id),
    'members', (SELECT jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role, 'full_name', m.full_name,
                  'present', m.present, 'confirmed_at', m.confirmed_at, 'me', m.user_id = auth.uid())
                  ORDER BY CASE m.role WHEN 'CHAIR' THEN 0 WHEN 'SECRETARY' THEN 1 ELSE 2 END, m.full_name)
                FROM public.validation_sitting_members m WHERE m.sitting_id = s.id),
    'papers', coalesce((SELECT jsonb_agg(jsonb_build_object(
                'id', t.id, 'label', t.code || t.number, 'category', t.category, 'unit_code', t.unit_code,
                'unit_name', t.unit_name, 'class_code', t.class_code, 'level', t.level, 'unit_type', t.unit_type,
                'candidates', t.candidates, 'covers', t.covers, 'mine', t.trainer_id = auth.uid(),
                'trainer', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id),
                'files', CASE WHEN live THEN (SELECT jsonb_agg(jsonb_build_object('kind', f.kind, 'storage_path', f.storage_path,
                                    'file_name', f.file_name, 'pages', f.pages) ORDER BY f.kind)
                                FROM public.assessment_tool_files f WHERE f.tool_id = t.id) END,
                'review', (SELECT to_jsonb(v) FROM public.validation_reviews v WHERE v.sitting_id = s.id AND v.tool_id = t.id))
              ORDER BY t.submitted_at)
              FROM public.assessment_tools t
             WHERE (s.status = 'OPEN' AND t.committee_id = s.committee_id AND t.status = 'SUBMITTED' AND t.review_mode = 'FULL')
                OR EXISTS (SELECT 1 FROM public.validation_reviews v WHERE v.sitting_id = s.id AND v.tool_id = t.id)), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.sitting_view(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.sitting_view(uuid) TO authenticated;

-- Papers back with minor corrections, for the Chair or Secretary to check.
CREATE OR REPLACE FUNCTION public.minor_checks(p_committee_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'label', t.code || t.number, 'unit_code', t.unit_code, 'unit_name', t.unit_name,
    'class_code', t.class_code, 'mine', t.trainer_id = auth.uid(), 'submitted_at', t.submitted_at,
    'trainer', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id),
    'review', (SELECT jsonb_build_object('id', v.id, 'comments', v.comments, 'actions', v.actions, 'due_on', v.due_on,
                       'marked_copy_path', v.marked_copy_path, 'marked_copy_name', v.marked_copy_name)
                 FROM public.validation_reviews v WHERE v.id = t.last_review_id),
    'files', (SELECT jsonb_agg(jsonb_build_object('kind', f.kind, 'storage_path', f.storage_path,
                       'file_name', f.file_name, 'pages', f.pages) ORDER BY f.kind)
                FROM public.assessment_tool_files f WHERE f.tool_id = t.id))
    ORDER BY t.submitted_at), '[]'::jsonb)
  FROM public.assessment_tools t
  WHERE t.committee_id = p_committee_id AND t.status = 'SUBMITTED' AND t.review_mode = 'MINOR_CHECK'
    AND public.committee_role_of(p_committee_id) IN ('CHAIR', 'SECRETARY');
$$;
REVOKE ALL ON FUNCTION public.minor_checks(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.minor_checks(uuid) TO authenticated;

COMMIT;
