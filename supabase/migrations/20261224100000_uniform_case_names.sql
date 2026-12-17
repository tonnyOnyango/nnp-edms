-- Uniform case, refinement: names typed partly in capitals.
--
-- "MANAGE ACCOUNTING records" kept its capitals under the first rule. Now:
-- small joining words are always lower case, text that is mostly capitals is
-- converted throughout, and only short capitalised words (2-4 letters, like
-- an abbreviation) are kept in otherwise mixed-case text. Known abbreviations
-- (ICT, TVET, ...) are unchanged. Existing names are tidied again.
BEGIN;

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

SET LOCAL session_replication_role = replica;
UPDATE public.unit_session_config SET unit_name = public.nnp_title_case(unit_name) WHERE unit_name IS DISTINCT FROM public.nnp_title_case(unit_name);
UPDATE public.teaching_assignments SET unit_name = public.nnp_title_case(unit_name) WHERE unit_name IS DISTINCT FROM public.nnp_title_case(unit_name);
UPDATE public.documents SET unit_name = public.nnp_title_case(unit_name) WHERE unit_name IS DISTINCT FROM public.nnp_title_case(unit_name);
UPDATE public.unit_details SET unit_name = public.nnp_title_case(unit_name) WHERE unit_name IS DISTINCT FROM public.nnp_title_case(unit_name);
UPDATE public.courses SET name = public.nnp_title_case(name) WHERE name IS DISTINCT FROM public.nnp_title_case(name);
UPDATE public.profiles SET full_name = public.nnp_title_case(full_name) WHERE full_name IS DISTINCT FROM public.nnp_title_case(full_name);
UPDATE public.verifiers SET full_name = public.nnp_title_case(full_name) WHERE full_name IS DISTINCT FROM public.nnp_title_case(full_name);
SET LOCAL session_replication_role = origin;

COMMIT;
