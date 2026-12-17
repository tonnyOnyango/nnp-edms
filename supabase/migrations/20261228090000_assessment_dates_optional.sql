-- Formative assessments: the date it will be given is optional.
--
-- Tools are often collected and validated before the timetable is out, so the
-- trainer may leave the date blank. The committee, HOD or Exam Officer can add
-- or change it later (later steps). Printing is not tied to the date: once a
-- paper is approved the Exam Officer may print it ahead and store it; dates
-- only order the Exam Officer's list. A date, when given, still cannot be in
-- the past.

BEGIN;
ALTER TABLE public.assessment_tools ALTER COLUMN administer_on DROP NOT NULL;
COMMENT ON COLUMN public.assessment_tools.administer_on IS
  'Planned date the assessment is given; optional, may be added later by the committee, HOD or Exam Officer.';
COMMIT;
