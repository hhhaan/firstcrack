-- Local only. Rolls back. Run with psql -v ON_ERROR_STOP=1 after the migration
-- 20261221120000_order_production_plans.sql (on a reset stack, or on
-- supabase/tests/fixtures/order_production_stub.sql when the baseline is unavailable).
-- Covers: stock-only fulfilment, roasted bulk coverage, extra roasting, green shortage, blends,
-- duplicate plan prevention, N orders → 1 batch, 1 order → N batches, cancellation before and
-- after roasting, low actual output and its top-up batch, request replay, unmapped lines, plan gate, workspace isolation.
BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.act_as(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_uid::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
END $$;

CREATE OR REPLACE FUNCTION pg_temp.bean_row(p_req jsonb, p_bean uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT r FROM jsonb_array_elements(p_req->'beans') r WHERE (r->>'bean_id')::uuid = p_bean;
$$;

CREATE TEMP TABLE ids (k text PRIMARY KEY, v uuid);
GRANT ALL ON ids TO authenticated;

DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  eth uuid; bra uuid; col uuid; house uuid; prof uuid;
  p_eth uuid; p_house uuid;
BEGIN
  INSERT INTO public.profiles(id, plan) VALUES (owner_id, 'enterprise'), (other_id, 'pro');
  INSERT INTO public.beans(user_id, name) VALUES (owner_id, 'Ethiopia') RETURNING id INTO eth;
  INSERT INTO public.beans(user_id, name) VALUES (owner_id, 'Brazil') RETURNING id INTO bra;
  INSERT INTO public.beans(user_id, name) VALUES (owner_id, 'Colombia') RETURNING id INTO col;
  INSERT INTO public.blends(user_id, name) VALUES (owner_id, 'House') RETURNING id INTO house;
  INSERT INTO public.blend_components(blend_id, bean_id, ratio_pct) VALUES (house, bra, 60), (house, col, 40);
  INSERT INTO public.roast_profiles(user_id, name, batch_size_kg) VALUES (owner_id, 'Light', 5) RETURNING id INTO prof;
  INSERT INTO public.products(user_id, name, bean_id, roast_profile_id, net_weight_grams, yield_pct)
    VALUES (owner_id, 'Ethiopia 200g', eth, prof, 200, 0.85) RETURNING id INTO p_eth;
  INSERT INTO public.products(user_id, name, blend_id, roast_profile_id, net_weight_grams, yield_pct)
    VALUES (owner_id, 'House 1kg', house, prof, 1000, 0.8) RETURNING id INTO p_house;
  INSERT INTO ids VALUES ('owner', owner_id), ('other', other_id), ('eth', eth), ('bra', bra), ('col', col),
    ('house', house), ('prof', prof), ('p_eth', p_eth), ('p_house', p_house);
END $$;

SET LOCAL ROLE authenticated;

-- ── Spec example: 100 × 200 g, 4 kg finished (20 bags), 3 kg roasted bulk → 13 kg, 15.294 kg green ─
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'owner');
  eth uuid := (SELECT v FROM ids WHERE k = 'eth');
  p_eth uuid := (SELECT v FROM ids WHERE k = 'p_eth');
  ord uuid;
  req jsonb;
  r jsonb;
BEGIN
  PERFORM pg_temp.act_as(o);

  -- Stock alone covers an order: nothing to roast.
  INSERT INTO public.product_stock_events(user_id, product_id, delta_units, event_type) VALUES (o, p_eth, 20, 'roast_inbound');
  INSERT INTO public.orders(user_id, status, ordered_at) VALUES (o, 'paid', now() - interval '3 hours') RETURNING id INTO ord;
  INSERT INTO public.order_lines(order_id, user_id, product_id, quantity) VALUES (ord, o, p_eth, 20);
  INSERT INTO ids VALUES ('ord_stock', ord);
  req := public.get_roasting_requirements(o);
  ASSERT pg_temp.bean_row(req, eth) IS NULL, 'finished stock covers the first order';
  ASSERT (req->'products'->0->>'shortfall_units')::int = 0, 'no product shortfall';

  -- Roasted bulk covers the next 15 bags.
  INSERT INTO public.roasted_stock_events(user_id, bean_id, delta_grams, event_type) VALUES (o, eth, 3000, 'roast_inbound');
  INSERT INTO public.orders(user_id, status, ordered_at) VALUES (o, 'paid', now() - interval '2 hours') RETURNING id INTO ord;
  INSERT INTO public.order_lines(order_id, user_id, product_id, quantity) VALUES (ord, o, p_eth, 15);
  req := public.get_roasting_requirements(o);
  ASSERT pg_temp.bean_row(req, eth) IS NULL, 'roasted bulk covers 15 bags';

  -- Two more orders make 100 bags: 13 kg roasted, 15.294 kg green.
  INSERT INTO public.orders(user_id, status, ordered_at) VALUES (o, 'paid', now() - interval '1 hour') RETURNING id INTO ord;
  INSERT INTO public.order_lines(order_id, user_id, product_id, quantity) VALUES (ord, o, p_eth, 40);
  INSERT INTO ids VALUES ('ord_a', ord);
  INSERT INTO public.orders(user_id, status, ordered_at) VALUES (o, 'preparing', now()) RETURNING id INTO ord;
  INSERT INTO public.order_lines(order_id, user_id, product_id, quantity) VALUES (ord, o, p_eth, 25);
  INSERT INTO ids VALUES ('ord_b', ord);
  req := public.get_roasting_requirements(o);
  r := pg_temp.bean_row(req, eth);
  ASSERT (r->>'roasted_grams_needed')::int = 13000, format('13 kg roasted, got %s', r);
  ASSERT (r->>'green_grams_needed')::int = 15294, format('15.294 kg green, got %s', r);
  ASSERT (r->>'planned_roasted_grams')::int = 0, 'nothing planned yet';
  -- Green shortage is visible: no green stock at all.
  ASSERT (r->>'green_available')::int = 0, 'green shortage reported';

  -- Unmapped lines are counted and excluded.
  INSERT INTO public.orders(user_id, status) VALUES (o, 'paid') RETURNING id INTO ord;
  INSERT INTO public.order_lines(order_id, user_id, product_id, quantity, title) VALUES (ord, o, NULL, 3, 'Unknown');
  req := public.get_roasting_requirements(o);
  ASSERT (req->'unmapped'->>'lines')::int = 1 AND (req->'unmapped'->>'orders')::int = 1, 'unmapped counted';
  ASSERT (pg_temp.bean_row(req, eth)->>'roasted_grams_needed')::int = 13000, 'unmapped excluded';
END $$;

-- ── Plan: guards, N orders → 1 batch row with N slots, allocations, duplicate prevention ──────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'owner');
  eth uuid := (SELECT v FROM ids WHERE k = 'eth');
  prof uuid := (SELECT v FROM ids WHERE k = 'prof');
  req_id uuid := gen_random_uuid();
  res jsonb;
  again jsonb;
  raised boolean;
  batch_id uuid;
  r jsonb;
BEGIN
  PERFORM pg_temp.act_as(o);

  -- Four batches of 3.9 kg cover 15.294 kg green; a fifth is not needed.
  raised := false;
  BEGIN
    PERFORM public.create_order_production_plan(o, '2099-01-05', jsonb_build_array(jsonb_build_object(
      'bean_id', eth, 'roast_profile_id', prof, 'batch_count', 5, 'batch_size_kg', 3.9, 'yield_pct', 0.85)), gen_random_uuid());
  EXCEPTION WHEN OTHERS THEN raised := SQLERRM = 'production_plan_exceeds_need';
  END;
  ASSERT raised, 'superfluous batch refused';

  res := public.create_order_production_plan(o, '2099-01-05', jsonb_build_array(jsonb_build_object(
    'bean_id', eth, 'roast_profile_id', prof, 'batch_count', 4, 'batch_size_kg', 3.9, 'yield_pct', 0.85,
    'green_lot', 'ETH-24-01')), req_id);
  batch_id := (res->'batches'->0->>'id')::uuid;
  INSERT INTO ids VALUES ('batch1', batch_id);
  ASSERT (SELECT batch_count FROM public.roast_plan_batches WHERE id = batch_id) = 4, 'four slots';
  ASSERT (SELECT source FROM public.roast_plan_batches WHERE id = batch_id) = 'orders', 'order source';
  ASSERT (SELECT green_lot FROM public.roast_plan_batches WHERE id = batch_id) = 'ETH-24-01', 'lot kept';

  -- 13 260 g planned output goes to the two orders stock does not cover (8 kg + 5 kg).
  ASSERT (SELECT count(DISTINCT order_line_id) FROM public.production_allocations WHERE plan_batch_id = batch_id) = 2,
    'two orders share one batch';
  ASSERT (SELECT SUM(a.roasted_grams) FROM public.production_allocations a JOIN public.order_lines l ON l.id = a.order_line_id
          WHERE l.order_id = (SELECT v FROM ids WHERE k = 'ord_a')) = 8000, 'order A allocated 8 kg';
  ASSERT (SELECT SUM(a.roasted_grams) FROM public.production_allocations a JOIN public.order_lines l ON l.id = a.order_line_id
          WHERE l.order_id = (SELECT v FROM ids WHERE k = 'ord_b')) = 5000, 'order B allocated 5 kg';
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_allocations a JOIN public.order_lines l ON l.id = a.order_line_id
          WHERE l.order_id = (SELECT v FROM ids WHERE k = 'ord_stock')), 'stock-covered order not allocated';

  r := pg_temp.bean_row(public.get_roasting_requirements(o), eth);
  ASSERT (r->>'roasted_grams_needed')::int = 0 AND (r->>'planned_roasted_grams')::int = 13260,
    format('planned output covers demand, got %s', r);

  -- Same request again: stored result, no new rows.
  again := public.create_order_production_plan(o, '2099-01-05', '[{"bean_id":"00000000-0000-0000-0000-000000000000"}]', req_id);
  ASSERT (again->>'replayed')::boolean AND again->'batches' = res->'batches', 'replay returns stored result';
  ASSERT (SELECT count(*) FROM public.roast_plan_batches WHERE source = 'orders') = 1, 'replay wrote nothing';

  -- A new request for the same demand is refused.
  raised := false;
  BEGIN
    PERFORM public.create_order_production_plan(o, '2099-01-06', jsonb_build_array(jsonb_build_object(
      'bean_id', eth, 'roast_profile_id', prof, 'batch_count', 1, 'batch_size_kg', 1, 'yield_pct', 0.85)), gen_random_uuid());
  EXCEPTION WHEN unique_violation THEN raised := SQLERRM = 'production_already_planned';
  END;
  ASSERT raised, 'duplicate plan refused';
END $$;

-- ── Roasting progress, low actual output and cancellations ───────────────────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'owner');
  eth uuid := (SELECT v FROM ids WHERE k = 'eth');
  batch_id uuid := (SELECT v FROM ids WHERE k = 'batch1');
  r jsonb;
  s1 uuid := gen_random_uuid();
BEGIN
  PERFORM pg_temp.act_as(o);

  -- One slot roasted but weighed low: 2.9 kg instead of 3.315 kg. The shortfall reappears.
  INSERT INTO public.roast_sessions(id, user_id, plan_batch_id) VALUES (s1, o, batch_id);
  INSERT INTO public.roasted_stock_events(user_id, bean_id, delta_grams, event_type, reference_id)
    VALUES (o, eth, 2900, 'roast_inbound', s1);
  r := pg_temp.bean_row(public.get_roasting_requirements(o), eth);
  ASSERT (r->>'planned_roasted_grams')::int = 9945, format('three slots remain planned, got %s', r);
  ASSERT (r->>'roasted_grams_needed')::int = 155, format('low output leaves 155 g to plan, got %s', r);

  -- Order B (5 kg) is cancelled after the plan: no demand left, the planned output stays visible
  -- as surplus and nothing is deleted.
  UPDATE public.orders SET status = 'cancelled' WHERE id = (SELECT v FROM ids WHERE k = 'ord_b');
  r := pg_temp.bean_row(public.get_roasting_requirements(o), eth);
  ASSERT (r->>'roasted_grams_needed')::int = 0, format('cancel removes the need, got %s', r);
  ASSERT (SELECT (p->>'roasted_grams')::int FROM jsonb_array_elements(public.get_roasting_requirements(o)->'planned') p
          WHERE (p->>'bean_id')::uuid = eth) = 9945, 'planned output reported for surplus';
  ASSERT EXISTS (SELECT 1 FROM public.roast_plan_batches WHERE id = batch_id), 'batch kept';
  ASSERT (SELECT SUM(delta_grams) FROM public.roasted_stock_events WHERE bean_id = eth) = 5900, 'roasted stock untouched';

  -- A completed (batch-deducted) batch stops counting as planned; its stock is in the ledger.
  INSERT INTO public.bean_stock_events(user_id, bean_id, delta_grams, event_type, reference_id)
    VALUES (o, eth, -11700, 'roast', batch_id);
  ASSERT NOT EXISTS (SELECT 1 FROM public.order_planned_roasted_grams(o)), 'deducted batch not planned';
END $$;

-- ── Blend: components planned per bean, one order split over two batches ──────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'owner');
  bra uuid := (SELECT v FROM ids WHERE k = 'bra');
  col uuid := (SELECT v FROM ids WHERE k = 'col');
  prof uuid := (SELECT v FROM ids WHERE k = 'prof');
  ord uuid;
  req jsonb;
  res jsonb;
BEGIN
  PERFORM pg_temp.act_as(o);
  INSERT INTO public.orders(user_id, status) VALUES (o, 'paid') RETURNING id INTO ord;
  INSERT INTO public.order_lines(order_id, user_id, product_id, quantity)
    VALUES (ord, o, (SELECT v FROM ids WHERE k = 'p_house'), 10);
  req := public.get_roasting_requirements(o);
  ASSERT (pg_temp.bean_row(req, bra)->>'roasted_grams_needed')::int = 6000, 'blend 60% Brazil';
  ASSERT (pg_temp.bean_row(req, col)->>'roasted_grams_needed')::int = 4000, 'blend 40% Colombia';
  ASSERT (pg_temp.bean_row(req, bra)->>'green_grams_needed')::int = 7500, 'blend green uses product yield';

  res := public.create_order_production_plan(o, '2099-01-07', jsonb_build_array(
    jsonb_build_object('bean_id', bra, 'roast_profile_id', prof, 'batch_count', 2, 'batch_size_kg', 3.75, 'yield_pct', 0.8),
    jsonb_build_object('bean_id', col, 'roast_profile_id', prof, 'batch_count', 1, 'batch_size_kg', 5, 'yield_pct', 0.8)),
    gen_random_uuid());
  ASSERT jsonb_array_length(res->'batches') = 2, 'two batch rows';
  ASSERT (SELECT count(DISTINCT plan_batch_id) FROM public.production_allocations a JOIN public.order_lines l
          ON l.id = a.order_line_id WHERE l.order_id = ord) = 2, 'one order served by two batches';
  ASSERT jsonb_array_length(public.get_order_production_trace(ord)) = 2, 'trace lists both batches';
  -- Roasting the component batches must not reopen the blend demand (no second plan).
  INSERT INTO public.roast_sessions(user_id, plan_batch_id)
    SELECT o, (b->>'id')::uuid FROM jsonb_array_elements(res->'batches') b, generate_series(1, (b->>'batch_count')::int);
  INSERT INTO public.roasted_stock_events(user_id, bean_id, delta_grams, event_type)
    VALUES (o, bra, 6000, 'roast_inbound'), (o, col, 4000, 'roast_inbound');
  req := public.get_roasting_requirements(o);
  ASSERT COALESCE((pg_temp.bean_row(req, bra)->>'roasted_grams_needed')::int, 0) = 0,
    format('roasted components keep the blend covered, got %s', pg_temp.bean_row(req, bra));
  -- A single-origin Brazil order takes the bulk first: 8 kg demand − 6 kg bulk = 2 kg, not 0 or 8.
  INSERT INTO public.orders(user_id, status) VALUES (o, 'paid') RETURNING id INTO ord;
  INSERT INTO public.products(user_id, name, bean_id, roast_profile_id, net_weight_grams, yield_pct)
    VALUES (o, 'Brazil 1kg', bra, prof, 1000, 0.8);
  INSERT INTO public.order_lines(order_id, user_id, product_id, quantity)
    SELECT ord, o, p.id, 2 FROM public.products p WHERE p.name = 'Brazil 1kg';
  req := public.get_roasting_requirements(o);
  ASSERT (pg_temp.bean_row(req, bra)->>'roasted_grams_needed')::int = 2000,
    format('bulk shared without double counting, got %s', pg_temp.bean_row(req, bra));
  ASSERT (SELECT max(order_index) FROM public.roast_plan_batches b JOIN public.roast_day_plans d ON d.id = b.plan_id
          WHERE d.date = '2099-01-07') = 1, 'batches appended in order';
END $$;

-- ── Short actual output: a top-up batch is planned and traced to the same order line ──
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'owner');
  prof uuid := (SELECT v FROM ids WHERE k = 'prof');
  ken uuid; prod uuid; ord uuid; line uuid; first_batch uuid; top_up uuid;
  res jsonb; r jsonb;
BEGIN
  PERFORM pg_temp.act_as(o);
  INSERT INTO public.beans(user_id, name) VALUES (o, 'Kenya') RETURNING id INTO ken;
  INSERT INTO public.products(user_id, name, bean_id, roast_profile_id, net_weight_grams, yield_pct)
    VALUES (o, 'Kenya 1kg', ken, prof, 1000, 0.85) RETURNING id INTO prod;
  INSERT INTO public.orders(user_id, status) VALUES (o, 'paid') RETURNING id INTO ord;
  INSERT INTO public.order_lines(order_id, user_id, product_id, quantity) VALUES (ord, o, prod, 5) RETURNING id INTO line;

  -- 5 kg needed; 2 × 3 kg at 85 % plans 5.1 kg and allocates the whole line.
  res := public.create_order_production_plan(o, '2099-01-09', jsonb_build_array(
    jsonb_build_object('bean_id', ken, 'roast_profile_id', prof, 'batch_count', 2, 'batch_size_kg', 3, 'yield_pct', 0.85)),
    gen_random_uuid());
  first_batch := (res->'batches'->0->>'id')::uuid;
  ASSERT (SELECT SUM(roasted_grams) FROM public.production_allocations WHERE order_line_id = line) = 5000, 'line allocated';

  -- Both slots roasted, weighed 2.4 + 2.3 kg: 300 g short of the order.
  INSERT INTO public.roast_sessions(user_id, plan_batch_id) VALUES (o, first_batch), (o, first_batch);
  INSERT INTO public.roasted_stock_events(user_id, bean_id, delta_grams, event_type, reference_id)
    SELECT o, ken, g, 'roast_inbound', s.id
    FROM (SELECT id, row_number() OVER (ORDER BY id) n FROM public.roast_sessions WHERE plan_batch_id = first_batch) s
    JOIN (VALUES (1, 2400), (2, 2300)) v(n, g) ON v.n = s.n;
  r := pg_temp.bean_row(public.get_roasting_requirements(o), ken);
  ASSERT (r->>'planned_roasted_grams')::int = 0, format('no slot left planned, got %s', r);
  ASSERT (r->>'roasted_grams_needed')::int = 300, format('shortfall reopens the order demand, got %s', r);

  -- A top-up batch is accepted and allocated to the same line (earlier output is stock, not allocation).
  res := public.create_order_production_plan(o, '2099-01-10', jsonb_build_array(
    jsonb_build_object('bean_id', ken, 'roast_profile_id', prof, 'batch_count', 1, 'batch_size_kg', 0.5, 'yield_pct', 0.85)),
    gen_random_uuid());
  top_up := (res->'batches'->0->>'id')::uuid;
  ASSERT (SELECT roasted_grams FROM public.production_allocations WHERE plan_batch_id = top_up AND order_line_id = line) = 300,
    format('top-up allocated to the short line, got %s', (SELECT jsonb_agg(a) FROM public.production_allocations a WHERE plan_batch_id = top_up));
  ASSERT jsonb_array_length(public.get_order_production_trace(ord)) = 2, 'trace shows the first and the top-up batch';
  r := pg_temp.bean_row(public.get_roasting_requirements(o), ken);
  ASSERT COALESCE((r->>'roasted_grams_needed')::int, 0) = 0, format('top-up covers the shortfall, got %s', r);

  -- An unroasted plan still counts in full: a second request for the same need is refused.
  BEGIN
    PERFORM public.create_order_production_plan(o, '2099-01-11', jsonb_build_array(
      jsonb_build_object('bean_id', ken, 'roast_profile_id', prof, 'batch_count', 1, 'batch_size_kg', 0.5, 'yield_pct', 0.85)),
      gen_random_uuid());
    RAISE EXCEPTION 'second top-up accepted';
  EXCEPTION WHEN unique_violation THEN ASSERT SQLERRM = 'production_already_planned', SQLERRM;
  END;
END $$;

-- ── Plan gate and workspace isolation ─────────────────────────────────────────
DO $$
DECLARE
  o uuid := (SELECT v FROM ids WHERE k = 'owner');
  other uuid := (SELECT v FROM ids WHERE k = 'other');
  raised boolean;
BEGIN
  -- Another account cannot read or plan the owner's workspace.
  PERFORM pg_temp.act_as(other);
  raised := false;
  BEGIN PERFORM public.get_roasting_requirements(o); EXCEPTION WHEN OTHERS THEN raised := SQLERRM = 'access_denied'; END;
  ASSERT raised, 'requirements isolated';
  raised := false;
  BEGIN
    PERFORM public.create_order_production_plan(o, '2099-01-08', '[{}]', gen_random_uuid());
  EXCEPTION WHEN insufficient_privilege THEN raised := SQLERRM = 'access_denied';
  END;
  ASSERT raised, 'plan isolated';
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_allocations), 'allocations isolated by RLS';
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_plan_runs), 'runs isolated by RLS';
  ASSERT NOT public.order_integration_allowed(o), 'gate reveals nothing about other workspaces';

  -- A Pro workspace cannot use order production planning.
  raised := false;
  BEGIN
    PERFORM public.create_order_production_plan(other, '2099-01-08', '[{}]', gen_random_uuid());
  EXCEPTION WHEN insufficient_privilege THEN raised := SQLERRM = 'feature_not_available';
  END;
  ASSERT raised, 'plan gate enforced on the server';

  -- An org member works in the owner's workspace.
  RESET ROLE;
  INSERT INTO public.organizations(id, owner_id) VALUES (gen_random_uuid(), o);
  INSERT INTO public.organization_members(org_id, user_id) SELECT id, other FROM public.organizations WHERE owner_id = o;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.act_as(other);
  ASSERT public.order_integration_allowed(o), 'member uses the owner plan';
  ASSERT (SELECT count(*) FROM public.production_allocations) > 0, 'member reads allocations';
END $$;

ROLLBACK;
