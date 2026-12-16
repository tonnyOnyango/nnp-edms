-- Departments the administrator can edit, sections within departments, and
-- HODs who head more than one department.
--
-- 1. public.departments: the list people choose from (sign-up, profiles,
--    courses, reports). The administrator adds departments and switches them
--    off; names can't be renamed here, because documents and Drive folders
--    carry the department name.
-- 2. public.department_sections: optional sections per department (for
--    phase 2 committees). profiles.section holds a trainer's section. Approval
--    still goes to the department's HOD.
-- 3. public.hod_departments: extra departments a HOD heads, assigned only by
--    the administrator, optionally until an end date (acting HOD). Documents
--    keep their own department, so reports stay separate per department.
--
-- Runs as one transaction: if any statement fails, nothing is applied.
BEGIN;

-- ---------------------------------------------------------------- departments
CREATE TABLE IF NOT EXISTS public.departments (
  name text PRIMARY KEY CHECK (length(trim(name)) > 1 AND name = trim(name)),
  active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.departments (name, sort_order) VALUES
  ('Computing & Informatics', 1),
  ('Building & Civil Engineering', 2),
  ('Mechanical Engineering', 3),
  ('Electrical & Electronic Engineering', 4),
  ('Agriculture & Environment', 5),
  ('Fashion & Cosmetology', 6),
  ('Business & Entrepreneurship', 7),
  ('Hospitality & Tourism', 8)
ON CONFLICT (name) DO NOTHING;

-- Any other department name already in use is listed too, switched off, so
-- the administrator can see it and switch it on if it is real.
INSERT INTO public.departments (name, active, sort_order)
SELECT DISTINCT trim(d), false, 100
FROM (
  SELECT department AS d FROM public.profiles
  UNION SELECT department FROM public.courses
  UNION SELECT department FROM public.documents
) x
WHERE d IS NOT NULL AND length(trim(d)) > 1 AND NOT public.is_demo_department(d)
ON CONFLICT (name) DO NOTHING;

ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.departments TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.departments TO authenticated;

DROP POLICY IF EXISTS "Anyone can read departments" ON public.departments;
CREATE POLICY "Anyone can read departments" ON public.departments
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "System admin manages departments" ON public.departments;
CREATE POLICY "System admin manages departments" ON public.departments
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role));

-- Names are fixed once created; a department in use can't be deleted (switch it off).
CREATE OR REPLACE FUNCTION public.guard_department_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF public.is_demo_department(NEW.name) THEN
      RAISE EXCEPTION '"Demo" is reserved for demo accounts';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.name IS DISTINCT FROM OLD.name THEN
      RAISE EXCEPTION 'A department can''t be renamed: documents and Drive folders use its name. Add the new name and switch the old one off.';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE department = OLD.name)
     OR EXISTS (SELECT 1 FROM public.documents WHERE department = OLD.name)
     OR EXISTS (SELECT 1 FROM public.courses WHERE department = OLD.name) THEN
    RAISE EXCEPTION 'This department is in use. Switch it off instead of deleting it.';
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS departments_guard ON public.departments;
CREATE TRIGGER departments_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.departments
FOR EACH ROW EXECUTE FUNCTION public.guard_department_row();

-- ---------------------------------------------------------------- sections
CREATE TABLE IF NOT EXISTS public.department_sections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department text NOT NULL REFERENCES public.departments(name) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) > 1 AND name = trim(name)),
  active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (department, name)
);

ALTER TABLE public.department_sections ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.department_sections TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.department_sections TO authenticated;

DROP POLICY IF EXISTS "Anyone can read sections" ON public.department_sections;
CREATE POLICY "Anyone can read sections" ON public.department_sections
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "System admin manages sections" ON public.department_sections;
CREATE POLICY "System admin manages sections" ON public.department_sections
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role));

-- Section names are fixed once created (profiles refer to them by name).
CREATE OR REPLACE FUNCTION public.guard_section_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.name IS DISTINCT FROM OLD.name OR NEW.department IS DISTINCT FROM OLD.department) THEN
    RAISE EXCEPTION 'A section can''t be renamed or moved. Add the new one and switch the old one off.';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.profiles WHERE department = OLD.department AND section = OLD.name) THEN
      RAISE EXCEPTION 'Trainers are in this section. Switch it off instead of deleting it.';
    END IF;
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS department_sections_guard ON public.department_sections;
CREATE TRIGGER department_sections_guard
BEFORE UPDATE OR DELETE ON public.department_sections
FOR EACH ROW EXECUTE FUNCTION public.guard_section_row();

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS section text;

CREATE OR REPLACE FUNCTION public.is_valid_section(_department text, _section text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.department_sections
    WHERE department = _department AND name = _section AND active
  );
$$;

-- ---------------------------------------------------------------- HOD departments
CREATE TABLE IF NOT EXISTS public.hod_departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  department text NOT NULL REFERENCES public.departments(name) ON DELETE CASCADE,
  ends_on date,
  note text,
  assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, department)
);

ALTER TABLE public.hod_departments ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.hod_departments TO authenticated;

DROP POLICY IF EXISTS "Signed-in users read HOD departments" ON public.hod_departments;
CREATE POLICY "Signed-in users read HOD departments" ON public.hod_departments
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "System admin assigns HOD departments" ON public.hod_departments;
CREATE POLICY "System admin assigns HOD departments" ON public.hod_departments
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role));

CREATE OR REPLACE FUNCTION public.stamp_hod_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.assigned_by := coalesce(auth.uid(), NEW.assigned_by);
  NEW.assigned_at := now();
  IF public.is_demo_department(NEW.department)
     OR public.is_demo_user(NEW.user_id) THEN
    RAISE EXCEPTION 'Demo accounts and the Demo department can''t be part of an HOD assignment';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS hod_departments_stamp ON public.hod_departments;
CREATE TRIGGER hod_departments_stamp
BEFORE INSERT OR UPDATE ON public.hod_departments
FOR EACH ROW EXECUTE FUNCTION public.stamp_hod_assignment();

-- Departments a HOD heads today: their own plus any current extra ones.
-- Empty for anyone without the HOD role.
CREATE OR REPLACE FUNCTION public.hod_departments_of(_user_id uuid)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE WHEN public.has_role(_user_id, 'HOD'::public.app_role) THEN
    coalesce(array(
      SELECT department FROM public.profiles
       WHERE user_id = _user_id AND department IS NOT NULL
      UNION
      SELECT department FROM public.hod_departments
       WHERE user_id = _user_id AND (ends_on IS NULL OR ends_on >= current_date)
    ), '{}')
  ELSE '{}'::text[] END;
$$;
REVOKE ALL ON FUNCTION public.hod_departments_of(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.hod_departments_of(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.hod_manages(_user_id uuid, _department text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _department IS NOT NULL AND _department = ANY (public.hod_departments_of(_user_id));
$$;
REVOKE ALL ON FUNCTION public.hod_manages(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.hod_manages(uuid, text) TO authenticated, service_role;

-- ---------------------------------------------------------------- HOD rules use all their departments
DROP POLICY IF EXISTS "HOD can view own department documents" ON public.documents;
CREATE POLICY "HOD can view own department documents"
  ON public.documents FOR SELECT TO authenticated
  USING (department IN (SELECT unnest(public.hod_departments_of(auth.uid()))));

DROP POLICY IF EXISTS "HOD can update own department documents" ON public.documents;
CREATE POLICY "HOD can update own department documents"
  ON public.documents FOR UPDATE TO authenticated
  USING (department IN (SELECT unnest(public.hod_departments_of(auth.uid()))));

DROP POLICY IF EXISTS "HODs manage own department courses" ON public.courses;
CREATE POLICY "HODs manage own department courses"
  ON public.courses FOR ALL TO authenticated
  USING (department IN (SELECT unnest(public.hod_departments_of(auth.uid()))))
  WITH CHECK (department IN (SELECT unnest(public.hod_departments_of(auth.uid()))));

CREATE OR REPLACE FUNCTION public.can_stamp_document_file(_path text)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.documents d
    WHERE (
        (public.has_role(auth.uid(), 'HOD')
          AND d.status = 'SUBMITTED'
          AND public.hod_manages(auth.uid(), d.department))
        OR (public.has_role(auth.uid(), 'IQA')
          AND d.status IN ('HOD_APPROVED','DP_APPROVED'))
        OR (public.has_role(auth.uid(), 'DP_ACADEMICS')
          AND d.status = 'IQA_REVIEWED')
      )
      -- Exact path structure: <trainer_id>/<assignment_id-or-'unassigned'>/stamped_*.pdf
      AND split_part(_path, '/', 1) = d.trainer_id::text
      AND split_part(_path, '/', 2) = COALESCE(d.assignment_id::text, 'unassigned')
      AND split_part(_path, '/', 3) LIKE 'stamped\_%' ESCAPE '\'
      AND split_part(_path, '/', 3) <> ''
      AND split_part(_path, '/', 4) = ''
  );
$function$;

CREATE OR REPLACE FUNCTION public.review_account(_user_id uuid, _decision text, _note text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_dept text;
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

  IF NOT public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role)
     AND NOT public.hod_manages(auth.uid(), target_dept) THEN
    RAISE EXCEPTION 'Only the system administrator or the HOD of this department can review this account'
      USING ERRCODE = '42501';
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

-- ---------------------------------------------------------------- profile section rules
-- A trainer picks their section once (at sign-up or on their profile).
-- After that only their HOD or the system administrator changes it.
-- If the administrator moves someone to another department, a section that
-- doesn't exist there is cleared.
CREATE OR REPLACE FUNCTION public.enforce_profile_section()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.section IS NOT NULL THEN
    NEW.section := NULLIF(trim(NEW.section), '');
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.section IS NOT NULL AND NOT public.is_valid_section(NEW.department, NEW.section) THEN
      NEW.section := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.department IS DISTINCT FROM OLD.department AND NEW.section IS NOT DISTINCT FROM OLD.section THEN
    IF NEW.section IS NOT NULL AND NOT public.is_valid_section(NEW.department, NEW.section) THEN
      NEW.section := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.section IS DISTINCT FROM OLD.section THEN
    IF NEW.section IS NOT NULL AND NOT public.is_valid_section(NEW.department, NEW.section) THEN
      RAISE EXCEPTION 'Choose a section from your department''s list';
    END IF;
    IF OLD.section IS NOT NULL
       AND auth.uid() IS NOT NULL
       AND NOT public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role)
       AND NOT public.hod_manages(auth.uid(), NEW.department) THEN
      RAISE EXCEPTION 'Only your HOD or the system administrator can change your section'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS profiles_enforce_section ON public.profiles;
CREATE TRIGGER profiles_enforce_section
BEFORE INSERT OR UPDATE OF section, department ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_section();

-- HOD or administrator sets someone else's section (profiles are otherwise
-- edited only by their owner).
CREATE OR REPLACE FUNCTION public.set_profile_section(_user_id uuid, _section text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_dept text;
BEGIN
  SELECT department INTO target_dept FROM public.profiles WHERE user_id = _user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found';
  END IF;
  IF NOT (_user_id = auth.uid()
          OR public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role)
          OR public.hod_manages(auth.uid(), target_dept)) THEN
    RAISE EXCEPTION 'Only the HOD of this department or the system administrator can set this section'
      USING ERRCODE = '42501';
  END IF;
  UPDATE public.profiles SET section = NULLIF(trim(coalesce(_section, '')), '') WHERE user_id = _user_id;
END;
$$;
REVOKE ALL ON FUNCTION public.set_profile_section(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_profile_section(uuid, text) TO authenticated;

-- Sign-up may carry a section; it is kept only if it belongs to the department.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _preapproved boolean := coalesce(NEW.raw_app_meta_data->>'edms_preapproved', '') = 'true';
  _department text := NULLIF(NEW.raw_user_meta_data->>'department', '');
  _section text := NULLIF(NEW.raw_user_meta_data->>'section', '');
BEGIN
  IF public.is_demo_department(_department) AND NOT _preapproved THEN
    _department := NULL;
  END IF;
  IF _section IS NOT NULL AND NOT public.is_valid_section(_department, _section) THEN
    _section := NULL;
  END IF;

  INSERT INTO public.profiles (user_id, full_name, email, department, section, pf_number, account_status, is_test_user)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    COALESCE(NEW.email, ''),
    _department,
    _section,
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

COMMIT;
