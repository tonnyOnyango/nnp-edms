-- End of Training Session papers: opened by the Exam Officer or administrator
-- for a window; trainers add them (one per unit and class) while it is open.
-- A paper is an End of Training Session paper from the moment it is added;
-- the trainer doesn't switch it on or off. Its drafts can be finished while
-- the window is open, even after ordinary formative submissions close.

BEGIN;

-- Open now: switched on, and today within the window (either end optional).
CREATE OR REPLACE FUNCTION public.eots_open(_p public.assessment_periods)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT _p.eots_enabled
     AND (_p.eots_from IS NULL OR _p.eots_from <= (now() AT TIME ZONE 'Africa/Nairobi')::date)
     AND (_p.eots_to IS NULL OR _p.eots_to >= (now() AT TIME ZONE 'Africa/Nairobi')::date);
$$;
GRANT EXECUTE ON FUNCTION public.eots_open(public.assessment_periods) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_edit_assessment_tool(_tool_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.assessment_tools t
      JOIN public.assessment_periods p ON p.id = t.period_id
     WHERE t.id = _tool_id
       AND t.trainer_id = auth.uid()
       AND (t.status = 'RETURNED'
            OR (t.status = 'DRAFT' AND t.end_of_session AND public.eots_open(p))
            OR (t.status = 'DRAFT' AND NOT t.end_of_session AND p.status = 'OPEN'
                AND p.opens_at <= now() AND (p.closes_at IS NULL OR p.closes_at >= now())))
  );
$$;

CREATE OR REPLACE FUNCTION public.assessment_tools_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  cfg public.unit_session_config%ROWTYPE;
  ud public.unit_details%ROWTYPE;
  per public.assessment_periods%ROWTYPE;
  sec text;
  allowed text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF uid IS NOT NULL THEN
      INSERT INTO public.audit_logs (action, performed_by, details)
      VALUES ('ASSESSMENT_TOOL_DRAFT_DELETED', uid, jsonb_build_object(
        'tool', OLD.code || OLD.number, 'unit_code', OLD.unit_code, 'class_code', OLD.class_code,
        'status', OLD.status, 'demo', OLD.demo));
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF uid IS NOT NULL THEN NEW.trainer_id := uid; END IF;
    NEW.demo := coalesce(public.is_demo_user(NEW.trainer_id), false);

    SELECT * INTO cfg FROM public.unit_session_config WHERE id = NEW.unit_config_id;
    IF NOT FOUND OR cfg.trainer_id <> NEW.trainer_id THEN
      RAISE EXCEPTION 'Choose one of your units for this term.' USING ERRCODE = '23514';
    END IF;
    NEW.department := cfg.department;
    NEW.course_id := cfg.course_id;
    NEW.unit_code := cfg.unit_code;
    NEW.unit_name := cfg.unit_name;
    NEW.class_code := cfg.class_code;
    NEW.session_year := cfg.session_year;
    NEW.session_term := cfg.session_term;
    IF coalesce(trim(NEW.class_code), '') = '' THEN
      RAISE EXCEPTION 'Add the class code to % in My teaching first.', NEW.unit_code USING ERRCODE = '23514';
    END IF;

    -- Section, where the department has sections.
    SELECT NULLIF(trim(p.section), '') INTO sec FROM public.profiles p WHERE p.user_id = NEW.trainer_id;
    IF sec IS NULL AND EXISTS (SELECT 1 FROM public.department_sections s
                                WHERE s.department = NEW.department AND s.active) THEN
      RAISE EXCEPTION '% has sections. Choose yours in My profile first.', NEW.department USING ERRCODE = '23514';
    END IF;
    NEW.section := sec;

    -- Unit type and level, and the category they allow.
    SELECT * INTO ud FROM public.unit_details
     WHERE unit_code = public.normalize_unit_code(NEW.unit_code) AND demo = NEW.demo;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Set the unit type and level for % first (My teaching).', NEW.unit_code USING ERRCODE = '23514';
    END IF;
    NEW.unit_type := ud.unit_type;
    NEW.level := ud.level;
    allowed := CASE
      WHEN ud.level <= 4 AND ud.unit_type = 'CORE' THEN ARRAY['ORAL_PRACTICAL']
      WHEN ud.level <= 4 THEN ARRAY['ORAL']
      WHEN ud.unit_type = 'CORE' THEN ARRAY['WRITTEN', 'PRACTICAL']
      ELSE ARRAY['WRITTEN'] END;
    IF NOT (NEW.category = ANY (allowed)) THEN
      RAISE EXCEPTION '% is a % unit, Level %: it takes %.',
        NEW.unit_code, initcap(ud.unit_type), ud.level,
        CASE WHEN ud.level <= 4 AND ud.unit_type = 'CORE' THEN 'combined oral and practical (FOP) assessments only'
             WHEN ud.level <= 4 THEN 'oral (FO) assessments only'
             WHEN ud.unit_type = 'CORE' THEN 'written (FT) and practical (FP) assessments'
             ELSE 'written (FT) assessments only' END
        USING ERRCODE = '23514';
    END IF;
    NEW.code := CASE NEW.category WHEN 'ORAL' THEN 'FO' WHEN 'WRITTEN' THEN 'FT'
                                  WHEN 'PRACTICAL' THEN 'FP' ELSE 'FOP' END;

    -- An open formative period for that term.
    SELECT * INTO per FROM public.assessment_periods
     WHERE demo = NEW.demo AND kind = 'FORMATIVE'
       AND session_year = NEW.session_year AND session_term = NEW.session_term;
    -- End of Training Session papers follow their own window, set by the Exam Office.
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Formative assessment submissions are not open for this term.' USING ERRCODE = '23514';
    ELSIF NEW.end_of_session THEN
      IF NOT public.eots_open(per) THEN
        RAISE EXCEPTION 'End of Training Session submissions are not open.' USING ERRCODE = '23514';
      END IF;
    ELSIF per.status <> 'OPEN' OR per.opens_at > now()
       OR (per.closes_at IS NOT NULL AND per.closes_at < now()) THEN
      RAISE EXCEPTION 'Formative assessment submissions are not open for this term.' USING ERRCODE = '23514';
    END IF;
    NEW.period_id := per.id;

    -- The lowest free number for this unit, class, term and code.
    PERFORM pg_advisory_xact_lock(hashtext(concat_ws('|', 'tool', NEW.demo, NEW.unit_code, NEW.class_code,
                                                     NEW.session_year, NEW.session_term, NEW.code)));
    SELECT min(n) INTO NEW.number FROM generate_series(1, 1000) n
     WHERE NOT EXISTS (SELECT 1 FROM public.assessment_tools t
                        WHERE t.demo = NEW.demo AND t.unit_code = NEW.unit_code AND t.class_code = NEW.class_code
                          AND t.session_year = NEW.session_year AND t.session_term = NEW.session_term
                          AND t.code = NEW.code AND t.number = n);

    NEW.status := 'DRAFT';
    NEW.submitted_at := NULL;
    NEW.created_at := now();
  ELSE
    -- What the tool is cannot change; withdraw it and add another instead.
    NEW.id := OLD.id; NEW.demo := OLD.demo; NEW.period_id := OLD.period_id;
    NEW.trainer_id := OLD.trainer_id; NEW.department := OLD.department; NEW.section := OLD.section;
    NEW.course_id := OLD.course_id; NEW.unit_code := OLD.unit_code; NEW.unit_name := OLD.unit_name;
    NEW.class_code := OLD.class_code; NEW.unit_type := OLD.unit_type; NEW.level := OLD.level;
    NEW.session_year := OLD.session_year; NEW.session_term := OLD.session_term;
    NEW.category := OLD.category; NEW.code := OLD.code; NEW.number := OLD.number;
    NEW.created_at := OLD.created_at;
    -- Status moves only through submit_assessment_tool() (and later steps' functions).
    IF NEW.status IS DISTINCT FROM OLD.status
       AND coalesce(current_setting('nnp.assessment_status', true), '') <> 'on' THEN
      NEW.status := OLD.status; NEW.submitted_at := OLD.submitted_at;
    END IF;
  END IF;

  IF NEW.administer_on < (now() AT TIME ZONE 'Africa/Nairobi')::date AND
     (TG_OP = 'INSERT' OR NEW.administer_on IS DISTINCT FROM OLD.administer_on) THEN
    RAISE EXCEPTION 'The assessment date has passed. Choose today or a later date.' USING ERRCODE = '23514';
  END IF;
  NEW.covers := NULLIF(trim(NEW.covers), '');
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

-- Set when the paper is added; one per unit, class and term.
CREATE OR REPLACE FUNCTION public.assessment_tools_eots_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.end_of_session := OLD.end_of_session;
    RETURN NEW;
  END IF;
  IF NEW.end_of_session AND EXISTS (
       SELECT 1 FROM public.assessment_tools t
        WHERE t.end_of_session AND t.demo = NEW.demo AND t.unit_code = NEW.unit_code
          AND t.class_code = NEW.class_code AND t.session_year = NEW.session_year
          AND t.session_term = NEW.session_term) THEN
    RAISE EXCEPTION '% class % already has an End of Training Session paper this term.', NEW.unit_code, NEW.class_code
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
-- After the main guard has filled in the unit, class and term.
DROP TRIGGER IF EXISTS guard_eots ON public.assessment_tools;
CREATE TRIGGER guard_zz_eots BEFORE INSERT OR UPDATE OF end_of_session ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_eots_guard();

COMMIT;
