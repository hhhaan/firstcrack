-- private.mcp_write runs as firstcrack_mcp_writer. Its trial-event plan gate (20261104150333)
-- calls profile_write_error, whose EXECUTE 20261202000000 revoked from PUBLIC. Postgres checks
-- EXECUTE when the IF expression is set up, so every MCP write failed for every plan.
GRANT EXECUTE ON FUNCTION public.profile_write_error(uuid) TO firstcrack_mcp_writer;

-- 20261205120000 (#1194) redefined upsert_roasted_inbound with auth.uid() again. The writer
-- reaches it through save_roast_op (INVOKER) for roast output and has no auth-schema USAGE.
-- Same in-place rewrite as 20261101051354: keep the live body, owner, ACL and config.
DO $$ DECLARE definition text; actual integer; BEGIN
  SELECT pg_get_functiondef(oid) INTO definition FROM pg_proc
    WHERE oid = 'public.upsert_roasted_inbound(uuid,uuid,integer,boolean)'::regprocedure
      AND NOT prosecdef AND proowner = 'postgres'::regrole;
  actual := (length(definition) - length(replace(definition, 'auth.uid()', ''))) / length('auth.uid()');
  IF definition IS NULL OR actual <> 1 THEN
    RAISE EXCEPTION 'upsert_roasted_inbound: expected one auth.uid(), found %', coalesce(actual, 0);
  END IF;
  EXECUTE replace(definition, 'auth.uid()', 'public.request_user_id()');
END $$;
