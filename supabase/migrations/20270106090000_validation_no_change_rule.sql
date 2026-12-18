-- "No change" only when every answer is Yes / Met.
--
-- A validation report whose answers include a missing document, a checklist
-- "No" or an unmet quality principle cannot be recorded as "No change": the
-- paper would pass with a known problem. The sitting screen greys the option
-- out; this keeps the rule however the review is saved.
--
-- The committee answers every question one by one: the documents availed no
-- longer start as "Yes" when a paper is first shown at a sitting.
--
-- The IQAO and DP can read a paper's finished validation report.

BEGIN;

CREATE OR REPLACE FUNCTION public.validation_reviews_no_change_rule()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF NEW.decision = 'NO_CHANGE' AND (
       EXISTS (SELECT 1 FROM jsonb_each(coalesce(NEW.documents, '{}')) WHERE value = 'false'::jsonb)
    OR EXISTS (SELECT 1 FROM jsonb_each(coalesce(NEW.checklist, '{}')) WHERE value = 'false'::jsonb)
    OR EXISTS (SELECT 1 FROM jsonb_each(coalesce(NEW.dimensions, '{}')) WHERE value = 'false'::jsonb)) THEN
    RAISE EXCEPTION 'An answer is No or Not met, so the decision cannot be No change. Choose Minor or Significant change.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS no_change_rule ON public.validation_reviews;
CREATE TRIGGER no_change_rule BEFORE INSERT OR UPDATE ON public.validation_reviews
  FOR EACH ROW EXECUTE FUNCTION public.validation_reviews_no_change_rule();

CREATE OR REPLACE FUNCTION public.show_sitting_paper(p_sitting_id uuid, p_tool_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.validation_sittings%ROWTYPE;
  t public.assessment_tools%ROWTYPE;
  tpl jsonb;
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
    SELECT validation_template INTO tpl FROM public.assessment_settings WHERE id = 1;
    INSERT INTO public.validation_reviews (sitting_id, tool_id, documents, template, updated_by)
    VALUES (s.id, t.id, '{}'::jsonb, tpl, auth.uid())
    ON CONFLICT (sitting_id, tool_id) DO NOTHING;
  END IF;
  UPDATE public.validation_sittings SET current_tool_id = p_tool_id WHERE id = s.id;
END;
$$;

-- Reading a finished report: whoever may see the paper (the HOD, IQAO, DP,
-- Assessment Officer, trainer) may read its validation report. The check on
-- the sitting ran under the reader's own rights, and only committee members
-- see sittings, so the IQAO and DP were refused their reports.
CREATE OR REPLACE FUNCTION public.sitting_is_final(_sitting_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.validation_sittings WHERE id = _sitting_id AND status = 'FINAL');
$$;
REVOKE ALL ON FUNCTION public.sitting_is_final(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.sitting_is_final(uuid) TO authenticated;

DROP POLICY IF EXISTS "See reviews" ON public.validation_reviews;
CREATE POLICY "See reviews" ON public.validation_reviews FOR SELECT TO authenticated
  USING ((SELECT public.can_see_sitting(sitting_id))
         OR ((SELECT public.sitting_is_final(sitting_id)) AND (SELECT public.can_view_assessment_tool(tool_id))));

COMMIT;
