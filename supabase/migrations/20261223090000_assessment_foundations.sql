-- Formative assessment module, step 1: foundations.
--
-- 1. A new role, Exam Officer (EXAM_OFFICER).
-- 2. unit_details: one row per unit code for the whole institution, holding
--    the unit type (Basic / Common / Core) and the KNQF level. Trainers
--    confirm it when they register a unit (pre-filled from the unit code);
--    once confirmed it is fixed for every trainer, and only an HOD or the
--    system admin can correct it. Demo accounts keep their own rows.
-- 3. assessment_settings: one row of institution settings (DP stage on/off,
--    spare copies, written paper limits, minimum per category, levels
--    offered, the validation checklist wording).
-- 4. assessment_periods: formative assessment periods opened per term by the
--    system admin or an Exam Officer.
--
-- Nothing existing changes. Safe to run again.

-- The new enum value has to be committed before anything uses it, so it is
-- added outside the transaction, and the rest refers to it as text only.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'EXAM_OFFICER';

BEGIN;

-- Role check by name (usable before the new enum value is committed).
CREATE OR REPLACE FUNCTION public.has_role_name(_user_id uuid, _role text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role::text = _role);
$$;
REVOKE ALL ON FUNCTION public.has_role_name(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.has_role_name(uuid, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3 first: the settings (unit_details checks the levels offered here).
CREATE TABLE IF NOT EXISTS public.assessment_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  dp_stage_enabled boolean NOT NULL DEFAULT true,
  spare_copies integer NOT NULL DEFAULT 1 CHECK (spare_copies BETWEEN 0 AND 20),
  written_min_marks integer NOT NULL DEFAULT 30 CHECK (written_min_marks BETWEEN 1 AND 500),
  written_max_minutes integer NOT NULL DEFAULT 60 CHECK (written_max_minutes BETWEEN 10 AND 600),
  minimum_per_category integer NOT NULL DEFAULT 3 CHECK (minimum_per_category BETWEEN 1 AND 20),
  levels integer[] NOT NULL DEFAULT '{4,5,6}' CHECK (cardinality(levels) > 0),
  checklist jsonb NOT NULL DEFAULT '[
    "The tool is aligned with the relevant Occupational Standard",
    "The tool adequately covers the Performance Criteria",
    "The assessment methods are appropriate",
    "Instructions to candidates are clear and accurate",
    "Marking guide / assessor guide and checklists are appropriate",
    "Meets the requirements for oral, written or practical assessment, as applicable",
    "The tool is valid, reliable, fair and sufficient"
  ]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.assessment_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.assessment_settings ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE ON public.assessment_settings TO authenticated;
DROP POLICY IF EXISTS "Everyone signed in reads assessment settings" ON public.assessment_settings;
CREATE POLICY "Everyone signed in reads assessment settings" ON public.assessment_settings
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "System admin edits assessment settings" ON public.assessment_settings;
CREATE POLICY "System admin edits assessment settings" ON public.assessment_settings
  FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'SUPER_ADMIN'))
  WITH CHECK (public.has_role(auth.uid(), 'SUPER_ADMIN'));
-- Institution-wide: view-only for the demo admin (same guard as other settings).
DROP TRIGGER IF EXISTS demo_guard ON public.assessment_settings;
CREATE TRIGGER demo_guard BEFORE INSERT OR UPDATE OR DELETE ON public.assessment_settings
  FOR EACH ROW EXECUTE FUNCTION public.demo_guard_writes();

CREATE OR REPLACE FUNCTION public.assessment_settings_touch()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := auth.uid();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS touch ON public.assessment_settings;
CREATE TRIGGER touch BEFORE UPDATE ON public.assessment_settings
  FOR EACH ROW EXECUTE FUNCTION public.assessment_settings_touch();

-- ---------------------------------------------------------------------------
-- 2. Unit details.
CREATE TABLE IF NOT EXISTS public.unit_details (
  unit_code text NOT NULL,
  demo boolean NOT NULL DEFAULT false,
  unit_name text,
  unit_type text NOT NULL CHECK (unit_type IN ('BASIC', 'COMMON', 'CORE')),
  level integer NOT NULL CHECK (level BETWEEN 1 AND 10),
  confirmed_by uuid,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  corrected_by uuid,
  corrected_at timestamptz,
  PRIMARY KEY (unit_code, demo)
);
ALTER TABLE public.unit_details ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.unit_details TO authenticated;
-- Real people see real rows, demo accounts see demo rows. Writes go through
-- confirm_unit_details() only.
DROP POLICY IF EXISTS "Read unit details on own side" ON public.unit_details;
CREATE POLICY "Read unit details on own side" ON public.unit_details
  FOR SELECT TO authenticated USING (demo = (SELECT public.demo_caller()));

-- Unit codes are compared in one form: trimmed, upper case, no spaces.
CREATE OR REPLACE FUNCTION public.normalize_unit_code(_code text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT upper(regexp_replace(coalesce(_code, ''), '\s+', '', 'g'));
$$;
GRANT EXECUTE ON FUNCTION public.normalize_unit_code(text) TO authenticated, service_role;

-- Confirm (first time) or correct (HOD / system admin) a unit's type and level.
-- Returns the stored row. A trainer confirming a unit that is already set
-- with different values gets a clear refusal naming who can correct it.
CREATE OR REPLACE FUNCTION public.confirm_unit_details(
  p_unit_code text, p_unit_name text, p_unit_type text, p_level integer)
RETURNS public.unit_details
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  code text := public.normalize_unit_code(p_unit_code);
  is_demo boolean := public.demo_caller();
  can_correct boolean;
  cur public.unit_details;
  allowed integer[];
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF code = '' THEN
    RAISE EXCEPTION 'Enter the unit code';
  END IF;
  IF p_unit_type NOT IN ('BASIC', 'COMMON', 'CORE') THEN
    RAISE EXCEPTION 'Choose the unit type: Basic, Common or Core';
  END IF;
  SELECT levels INTO allowed FROM public.assessment_settings WHERE id = 1;
  IF p_level IS NULL OR NOT (p_level = ANY (coalesce(allowed, '{4,5,6}'))) THEN
    RAISE EXCEPTION 'Choose one of the levels offered: %', array_to_string(coalesce(allowed, '{4,5,6}'), ', ');
  END IF;

  can_correct := public.has_role(uid, 'SUPER_ADMIN') OR public.has_role(uid, 'HOD');
  SELECT * INTO cur FROM public.unit_details WHERE unit_code = code AND demo = is_demo;

  IF NOT FOUND THEN
    INSERT INTO public.unit_details (unit_code, demo, unit_name, unit_type, level, confirmed_by)
    VALUES (code, is_demo, NULLIF(trim(p_unit_name), ''), p_unit_type, p_level, uid)
    RETURNING * INTO cur;
    RETURN cur;
  END IF;

  IF cur.unit_type = p_unit_type AND cur.level = p_level THEN
    IF cur.unit_name IS NULL AND NULLIF(trim(p_unit_name), '') IS NOT NULL THEN
      UPDATE public.unit_details SET unit_name = trim(p_unit_name)
       WHERE unit_code = code AND demo = is_demo RETURNING * INTO cur;
    END IF;
    RETURN cur;
  END IF;

  IF NOT can_correct THEN
    RAISE EXCEPTION 'This unit is already set as % unit, Level %. Ask your HOD to correct it if that is wrong.',
      initcap(cur.unit_type), cur.level USING ERRCODE = '42501';
  END IF;

  UPDATE public.unit_details
     SET unit_type = p_unit_type, level = p_level,
         unit_name = coalesce(NULLIF(trim(p_unit_name), ''), unit_name),
         corrected_by = uid, corrected_at = now()
   WHERE unit_code = code AND demo = is_demo
  RETURNING * INTO cur;
  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('UNIT_DETAILS_CORRECTED', uid,
          jsonb_build_object('unit_code', code, 'unit_type', p_unit_type, 'level', p_level, 'demo', is_demo));
  RETURN cur;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_unit_details(text, text, text, integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.confirm_unit_details(text, text, text, integer) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Formative assessment periods.
CREATE TABLE IF NOT EXISTS public.assessment_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  demo boolean NOT NULL DEFAULT false,
  kind text NOT NULL DEFAULT 'FORMATIVE' CHECK (kind IN ('FORMATIVE', 'SUMMATIVE')),
  session_year integer NOT NULL,
  session_term text NOT NULL,
  title text NOT NULL,
  opens_at timestamptz NOT NULL DEFAULT now(),
  closes_at timestamptz,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  notes text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (closes_at IS NULL OR closes_at > opens_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS assessment_periods_one_per_term
  ON public.assessment_periods (demo, kind, session_year, session_term);

ALTER TABLE public.assessment_periods ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assessment_periods TO authenticated;
DROP POLICY IF EXISTS "Read periods on own side" ON public.assessment_periods;
CREATE POLICY "Read periods on own side" ON public.assessment_periods
  FOR SELECT TO authenticated USING (demo = (SELECT public.demo_caller()));
DROP POLICY IF EXISTS "Admin or Exam Officer manages periods" ON public.assessment_periods;
CREATE POLICY "Admin or Exam Officer manages periods" ON public.assessment_periods
  FOR ALL TO authenticated
  USING ((public.has_role(auth.uid(), 'SUPER_ADMIN') OR public.has_role_name(auth.uid(), 'EXAM_OFFICER'))
         AND demo = (SELECT public.demo_caller()))
  WITH CHECK ((public.has_role(auth.uid(), 'SUPER_ADMIN') OR public.has_role_name(auth.uid(), 'EXAM_OFFICER'))
              AND demo = (SELECT public.demo_caller()));

-- demo is set by the server, never by the screen.
CREATE OR REPLACE FUNCTION public.assessment_periods_stamp()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.demo := public.demo_caller();
    NEW.created_by := auth.uid();
  ELSE
    NEW.demo := OLD.demo;
    NEW.created_by := OLD.created_by;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS stamp ON public.assessment_periods;
CREATE TRIGGER stamp BEFORE INSERT OR UPDATE ON public.assessment_periods
  FOR EACH ROW EXECUTE FUNCTION public.assessment_periods_stamp();

COMMIT;
