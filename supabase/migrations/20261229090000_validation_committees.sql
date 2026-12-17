-- Formative assessments, step 3a: validation committees and where papers go.
--
-- * The HOD sets up committees for their department as they see fit. A
--   committee covers one or more sections, or the whole department (no
--   sections listed). Sections are guidance: members can be anyone in the
--   department, so a small section borrows from another. Never outside the
--   department: units are validated in their own department.
-- * Each committee has one Chair, one Secretary and members. It is ready to
--   validate when it has an odd number of members (no tied decisions), at
--   least the minimum (default 3), with a Chair and a Secretary.
-- * Committees stay until the HOD changes or switches them off. A committee
--   that has had papers is switched off, never deleted.
-- * A submitted paper goes to the ready committee covering the trainer's
--   section, else a whole-department committee, else it waits and the HOD is
--   told. The HOD can move a paper to another committee of the department
--   until the committee has decided on it.
-- * Chair and Secretary are told when a paper reaches their committee.
--
-- Viewing papers in the committee's shared workspace comes with step 3b
-- (during sittings only).

BEGIN;

-- 1. Settings -----------------------------------------------------------------------
ALTER TABLE public.assessment_settings
  ADD COLUMN IF NOT EXISTS minimum_committee_size integer NOT NULL DEFAULT 3;
DO $$ BEGIN
  ALTER TABLE public.assessment_settings
    ADD CONSTRAINT assessment_settings_committee_size_odd
    CHECK (minimum_committee_size >= 3 AND minimum_committee_size % 2 = 1);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Committees ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.validation_committees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  demo boolean NOT NULL DEFAULT false,
  department text NOT NULL,
  name text NOT NULL CHECK (length(trim(name)) > 0),
  -- Sections covered; empty means the whole department.
  sections text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS validation_committees_name
  ON public.validation_committees (demo, department, lower(name)) WHERE active;
ALTER TABLE public.validation_committees ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.validation_committee_members (
  committee_id uuid NOT NULL REFERENCES public.validation_committees(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  role text NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('CHAIR', 'SECRETARY', 'MEMBER')),
  added_by uuid,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (committee_id, user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS validation_committee_one_chair
  ON public.validation_committee_members (committee_id) WHERE role = 'CHAIR';
CREATE UNIQUE INDEX IF NOT EXISTS validation_committee_one_secretary
  ON public.validation_committee_members (committee_id) WHERE role = 'SECRETARY';
CREATE INDEX IF NOT EXISTS validation_committee_members_user ON public.validation_committee_members (user_id);
ALTER TABLE public.validation_committee_members ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.assessment_tools
  ADD COLUMN IF NOT EXISTS committee_id uuid REFERENCES public.validation_committees(id);
CREATE INDEX IF NOT EXISTS assessment_tools_committee ON public.assessment_tools (committee_id);

-- 3. Who manages and who sees --------------------------------------------------------
-- The department's HOD, or the system administrator, on their own side.
CREATE OR REPLACE FUNCTION public.can_manage_committees(_department text, _demo boolean)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
     AND _demo = public.demo_caller()
     AND (public.has_role(auth.uid(), 'SUPER_ADMIN'::app_role) OR public.hod_manages(auth.uid(), _department));
$$;
REVOKE ALL ON FUNCTION public.can_manage_committees(text, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_committees(text, boolean) TO authenticated, service_role;

-- Committees and their members are visible to the department (who sits on
-- which committee is not secret), the HOD and the administrator.
CREATE OR REPLACE FUNCTION public.can_see_committee(_committee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.validation_committees c
     WHERE c.id = _committee_id
       AND c.demo = public.demo_caller()
       AND (public.can_manage_committees(c.department, c.demo)
            OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.department = c.department)
            OR EXISTS (SELECT 1 FROM public.validation_committee_members m WHERE m.committee_id = c.id AND m.user_id = auth.uid()))
  );
$$;
REVOKE ALL ON FUNCTION public.can_see_committee(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_see_committee(uuid) TO authenticated, service_role;

-- Checked on the row's own values so the HOD can read back a committee they
-- are creating (can_see_committee cannot see the row yet).
-- Helpers that read past row security, so the policies don't loop.
CREATE OR REPLACE FUNCTION public.is_committee_member(_committee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.validation_committee_members
                  WHERE committee_id = _committee_id AND user_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public.is_committee_member(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_committee_member(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_manage_committee(_committee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.validation_committees c
                  WHERE c.id = _committee_id AND public.can_manage_committees(c.department, c.demo));
$$;
REVOKE ALL ON FUNCTION public.can_manage_committee(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_committee(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "See committees" ON public.validation_committees;
CREATE POLICY "See committees" ON public.validation_committees
  FOR SELECT TO authenticated USING (
    demo = (SELECT public.demo_caller())
    AND (public.can_manage_committees(department, demo)
         OR department = (SELECT p.department FROM public.profiles p WHERE p.user_id = auth.uid())
         OR public.is_committee_member(id)));
DROP POLICY IF EXISTS "HOD adds committees" ON public.validation_committees;
CREATE POLICY "HOD adds committees" ON public.validation_committees
  FOR INSERT TO authenticated WITH CHECK (public.can_manage_committees(department, demo));
DROP POLICY IF EXISTS "HOD changes committees" ON public.validation_committees;
CREATE POLICY "HOD changes committees" ON public.validation_committees
  FOR UPDATE TO authenticated
  USING (public.can_manage_committees(department, demo))
  WITH CHECK (public.can_manage_committees(department, demo));
DROP POLICY IF EXISTS "HOD deletes unused committees" ON public.validation_committees;
CREATE POLICY "HOD deletes unused committees" ON public.validation_committees
  FOR DELETE TO authenticated USING (public.can_manage_committees(department, demo));

DROP POLICY IF EXISTS "See committee members" ON public.validation_committee_members;
CREATE POLICY "See committee members" ON public.validation_committee_members
  FOR SELECT TO authenticated USING ((SELECT public.can_see_committee(committee_id)));
DROP POLICY IF EXISTS "HOD manages committee members" ON public.validation_committee_members;
DROP POLICY IF EXISTS "HOD adds committee members" ON public.validation_committee_members;
CREATE POLICY "HOD adds committee members" ON public.validation_committee_members
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.can_manage_committee(committee_id)));
DROP POLICY IF EXISTS "HOD changes committee members" ON public.validation_committee_members;
CREATE POLICY "HOD changes committee members" ON public.validation_committee_members
  FOR UPDATE TO authenticated
  USING ((SELECT public.can_manage_committee(committee_id)))
  WITH CHECK ((SELECT public.can_manage_committee(committee_id)));
DROP POLICY IF EXISTS "HOD removes committee members" ON public.validation_committee_members;
CREATE POLICY "HOD removes committee members" ON public.validation_committee_members
  FOR DELETE TO authenticated USING ((SELECT public.can_manage_committee(committee_id)));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.validation_committees, public.validation_committee_members TO authenticated;
GRANT ALL ON public.validation_committees, public.validation_committee_members TO service_role;

-- 4. Rules on committees and members --------------------------------------------------
CREATE OR REPLACE FUNCTION public.validation_committees_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  bad text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.assessment_tools WHERE committee_id = OLD.id) THEN
      RAISE EXCEPTION 'This committee has had papers. Switch it off instead of deleting it.' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.demo := public.demo_caller();
    NEW.created_by := auth.uid();
    NEW.created_at := now();
  ELSE
    NEW.demo := OLD.demo; NEW.department := OLD.department;
    NEW.created_by := OLD.created_by; NEW.created_at := OLD.created_at;
  END IF;
  NEW.name := regexp_replace(trim(NEW.name), '\s+', ' ', 'g');
  NEW.sections := coalesce((SELECT array_agg(DISTINCT trim(s) ORDER BY trim(s)) FROM unnest(NEW.sections) s
                             WHERE trim(s) <> ''), '{}');
  IF NOT public.nnp_known_department(NEW.department) THEN
    RAISE EXCEPTION '"%" is not a department on the list.', NEW.department USING ERRCODE = '23514';
  END IF;
  -- New sections must be the department's active ones; sections switched off
  -- later stay on the committee until the HOD updates it.
  SELECT s INTO bad FROM unnest(NEW.sections) s
   WHERE NOT EXISTS (SELECT 1 FROM public.department_sections d
                      WHERE d.department = NEW.department AND d.name = s
                        AND (d.active OR (TG_OP = 'UPDATE' AND s = ANY (OLD.sections))))
   LIMIT 1;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '"%" is not a section of %.', bad, NEW.department USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard ON public.validation_committees;
CREATE TRIGGER guard BEFORE INSERT OR UPDATE OR DELETE ON public.validation_committees
  FOR EACH ROW EXECUTE FUNCTION public.validation_committees_guard();

CREATE OR REPLACE FUNCTION public.validation_committee_members_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c public.validation_committees%ROWTYPE;
  p public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.validation_committees WHERE id = NEW.committee_id;
  SELECT * INTO p FROM public.profiles WHERE user_id = NEW.user_id;
  IF NOT FOUND OR p.department IS DISTINCT FROM c.department THEN
    RAISE EXCEPTION 'Committee members must be from %.', c.department USING ERRCODE = '23514';
  END IF;
  IF coalesce(public.is_demo_user(NEW.user_id), false) <> c.demo
     OR NOT public.is_account_approved(NEW.user_id) THEN
    RAISE EXCEPTION '% cannot sit on this committee.', coalesce(p.full_name, 'This person') USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.added_by := auth.uid(); NEW.added_at := now();
  ELSE
    NEW.committee_id := OLD.committee_id; NEW.user_id := OLD.user_id;
    NEW.added_by := OLD.added_by; NEW.added_at := OLD.added_at;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard ON public.validation_committee_members;
CREATE TRIGGER guard BEFORE INSERT OR UPDATE ON public.validation_committee_members
  FOR EACH ROW EXECUTE FUNCTION public.validation_committee_members_guard();

-- Why a committee is not ready yet, or NULL when it is.
CREATE OR REPLACE FUNCTION public.committee_not_ready_reason(_committee_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH c AS (SELECT * FROM public.validation_committees WHERE id = _committee_id),
       m AS (SELECT count(*) AS n, bool_or(role = 'CHAIR') AS chair, bool_or(role = 'SECRETARY') AS sec
               FROM public.validation_committee_members WHERE committee_id = _committee_id),
       s AS (SELECT coalesce((SELECT minimum_committee_size FROM public.assessment_settings WHERE id = 1), 3) AS min)
  SELECT CASE
    WHEN NOT (SELECT active FROM c) THEN 'Switched off'
    WHEN m.n < s.min THEN format('Needs at least %s members (has %s)', s.min, m.n)
    WHEN m.n % 2 = 0 THEN format('Needs an odd number of members (has %s)', m.n)
    WHEN NOT coalesce(m.chair, false) THEN 'Needs a Chair'
    WHEN NOT coalesce(m.sec, false) THEN 'Needs a Secretary'
  END
  FROM m, s;
$$;
REVOKE ALL ON FUNCTION public.committee_not_ready_reason(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.committee_not_ready_reason(uuid) TO authenticated, service_role;

-- 5. Notifications for assessments (shown in the bell; note holds the page to open) --
CREATE OR REPLACE FUNCTION public.notify_assessment(_user_id uuid, _title text, _message text, _path text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.notifications (user_id, kind, title, message, note)
  VALUES (_user_id, 'ASSESSMENT', _title, _message, _path);
$$;
REVOKE ALL ON FUNCTION public.notify_assessment(uuid, text, text, text) FROM public, anon, authenticated;

-- 6. Where a submitted paper goes --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.route_assessment_tool(_tool_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
  target uuid;
  r record;
  what text;
BEGIN
  SELECT * INTO t FROM public.assessment_tools WHERE id = _tool_id;
  IF NOT FOUND OR t.status <> 'SUBMITTED' THEN RETURN NULL; END IF;
  -- The section's committee first, then a whole-department one; ready ones only.
  SELECT c.id INTO target FROM public.validation_committees c
   WHERE c.demo = t.demo AND c.department = t.department AND c.active
     AND public.committee_not_ready_reason(c.id) IS NULL
     AND ((t.section IS NOT NULL AND t.section = ANY (c.sections)) OR cardinality(c.sections) = 0)
   ORDER BY (t.section IS NOT NULL AND t.section = ANY (c.sections)) DESC, c.created_at
   LIMIT 1;

  PERFORM set_config('nnp.committee_route', 'on', true);
  UPDATE public.assessment_tools SET committee_id = target WHERE id = t.id;
  PERFORM set_config('nnp.committee_route', '', true);
  what := format('%s%s · %s · class %s', t.code, t.number, t.unit_code, t.class_code);
  IF target IS NOT NULL THEN
    FOR r IN SELECT user_id FROM public.validation_committee_members
              WHERE committee_id = target AND role IN ('CHAIR', 'SECRETARY') AND user_id <> t.trainer_id LOOP
      PERFORM public.notify_assessment(r.user_id, 'Paper for validation',
        what || ' is waiting for your committee.', '/committee');
    END LOOP;
  ELSE
    FOR r IN SELECT DISTINCT p.user_id FROM public.profiles p
              JOIN public.user_roles ur ON ur.user_id = p.user_id AND ur.role = 'HOD'
             WHERE public.hod_manages(p.user_id, t.department)
               AND coalesce(public.is_demo_user(p.user_id), false) = t.demo LOOP
      PERFORM public.notify_assessment(r.user_id, 'Paper without a committee',
        what || coalesce(' (' || t.section || ')', '') || ' has no validation committee. Set one up or choose one.', '/hod/committees');
    END LOOP;
  END IF;
  RETURN target;
END;
$$;
REVOKE ALL ON FUNCTION public.route_assessment_tool(uuid) FROM public, anon, authenticated;

-- Submitting now also routes the paper.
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
  -- A returned paper goes back to the committee that returned it.
  IF t.committee_id IS NULL THEN
    PERFORM public.route_assessment_tool(t.id);
  END IF;

  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('ASSESSMENT_TOOL_SUBMITTED', auth.uid(), jsonb_build_object(
    'tool_id', t.id, 'tool', t.code || t.number, 'unit_code', t.unit_code,
    'class_code', t.class_code, 'candidates', t.candidates, 'demo', t.demo));
  SELECT * INTO t FROM public.assessment_tools WHERE id = t.id;
  RETURN t;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_assessment_tool(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.submit_assessment_tool(uuid) TO authenticated;

-- The HOD sends papers waiting without a committee to the ready committees
-- (after setting one up). Returns how many found a committee.
CREATE OR REPLACE FUNCTION public.route_waiting_assessment_tools(p_department text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  is_demo boolean := public.demo_caller();
  r record;
  n integer := 0;
BEGIN
  IF NOT public.can_manage_committees(p_department, is_demo) THEN
    RAISE EXCEPTION 'Only the HOD of % can do this.', p_department USING ERRCODE = '42501';
  END IF;
  FOR r IN SELECT id FROM public.assessment_tools
            WHERE demo = is_demo AND department = p_department AND status = 'SUBMITTED' AND committee_id IS NULL LOOP
    IF public.route_assessment_tool(r.id) IS NOT NULL THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.route_waiting_assessment_tools(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.route_waiting_assessment_tools(text) TO authenticated;

-- The HOD moves a paper to another committee of the department (section
-- boundaries are guidance). Only before the committee has decided on it.
CREATE OR REPLACE FUNCTION public.move_assessment_tool(p_tool_id uuid, p_committee_id uuid)
RETURNS public.assessment_tools
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
  c public.validation_committees%ROWTYPE;
  reason text;
  r record;
BEGIN
  SELECT * INTO t FROM public.assessment_tools WHERE id = p_tool_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_committees(t.department, t.demo) THEN
    RAISE EXCEPTION 'Only the HOD of the department can move this paper.' USING ERRCODE = '42501';
  END IF;
  IF t.status <> 'SUBMITTED' THEN
    RAISE EXCEPTION '% can''t be moved now.', t.code || t.number USING ERRCODE = '23514';
  END IF;
  SELECT * INTO c FROM public.validation_committees WHERE id = p_committee_id;
  IF NOT FOUND OR c.department <> t.department OR c.demo <> t.demo THEN
    RAISE EXCEPTION 'Choose a committee of %.', t.department USING ERRCODE = '23514';
  END IF;
  reason := public.committee_not_ready_reason(c.id);
  IF reason IS NOT NULL THEN
    RAISE EXCEPTION '% is not ready: %.', c.name, lower(reason) USING ERRCODE = '23514';
  END IF;
  IF t.committee_id IS NOT DISTINCT FROM c.id THEN RETURN t; END IF;

  PERFORM set_config('nnp.committee_route', 'on', true);
  UPDATE public.assessment_tools SET committee_id = c.id WHERE id = t.id RETURNING * INTO t;
  PERFORM set_config('nnp.committee_route', '', true);
  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('ASSESSMENT_TOOL_MOVED', auth.uid(), jsonb_build_object(
    'tool_id', t.id, 'tool', t.code || t.number, 'unit_code', t.unit_code, 'committee', c.name, 'demo', t.demo));
  FOR r IN SELECT user_id FROM public.validation_committee_members
            WHERE committee_id = c.id AND role IN ('CHAIR', 'SECRETARY') AND user_id <> t.trainer_id LOOP
    PERFORM public.notify_assessment(r.user_id, 'Paper for validation',
      format('%s%s · %s · class %s is waiting for your committee.', t.code, t.number, t.unit_code, t.class_code), '/committee');
  END LOOP;
  RETURN t;
END;
$$;
REVOKE ALL ON FUNCTION public.move_assessment_tool(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.move_assessment_tool(uuid, uuid) TO authenticated;

-- The committee field is set only by the functions above (which raise the
-- nnp.committee_route flag), never directly by the paper's author.
CREATE OR REPLACE FUNCTION public.assessment_tools_committee_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF coalesce(current_setting('nnp.committee_route', true), '') <> 'on'
     AND auth.uid() IS NOT NULL AND auth.uid() = NEW.trainer_id
     AND NEW.committee_id IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.committee_id END) THEN
    NEW.committee_id := CASE WHEN TG_OP = 'UPDATE' THEN OLD.committee_id END;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_committee ON public.assessment_tools;
CREATE TRIGGER guard_committee BEFORE INSERT OR UPDATE ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_committee_guard();

-- A committee switched off hands its undecided papers on: to another ready
-- committee where there is one, otherwise back to the HOD's list.
CREATE OR REPLACE FUNCTION public.validation_committees_switched_off()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
BEGIN
  IF OLD.active AND NOT NEW.active THEN
    FOR r IN SELECT id FROM public.assessment_tools WHERE committee_id = NEW.id AND status = 'SUBMITTED' LOOP
      PERFORM set_config('nnp.committee_route', 'on', true);
      UPDATE public.assessment_tools SET committee_id = NULL WHERE id = r.id;
      PERFORM set_config('nnp.committee_route', '', true);
      PERFORM public.route_assessment_tool(r.id);
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS switched_off ON public.validation_committees;
CREATE TRIGGER switched_off AFTER UPDATE OF active ON public.validation_committees
  FOR EACH ROW EXECUTE FUNCTION public.validation_committees_switched_off();

-- 7. What the screens read ----------------------------------------------------------------
-- The HOD's (or administrator's) view of one department: its committees with
-- members, the people who can sit on them (grouped by section on screen), and
-- the submitted papers with the committee each is with.
CREATE OR REPLACE FUNCTION public.committees_overview(p_department text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  is_demo boolean := public.demo_caller();
BEGIN
  IF NOT public.can_manage_committees(p_department, is_demo) THEN
    RAISE EXCEPTION 'Only the HOD of % can see this.', p_department USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'committees', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'sections', to_jsonb(c.sections), 'active', c.active,
        'not_ready', public.committee_not_ready_reason(c.id),
        'members', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role,
                                'full_name', p.full_name, 'section', p.section)
                              ORDER BY CASE m.role WHEN 'CHAIR' THEN 0 WHEN 'SECRETARY' THEN 1 ELSE 2 END, p.full_name)
                             FROM public.validation_committee_members m
                             JOIN public.profiles p ON p.user_id = m.user_id
                            WHERE m.committee_id = c.id), '[]'::jsonb))
        ORDER BY c.active DESC, c.name)
      FROM public.validation_committees c WHERE c.demo = is_demo AND c.department = p_department), '[]'::jsonb),
    'people', coalesce((
      SELECT jsonb_agg(jsonb_build_object('user_id', p.user_id, 'full_name', p.full_name, 'section', p.section,
               'roles', (SELECT jsonb_agg(r.role) FROM public.user_roles r WHERE r.user_id = p.user_id))
        ORDER BY p.full_name)
      FROM public.profiles p
     WHERE p.department = p_department AND coalesce(public.is_demo_user(p.user_id), false) = is_demo
       AND public.is_account_approved(p.user_id) AND coalesce(p.full_name, '') <> ''), '[]'::jsonb),
    'papers', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', t.id, 'label', t.code || t.number, 'unit_code', t.unit_code,
               'unit_name', t.unit_name, 'class_code', t.class_code, 'section', t.section,
               'trainer', p.full_name, 'committee_id', t.committee_id, 'status', t.status, 'submitted_at', t.submitted_at)
        ORDER BY t.committee_id NULLS FIRST, t.submitted_at)
      FROM public.assessment_tools t LEFT JOIN public.profiles p ON p.user_id = t.trainer_id
     WHERE t.demo = is_demo AND t.department = p_department AND t.status <> 'DRAFT'), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.committees_overview(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.committees_overview(text) TO authenticated;

-- A member's view: the committees they sit on, who else is on them, and the
-- papers waiting (titles only; the papers open during a sitting, step 3b).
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
                            'status', t.status, 'submitted_at', t.submitted_at, 'mine', t.trainer_id = auth.uid())
                          ORDER BY t.submitted_at)
                         FROM public.assessment_tools t
                        WHERE t.committee_id = c.id AND t.status = 'SUBMITTED'), '[]'::jsonb))
    ORDER BY c.name), '[]'::jsonb)
  FROM public.validation_committees c
  JOIN public.validation_committee_members me ON me.committee_id = c.id AND me.user_id = auth.uid()
  WHERE c.active;
$$;
REVOKE ALL ON FUNCTION public.my_committees() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_committees() TO authenticated;

COMMIT;
