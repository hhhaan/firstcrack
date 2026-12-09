-- Daily batch numbers: the n-th roast of the day, and the n-th of that day on the same profile.
-- The day is the roaster's local date of the roast, sent by the client. No date, no numbers.
-- skip-grant-check: private counters are writable only through the insert trigger.
ALTER TABLE public.roast_sessions
  ADD COLUMN roast_day date,
  ADD COLUMN day_batch_number integer,
  ADD COLUMN day_profile_batch_number integer;

CREATE TABLE private.roast_day_counters (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  roast_day date NOT NULL,
  profile_id uuid REFERENCES public.roast_profiles(id) ON DELETE CASCADE,
  last_number integer NOT NULL,
  UNIQUE NULLS NOT DISTINCT (user_id, roast_day, profile_id)
);
ALTER TABLE private.roast_day_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.roast_day_counters FROM PUBLIC, anon, authenticated;
GRANT ALL ON private.roast_day_counters TO service_role;

-- Fires after assign_roast_batch_numbers (name order), which checks access and ownership
-- and holds the per-id lock for this transaction.
CREATE FUNCTION private.assign_roast_day_numbers()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  NEW.day_batch_number := NULL;
  NEW.day_profile_batch_number := NULL;
  IF NEW.status IS DISTINCT FROM 'completed' OR NEW.roast_day IS NULL THEN RETURN NEW; END IF;
  -- A retry of a saved id is discarded by ON CONFLICT and must not consume a number.
  IF EXISTS (SELECT 1 FROM public.roast_sessions WHERE id = NEW.id) THEN RETURN NEW; END IF;

  INSERT INTO private.roast_day_counters AS c (user_id, roast_day, profile_id, last_number)
    VALUES (NEW.user_id, NEW.roast_day, NULL, 1)
    ON CONFLICT (user_id, roast_day, profile_id) DO UPDATE SET last_number = c.last_number + 1
    RETURNING last_number INTO NEW.day_batch_number;
  IF NEW.profile_id IS NOT NULL THEN
    INSERT INTO private.roast_day_counters AS c (user_id, roast_day, profile_id, last_number)
      VALUES (NEW.user_id, NEW.roast_day, NEW.profile_id, 1)
      ON CONFLICT (user_id, roast_day, profile_id) DO UPDATE SET last_number = c.last_number + 1
      RETURNING last_number INTO NEW.day_profile_batch_number;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.assign_roast_day_numbers() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER assign_roast_day_numbers BEFORE INSERT ON public.roast_sessions
  FOR EACH ROW EXECUTE FUNCTION private.assign_roast_day_numbers();

CREATE FUNCTION private.guard_saved_roast_day()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF OLD.status = 'completed' AND (
    NEW.roast_day IS DISTINCT FROM OLD.roast_day
    OR NEW.day_batch_number IS DISTINCT FROM OLD.day_batch_number
    OR NEW.day_profile_batch_number IS DISTINCT FROM OLD.day_profile_batch_number
  ) THEN
    RAISE EXCEPTION 'saved roast day numbers are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_saved_roast_day() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_saved_roast_day BEFORE UPDATE ON public.roast_sessions
  FOR EACH ROW EXECUTE FUNCTION private.guard_saved_roast_day();

-- Preview only; saving is what increments.
CREATE FUNCTION public.get_roast_day_counters(p_user_id uuid, p_day date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_user_id IS NULL OR auth.uid() IS NULL OR NOT public.has_workspace_access(p_user_id) THEN
    RAISE EXCEPTION 'workspace access denied' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT jsonb_build_object('total', 0) || COALESCE(
      jsonb_object_agg(COALESCE(c.profile_id::text, 'total'), c.last_number), '{}'::jsonb
    ) FROM private.roast_day_counters c WHERE c.user_id = p_user_id AND c.roast_day = p_day
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_roast_day_counters(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_roast_day_counters(uuid, date) TO authenticated;

-- save_roast_op was rewritten in place by earlier migrations (auth.uid() -> request_user_id()),
-- so edit the live body instead of redefining it from an older file. Each anchor must match once.
DO $migration$
DECLARE
  v_def text;
  v_edit text[];
BEGIN
  v_def := pg_get_functiondef('public.save_roast_op(jsonb,boolean,integer,integer,boolean)'::regprocedure);
  FOREACH v_edit SLICE 1 IN ARRAY ARRAY[
    [E'    created_by\n  ) VALUES (',
     E'    created_by, roast_day\n  ) VALUES ('],
    [E'    public.request_user_id()\n  )\n  ON CONFLICT (id) DO NOTHING',
     E'    public.request_user_id(),\n    NULLIF(p_session->>''roast_day'', '''')::date\n  )\n  ON CONFLICT (id) DO NOTHING'],
    [E'v_prefix || v_session.total_batch_number END);',
     E'v_prefix || v_session.total_batch_number END,\n    CASE WHEN COALESCE((p_session->>''batch_title_daily'')::boolean, false)\n      THEN ''D'' || v_session.day_batch_number || COALESCE(''-'' || v_session.day_profile_batch_number, '''') END);']
  ] LOOP
    IF (length(v_def) - length(replace(v_def, v_edit[1], ''))) <> length(v_edit[1]) THEN
      RAISE EXCEPTION 'save_roast_op anchor not found exactly once: %', v_edit[1];
    END IF;
    v_def := replace(v_def, v_edit[1], v_edit[2]);
  END LOOP;
  EXECUTE v_def;
END $migration$;
