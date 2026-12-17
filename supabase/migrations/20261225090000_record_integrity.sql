-- No more "not set" records: every document, unit, course and approved person
-- is tied to a real department (and, for unit work, a unit, class, course and
-- module/term), whatever route creates it (screens, imports, server
-- functions), for real and demo accounts alike.
--
-- 1. Department names are trimmed and must be one of the departments on the
--    list (or Demo). Fixes the one profile saved as "Mechanical and
--    Automotive Engineering " with a trailing space.
-- 2. New unit documents must carry the unit code, class, course (when the
--    department has courses) and module or term. Session documents (Workload
--    Allocation, Personal Timetable) carry no unit. Checked when a document
--    is created; approvals never change these fields.
-- 3. Units a trainer registers need the same: code, class, course, module or
--    term (a Cycle course needs its term).
-- 4. An account can only be approved once it has a name and a department.
--    The five approved people without a department are asked to choose it
--    the next time they sign in (the app's "Complete your profile" prompt).
--
-- 5. Names: a single "A" is an initial (Demo Trainer A, John A Kamau), not the
--    word "a", so it stays a capital. The one name affected is corrected.
--
-- Existing records already meet these rules (checked before writing this);
-- nothing else changes. Runs as one transaction.
BEGIN;

CREATE OR REPLACE FUNCTION public.nnp_clean_department(_v text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN _v IS NULL THEN NULL ELSE NULLIF(btrim(regexp_replace(_v, '\s+', ' ', 'g')), '') END;
$$;

-- True for a department on the list (active or switched off) or Demo.
CREATE OR REPLACE FUNCTION public.nnp_known_department(_v text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_demo_department(_v) OR EXISTS (SELECT 1 FROM public.departments WHERE name = _v);
$$;
GRANT EXECUTE ON FUNCTION public.nnp_clean_department(text), public.nnp_known_department(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.nnp_department_has_courses(_v text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.courses WHERE department = _v);
$$;

-- 1. Department on every record ------------------------------------------------
-- TG_ARGV[0] = 'required' when the record must have a department.
CREATE OR REPLACE FUNCTION public.nnp_check_department()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.department := public.nnp_clean_department(NEW.department);
  IF NEW.department IS NULL THEN
    IF TG_NARGS > 0 AND TG_ARGV[0] = 'required' THEN
      RAISE EXCEPTION 'Choose the department';
    END IF;
    RETURN NEW;
  END IF;
  IF (TG_OP = 'INSERT' OR NEW.department IS DISTINCT FROM OLD.department)
     AND NOT public.nnp_known_department(NEW.department) THEN
    RAISE EXCEPTION '"%" is not a department on the list. Choose one from the list.', NEW.department;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ab_check_department ON public.profiles;
CREATE TRIGGER ab_check_department BEFORE INSERT OR UPDATE OF department ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.nnp_check_department();
DROP TRIGGER IF EXISTS ab_check_department ON public.unit_session_config;
CREATE TRIGGER ab_check_department BEFORE INSERT OR UPDATE OF department ON public.unit_session_config
  FOR EACH ROW EXECUTE FUNCTION public.nnp_check_department('required');
DROP TRIGGER IF EXISTS ab_check_department ON public.courses;
CREATE TRIGGER ab_check_department BEFORE INSERT OR UPDATE OF department ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.nnp_check_department('required');
DROP TRIGGER IF EXISTS ab_check_department ON public.teaching_assignments;
CREATE TRIGGER ab_check_department BEFORE INSERT OR UPDATE OF department ON public.teaching_assignments
  FOR EACH ROW EXECUTE FUNCTION public.nnp_check_department('required');
DROP TRIGGER IF EXISTS ab_check_department ON public.documents;
CREATE TRIGGER ab_check_department BEFORE INSERT ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.nnp_check_department('required');

-- 2. New documents ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.nnp_check_new_document()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.document_type::text IN ('Workload Allocation', 'Personal Timetable') THEN
    RETURN NEW;
  END IF;
  IF coalesce(btrim(NEW.unit_code), '') = '' THEN
    RAISE EXCEPTION 'Choose the unit this % belongs to', NEW.document_type;
  END IF;
  IF coalesce(btrim(NEW.class_code), '') = '' THEN
    RAISE EXCEPTION 'The unit % has no class. Add the class in My teaching first.', NEW.unit_code;
  END IF;
  IF NEW.course_id IS NULL AND public.nnp_department_has_courses(NEW.department) THEN
    RAISE EXCEPTION 'The unit % has no course. Choose its course in My teaching first.', NEW.unit_code;
  END IF;
  IF NEW.module_number IS NULL AND NEW.term_number IS NULL THEN
    RAISE EXCEPTION 'The unit % has no module or term. Set it in My teaching first.', NEW.unit_code;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ac_check_new_document ON public.documents;
CREATE TRIGGER ac_check_new_document BEFORE INSERT ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.nnp_check_new_document();

-- 3. Units -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.nnp_check_unit()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF coalesce(btrim(NEW.unit_code), '') = '' THEN
    RAISE EXCEPTION 'Enter the unit code';
  END IF;
  IF coalesce(btrim(NEW.class_code), '') = '' THEN
    RAISE EXCEPTION 'Enter the class code for %', NEW.unit_code;
  END IF;
  IF NEW.course_id IS NULL AND public.nnp_department_has_courses(NEW.department) THEN
    RAISE EXCEPTION 'Choose the course for %', NEW.unit_code;
  END IF;
  IF coalesce(NEW.course_type, 'MODULAR') = 'MODULAR' AND NEW.module_number IS NULL THEN
    RAISE EXCEPTION 'Choose the module for %', NEW.unit_code;
  END IF;
  IF NEW.course_type = 'CYCLE' AND NEW.term_number IS NULL THEN
    RAISE EXCEPTION 'Choose the term of study for %', NEW.unit_code;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ac_check_unit ON public.unit_session_config;
CREATE TRIGGER ac_check_unit BEFORE INSERT OR UPDATE ON public.unit_session_config
  FOR EACH ROW EXECUTE FUNCTION public.nnp_check_unit();

-- 4. Approving an account ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.nnp_check_approval()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.account_status = 'APPROVED' AND OLD.account_status IS DISTINCT FROM 'APPROVED' THEN
    IF coalesce(btrim(NEW.full_name), '') = '' THEN
      RAISE EXCEPTION 'This account has no name. Add the person''s name before approving it.';
    END IF;
    IF NEW.department IS NULL THEN
      RAISE EXCEPTION 'Set this person''s department before approving the account.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ad_check_approval ON public.profiles;
CREATE TRIGGER ad_check_approval BEFORE UPDATE OF account_status ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.nnp_check_approval();

-- 5. Names rule: "a" is no longer a small word.
CREATE OR REPLACE FUNCTION public.nnp_title_case(_v text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  small text[] := ARRAY['an','and','as','at','but','by','for','from','in','into','nor','of','on','or','the','to','via','with'];
  acronyms text[] := ARRAY['ICT','ICTA','IT','TVET','CDACC','KNQF','CBET','CBT','HOD','IQA','IQAO','DP','PLC','CNC','HIV','AIDS','ECDE',
                           'KCSE','KCPE','KNEC','KASNEB','NITA','CPA','CPS','ATD','ACCA','ICDL','CCNA','GIS','SQL','HTML','CSS','PHP','API',
                           'II','III','IV','VI','VII','VIII','IX','XI','XII'];
  s text := btrim(regexp_replace(coalesce(_v, ''), '\s+', ' ', 'g'));
  mixed boolean;
  caps_words integer := 0;
  letter_words integer := 0;
  shouting boolean;
  words text[];
  w text;
  core text;
  lead text;
  trail text;
  part text;
  parts text[];
  out_words text[] := '{}';
  i integer;
  j integer;
BEGIN
  IF _v IS NULL THEN RETURN NULL; END IF;
  IF s = '' THEN RETURN ''; END IF;
  -- Known abbreviations are always capitals. Another short capitalised word
  -- (2-4 letters) is kept only in mixed-case text that is not mostly
  -- capitals (someone typed it on purpose); everything else is converted.
  mixed := s <> upper(s) AND s <> lower(s);
  words := string_to_array(s, ' ');
  -- Mostly capitals ("MANAGE ACCOUNTING records") is treated as all capitals.
  FOR i IN 1 .. array_length(words, 1) LOOP
    IF words[i] ~ '[[:alpha:]]' THEN
      letter_words := letter_words + 1;
      IF words[i] = upper(words[i]) AND length(regexp_replace(words[i], '[^[:alpha:]]', '', 'g')) >= 2 THEN
        caps_words := caps_words + 1;
      END IF;
    END IF;
  END LOOP;
  shouting := caps_words * 2 > letter_words;
  FOR i IN 1 .. array_length(words, 1) LOOP
    w := words[i];
    lead := substring(w FROM '^[^[:alnum:]]*');
    trail := substring(w FROM '[^[:alnum:]]*$');
    core := substring(w FROM length(lead) + 1 FOR greatest(length(w) - length(lead) - length(trail), 0));
    IF core = '' THEN
      out_words := out_words || w;
      CONTINUE;
    END IF;
    IF upper(core) = ANY (acronyms) OR core ~ '[0-9]' THEN
      core := upper(core);
    ELSIF i > 1 AND lead = '' AND lower(core) = ANY (small) THEN
      core := lower(core);
    ELSIF mixed AND NOT shouting AND core = upper(core) AND core ~ '[[:alpha:]]' AND length(core) BETWEEN 2 AND 4 THEN
      NULL; -- a short word typed in capitals on purpose (an abbreviation)
    ELSE
      -- Each part of a hyphenated word is capitalised; after an apostrophe only
      -- for a one-letter prefix (O'Brien, but Orang'i).
      parts := string_to_array(lower(core), '-');
      FOR j IN 1 .. array_length(parts, 1) LOOP
        part := parts[j];
        part := upper(left(part, 1)) || substr(part, 2);
        IF part ~ '^[[:alpha:]]''[[:alpha:]]' THEN
          part := left(part, 2) || upper(substr(part, 3, 1)) || substr(part, 4);
        END IF;
        parts[j] := part;
      END LOOP;
      core := array_to_string(parts, '-');
    END IF;
    out_words := out_words || (lead || core || trail);
  END LOOP;
  RETURN array_to_string(out_words, ' ');
END;
$$;


-- Tidy: department names with stray spaces (the one profile found), and
-- names affected by the old "a" rule.
SET LOCAL session_replication_role = replica;
UPDATE public.profiles SET full_name = public.nnp_title_case(full_name) WHERE full_name IS DISTINCT FROM public.nnp_title_case(full_name);
UPDATE public.verifiers SET full_name = public.nnp_title_case(full_name) WHERE full_name IS DISTINCT FROM public.nnp_title_case(full_name);
UPDATE public.unit_session_config SET unit_name = public.nnp_title_case(unit_name) WHERE unit_name IS DISTINCT FROM public.nnp_title_case(unit_name);
UPDATE public.documents SET unit_name = public.nnp_title_case(unit_name) WHERE unit_name IS DISTINCT FROM public.nnp_title_case(unit_name);
UPDATE public.courses SET name = public.nnp_title_case(name) WHERE name IS DISTINCT FROM public.nnp_title_case(name);
UPDATE public.profiles SET department = public.nnp_clean_department(department)
 WHERE department IS DISTINCT FROM public.nnp_clean_department(department);
SET LOCAL session_replication_role = origin;

COMMIT;
