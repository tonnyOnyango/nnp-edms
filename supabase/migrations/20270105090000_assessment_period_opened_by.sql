-- Who opened an assessment period and who opened End of Training Session papers.
--
-- The Assessment Officer and the system administrator both manage periods.
-- One period per term already stops both opening the same term; now each
-- change records who made it, and the other officers on the same side (real
-- or demo) are told: "Opened by <name>".

BEGIN;

ALTER TABLE public.assessment_periods
  ADD COLUMN IF NOT EXISTS created_by_name text,
  ADD COLUMN IF NOT EXISTS eots_changed_by uuid,
  ADD COLUMN IF NOT EXISTS eots_changed_by_name text,
  ADD COLUMN IF NOT EXISTS eots_changed_at timestamptz;

-- Existing rows: name the creator.
UPDATE public.assessment_periods p SET created_by_name = pr.full_name
  FROM public.profiles pr WHERE pr.user_id = p.created_by AND p.created_by_name IS NULL;

CREATE OR REPLACE FUNCTION public.assessment_periods_stamp()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  me_name text := (SELECT full_name FROM public.profiles WHERE user_id = auth.uid() LIMIT 1);
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.demo := public.demo_caller();
    NEW.created_by := auth.uid();
    NEW.created_by_name := me_name;
    IF NEW.eots_enabled THEN
      NEW.eots_changed_by := auth.uid(); NEW.eots_changed_by_name := me_name; NEW.eots_changed_at := now();
    ELSE
      NEW.eots_changed_by := NULL; NEW.eots_changed_by_name := NULL; NEW.eots_changed_at := NULL;
    END IF;
  ELSE
    NEW.demo := OLD.demo;
    NEW.created_by := OLD.created_by;
    NEW.created_by_name := OLD.created_by_name;
    IF NEW.eots_enabled IS DISTINCT FROM OLD.eots_enabled
       OR NEW.eots_from IS DISTINCT FROM OLD.eots_from
       OR NEW.eots_to IS DISTINCT FROM OLD.eots_to THEN
      NEW.eots_changed_by := auth.uid(); NEW.eots_changed_by_name := me_name; NEW.eots_changed_at := now();
    ELSE
      NEW.eots_changed_by := OLD.eots_changed_by;
      NEW.eots_changed_by_name := OLD.eots_changed_by_name;
      NEW.eots_changed_at := OLD.eots_changed_at;
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Tell the other officers (administrators and Assessment Officers, same side).
CREATE OR REPLACE FUNCTION public.assessment_periods_notify_officers()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  who text := coalesce((SELECT full_name FROM public.profiles WHERE user_id = auth.uid() LIMIT 1), 'Another officer');
  title text;
  msg text;
  r record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    title := 'Assessment period opened';
    msg := format('%s opened %s.', who, NEW.title);
    IF NEW.eots_enabled THEN msg := msg || ' End of Training Session papers are open too.'; END IF;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    title := CASE NEW.status WHEN 'OPEN' THEN 'Assessment period reopened' ELSE 'Assessment period closed' END;
    msg := format('%s %s %s.', who, CASE NEW.status WHEN 'OPEN' THEN 'reopened' ELSE 'closed' END, NEW.title);
  ELSIF NEW.eots_enabled IS DISTINCT FROM OLD.eots_enabled THEN
    title := CASE WHEN NEW.eots_enabled THEN 'End of Training Session papers opened' ELSE 'End of Training Session papers closed' END;
    msg := format('%s %s End of Training Session papers for %s.', who,
                  CASE WHEN NEW.eots_enabled THEN 'opened' ELSE 'closed' END, NEW.title);
  ELSE
    RETURN NULL;
  END IF;
  FOR r IN SELECT DISTINCT ur.user_id FROM public.user_roles ur
            JOIN public.profiles pr ON pr.user_id = ur.user_id
           WHERE ur.role IN ('SUPER_ADMIN'::app_role, 'EXAM_OFFICER'::app_role)
             AND ur.user_id IS DISTINCT FROM auth.uid()
             AND coalesce(pr.account_status, 'APPROVED') = 'APPROVED'
             AND coalesce(public.is_demo_user(ur.user_id), false) = NEW.demo LOOP
    PERFORM public.notify_assessment(r.user_id, title, msg, '/assessments');
  END LOOP;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS notify_officers ON public.assessment_periods;
CREATE TRIGGER notify_officers AFTER INSERT OR UPDATE ON public.assessment_periods
  FOR EACH ROW EXECUTE FUNCTION public.assessment_periods_notify_officers();

COMMIT;
