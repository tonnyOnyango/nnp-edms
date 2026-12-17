-- Formative assessments: the trainer does not set the date.
--
-- When an assessment is given is decided above the trainer: by the HOD, the
-- Exam Office, the guidelines or the submission period. The trainer's form has
-- no date; the column stays for the HOD or Exam Officer to fill in later.
-- Printing is not tied to the date: once a paper is approved the Exam Officer
-- may print it ahead and store it; dates only order the Exam Officer's list.

BEGIN;
ALTER TABLE public.assessment_tools ALTER COLUMN administer_on DROP NOT NULL;
COMMENT ON COLUMN public.assessment_tools.administer_on IS
  'Date the assessment is given; set by the HOD or Exam Officer, never by the trainer.';

-- The trainer's own changes never set or change the date.
CREATE OR REPLACE FUNCTION public.assessment_tools_date_not_trainer()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.trainer_id THEN
    NEW.administer_on := CASE WHEN TG_OP = 'UPDATE' THEN OLD.administer_on END;
  END IF;
  RETURN NEW;
END;
$$;
-- Named to run after "guard" (which sets trainer_id on insert); triggers run in name order.
DROP TRIGGER IF EXISTS guard_date ON public.assessment_tools;
CREATE TRIGGER guard_date BEFORE INSERT OR UPDATE ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_date_not_trainer();
COMMIT;
