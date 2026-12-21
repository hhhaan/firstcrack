-- private.roast_charge_usage starts the 14-day trial at profiles.created_at. Clients could
-- rewrite it (UPDATE) or delete and re-insert their profile to get a fresh trial with zero
-- batches. Freeze created_at for client roles in the billing guard and stop client deletes.

-- Same in-place rewrite as 20261214120000: the live body carries the search_path that
-- 20261202000000 set with ALTER FUNCTION, so keep it and add one line per branch.
DO $$ DECLARE definition text; anchor text; BEGIN
  SELECT pg_get_functiondef(oid) INTO definition FROM pg_proc
    WHERE oid = 'public.protect_profiles_billing_columns()'::regprocedure;
  FOREACH anchor IN ARRAY ARRAY['new.plan := ''trial'';', 'new.plan := old.plan;'] LOOP
    IF definition IS NULL
      OR (length(definition) - length(replace(definition, anchor, ''))) / length(anchor) <> 1 THEN
      RAISE EXCEPTION 'protect_profiles_billing_columns: expected one "%"', anchor;
    END IF;
  END LOOP;
  IF position('created_at' IN definition) > 0 THEN
    RAISE EXCEPTION 'protect_profiles_billing_columns: created_at already handled';
  END IF;
  definition := replace(definition, 'new.plan := ''trial'';',
    'new.plan := ''trial'';' || E'\n    new.created_at := now();');
  definition := replace(definition, 'new.plan := old.plan;',
    'new.plan := old.plan;' || E'\n  new.created_at := old.created_at;');
  EXECUTE definition;
END $$;

-- No client flow deletes a profile; service role (BYPASSRLS) still can.
DROP POLICY IF EXISTS "Users can delete own profile" ON public.profiles;
