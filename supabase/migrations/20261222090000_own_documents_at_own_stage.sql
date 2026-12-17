-- Approvers who also teach approve their own documents at their own stage.
--
-- stamp-document already allows it (role, department and stage checks stay);
-- the app then saves the new status itself, which this guard refused for the
-- document's owner. The owner may now make exactly the move their office
-- makes, and nothing else; trainers without an approver role are unchanged.

CREATE OR REPLACE FUNCTION public.guard_document_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  is_owner boolean := (auth.uid() = OLD.trainer_id);
  is_super boolean := public.has_role(auth.uid(), 'SUPER_ADMIN');
BEGIN
  -- Server functions using the service key (no signed-in user).
  IF auth.uid() IS NULL
     AND (coalesce(auth.role(), '') = 'service_role'
          OR coalesce(current_setting('role', true), '') = 'service_role') THEN
    RETURN NEW;
  END IF;

  IF is_super THEN
    RETURN NEW;
  END IF;

  IF is_owner THEN
    -- An approver who also teaches moves their own document only through the
    -- step their office performs: the HOD of its department verifies, the
    -- IQAO reviews and archives, the DP approves (returns included).
    IF NEW.status IS DISTINCT FROM OLD.status
       AND NEW.status IN ('HOD_APPROVED','IQA_REVIEWED','DP_APPROVED','ARCHIVED') THEN
      IF NOT (
           (public.has_role(auth.uid(),'HOD') AND OLD.status = 'SUBMITTED' AND NEW.status = 'HOD_APPROVED'
              AND OLD.department = ANY (public.hod_departments_of(auth.uid())))
        OR (public.has_role(auth.uid(),'IQA') AND OLD.status = 'HOD_APPROVED' AND NEW.status = 'IQA_REVIEWED')
        OR (public.has_role(auth.uid(),'DP_ACADEMICS') AND OLD.status = 'IQA_REVIEWED'
              AND (NEW.status = 'DP_APPROVED'
                   OR (NEW.status = 'HOD_APPROVED' AND length(trim(coalesce(NEW.return_note, ''))) >= 5)))
        OR (public.has_role(auth.uid(),'IQA') AND OLD.status = 'DP_APPROVED'
              AND (NEW.status = 'ARCHIVED'
                   OR (NEW.status = 'IQA_REVIEWED' AND length(trim(coalesce(NEW.return_note, ''))) >= 5)))
      ) THEN
        RAISE EXCEPTION 'You can approve your own document only at your own stage (HOD of its department, IQAO or DP).';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.trainer_id IS DISTINCT FROM OLD.trainer_id
     OR NEW.assignment_id IS DISTINCT FROM OLD.assignment_id
     OR NEW.file_url IS DISTINCT FROM OLD.file_url
     OR NEW.file_name IS DISTINCT FROM OLD.file_name
     OR NEW.document_type IS DISTINCT FROM OLD.document_type
     OR NEW.submission_type IS DISTINCT FROM OLD.submission_type
     OR NEW.department IS DISTINCT FROM OLD.department
     OR NEW.unit_code IS DISTINCT FROM OLD.unit_code
     OR NEW.session_year IS DISTINCT FROM OLD.session_year
     OR NEW.session_term IS DISTINCT FROM OLD.session_term
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
  THEN
    RAISE EXCEPTION 'Approvers may not modify document identity or payload fields';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF public.has_role(auth.uid(),'HOD') AND OLD.status = 'SUBMITTED'
       AND NEW.status IN ('HOD_APPROVED','REJECTED') THEN
      NULL;
    ELSIF public.has_role(auth.uid(),'IQA') AND OLD.status = 'HOD_APPROVED'
       AND NEW.status IN ('IQA_REVIEWED','REJECTED','SUBMITTED') THEN
      -- SUBMITTED here means "return to HOD stage". Require a return_note.
      IF NEW.status = 'SUBMITTED' AND (NEW.return_note IS NULL OR length(trim(NEW.return_note)) < 5) THEN
        RAISE EXCEPTION 'A return note (min 5 chars) is required when sending back to HOD';
      END IF;
    ELSIF public.has_role(auth.uid(),'DP_ACADEMICS') AND OLD.status = 'IQA_REVIEWED'
       AND NEW.status IN ('DP_APPROVED','REJECTED','HOD_APPROVED') THEN
      -- HOD_APPROVED here means "return to IQA review stage". Require a return_note.
      IF NEW.status = 'HOD_APPROVED' AND (NEW.return_note IS NULL OR length(trim(NEW.return_note)) < 5) THEN
        RAISE EXCEPTION 'A return note (min 5 chars) is required when sending back to IQA review';
      END IF;
    ELSIF public.has_role(auth.uid(),'IQA') AND OLD.status = 'DP_APPROVED'
       AND NEW.status IN ('ARCHIVED','REJECTED','IQA_REVIEWED') THEN
      -- IQA_REVIEWED here means "return to DP stage". Require a return_note.
      IF NEW.status = 'IQA_REVIEWED' AND (NEW.return_note IS NULL OR length(trim(NEW.return_note)) < 5) THEN
        RAISE EXCEPTION 'A return note (min 5 chars) is required when sending back to DP';
      END IF;
    ELSE
      RAISE EXCEPTION 'Invalid status transition % -> % for current role', OLD.status, NEW.status;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
