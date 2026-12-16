-- Demo accounts, kept apart from real data.
--
-- Demo accounts are ordinary accounts whose profile department is "Demo".
-- The system administrator moves an account into Demo (Manage Users); nobody
-- can choose Demo for themselves.
--
-- Rules (restrictive policies, so they narrow every existing rule):
--   * a demo account sees and writes only rows of the Demo department;
--   * everybody else, the system administrator included, never sees Demo rows
--     in documents, units, courses, assignments, packs, rejections or audit logs.
--   The administrator still sees demo people in Manage Users (profiles).
-- Server functions and triggers (no signed-in user) are not affected.
--
-- Runs as one transaction: if any statement fails, nothing is applied.
BEGIN;

CREATE OR REPLACE FUNCTION public.is_demo_department(_department text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT coalesce(trim(_department), '') = 'Demo';
$$;

CREATE OR REPLACE FUNCTION public.is_demo_user(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce((SELECT public.is_demo_department(department) FROM public.profiles WHERE user_id = _user_id), false);
$$;
REVOKE ALL ON FUNCTION public.is_demo_user(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_demo_user(uuid) TO authenticated;

-- True when the signed-in person may see a row of this department:
-- demo accounts only Demo rows, everyone else only non-Demo rows.
CREATE OR REPLACE FUNCTION public.demo_scope_ok(_department text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NULL
      OR public.is_demo_user(auth.uid()) = public.is_demo_department(_department);
$$;
REVOKE ALL ON FUNCTION public.demo_scope_ok(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.demo_scope_ok(text) TO authenticated;

-- Same check for rows that point at a document.
CREATE OR REPLACE FUNCTION public.demo_doc_ok(_document_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _document_id IS NULL
      OR public.demo_scope_ok((SELECT department FROM public.documents WHERE id = _document_id));
$$;
REVOKE ALL ON FUNCTION public.demo_doc_ok(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.demo_doc_ok(uuid) TO authenticated;

-- Tables with a department column. (SELECT ...) makes Postgres work out
-- "is this a demo account" once per query, not once per row.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['documents', 'unit_session_config', 'teaching_assignments', 'courses', 'verification_packs']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Demo data stays separate" ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY "Demo data stays separate" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING ((SELECT public.is_demo_user(auth.uid())) = public.is_demo_department(department)) '
      'WITH CHECK ((SELECT public.is_demo_user(auth.uid())) = public.is_demo_department(department))', t);
  END LOOP;
END $$;

-- Templates without a department are shared by everyone.
DROP POLICY IF EXISTS "Demo data stays separate" ON public.document_templates;
CREATE POLICY "Demo data stays separate" ON public.document_templates
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (department IS NULL OR (SELECT public.is_demo_user(auth.uid())) = public.is_demo_department(department))
  WITH CHECK (department IS NULL OR (SELECT public.is_demo_user(auth.uid())) = public.is_demo_department(department));

-- Rows tied to a document.
DROP POLICY IF EXISTS "Demo data stays separate" ON public.document_rejections;
CREATE POLICY "Demo data stays separate" ON public.document_rejections
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.demo_doc_ok(document_id));

DROP POLICY IF EXISTS "Demo data stays separate" ON public.audit_logs;
CREATE POLICY "Demo data stays separate" ON public.audit_logs
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.demo_doc_ok(document_id));

-- People: demo accounts see only demo people (and themselves); real users
-- other than the system administrator don't see demo people.
DROP POLICY IF EXISTS "Demo people stay separate" ON public.profiles;
CREATE POLICY "Demo people stay separate" ON public.profiles
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role)
    OR (SELECT public.is_demo_user(auth.uid())) = public.is_demo_department(department)
  );

-- Only the system administrator puts an account into Demo, or takes it out.
CREATE OR REPLACE FUNCTION public.enforce_department_admin_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.department IS DISTINCT FROM OLD.department
     AND auth.uid() IS NOT NULL
     AND NOT public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role)
     AND (coalesce(trim(OLD.department), '') <> ''
          OR public.is_demo_department(NEW.department)) THEN
    RAISE EXCEPTION 'Only the system administrator can change a department'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_department_admin_only ON public.profiles;
CREATE TRIGGER profiles_department_admin_only
BEFORE UPDATE OF department ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.enforce_department_admin_only();

-- A self sign-up can't land in Demo either.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _preapproved boolean := coalesce(NEW.raw_app_meta_data->>'edms_preapproved', '') = 'true';
  _department text := NULLIF(NEW.raw_user_meta_data->>'department', '');
BEGIN
  IF public.is_demo_department(_department) AND NOT _preapproved THEN
    _department := NULL;
  END IF;

  INSERT INTO public.profiles (user_id, full_name, email, department, pf_number, account_status, is_test_user)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    COALESCE(NEW.email, ''),
    _department,
    NULLIF(NEW.raw_user_meta_data->>'pf_number', ''),
    CASE WHEN _preapproved THEN 'APPROVED' ELSE 'PENDING' END,
    public.is_demo_department(_department)
  )
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'TRAINER')
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon, authenticated, public;

-- Keep the old is_test_user flag in step with the Demo department.
CREATE OR REPLACE FUNCTION public.sync_demo_flag()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.is_test_user := public.is_demo_department(NEW.department);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS profiles_sync_demo_flag ON public.profiles;
CREATE TRIGGER profiles_sync_demo_flag
BEFORE UPDATE OF department ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.sync_demo_flag();

-- "Clear demo data": the system administrator empties the Demo department's
-- documents, units and packs. Demo accounts and Demo courses stay. Files in
-- the demo Shared Drive are left for the administrator to empty there.
CREATE OR REPLACE FUNCTION public.clear_demo_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _docs int; _units int; _assign int; _packs int;
BEGIN
  IF NOT public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role) THEN
    RAISE EXCEPTION 'Only the system administrator can clear demo data' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.audit_logs
   WHERE document_id IN (SELECT id FROM public.documents WHERE public.is_demo_department(department));
  DELETE FROM public.document_rejections
   WHERE document_id IN (SELECT id FROM public.documents WHERE public.is_demo_department(department));
  DELETE FROM public.notifications
   WHERE user_id IN (SELECT user_id FROM public.profiles WHERE public.is_demo_department(department));

  DELETE FROM public.verification_packs WHERE public.is_demo_department(department);
  GET DIAGNOSTICS _packs = ROW_COUNT;
  DELETE FROM public.documents WHERE public.is_demo_department(department);
  GET DIAGNOSTICS _docs = ROW_COUNT;
  DELETE FROM public.unit_session_config WHERE public.is_demo_department(department);
  GET DIAGNOSTICS _units = ROW_COUNT;
  DELETE FROM public.teaching_assignments WHERE public.is_demo_department(department);
  GET DIAGNOSTICS _assign = ROW_COUNT;

  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('DEMO_DATA_CLEARED', auth.uid(),
          jsonb_build_object('documents', _docs, 'units', _units, 'assignments', _assign, 'packs', _packs));

  RETURN jsonb_build_object('documents', _docs, 'units', _units, 'assignments', _assign, 'packs', _packs);
END;
$$;
REVOKE ALL ON FUNCTION public.clear_demo_data() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.clear_demo_data() TO authenticated;

COMMIT;
