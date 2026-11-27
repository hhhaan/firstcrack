-- Isolated local database only. Fixtures, Vault config and queued notifications roll back.
BEGIN;
ALTER TABLE auth.users DISABLE TRIGGER on_auth_user_created_slack;
DELETE FROM vault.secrets WHERE name IN ('notify_roast_secret','notify_roast_url');
SELECT vault.create_secret('local-cropster-test','notify_roast_secret');
SELECT vault.create_secret('https://cropster-test.example.invalid/notify','notify_roast_url');
DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  blocked_id uuid := gen_random_uuid();
  result jsonb;
  duplicate jsonb;
  saved public.roast_sessions;
  sid uuid;
  stock_before bigint;
  -- Real PR-2801 temperatures plus fractional converted weight: integer summary columns must round, events retain precision.
  payload jsonb := '{"roasted_at":"2025-02-27T23:20:05Z","weight_grams":453.59237,"output_weight_grams":386.972,"batch_name":"La Victoria","bean_label":"Green lots","duration_seconds":579,"charge_temp_celsius":181,"drop_temp_celsius":200.5,"bbp_seconds":267,"events":[{"id":"fc","type":"FC Start","time_sec":501,"temp_c":192.8}]}'::jsonb;
  summary jsonb;
  source jsonb := '{"sheet":"Roasts","row":2,"sourceId":"PR-2801","summary":{"Profile":"La Victoria","Green lots":"Original green lot","Quality":86.5}}'::jsonb;
BEGIN
  ASSERT NOT has_function_privilege('anon','public.import_cropster_roast(uuid,text,jsonb,text,text,text,text,text,jsonb)','EXECUTE');
  ASSERT NOT has_table_privilege('authenticated','private.roast_import_sources','INSERT');
  INSERT INTO auth.users(id,email) VALUES(owner_id,'cropster-owner@example.invalid'),
    (other_id,'cropster-other@example.invalid'),(blocked_id,'cropster-blocked@example.invalid');
  UPDATE public.profiles SET plan='team' WHERE id IN(owner_id,other_id);
  UPDATE public.profiles SET plan='read_only' WHERE id=blocked_id;
  SELECT (SELECT count(*) FROM public.bean_stock_events)+(SELECT count(*) FROM public.roasted_stock_events) INTO stock_before;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',owner_id,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  summary := payload || '{"duration_seconds":570,"events":[]}'::jsonb;
  result := public.import_cropster_roast(owner_id,'PR-2801',summary,'summary.xls',p_source_summary=>source);
  sid := (result->>'session_id')::uuid;
  ASSERT (result->>'imported')::boolean;
  SELECT * INTO saved FROM public.roast_sessions WHERE id=sid;
  ASSERT saved.import_external_id='PR-2801' AND saved.import_source='cropster';
  ASSERT saved.created_at= '2025-02-27T23:20:05Z'::timestamptz AND saved.roasted_at=saved.created_at;
  ASSERT saved.weight_grams=454 AND saved.output_weight_grams=387 AND saved.drop_temp_celsius=201;
  ASSERT saved.total_batch_number=1, 'normal workspace batch numbering is preserved';
  duplicate := public.import_cropster_roast(owner_id,'PR-2801',summary,'summary.xls',p_source_summary=>source);
  ASSERT duplicate->>'session_id'=sid::text AND NOT (duplicate->>'imported')::boolean;
  -- Preserve operator edits while enriching untouched curve summary fields.
  UPDATE public.roast_sessions SET events='[{"id":"operator-note","type":"Note","time_sec":12,"note":"kept"}]',
    batch_name='Operator title' WHERE id=sid;
  result := public.import_cropster_roast(owner_id,'PR-2801',payload,'curve.xls',p_tsv_sha256=>repeat('a',64),p_bbp_sha256=>repeat('b',64));
  result := public.import_cropster_roast(owner_id,'PR-2801',payload,'curve.xls',
    p_tsv_path=>'profiles/'||owner_id||'/'||sid||'.tsv',p_tsv_sha256=>repeat('a',64),p_bbp_sha256=>repeat('b',64),p_source_summary=>'{"summary":{"Profile":"Curve source"}}');
  ASSERT (result->>'enriched')::boolean AND result->>'bbp_tsv_path' IS NULL;
  -- BBP retry finalizes independently; roast has already been committed.
  result := public.import_cropster_roast(owner_id,'PR-2801',payload,'curve.xls',
    p_bbp_tsv_path=>'profiles/'||owner_id||'/'||sid||'.bbp.tsv',p_tsv_sha256=>repeat('a',64),p_bbp_sha256=>repeat('b',64));
  SELECT * INTO saved FROM public.roast_sessions WHERE id=sid;
  ASSERT saved.batch_name='Operator title' AND saved.events->0->>'id'='operator-note';
  ASSERT saved.duration_seconds=579 AND saved.tsv_path IS NOT NULL AND saved.bbp_tsv_path IS NOT NULL;
  duplicate := public.import_cropster_roast(owner_id,'PR-2801',payload,'curve.xls',p_tsv_sha256=>repeat('a',64),p_bbp_sha256=>repeat('b',64));
  ASSERT NOT (duplicate->>'imported')::boolean AND NOT (duplicate->>'enriched')::boolean;
  BEGIN
    PERFORM public.import_cropster_roast(owner_id,'PR-2801',payload,'different.xls',p_tsv_sha256=>repeat('c',64));
    RAISE EXCEPTION 'conflicting curve accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    PERFORM public.import_cropster_roast(owner_id,'PR-2801',payload||'{"roasted_at":"2024-01-01T00:00:00Z"}','another-shop.xls');
    RAISE EXCEPTION 'conflicting source date accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    PERFORM public.import_cropster_roast(other_id,'PR-2801',payload,'other.xls');
    RAISE EXCEPTION 'another workspace accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.roast_sessions(user_id,weight_grams,status,import_source,import_external_id)
      VALUES(owner_id,0,'completed','cropster','PR-0001');
    RAISE EXCEPTION 'forged import marker accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.roast_sessions SET import_source=NULL,import_external_id=NULL WHERE id=sid;
    RAISE EXCEPTION 'mutable import identity';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    PERFORM public.import_cropster_roast(owner_id,'PR-0002',payload||'{"weight_grams":-0.1}','invalid.xls');
    RAISE EXCEPTION 'negative fractional weight accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  RESET ROLE;
  ASSERT (SELECT count(*) FROM private.roast_charge_batches WHERE user_id=owner_id)=1, 'one normal compatibility Charge; retries do not charge again';
  ASSERT (SELECT last_number FROM private.roast_batch_counters WHERE user_id=owner_id AND profile_id IS NULL)=1;
  ASSERT (SELECT source_summary FROM private.roast_import_sources WHERE session_id=sid)=source, 'original summary metadata survives enrichment';
  ASSERT stock_before=(SELECT count(*) FROM public.bean_stock_events)+(SELECT count(*) FROM public.roasted_stock_events), 'imports never write stock';
  ASSERT (SELECT count(*) FROM net.http_request_queue WHERE url='https://cropster-test.example.invalid/notify')=1, 'existing completed-roast Slack policy is preserved once';
  PERFORM set_config('request.jwt.claim.sub',other_id::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',other_id,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  result := public.import_cropster_roast(other_id,'PR-2801',payload,'other.xls');
  ASSERT result->>'session_id'<>sid::text, 'source identity is workspace scoped';
  RESET ROLE;
  -- A committed save may finish path-only upload after its plan becomes read-only.
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{}',true);
  UPDATE public.profiles SET plan='read_only' WHERE id=other_id;
  PERFORM set_config('request.jwt.claim.sub',other_id::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',other_id,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  duplicate := public.import_cropster_roast(other_id,'PR-2801',payload,'other.xls',p_tsv_sha256=>repeat('d',64));
  result := public.import_cropster_roast(other_id,'PR-2801',payload,'other.xls',
    p_tsv_path=>'profiles/'||other_id||'/'||(result->>'session_id')||'.tsv',p_tsv_sha256=>repeat('d',64));
  ASSERT (result->>'enriched')::boolean;
  BEGIN
    PERFORM public.import_cropster_roast(other_id,'PR-0003',payload,'blocked.xls');
    RAISE EXCEPTION 'read-only new import accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  RESET ROLE;
END;
$$;
ROLLBACK;
