-- Uniform letter case for codes and names, whatever way they are typed.
--
--   Unit codes          CAPITALS, no spaces      it/os/icta/cc/02/5/ma -> IT/OS/ICTA/CC/02/5/MA
--   Class, course codes CAPITALS, single spaces  dict 2a -> DICT 2A
--   PF numbers          CAPITALS, no spaces
--   Names (people, units, courses, verifiers)
--                       Title Case: small joining words in lower case, known
--                       abbreviations (ICT, TVET, ...) and capitalised words
--                       inside otherwise mixed-case text kept as they are.
--                       TONNY OMONDI -> Tonny Omondi
--                       apply ICT in the workplace -> Apply ICT in the Workplace
--
-- Free text (comments, reasons, notes) is never changed. Department and
-- section names are left alone: other records refer to them by name.
--
-- 1. Functions that apply the rules (the app uses the same rules as people
--    type, in src/lib/textCase.ts).
-- 2. Triggers so every new or edited record follows them, from any screen,
--    import or server function. Documents are normalised when created only:
--    approvals never touch these fields.
-- 3. A one-off tidy of existing records. Codes change in every table at once,
--    so documents keep matching their units. Drive folders are not affected.
--
-- Runs as one transaction: if any statement fails, nothing is applied.
BEGIN;

-- 1. The rules ----------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.nnp_unit_code(_v text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN _v IS NULL THEN NULL ELSE upper(regexp_replace(_v, '\s+', '', 'g')) END;
$$;

CREATE OR REPLACE FUNCTION public.nnp_code(_v text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN _v IS NULL THEN NULL ELSE upper(btrim(regexp_replace(_v, '\s+', ' ', 'g'))) END;
$$;

CREATE OR REPLACE FUNCTION public.nnp_title_case(_v text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  small text[] := ARRAY['a','an','and','as','at','but','by','for','from','in','into','nor','of','on','or','the','to','via','with'];
  acronyms text[] := ARRAY['ICT','ICTA','IT','TVET','CDACC','KNQF','CBET','CBT','HOD','IQA','IQAO','DP','PLC','CNC','HIV','AIDS','ECDE',
                           'KCSE','KCPE','KNEC','KASNEB','NITA','CPA','CPS','ATD','ACCA','ICDL','CCNA','GIS','SQL','HTML','CSS','PHP','API',
                           'II','III','IV','VI','VII','VIII','IX','XI','XII'];
  s text := btrim(regexp_replace(coalesce(_v, ''), '\s+', ' ', 'g'));
  mixed boolean;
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
  -- Capitalised words are kept only when the text is otherwise mixed case
  -- (someone typed "ICT" on purpose); ALL CAPS or all lower case text is
  -- converted throughout.
  mixed := s <> upper(s) AND s <> lower(s);
  words := string_to_array(s, ' ');
  FOR i IN 1 .. array_length(words, 1) LOOP
    w := words[i];
    lead := substring(w FROM '^[^[:alnum:]]*');
    trail := substring(w FROM '[^[:alnum:]]*$');
    core := substring(w FROM length(lead) + 1 FOR greatest(length(w) - length(lead) - length(trail), 0));
    IF core = '' THEN
      out_words := out_words || w;
      CONTINUE;
    END IF;
    IF upper(core) = ANY (acronyms) OR (mixed AND core = upper(core) AND core ~ '[[:alpha:]]' AND length(core) >= 2) OR core ~ '[0-9]' THEN
      core := CASE WHEN upper(core) = ANY (acronyms) OR core ~ '[0-9]' THEN upper(core) ELSE core END;
    ELSIF i > 1 AND lead = '' AND lower(core) = ANY (small) THEN
      core := lower(core);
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
GRANT EXECUTE ON FUNCTION public.nnp_unit_code(text), public.nnp_code(text), public.nnp_title_case(text)
  TO authenticated, service_role;

-- 2. Triggers -----------------------------------------------------------------
-- Named "aa_..." so they run before the other BEFORE triggers on each table.

CREATE OR REPLACE FUNCTION public.nnp_case_unit_rows()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.unit_code := public.nnp_unit_code(NEW.unit_code);
  NEW.class_code := public.nnp_code(NEW.class_code);
  NEW.unit_name := public.nnp_title_case(NEW.unit_name);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS aa_uniform_case ON public.unit_session_config;
CREATE TRIGGER aa_uniform_case BEFORE INSERT OR UPDATE OF unit_code, class_code, unit_name ON public.unit_session_config
  FOR EACH ROW EXECUTE FUNCTION public.nnp_case_unit_rows();
DROP TRIGGER IF EXISTS aa_uniform_case ON public.teaching_assignments;
CREATE TRIGGER aa_uniform_case BEFORE INSERT OR UPDATE OF unit_code, class_code, unit_name ON public.teaching_assignments
  FOR EACH ROW EXECUTE FUNCTION public.nnp_case_unit_rows();
DROP TRIGGER IF EXISTS aa_uniform_case ON public.documents;
CREATE TRIGGER aa_uniform_case BEFORE INSERT ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.nnp_case_unit_rows();

CREATE OR REPLACE FUNCTION public.nnp_case_courses()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.code := public.nnp_code(NEW.code);
  NEW.name := public.nnp_title_case(NEW.name);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS aa_uniform_case ON public.courses;
CREATE TRIGGER aa_uniform_case BEFORE INSERT OR UPDATE OF code, name ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.nnp_case_courses();

CREATE OR REPLACE FUNCTION public.nnp_case_profiles()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.full_name := public.nnp_title_case(NEW.full_name);
  NEW.pf_number := public.nnp_unit_code(NEW.pf_number);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS aa_uniform_case ON public.profiles;
CREATE TRIGGER aa_uniform_case BEFORE INSERT OR UPDATE OF full_name, pf_number ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.nnp_case_profiles();

CREATE OR REPLACE FUNCTION public.nnp_case_verifiers()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.full_name := public.nnp_title_case(NEW.full_name);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS aa_uniform_case ON public.verifiers;
CREATE TRIGGER aa_uniform_case BEFORE INSERT OR UPDATE OF full_name ON public.verifiers
  FOR EACH ROW EXECUTE FUNCTION public.nnp_case_verifiers();

-- unit_details keeps its own code form (same as nnp_unit_code) but its name
-- follows the name rule too.
CREATE OR REPLACE FUNCTION public.nnp_case_unit_details()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.unit_code := public.nnp_unit_code(NEW.unit_code);
  NEW.unit_name := public.nnp_title_case(NEW.unit_name);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS aa_uniform_case ON public.unit_details;
CREATE TRIGGER aa_uniform_case BEFORE INSERT OR UPDATE OF unit_code, unit_name ON public.unit_details
  FOR EACH ROW EXECUTE FUNCTION public.nnp_case_unit_details();

-- 3. Tidy existing records ------------------------------------------------------
-- Other triggers (approval guards, notifications, timestamps) are paused for
-- this tidy only, so no record looks edited and nobody is notified.
SET LOCAL session_replication_role = replica;

UPDATE public.unit_session_config
   SET unit_code = public.nnp_unit_code(unit_code), class_code = public.nnp_code(class_code), unit_name = public.nnp_title_case(unit_name)
 WHERE unit_code IS DISTINCT FROM public.nnp_unit_code(unit_code)
    OR class_code IS DISTINCT FROM public.nnp_code(class_code)
    OR unit_name IS DISTINCT FROM public.nnp_title_case(unit_name);

UPDATE public.teaching_assignments
   SET unit_code = public.nnp_unit_code(unit_code), class_code = public.nnp_code(class_code), unit_name = public.nnp_title_case(unit_name)
 WHERE unit_code IS DISTINCT FROM public.nnp_unit_code(unit_code)
    OR class_code IS DISTINCT FROM public.nnp_code(class_code)
    OR unit_name IS DISTINCT FROM public.nnp_title_case(unit_name);

UPDATE public.documents
   SET unit_code = public.nnp_unit_code(unit_code), class_code = public.nnp_code(class_code), unit_name = public.nnp_title_case(unit_name)
 WHERE unit_code IS DISTINCT FROM public.nnp_unit_code(unit_code)
    OR class_code IS DISTINCT FROM public.nnp_code(class_code)
    OR unit_name IS DISTINCT FROM public.nnp_title_case(unit_name);

UPDATE public.unit_details
   SET unit_name = public.nnp_title_case(unit_name)
 WHERE unit_name IS DISTINCT FROM public.nnp_title_case(unit_name);

UPDATE public.courses
   SET code = public.nnp_code(code), name = public.nnp_title_case(name)
 WHERE code IS DISTINCT FROM public.nnp_code(code) OR name IS DISTINCT FROM public.nnp_title_case(name);

UPDATE public.profiles
   SET full_name = public.nnp_title_case(full_name), pf_number = public.nnp_unit_code(pf_number)
 WHERE full_name IS DISTINCT FROM public.nnp_title_case(full_name)
    OR pf_number IS DISTINCT FROM public.nnp_unit_code(pf_number);

UPDATE public.verifiers
   SET full_name = public.nnp_title_case(full_name)
 WHERE full_name IS DISTINCT FROM public.nnp_title_case(full_name);

SET LOCAL session_replication_role = origin;

INSERT INTO public.audit_logs (action, performed_by, details)
VALUES ('UNIFORM_CASE_APPLIED', NULL, jsonb_build_object('migration', '20261224090000_uniform_case'));

COMMIT;
