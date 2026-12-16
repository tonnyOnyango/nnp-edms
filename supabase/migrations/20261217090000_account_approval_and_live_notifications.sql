-- Runs as one transaction: if any statement fails, nothing is applied.
BEGIN;

-- 1) Live notifications: publish new notification rows to Realtime, so the
--    app can show a pop-up the moment an approver acts. Realtime still applies
--    the table's row-level security, so people only receive their own.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END $$;

-- 2) Approval of new accounts.
--    Everyone who exists today stays APPROVED (the column default when added).
--    New self sign-ups (email or Google) start PENDING until the HOD of their
--    department or the system administrator approves them. Accounts the admin
--    creates are approved straight away (app_metadata.edms_preapproved, which
--    only the server can set).
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS account_status text NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS account_reviewed_by uuid,
  ADD COLUMN IF NOT EXISTS account_reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS account_review_note text;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_account_status_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_account_status_check CHECK (account_status IN ('PENDING', 'APPROVED', 'REJECTED'));

-- From now on a new profile is pending unless set otherwise.
ALTER TABLE public.profiles ALTER COLUMN account_status SET DEFAULT 'PENDING';

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (user_id, full_name, email, department, pf_number, account_status)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    COALESCE(NEW.email, ''),
    NULLIF(NEW.raw_user_meta_data->>'department', ''),
    NULLIF(NEW.raw_user_meta_data->>'pf_number', ''),
    CASE WHEN COALESCE(NEW.raw_app_meta_data->>'edms_preapproved', '') = 'true' THEN 'APPROVED' ELSE 'PENDING' END
  )
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'TRAINER')
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon, authenticated, public;

-- True when the person may work in the portal. System administrators always may.
CREATE OR REPLACE FUNCTION public.is_account_approved(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_role(_user_id, 'SUPER_ADMIN'::public.app_role)
      OR COALESCE((SELECT account_status = 'APPROVED' FROM public.profiles WHERE user_id = _user_id), true);
$$;
REVOKE ALL ON FUNCTION public.is_account_approved(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_account_approved(uuid) TO authenticated;

-- Approve or reject an account: the system administrator for anyone, a HOD
-- for accounts in their own department. Nobody reviews their own account.
CREATE OR REPLACE FUNCTION public.review_account(_user_id uuid, _decision text, _note text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_dept text;
  caller_dept text;
BEGIN
  IF _decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Decision must be APPROVED or REJECTED';
  END IF;
  IF auth.uid() IS NULL OR _user_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot review your own account' USING ERRCODE = '42501';
  END IF;

  SELECT department INTO target_dept FROM public.profiles WHERE user_id = _user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found';
  END IF;

  IF NOT public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role) THEN
    SELECT department INTO caller_dept FROM public.profiles WHERE user_id = auth.uid();
    IF NOT (public.has_role(auth.uid(), 'HOD'::public.app_role)
            AND caller_dept IS NOT NULL AND caller_dept = target_dept) THEN
      RAISE EXCEPTION 'Only the system administrator or the HOD of this department can review this account'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  PERFORM set_config('edms.account_review', 'on', true);
  UPDATE public.profiles
     SET account_status = _decision,
         account_reviewed_by = auth.uid(),
         account_reviewed_at = now(),
         account_review_note = NULLIF(trim(COALESCE(_note, '')), '')
   WHERE user_id = _user_id;
END;
$$;
REVOKE ALL ON FUNCTION public.review_account(uuid, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.review_account(uuid, text, text) TO authenticated;

-- Guard: people can edit their own profile, so stop them approving themselves.
-- Status fields change only through review_account, by a system administrator,
-- or by the server (no auth.uid()).
CREATE OR REPLACE FUNCTION public.guard_account_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role)
     OR current_setting('edms.account_review', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.account_status := 'PENDING';
    NEW.account_reviewed_by := NULL;
    NEW.account_reviewed_at := NULL;
    NEW.account_review_note := NULL;
  ELSIF NEW.account_status IS DISTINCT FROM OLD.account_status
     OR NEW.account_reviewed_by IS DISTINCT FROM OLD.account_reviewed_by
     OR NEW.account_reviewed_at IS DISTINCT FROM OLD.account_reviewed_at
     OR NEW.account_review_note IS DISTINCT FROM OLD.account_review_note THEN
    RAISE EXCEPTION 'Account approval can only be changed by the HOD or the system administrator'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_guard_account_status ON public.profiles;
CREATE TRIGGER profiles_guard_account_status
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.guard_account_status();

-- Pending or rejected accounts can sign in and fill in their profile, but
-- cannot submit documents, add units or upload files.
DROP POLICY IF EXISTS "Approved accounts only: documents" ON public.documents;
CREATE POLICY "Approved accounts only: documents" ON public.documents
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.is_account_approved(auth.uid()));

DROP POLICY IF EXISTS "Approved accounts only: unit configs" ON public.unit_session_config;
CREATE POLICY "Approved accounts only: unit configs" ON public.unit_session_config
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.is_account_approved(auth.uid()));

DROP POLICY IF EXISTS "Approved accounts only: assignments" ON public.teaching_assignments;
CREATE POLICY "Approved accounts only: assignments" ON public.teaching_assignments
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.is_account_approved(auth.uid()));

DROP POLICY IF EXISTS "Approved accounts only: document files" ON storage.objects;
CREATE POLICY "Approved accounts only: document files" ON storage.objects
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id <> 'documents' OR public.is_account_approved(auth.uid()));

COMMIT;
