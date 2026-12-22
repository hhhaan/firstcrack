-- Local only. Rolls back. Run with psql -v ON_ERROR_STOP=1 after everything roast_qc_dispositions.sql
-- needs, the output of fixtures/packaging_fixture.sh and migration 20261221160000.
-- Covers: both ledger legs and the separate loss, replay, a second partial run, need unchanged by
-- packing and reopened by exactly the loss, dispatch deducting products only, bulk completion all or
-- nothing, declared roasts (wrong bean, failed QC), inspection, refusals, isolation, plan gates.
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

CREATE OR REPLACE FUNCTION pg_temp.units(p_product uuid) RETURNS integer LANGUAGE sql AS $$
  SELECT COALESCE(SUM(delta_units), 0)::int FROM public.product_stock_events WHERE product_id = p_product;
$$;

CREATE OR REPLACE FUNCTION pg_temp.run(p_product uuid, p_packed int, p_extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_array(jsonb_build_object('product_id', p_product, 'units_packed', p_packed) || p_extra);
$$;

CREATE OR REPLACE FUNCTION pg_temp.product(p_owner uuid, p_product uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT r FROM jsonb_array_elements(public.get_packaging_work_order(p_owner)->'products') r
  WHERE (r->>'product_id')::uuid = p_product;
$$;

CREATE TEMP TABLE ids (k text PRIMARY KEY, v uuid);
GRANT ALL ON ids TO authenticated;

DO $$
DECLARE
  o uuid := gen_random_uuid(); other uuid := gen_random_uuid(); ro uuid := gen_random_uuid();
  st uuid := gen_random_uuid(); biz uuid := gen_random_uuid();
  eth uuid; ken uuid; blend uuid; prof uuid; p200 uuid; p500 uuid; pblend uuid; mug uuid;
  ord uuid; ord2 uuid; s1 uuid; s2 uuid; sken uuid; g record; b uuid; p uuid;
BEGIN
  INSERT INTO public.profiles(id, plan) VALUES (o, 'enterprise'), (other, 'enterprise'), (ro, 'readonly'), (st, 'starter'), (biz, 'business');
  INSERT INTO public.beans(user_id, name) VALUES (o, 'Ethiopia') RETURNING id INTO eth;
  INSERT INTO public.beans(user_id, name) VALUES (o, 'Kenya') RETURNING id INTO ken;
  INSERT INTO public.blends(user_id, name) VALUES (o, 'House') RETURNING id INTO blend;
  INSERT INTO public.blend_components(blend_id, bean_id, ratio_pct) VALUES (blend, ken, 100);
  INSERT INTO public.roast_profiles(user_id, name, batch_size_kg) VALUES (o, 'Light', 4) RETURNING id INTO prof;
  INSERT INTO public.products(user_id, name, bean_id, roast_profile_id, net_weight_grams, grind, package_material)
    VALUES (o, 'Eth 200g', eth, prof, 200, 'whole_bean', 'Kraft') RETURNING id INTO p200;
  INSERT INTO public.products(user_id, name, bean_id, roast_profile_id, net_weight_grams) VALUES (o, 'Eth 500g', eth, prof, 500) RETURNING id INTO p500;
  INSERT INTO public.products(user_id, name, blend_id, net_weight_grams) VALUES (o, 'House 1kg', blend, 1000) RETURNING id INTO pblend;
  INSERT INTO public.products(user_id, name, net_weight_grams) VALUES (o, 'Mug', 300) RETURNING id INTO mug;
  INSERT INTO public.orders(user_id, status, platform_order_id) VALUES (o, 'paid', 'A-1') RETURNING id INTO ord;
  INSERT INTO public.orders(user_id, status, platform_order_id, ordered_at)
    VALUES (o, 'preparing', 'A-2', now() + interval '1 minute') RETURNING id INTO ord2;
  INSERT INTO public.order_lines(order_id, user_id, product_id, quantity) VALUES
    (ord, o, p200, 20), (ord2, o, p200, 6), (ord2, o, p200, 4), (ord2, o, p500, 4), (ord2, o, pblend, 2);
  INSERT INTO public.roast_sessions(user_id, bean_id, weight_grams, output_weight_grams) VALUES (o, eth, 5000, 4250) RETURNING id INTO s1;
  INSERT INTO public.roast_sessions(user_id, bean_id, weight_grams, output_weight_grams) VALUES (o, eth, 5000, 4000) RETURNING id INTO s2;
  INSERT INTO public.roast_sessions(user_id, bean_id, weight_grams, output_weight_grams) VALUES (o, ken, 5000, 1000) RETURNING id INTO sken;
  INSERT INTO public.roasted_stock_events(user_id, bean_id, delta_grams, event_type, reference_id) VALUES
    (o, eth, 4250, 'roast_inbound', s1), (o, eth, 4000, 'roast_inbound', s2), (o, ken, 1000, 'roast_inbound', sken);
  FOR g IN SELECT * FROM (VALUES ('ro', ro), ('st', st), ('biz', biz)) x(k, id) LOOP
    INSERT INTO public.beans(user_id, name) VALUES (g.id, 'G') RETURNING id INTO b;
    INSERT INTO public.products(user_id, name, bean_id, net_weight_grams) VALUES (g.id, 'G', b, 200) RETURNING id INTO p;
    INSERT INTO ids VALUES (g.k, g.id), ('p_' || g.k, p);
  END LOOP;
  INSERT INTO ids VALUES ('o', o), ('other', other), ('eth', eth), ('ken', ken), ('blend', blend), ('p200', p200), ('p500', p500),
    ('pblend', pblend), ('mug', mug), ('ord', ord), ('ord2', ord2), ('s1', s1), ('s2', s2), ('sken', sken);
END $$;

SET LOCAL ROLE authenticated;

-- ── 1. Read: demand agrees with the requirements, orders add up, blends use blend bulk ──
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  r jsonb;
BEGIN
  PERFORM pg_temp.act_as(o);
  r := pg_temp.product(o, (SELECT v FROM ids WHERE k = 'p200'));
  ASSERT (r->>'shortfall_units')::int = 30 AND (r->>'bulk_grams')::int = 8250, format('eth 200g, got %s', r);
  ASSERT r->>'grind' = 'whole_bean' AND r->>'package_material' = 'Kraft' AND r->>'source_name' = 'Ethiopia', 'spec carried';
  ASSERT r->'orders'->0->>'platform_order_id' = 'A-1' AND jsonb_array_length(r->'orders') = 2, 'one ref per order';
  ASSERT NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(public.get_packaging_work_order(o)->'products') p
    WHERE (p->>'ordered_units')::int <> (SELECT SUM((x->>'units')::int) FROM jsonb_array_elements(p->'orders') x)
  ), 'order refs sum to the demand of the requirements function';
  r := pg_temp.product(o, (SELECT v FROM ids WHERE k = 'pblend'));
  ASSERT (r->>'bulk_grams')::int = 0, 'component bean stock is not blend stock';
  ASSERT jsonb_array_length(public.get_packaging_work_order(o)->'sources') = 2, 'roasts of the ordered beans only';
  RAISE NOTICE 'PASS 1 read';
END $$;

-- ── 2. Completion: two legs, loss apart, replay, second partial run ───────────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  eth uuid := (SELECT v FROM ids WHERE k = 'eth');
  p200 uuid := (SELECT v FROM ids WHERE k = 'p200');
  s1 uuid := (SELECT v FROM ids WHERE k = 's1');
  req uuid := gen_random_uuid();
  body jsonb := pg_temp.run(p200, 10, jsonb_build_object('units_defect', 2, 'loss_grams', 50,
    'source_session_ids', jsonb_build_array(s1), 'checklist', jsonb_build_array('lot', 'weigh'), 'assignee_id', o));
  res jsonb; again jsonb; run uuid;
BEGIN
  PERFORM pg_temp.act_as(o);
  res := public.record_packaging_runs(o, req, body);
  run := (res->'run_ids'->>0)::uuid;
  ASSERT (SELECT delta_units FROM public.product_stock_events WHERE reference_id = run) = 10, 'goods made';
  ASSERT (SELECT delta_grams FROM public.roasted_stock_events WHERE reference_id = run AND event_type = 'packaging') = -2000, 'only the goods';
  ASSERT (SELECT delta_grams FROM public.roasted_stock_events WHERE reference_id = run AND event_type = 'write_off') = -450, 'defects + spill';
  again := public.record_packaging_runs(o, req, body);
  ASSERT (again->>'replayed')::boolean AND again->'run_ids' = res->'run_ids', 'replay returns the run';
  ASSERT pg_temp.units(p200) = 10 AND pg_temp.stock(eth) = 8250 - 2450, 'replay books nothing';
  PERFORM public.record_packaging_runs(o, gen_random_uuid(), body);
  ASSERT pg_temp.units(p200) = 20 AND pg_temp.stock(eth) = 8250 - 4900, 'an identical second run is recorded';
  ASSERT (pg_temp.product(o, p200)->>'shortfall_units')::int = 10, 'partial: 10 left';
  ASSERT (public.get_packaging_work_order(o)->'runs'->0->'sources'->0->>'session_id')::uuid = s1, 'declared roast on the run';
  INSERT INTO ids VALUES ('run', run);
  RAISE NOTICE 'PASS 2 completion';
END $$;

-- ── 3. Packing keeps the roasting need; a loss reopens exactly the loss ───────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  eth uuid := (SELECT v FROM ids WHERE k = 'eth');
  p200 uuid := (SELECT v FROM ids WHERE k = 'p200');
  before int;
BEGIN
  PERFORM pg_temp.act_as(o);
  -- Bulk 3350 g for 10 x 200 g + 4 x 500 g = 4000 g: 650 g short.
  before := pg_temp.need(o, eth);
  ASSERT before = 650, format('650 g short, got %s', before);
  PERFORM public.record_packaging_runs(o, gen_random_uuid(), pg_temp.run(p200, 5));
  ASSERT pg_temp.need(o, eth) = before, 'bulk became goods: same need';
  PERFORM public.record_packaging_runs(o, gen_random_uuid(), pg_temp.run(p200, 0, '{"loss_grams": 100}'));
  ASSERT pg_temp.need(o, eth) = before + 100, 'loss reopens the loss';
  RAISE NOTICE 'PASS 3 need';
END $$;

-- ── 4. Bulk completion is one transaction; stock may go below zero ────────────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  eth uuid := (SELECT v FROM ids WHERE k = 'eth');
  p200 uuid := (SELECT v FROM ids WHERE k = 'p200');
  p500 uuid := (SELECT v FROM ids WHERE k = 'p500');
  mug uuid := (SELECT v FROM ids WHERE k = 'mug');
  s0 int; n int;
BEGIN
  PERFORM pg_temp.act_as(o);
  s0 := pg_temp.stock(eth);
  n := (SELECT count(*) FROM public.packaging_runs);
  ASSERT pg_temp.refused(format('SELECT public.record_packaging_runs(%L, gen_random_uuid(), %L)', o,
    pg_temp.run(p200, 5) || pg_temp.run(gen_random_uuid(), 1)), 'packaging_product_not_found'), 'unknown product';
  ASSERT pg_temp.refused(format('SELECT public.record_packaging_runs(%L, gen_random_uuid(), %L)', o,
    pg_temp.run(p200, 5) || pg_temp.run(p200, 5)), 'invalid_packaging_run'), 'same product twice';
  ASSERT pg_temp.stock(eth) = s0 AND (SELECT count(*) FROM public.packaging_runs) = n, 'nothing half booked';
  PERFORM public.record_packaging_runs(o, gen_random_uuid(), pg_temp.run(p200, 5) || pg_temp.run(p500, 4) || pg_temp.run(mug, 3));
  ASSERT pg_temp.units(p200) = 30 AND pg_temp.units(p500) = 4 AND pg_temp.units(mug) = 3, 'three products';
  ASSERT pg_temp.stock(eth) = s0 - 3000 AND pg_temp.stock(eth) < 0, 'short bulk goes negative, never refused';
  RAISE NOTICE 'PASS 4 bulk';
END $$;

-- ── 5. Dispatch deducts products only ─────────────────────────────────────────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  p200 uuid := (SELECT v FROM ids WHERE k = 'p200');
  n int; s int;
BEGIN
  PERFORM pg_temp.act_as(o);
  n := (SELECT count(*) FROM public.roasted_stock_events);
  s := pg_temp.stock((SELECT v FROM ids WHERE k = 'eth'));
  PERFORM public.fulfill_order((SELECT v FROM ids WHERE k = 'ord'));
  ASSERT pg_temp.units(p200) = 10, 'products deducted';
  ASSERT (SELECT count(*) FROM public.roasted_stock_events) = n
    AND pg_temp.stock((SELECT v FROM ids WHERE k = 'eth')) = s, 'no roasted deduction at dispatch';
  RAISE NOTICE 'PASS 5 dispatch';
END $$;

-- ── 6. Declared roasts ────────────────────────────────────────────────────────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  p200 uuid := (SELECT v FROM ids WHERE k = 'p200');
  s1 uuid := (SELECT v FROM ids WHERE k = 's1');
  s2 uuid := (SELECT v FROM ids WHERE k = 's2');
  sken uuid := (SELECT v FROM ids WHERE k = 'sken');
  r jsonb;
BEGIN
  PERFORM pg_temp.act_as(o);
  ASSERT pg_temp.refused(format('SELECT public.record_packaging_runs(%L, gen_random_uuid(), %L)', o,
    pg_temp.run(p200, 1, jsonb_build_object('source_session_ids', jsonb_build_array(sken)))), 'packaging_source_mismatch'), 'another bean';
  PERFORM public.record_roast_qc(gen_random_uuid(), s2, 'fail', 'baked');
  ASSERT pg_temp.refused(format('SELECT public.record_packaging_runs(%L, gen_random_uuid(), %L)', o,
    pg_temp.run(p200, 1, jsonb_build_object('source_session_ids', jsonb_build_array(s1, s2)))), 'packaging_source_failed_qc'), 'failed roast';
  ASSERT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.get_packaging_work_order(o)->'sources') x
    WHERE (x->>'session_id')::uuid = s2), 'failed roast is not offered';
  -- A roast failed after packing is flagged on the runs that declared it.
  PERFORM public.record_roast_qc(gen_random_uuid(), s1, 'fail', 'late');
  SELECT x INTO r FROM jsonb_array_elements(public.get_packaging_work_order(o)->'runs') x
    WHERE (x->>'id')::uuid = (SELECT v FROM ids WHERE k = 'run');
  ASSERT (r->'sources'->0->>'failed_qc')::boolean, 'recall flag';
  ASSERT r ? 'product_name' AND NOT r ? 'user_id' AND NOT r ? 'created_by', 'no internal ids';
  RAISE NOTICE 'PASS 6 sources';
END $$;

-- ── 7. Inspection ─────────────────────────────────────────────────────────────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  p200 uuid := (SELECT v FROM ids WHERE k = 'p200');
  run uuid := (SELECT v FROM ids WHERE k = 'run');
  u int;
BEGIN
  PERFORM pg_temp.act_as(o);
  u := pg_temp.units(p200);
  ASSERT pg_temp.refused(format('SELECT public.inspect_packaging_run(%L, 11, ''x'')', run), 'invalid_packaging_inspection'), 'more than packed';
  ASSERT pg_temp.refused(format('SELECT public.inspect_packaging_run(%L, 3)', run), 'invalid_packaging_inspection'), 'a failure needs a reason';
  PERFORM public.inspect_packaging_run(run, 3, 'open seal');
  ASSERT (public.inspect_packaging_run(run, 3, 'open seal')->>'replayed')::boolean, 'replay';
  ASSERT pg_temp.units(p200) = u - 3, 'failed units leave stock once';
  ASSERT pg_temp.refused(format('SELECT public.inspect_packaging_run(%L, 0)', run), 'packaging_already_inspected'), 'one decision';
  RAISE NOTICE 'PASS 7 inspection';
END $$;

-- ── 8. Bad input, no client writes, isolation, plan gates ─────────────────────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'o');
  other uuid := (SELECT v FROM ids WHERE k = 'other');
  p200 uuid := (SELECT v FROM ids WHERE k = 'p200');
  mug uuid := (SELECT v FROM ids WHERE k = 'mug');
  run uuid := (SELECT v FROM ids WHERE k = 'run');
  bad jsonb; g record;
BEGIN
  PERFORM pg_temp.act_as(o);
  FOREACH bad IN ARRAY ARRAY[
    '[]'::jsonb, '{}'::jsonb, pg_temp.run(p200, 0), pg_temp.run(p200, -1), pg_temp.run(p200, 99999999),
    pg_temp.run(p200, 1, '{"units_defect": "x"}'), pg_temp.run(p200, 1, '{"checklist": ["nope"]}'),
    pg_temp.run(p200, 1, '{"source_session_ids": "x"}'), pg_temp.run(mug, 1, '{"loss_grams": 5}')] LOOP
    ASSERT pg_temp.refused(format('SELECT public.record_packaging_runs(%L, gen_random_uuid(), %L)', o, bad), 'invalid_packaging_run'), bad::text;
  END LOOP;
  ASSERT pg_temp.refused(format('SELECT public.record_packaging_runs(%L, gen_random_uuid(), %L)', o,
    pg_temp.run(p200, 1, jsonb_build_object('assignee_id', other))), 'work_assignee_not_member'), 'assignee outside the workspace';
  ASSERT pg_temp.refused('DELETE FROM public.packaging_runs', 'permission denied for table packaging_runs'), 'no client delete';
  ASSERT pg_temp.refused('UPDATE public.packaging_runs SET units_packed = 1', 'permission denied for table packaging_runs'), 'no client update';

  PERFORM pg_temp.act_as(other);
  ASSERT (SELECT count(*) FROM public.packaging_runs) = 0, 'runs hidden';
  ASSERT pg_temp.refused(format('SELECT public.get_packaging_work_order(%L)', o), 'access_denied'), 'read';
  ASSERT pg_temp.refused(format('SELECT public.record_packaging_runs(%L, gen_random_uuid(), %L)', o, pg_temp.run(p200, 1)), 'access_denied'), 'write';
  ASSERT pg_temp.refused(format('SELECT public.record_packaging_runs(%L, gen_random_uuid(), %L)', other, pg_temp.run(p200, 1)), 'packaging_product_not_found'), 'foreign product';
  ASSERT pg_temp.refused(format('SELECT public.inspect_packaging_run(%L, 0)', run), 'packaging_run_not_found'), 'inspect';

  FOR g IN SELECT i.v AS owner, p.v AS product FROM ids i JOIN ids p ON p.k = 'p_' || i.k LOOP
    PERFORM pg_temp.act_as(g.owner);
    ASSERT pg_temp.refused(format('SELECT public.record_packaging_runs(%L, gen_random_uuid(), %L)', g.owner, pg_temp.run(g.product, 1)),
      'feature_not_available'), 'plan gate';
  END LOOP;
  RAISE NOTICE 'PASS 8 refusals';
END $$;

-- An expired workspace on an order plan: the row triggers still refuse through the definer RPC.
RESET ROLE;
CREATE OR REPLACE FUNCTION public.profile_write_error(p_user uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT 'read_only'::text $$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE o uuid := (SELECT v FROM ids WHERE k = 'o');
BEGIN
  PERFORM pg_temp.act_as(o);
  ASSERT pg_temp.refused(format('SELECT public.record_packaging_runs(%L, gen_random_uuid(), %L)', o,
    pg_temp.run((SELECT v FROM ids WHERE k = 'p200'), 1)), 'read_only'), 'expired workspace';
  RAISE NOTICE 'PASS 9 read-only';
END $$;

ROLLBACK;
