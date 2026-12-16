-- Only a system admin may change a profile's department once it is set.
-- Google Drive folders are created per department, so a trainer or approver
-- changing their own department misfiles their documents.
-- A first-time value (empty -> department) is still allowed, so new users
-- who signed in with Google can complete their profile. Service-role calls
-- (edge functions, SQL) have no auth.uid() and are not affected.
CREATE OR REPLACE FUNCTION public.enforce_department_admin_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.department IS DISTINCT FROM OLD.department
     AND coalesce(trim(OLD.department), '') <> ''
     AND auth.uid() IS NOT NULL
     AND NOT public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role) THEN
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
