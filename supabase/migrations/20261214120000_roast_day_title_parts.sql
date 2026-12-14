-- Daily mark parts: the saved title can carry the day's number, the profile's number of the day,
-- or both (`D17`, `D-3`, `D17-3`). Clients send `batch_title_day_parts`; older clients send only the
-- boolean `batch_title_daily`, which keeps meaning both. Mirrors `dayBatchMark` in the client.
-- save_roast_op is edited in place like 20261207120000. Each anchor must match once.
DO $migration$
DECLARE
  v_def text;
  v_edit text[];
BEGIN
  v_def := pg_get_functiondef('public.save_roast_op(jsonb,boolean,integer,integer,boolean)'::regprocedure);
  FOREACH v_edit SLICE 1 IN ARRAY ARRAY[
    [E'  v_suffix text;\nBEGIN\n',
     E'  v_suffix text;\n  v_day_parts text := COALESCE(\n    NULLIF(p_session->>''batch_title_day_parts'', ''''),\n    CASE WHEN COALESCE((p_session->>''batch_title_daily'')::boolean, false) THEN ''both'' ELSE ''none'' END\n  );\nBEGIN\n'],
    [E'  IF v_prefix IS NULL THEN\n    v_prefix := ''PR'';\n  END IF;\n',
     E'  IF v_day_parts NOT IN (''day'', ''profile'', ''both'', ''none'') THEN\n    RAISE EXCEPTION ''invalid batch title day parts'' USING ERRCODE = ''22023'';\n  END IF;\n  IF v_prefix IS NULL THEN\n    v_prefix := ''PR'';\n  END IF;\n'],
    [E'    CASE WHEN COALESCE((p_session->>''batch_title_daily'')::boolean, false)\n      THEN ''D'' || v_session.day_batch_number || COALESCE(''-'' || v_session.day_profile_batch_number, '''') END);',
     E'    NULLIF(''D''\n      || CASE WHEN v_day_parts IN (''day'', ''both'') THEN COALESCE(v_session.day_batch_number::text, '''') ELSE '''' END\n      || CASE WHEN v_day_parts IN (''profile'', ''both'') THEN COALESCE(''-'' || v_session.day_profile_batch_number, '''') ELSE '''' END,\n      ''D''));']
  ] LOOP
    IF (length(v_def) - length(replace(v_def, v_edit[1], ''))) <> length(v_edit[1]) THEN
      RAISE EXCEPTION 'save_roast_op anchor not found exactly once: %', v_edit[1];
    END IF;
    v_def := replace(v_def, v_edit[1], v_edit[2]);
  END LOOP;
  EXECUTE v_def;
END $migration$;
