-- Local only. Rolls back. Run with psql -v ON_ERROR_STOP=1 after order_production_stub.sql,
-- the output of fixtures/roast_qc_fixture.sh, and migrations 20261221120000 and 20261221150000.
-- Covers: fail writes off the roast's own inbound and reopens the order demand, the top-up batch
-- is allocated, replay and id conflicts, edits and deletes refused while failed, QC ledger rows
-- locked, revert books the same grams back, no inbound, reason required, fail after packaging,
-- workspace isolation, read-only and starter gates through the RPC, history after delete.
BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.act_as(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_uid::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
END $$;

CREATE OR REPLACE FUNCTION pg_temp.need(p_owner uuid, p_bean uuid) RETURNS integer LANGUAGE sql AS $$
  SELECT COALESCE((
    SELECT (r->>'roasted_grams_needed')::int
    FROM jsonb_array_elements(public.get_roasting_requirements(p_owner)->'beans') r
    WHERE (r->>'bean_id')::uuid = p_bean), 0);
$$;

CREATE OR REPLACE FUNCTION pg_temp.stock(p_bean uuid) RETURNS integer LANGUAGE sql AS $$
  SELECT COALESCE(SUM(delta_grams), 0)::int FROM public.roasted_stock_events WHERE bean_id = p_bean;
$$;

CREATE OR REPLACE FUNCTION pg_temp.refused(p_sql text, p_message text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM <> p_message THEN RAISE EXCEPTION 'expected %, got %', p_message, SQLERRM; END IF;
  RETURN true;
END $$;

CREATE TEMP TABLE ids (k text PRIMARY KEY, v uuid);
GRANT ALL ON ids TO authenticated;

DO $$
DECLARE
  o uuid := gen_random_uuid(); other uuid := gen_random_uuid();
  ro uuid := gen_random_uuid(); st uuid := gen_random_uuid();
  ken uuid; prof uuid; prod uuid; ord uuid; s_ro uuid; s_st uuid; b uuid;
BEGIN
  INSERT INTO public.profiles(id, plan) VALUES (o, 'enterprise'), (other, 'enterprise'), (ro, 'readonly'), (st, 'starter');
  INSERT INTO public.beans(user_id, name) VALUES (o, 'Kenya') RETURNING id INTO ken;
  INSERT INTO public.roast_profiles(user_id, name, batch_size_kg) VALUES (o, 'Light', 4) RETURNING id INTO prof;
  INSERT INTO public.products(user_id, name, bean_id, roast_profile_id, net_weight_grams, yield_pct)
    VALUES (o, 'Kenya 1kg', ken, prof, 1000, 0.85) RETURNING id INTO prod;
  INSERT INTO public.orders(user_id, status) VALUES (o, 'paid') RETURNING id INTO ord;
  INSERT INTO public.order_lines(order_id, user_id, product_id, quantity) VALUES (ord, o, prod, 3);
  -- Gated workspaces each hold one weighed roast (written as the service, before the gates apply).
  INSERT INTO public.beans(user_id, name) VALUES (ro, 'RO') RETURNING id INTO b;
  INSERT INTO public.roast_sessions(user_id, bean_id, weight_grams, output_weight_grams) VALUES (ro, b, 1000, 850) RETURNING id INTO s_ro;
  INSERT INTO public.roasted_stock_events(user_id, bean_id, delta_grams, event_type, reference_id) VALUES (ro, b, 850, 'roast_inbound', s_ro);
  INSERT INTO public.beans(user_id, name) VALUES (st, 'ST') RETURNING id INTO b;
  INSERT INTO public.roast_sessions(user_id, bean_id, weight_grams, output_weight_grams) VALUES (st, b, 1000, 850) RETURNING id INTO s_st;
  INSERT INTO public.roasted_stock_events(user_id, bean_id, delta_grams, event_type, reference_id) VALUES (st, b, 850, 'roast_inbound', s_st);
  INSERT INTO ids VALUES ('o', o), ('other', other), ('ro', ro), ('st', st), ('ken', ken), ('prof', prof),
    ('ord', ord), ('s_ro', s_ro), ('s_st', s_st);
END $$;

SET LOCAL ROLE authenticated;

-- ── 1. Fail writes off the roast's own inbound; the order demand reopens and a top-up is allocated ──
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  ken uuid := (SELECT v FROM ids WHERE k = 'ken');
  prof uuid := (SELECT v FROM ids WHERE k = 'prof');
  res jsonb; batch_id uuid; s1 uuid; e1 uuid := gen_random_uuid(); top_up uuid;
BEGIN
  PERFORM pg_temp.act_as(o);
  res := public.create_order_production_plan(o, '2099-03-01', jsonb_build_array(
    jsonb_build_object('bean_id', ken, 'roast_profile_id', prof, 'batch_count', 1, 'batch_size_kg', 4, 'yield_pct', 0.85)),
    gen_random_uuid());
  batch_id := (res->'batches'->0->>'id')::uuid;
  INSERT INTO public.roast_sessions(user_id, plan_batch_id, bean_id, weight_grams, roast_level)
    VALUES (o, batch_id, ken, 4000, 'Medium') RETURNING id INTO s1;
  PERFORM public.correct_session_output_weight(s1, 3400);
  ASSERT pg_temp.stock(ken) = 3400, 'weighed inbound booked by the real correction path';
  ASSERT pg_temp.need(o, ken) = 0, 'order covered';

  res := public.record_roast_qc(e1, s1, 'fail', '  scorched  ');
  ASSERT (res->>'ledger_grams')::int = -3400 AND NOT (res->>'replayed')::boolean, format('fail booked, got %s', res);
  ASSERT (SELECT reason FROM public.roast_qc_events WHERE id = e1) = 'scorched', 'reason trimmed';
  ASSERT (SELECT count(*) FROM public.roasted_stock_events WHERE reference_id = e1 AND event_type = 'write_off'
          AND delta_grams = -3400 AND bean_id = ken) = 1, 'write-off references the QC event';
  ASSERT EXISTS (SELECT 1 FROM public.roasted_stock_events WHERE reference_id = s1 AND event_type = 'roast_inbound'
          AND delta_grams = 3400), 'inbound kept';
  ASSERT pg_temp.stock(ken) = 0, 'failed output leaves sellable stock';
  ASSERT pg_temp.need(o, ken) = 3000, format('demand reopens, got %s', pg_temp.need(o, ken));

  res := public.create_order_production_plan(o, '2099-03-02', jsonb_build_array(
    jsonb_build_object('bean_id', ken, 'roast_profile_id', prof, 'batch_count', 1, 'batch_size_kg', 4, 'yield_pct', 0.85)),
    gen_random_uuid());
  top_up := (res->'batches'->0->>'id')::uuid;
  ASSERT (SELECT SUM(roasted_grams) FROM public.production_allocations WHERE plan_batch_id = top_up) = 3000,
    'rework batch allocated to the order';
  INSERT INTO ids VALUES ('s1', s1), ('e1', e1), ('batch', batch_id);
  RAISE NOTICE 'PASS 1 fail, reopen, rework';
END $$;

-- ── 2. Replay, conflict and a repeated fail ────────────────────────────────────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  s1 uuid := (SELECT v FROM ids WHERE k = 's1');
  e1 uuid := (SELECT v FROM ids WHERE k = 'e1');
  ken uuid := (SELECT v FROM ids WHERE k = 'ken');
  res jsonb;
BEGIN
  PERFORM pg_temp.act_as(o);
  res := public.record_roast_qc(e1, s1, 'fail', 'scorched');
  ASSERT (res->>'replayed')::boolean AND (res->>'ledger_grams')::int = -3400, format('replay, got %s', res);
  ASSERT (SELECT count(*) FROM public.roast_qc_events WHERE session_id = s1) = 1, 'replay writes nothing';
  ASSERT pg_temp.refused(format('SELECT public.record_roast_qc(%L, %L, ''pass'')', e1, s1), 'qc_event_conflict'), 'id reuse refused';
  res := public.record_roast_qc(gen_random_uuid(), s1, 'fail', 'second look');
  ASSERT (res->>'ledger_grams')::int = 0, 'a fail on a failed roast books nothing';
  ASSERT pg_temp.stock(ken) = 0, 'no double write-off';
  RAISE NOTICE 'PASS 2 replay';
END $$;

-- ── 3. While failed: no edit, no delete, no ledger tampering, no direct writes ─
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  s1 uuid := (SELECT v FROM ids WHERE k = 's1');
  e1 uuid := (SELECT v FROM ids WHERE k = 'e1');
BEGIN
  PERFORM pg_temp.act_as(o);
  ASSERT pg_temp.refused(format('SELECT public.correct_session_output_weight(%L, 3300)', s1), 'roast_qc_failed'), 'output locked';
  ASSERT pg_temp.refused(format('UPDATE public.roast_sessions SET weight_grams = 3900 WHERE id = %L', s1), 'roast_qc_failed'), 'charge locked';
  ASSERT pg_temp.refused(format('UPDATE public.roast_sessions SET roast_level = ''Dark'' WHERE id = %L', s1), 'roast_qc_failed'), 'level locked';
  ASSERT pg_temp.refused(format('SELECT public.delete_roast_session(%L)', s1), 'roast_qc_failed'), 'delete refused';
  ASSERT EXISTS (SELECT 1 FROM public.roasted_stock_events WHERE reference_id = s1 AND event_type = 'roast_inbound'), 'inbound survives the refused delete';
  ASSERT pg_temp.refused(format('DELETE FROM public.roasted_stock_events WHERE reference_id = %L', e1), 'roast_qc_failed'), 'write-off locked';
  ASSERT pg_temp.refused(format('UPDATE public.roasted_stock_events SET delta_grams = 1 WHERE reference_id = %L AND event_type = ''roast_inbound''', s1), 'roast_qc_failed'), 'inbound locked';
  -- Other fields stay editable.
  UPDATE public.roast_sessions SET status = 'completed' WHERE id = s1;
  ASSERT pg_temp.refused(format('INSERT INTO public.roast_qc_events(id, user_id, session_id, decision) VALUES (gen_random_uuid(), %L, %L, ''pass'')', o, s1),
    'permission denied for table roast_qc_events'), 'no direct insert';
  ASSERT pg_temp.refused(format('DELETE FROM public.roast_qc_events WHERE id = %L', e1), 'permission denied for table roast_qc_events'), 'no direct delete';
  RAISE NOTICE 'PASS 3 locked while failed';
END $$;

-- ── 4. Revert books the same grams back; then correct and fail again ──────────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  s1 uuid := (SELECT v FROM ids WHERE k = 's1');
  ken uuid := (SELECT v FROM ids WHERE k = 'ken');
  e uuid := gen_random_uuid();
  res jsonb;
BEGIN
  PERFORM pg_temp.act_as(o);
  res := public.record_roast_qc(e, s1, 'pass');
  ASSERT (res->>'ledger_grams')::int = 3400, format('revert, got %s', res);
  ASSERT (SELECT event_type FROM public.roasted_stock_events WHERE reference_id = e) = 'adjustment', 'adjustment row';
  ASSERT pg_temp.stock(ken) = 3400, 'stock back';
  ASSERT (public.record_roast_qc(gen_random_uuid(), s1, 'pass')->>'ledger_grams')::int = 0, 'pass on a passed roast books nothing';
  PERFORM public.correct_session_output_weight(s1, 3300);
  ASSERT pg_temp.stock(ken) = 3300, 'correction after revert';
  res := public.record_roast_qc(gen_random_uuid(), s1, 'fail', 'cupping defect');
  ASSERT (res->>'ledger_grams')::int = -3300, 'new fail uses the corrected inbound';
  ASSERT pg_temp.stock(ken) = 0, 'stock out again';
  ASSERT (SELECT count(*) FROM public.roast_qc_events WHERE session_id = s1) = 5, 'every decision kept';
  RAISE NOTICE 'PASS 4 revert';
END $$;

-- ── 5. Refusals: no inbound, reason, bad decision. A short balance never refuses ──
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  s1 uuid := (SELECT v FROM ids WHERE k = 's1');
  ken uuid := (SELECT v FROM ids WHERE k = 'ken');
  s2 uuid;
  res jsonb;
BEGIN
  PERFORM pg_temp.act_as(o);
  INSERT INTO public.roast_sessions(user_id, bean_id, weight_grams) VALUES (o, ken, 0) RETURNING id INTO s2;
  ASSERT pg_temp.refused(format('SELECT public.record_roast_qc(gen_random_uuid(), %L, ''fail'', ''x'')', s2), 'qc_no_inbound'), 'no inbound';
  ASSERT pg_temp.refused(format('SELECT public.record_roast_qc(gen_random_uuid(), %L, ''fail'', ''  '')', s2), 'qc_reason_required'), 'reason required';
  ASSERT pg_temp.refused(format('SELECT public.record_roast_qc(gen_random_uuid(), %L, ''hold'')', s2), 'invalid_qc_decision'), 'unknown decision';
  -- Revert, then 3 kg of it is packaged: the bulk no longer holds the roast's output.
  PERFORM public.record_roast_qc(gen_random_uuid(), s1, 'pass');
  INSERT INTO public.roasted_stock_events(user_id, bean_id, delta_grams, event_type, reference_id)
    VALUES (o, ken, -3000, 'packaging', gen_random_uuid());
  res := public.record_roast_qc(gen_random_uuid(), s1, 'fail', 'late');
  ASSERT (res->>'stock_after')::int = -3000, format('recorded below zero, got %s', res);
  ASSERT pg_temp.stock(ken) = -3000, 'the ledger shows the packaged coffee as short';
  PERFORM public.record_roast_qc(gen_random_uuid(), s1, 'pass');
  RAISE NOTICE 'PASS 5 refusals';
END $$;

-- ── 6. Workspace isolation ────────────────────────────────────────────────────
DO $$
DECLARE
  s1 uuid := (SELECT v FROM ids WHERE k = 's1');
BEGIN
  PERFORM pg_temp.act_as((SELECT v FROM ids WHERE k = 'other'));
  ASSERT pg_temp.refused(format('SELECT public.record_roast_qc(gen_random_uuid(), %L, ''fail'', ''x'')', s1), 'access_denied'), 'other workspace refused';
  ASSERT NOT EXISTS (SELECT 1 FROM public.roast_qc_events), 'history isolated by RLS';
  RAISE NOTICE 'PASS 6 isolation';
END $$;

-- ── 7. Read-only and starter workspaces are refused through the RPC ───────────
DO $$
BEGIN
  PERFORM pg_temp.act_as((SELECT v FROM ids WHERE k = 'ro'));
  ASSERT pg_temp.refused(format('SELECT public.record_roast_qc(gen_random_uuid(), %L, ''fail'', ''x'')',
    (SELECT v FROM ids WHERE k = 's_ro')), 'read_only'), 'read-only gate';
  PERFORM pg_temp.act_as((SELECT v FROM ids WHERE k = 'st'));
  ASSERT pg_temp.refused(format('SELECT public.record_roast_qc(gen_random_uuid(), %L, ''fail'', ''x'')',
    (SELECT v FROM ids WHERE k = 's_st')), 'starter_feature_not_included'), 'starter gate';
  ASSERT NOT EXISTS (SELECT 1 FROM public.roasted_stock_events WHERE event_type = 'write_off'), 'gated calls book nothing';
  RAISE NOTICE 'PASS 7 gates';
END $$;

-- ── 8. A passed roast can be deleted; its QC history stays ────────────────────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  s1 uuid := (SELECT v FROM ids WHERE k = 's1');
BEGIN
  PERFORM pg_temp.act_as(o);
  PERFORM public.delete_roast_session(s1);
  ASSERT NOT EXISTS (SELECT 1 FROM public.roast_sessions WHERE id = s1), 'deleted after revert';
  ASSERT (SELECT count(*) FROM public.roast_qc_events WHERE session_id = s1) = 8, 'history kept';
  RAISE NOTICE 'PASS 8 history after delete';
END $$;

ROLLBACK;
