-- Custom words before the per-profile number (`#46`) and the daily mark (`D17-3`), next to the existing
-- total prefix. Clients send `batch_title_profile_prefix` and `batch_title_day_prefix`; older clients send
-- neither and keep `#` and `D`. Cleanup mirrors normalizeProfileBatchPrefix/normalizeDayBatchPrefix.
-- save_roast_op is edited in place like 20261214120000. Each anchor must match once.
DO $migration$
DECLARE
  v_def text;
  v_edit text[];
BEGIN
  v_def := pg_get_functiondef('public.save_roast_op(jsonb,boolean,integer,integer,boolean)'::regprocedure);
  FOREACH v_edit SLICE 1 IN ARRAY ARRAY[
    [E'  v_suffix text;\n',
     E'  v_suffix text;\n  v_profile_prefix text := COALESCE(NULLIF(\n    left(trim(regexp_replace(regexp_replace(COALESCE(p_session->>''batch_title_profile_prefix'', ''''), ''·'', '''', ''g''), ''[[:space:]]+'', '' '', ''g'')), 12),\n    ''''\n  ), ''#'');\n  v_day_prefix text := COALESCE(NULLIF(\n    left(trim(regexp_replace(regexp_replace(COALESCE(p_session->>''batch_title_day_prefix'', ''''), ''·'', '''', ''g''), ''[[:space:]]+'', '' '', ''g'')), 12),\n    ''''\n  ), ''D'');\n'],
    [E'THEN ''#'' || v_session.profile_batch_number END',
     E'THEN v_profile_prefix || v_session.profile_batch_number END'],
    [E'    NULLIF(''D''\n      || CASE',
     E'    NULLIF(v_day_prefix\n      || CASE'],
    [E' ELSE '''' END,\n      ''D''));',
     E' ELSE '''' END,\n      v_day_prefix));']
  ] LOOP
    IF (length(v_def) - length(replace(v_def, v_edit[1], ''))) <> length(v_edit[1]) THEN
      RAISE EXCEPTION 'save_roast_op anchor not found exactly once: %', v_edit[1];
    END IF;
    v_def := replace(v_def, v_edit[1], v_edit[2]);
  END LOOP;
  EXECUTE v_def;
END $migration$;
