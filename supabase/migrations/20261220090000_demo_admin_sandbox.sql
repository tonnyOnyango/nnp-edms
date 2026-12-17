-- Demo administrator: an administrator account placed in the Demo department.
--
-- Such an account keeps every admin screen, but it can only change demo
-- things: demo people and their roles, the Demo department and its sections,
-- demo templates, packs and verifiers. Everything that applies to the whole
-- institution (training sessions, approval policies, bulk-approval switches,
-- sheet layouts, SLA targets, the system lock, Drive folders, backups) is
-- view-only, and real people, logs and jobs are not shown at all.
--
-- The rules are restrictive policies: they only narrow what existing rules
-- allow, and they change nothing for anyone outside the Demo department.
-- They also close gaps for the other demo roles (for example a demo IQAO
-- could edit the real verifiers list, and demo approvers could read real
-- people's signature images).
--
-- Server functions (service role, no signed-in user) are not affected: the
-- ones an administrator calls check for demo callers themselves.
--
-- Runs as one transaction: if any statement fails, nothing is applied.
BEGIN;

-- True when the signed-in person is a demo account.
CREATE OR REPLACE FUNCTION public.demo_caller()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND coalesce(public.is_demo_user(auth.uid()), false);
$$;
REVOKE ALL ON FUNCTION public.demo_caller() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.demo_caller() TO authenticated;

-- Adds one restrictive policy per command: demo accounts must satisfy _rule,
-- everyone else is unaffected.
CREATE OR REPLACE FUNCTION pg_temp.demo_rule(_schema text, _table text, _cmds text[], _rule text)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  c text;
  pname text;
  expr text := format('(NOT (SELECT public.demo_caller()) OR (%s))', _rule);
BEGIN
  FOREACH c IN ARRAY _cmds LOOP
    pname := format('Demo sandbox (%s)', lower(c));
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pname, _schema, _table);
    IF c = 'INSERT' THEN
      EXECUTE format('CREATE POLICY %I ON %I.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK %s', pname, _schema, _table, expr);
    ELSIF c = 'UPDATE' THEN
      EXECUTE format('CREATE POLICY %I ON %I.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING %s WITH CHECK %s', pname, _schema, _table, expr, expr);
    ELSE
      EXECUTE format('CREATE POLICY %I ON %I.%I AS RESTRICTIVE FOR %s TO authenticated USING %s', pname, _schema, _table, c, expr);
    END IF;
  END LOOP;
END;
$$;

-- 1. Institution-wide settings and the department list: view-only for demo
--    accounts. A trigger (not a policy) refuses the change, so the screen
--    shows a clear message instead of a save that silently did nothing.
--    With a column name, rows of the Demo department may still be changed.
CREATE OR REPLACE FUNCTION public.demo_guard_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.demo_caller() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_NARGS > 0
     AND (TG_OP = 'DELETE' OR public.is_demo_department(to_jsonb(NEW) ->> TG_ARGV[0]))
     AND (TG_OP = 'INSERT' OR public.is_demo_department(to_jsonb(OLD) ->> TG_ARGV[0])) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'Not available in the demo: this applies to the whole institution. Demo accounts can view it but not change it.'
    USING ERRCODE = '42501';
END;
$$;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('academic_sessions', NULL), ('bulk_approval_settings', NULL), ('document_type_policy', NULL),
      ('sla_targets', NULL), ('stamp_layouts', NULL), ('system_settings', NULL), ('drive_folder_map', NULL),
      ('backup_metadata', NULL), ('integration_health_runs', NULL), ('hod_departments', NULL),
      ('departments', 'name'), ('department_sections', 'department'), ('document_templates', 'department'),
      ('department_pack_capacity', 'department'), ('offload_schedules', 'department')
    ) AS t(tbl, col)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS demo_guard_writes ON public.%I', r.tbl);
    EXECUTE format('CREATE TRIGGER demo_guard_writes BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
                   'FOR EACH ROW EXECUTE FUNCTION public.demo_guard_writes(%s)',
                   r.tbl, CASE WHEN r.col IS NULL THEN '' ELSE quote_literal(r.col) END);
  END LOOP;
END $$;

-- Not shown to demo accounts at all.
SELECT pg_temp.demo_rule('public', 'backup_metadata', ARRAY['SELECT'], 'false');
SELECT pg_temp.demo_rule('public', 'integration_health_runs', ARRAY['SELECT'], 'public.is_demo_user(actor)');
SELECT pg_temp.demo_rule('public', 'drive_folder_map', ARRAY['SELECT'], 'public.is_demo_department(department)');
SELECT pg_temp.demo_rule('public', 'department_pack_capacity', ARRAY['SELECT'], 'public.is_demo_department(department)');
SELECT pg_temp.demo_rule('public', 'offload_schedules', ARRAY['SELECT'], 'public.is_demo_department(department)');

-- 3. People: demo administrators see and manage demo people only.
DROP POLICY IF EXISTS "Demo people stay separate" ON public.profiles;
CREATE POLICY "Demo people stay separate" ON public.profiles AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR (public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role) AND NOT (SELECT public.demo_caller()))
    OR (SELECT public.is_demo_user(auth.uid())) = public.is_demo_department(department)
  );
SELECT pg_temp.demo_rule('public', 'profiles', ARRAY['INSERT','UPDATE','DELETE'], 'public.is_demo_department(department)');
SELECT pg_temp.demo_rule('public', 'user_roles', ARRAY['SELECT','INSERT','UPDATE','DELETE'], 'public.is_demo_user(user_id)');
SELECT pg_temp.demo_rule('public', 'notifications', ARRAY['INSERT'], 'public.is_demo_user(user_id)');

-- 4. Logs and jobs: only those about demo people.
SELECT pg_temp.demo_rule('public', 'security_events', ARRAY['SELECT'], 'public.is_demo_user(actor_id)');
SELECT pg_temp.demo_rule('public', 'role_change_audit', ARRAY['SELECT'], 'public.is_demo_user(target_user_id)');
SELECT pg_temp.demo_rule('public', 'audit_logs', ARRAY['SELECT'], 'document_id IS NOT NULL OR public.is_demo_user(performed_by)');
SELECT pg_temp.demo_rule('public', 'approval_jobs', ARRAY['SELECT'], 'public.is_demo_user(approver_id)');
SELECT pg_temp.demo_rule('public', 'approval_job_items', ARRAY['SELECT'],
  'public.is_demo_user((SELECT j.approver_id FROM public.approval_jobs j WHERE j.id = job_id))');
SELECT pg_temp.demo_rule('public', 'export_progress', ARRAY['SELECT','INSERT','UPDATE','DELETE'],
  'actor = auth.uid() OR public.is_demo_department(department)');

-- 5. Verifiers and packs: demo ones only.
SELECT pg_temp.demo_rule('public', 'verifiers', ARRAY['SELECT','INSERT','UPDATE','DELETE'], '''Demo'' = ANY (departments)');
SELECT pg_temp.demo_rule('public', 'verification_pack_assignees', ARRAY['SELECT','INSERT','UPDATE','DELETE'],
  'public.is_demo_department((SELECT vp.department FROM public.verification_packs vp WHERE vp.id = pack_id))');
SELECT pg_temp.demo_rule('public', 'verifier_reviews', ARRAY['SELECT'],
  'public.is_demo_department((SELECT vp.department FROM public.verification_packs vp WHERE vp.id = pack_id))');

-- A rejection may only be recorded against a document the person may see.
DROP POLICY IF EXISTS "Demo data stays separate (insert)" ON public.document_rejections;
CREATE POLICY "Demo data stays separate (insert)" ON public.document_rejections AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.demo_doc_ok(document_id));

-- 6. Files: signatures and stored documents of demo people only; no backups
--    or institution templates.
SELECT pg_temp.demo_rule('storage', 'objects', ARRAY['SELECT','INSERT','UPDATE','DELETE'],
  'bucket_id NOT IN (''signatures'', ''documents'', ''backups'', ''templates'')'
  ' OR (bucket_id IN (''signatures'', ''documents'')'
  '     AND (storage.foldername(name))[1] ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'''
  '     AND public.is_demo_user(((storage.foldername(name))[1])::uuid))'
  ' OR (bucket_id = ''templates'' AND false)');
-- Templates stay readable to everyone (they are the blank forms).
DROP POLICY IF EXISTS "Demo sandbox (select)" ON storage.objects;
CREATE POLICY "Demo sandbox (select)" ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    NOT (SELECT public.demo_caller())
    OR bucket_id NOT IN ('signatures', 'documents', 'backups')
    OR (bucket_id IN ('signatures', 'documents')
        AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND public.is_demo_user(((storage.foldername(name))[1])::uuid))
  );

-- 7. Account approval, sections and the pack timeline: same side only.
CREATE OR REPLACE FUNCTION public.review_account(_user_id uuid, _decision text, _note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  -- Demo administrators review only demo accounts; real staff only real ones.
  IF public.is_demo_user(auth.uid()) <> public.is_demo_department(target_dept) THEN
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
$function$;

CREATE OR REPLACE FUNCTION public.set_profile_section(_user_id uuid, _section text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  target_dept text;
BEGIN
  SELECT department INTO target_dept FROM public.profiles WHERE user_id = _user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found';
  END IF;
  IF public.is_demo_user(auth.uid()) <> public.is_demo_department(target_dept) THEN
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
$function$;

CREATE OR REPLACE FUNCTION public.document_pack_timeline(_document_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  doc record;
  events jsonb := '[]'::jsonb;
BEGIN
  IF NOT (public.has_role(auth.uid(),'IQA') OR public.has_role(auth.uid(),'SUPER_ADMIN')) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;
  SELECT id, department, session_year, session_term
    INTO doc FROM public.documents WHERE id = _document_id;
  IF NOT FOUND THEN RETURN events; END IF;
  IF NOT public.demo_scope_ok(doc.department) THEN RETURN events; END IF;

  SELECT COALESCE(jsonb_agg(e ORDER BY (e->>'ts')::timestamptz), '[]'::jsonb) INTO events FROM (
    SELECT jsonb_build_object('ts', vp.created_at, 'kind', 'pack_created',
      'meta', jsonb_build_object('pack_id', vp.id, 'token', vp.token)) AS e
    FROM public.verification_packs vp
    WHERE vp.department = doc.department AND vp.session_year = doc.session_year AND vp.session_term = doc.session_term
    UNION ALL
    SELECT jsonb_build_object('ts', vp.revoked_at, 'kind', 'pack_revoked',
      'meta', jsonb_build_object('pack_id', vp.id))
    FROM public.verification_packs vp
    WHERE vp.revoked_at IS NOT NULL AND vp.department = doc.department
      AND vp.session_year = doc.session_year AND vp.session_term = doc.session_term
    UNION ALL
    SELECT jsonb_build_object('ts', a.assigned_at, 'kind', 'verifier_assigned',
      'meta', jsonb_build_object('pack_id', a.pack_id, 'verifier_id', a.verifier_id,
        'verifier_name', v.full_name, 'verifier_email', v.email))
    FROM public.verification_pack_assignees a
    JOIN public.verification_packs vp ON vp.id = a.pack_id
    LEFT JOIN public.verifiers v ON v.id = a.verifier_id
    WHERE vp.department = doc.department AND vp.session_year = doc.session_year AND vp.session_term = doc.session_term
    UNION ALL
    SELECT jsonb_build_object('ts', a.first_opened_at, 'kind', 'pack_opened',
      'meta', jsonb_build_object('pack_id', a.pack_id, 'verifier_id', a.verifier_id, 'verifier_name', v.full_name))
    FROM public.verification_pack_assignees a
    JOIN public.verification_packs vp ON vp.id = a.pack_id
    LEFT JOIN public.verifiers v ON v.id = a.verifier_id
    WHERE a.first_opened_at IS NOT NULL AND vp.department = doc.department
      AND vp.session_year = doc.session_year AND vp.session_term = doc.session_term
    UNION ALL
    SELECT jsonb_build_object('ts', a.reminder_sent_at, 'kind', 'reminder_sent',
      'meta', jsonb_build_object('pack_id', a.pack_id, 'verifier_id', a.verifier_id,
        'verifier_name', v.full_name, 'verifier_email', v.email))
    FROM public.verification_pack_assignees a
    JOIN public.verification_packs vp ON vp.id = a.pack_id
    LEFT JOIN public.verifiers v ON v.id = a.verifier_id
    WHERE a.reminder_sent_at IS NOT NULL AND vp.department = doc.department
      AND vp.session_year = doc.session_year AND vp.session_term = doc.session_term
    UNION ALL
    SELECT jsonb_build_object('ts', al.created_at, 'kind',
      CASE WHEN al.action IN ('PACK_DOWNLOADED','VERIFICATION_PACK_DOWNLOADED') THEN 'pack_downloaded'
           WHEN al.action = 'PACK_OPENED' THEN 'pack_opened_log'
           ELSE lower(al.action) END,
      'meta', al.details)
    FROM public.audit_logs al
    WHERE al.action IN ('PACK_DOWNLOADED','VERIFICATION_PACK_DOWNLOADED','PACK_OPENED','VERIFIER_REMINDER_SENT')
      AND (al.details->>'pack_id') IN (
        SELECT id::text FROM public.verification_packs
        WHERE department = doc.department AND session_year = doc.session_year AND session_term = doc.session_term)
    UNION ALL
    SELECT jsonb_build_object('ts', r.reviewed_at, 'kind', 'review_submitted',
      'meta', jsonb_build_object('pack_id', r.pack_id, 'verifier_id', r.verifier_id,
        'decision', r.decision, 'notes', r.notes, 'verifier_name', v.full_name))
    FROM public.verifier_reviews r
    LEFT JOIN public.verifiers v ON v.id = r.verifier_id
    WHERE r.document_id = _document_id
  ) sub WHERE e->>'ts' IS NOT NULL;

  RETURN events;
END;
$function$;

COMMIT;
