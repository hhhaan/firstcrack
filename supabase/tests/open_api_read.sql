-- Open API read path (20261203140000_open_api_read.sql): call limits, api_read ops and shapes,
-- workspace isolation, input handling, curve key, plans expansion, updated_at triggers.
-- Run on a local stack as a superuser after the migration. Everything rolls back.
--   docker exec -i <local db container> psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < supabase/tests/open_api_read.sql
\set QUIET on
\set A '00000000-0000-4000-8000-0000000000b1'
\set B '00000000-0000-4000-8000-0000000000b2'
\set C '00000000-0000-4000-8000-0000000000b3'
\set D '00000000-0000-4000-8000-0000000000b4'
\set E '00000000-0000-4000-8000-0000000000b5'
-- The Edge Function's credential: a role that is only a gateway member.
\set as_gw 'SET SESSION AUTHORIZATION api_read_test_gw; SET ROLE firstcrack_mcp_gateway;'
\set as_admin 'RESET ROLE; RESET SESSION AUTHORIZATION; SELECT set_config(''request.jwt.claims'', '''', true) \\g /dev/null'
-- One api_read call in a savepoint (it switches the transaction to read-only and sets claims),
-- result kept in t_res under :name. Set :key, :op, :args, :name first.
\set rd 'SAVEPOINT c; SELECT private.api_read(:''key'', :''op'', :''args''::jsonb) AS r \\gset \\\\ ROLLBACK TO SAVEPOINT c; INSERT INTO t_res VALUES (:''name'', :''r''::jsonb);'

BEGIN;
CREATE FUNCTION pg_temp.h(secret text) RETURNS text LANGUAGE sql IMMUTABLE AS
  $$ SELECT encode(sha256(convert_to(secret, 'UTF8')), 'hex') $$;
CREATE FUNCTION pg_temp.keys(j jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS
  $$ SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(j) k $$;
CREATE TEMP TABLE t_res(name text PRIMARY KEY, val jsonb);
GRANT ALL ON t_res TO PUBLIC;
DO $$ BEGIN EXECUTE format('GRANT USAGE ON SCHEMA %I TO PUBLIC', pg_my_temp_schema()::regnamespace); END $$;
CREATE ROLE api_read_test_gw NOLOGIN NOINHERIT;
GRANT firstcrack_mcp_gateway TO api_read_test_gw;
SELECT pg_temp.h('fcsk_live_A') AS ka, pg_temp.h('fcsk_live_B') AS kb, pg_temp.h('fcsk_live_C') AS kc,
       pg_temp.h('fcsk_live_nope') AS knope \gset

-- Users. A is a team member of B's workspace. C is below Pro+. E is read-only.
INSERT INTO auth.users(id, email, aud, role) VALUES
  (:'A', 'api-read-a@example.test', 'authenticated', 'authenticated'),
  (:'B', 'api-read-b@example.test', 'authenticated', 'authenticated'),
  (:'C', 'api-read-c@example.test', 'authenticated', 'authenticated'),
  (:'D', 'api-read-d@example.test', 'authenticated', 'authenticated'),
  (:'E', 'api-read-e@example.test', 'authenticated', 'authenticated');
INSERT INTO public.profiles(id) VALUES (:'A'), (:'B'), (:'C'), (:'D'), (:'E') ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET plan = 'pro_plus', business_name = 'Roastery A', display_name = 'Alex' WHERE id = :'A';
UPDATE public.profiles SET plan = 'team', display_name = 'Bo' WHERE id = :'B';
UPDATE public.profiles SET plan = 'pro' WHERE id = :'C';
UPDATE public.profiles SET plan = 'pro_plus' WHERE id = :'D';
UPDATE public.profiles SET plan = 'read_only' WHERE id = :'E';
INSERT INTO private.api_keys(id, workspace_owner_id, name, hash, display_prefix, display_suffix) VALUES
  ('00000000-0000-4000-8000-00000000c0a1', :'A', 'ERP', :'ka', 'fcsk_live_A', 'A'),
  ('00000000-0000-4000-8000-00000000c0b1', :'B', 'Team ERP', :'kb', 'x', 'x'),
  ('00000000-0000-4000-8000-00000000c0c1', :'C', 'Old', :'kc', 'x', 'x'),
  (gen_random_uuid(), :'D', 'd1', pg_temp.h('fcsk_live_D1'), 'x', 'x'),
  (gen_random_uuid(), :'D', 'd2', pg_temp.h('fcsk_live_D2'), 'x', 'x'),
  (gen_random_uuid(), :'D', 'd3', pg_temp.h('fcsk_live_D3'), 'x', 'x'),
  (gen_random_uuid(), :'D', 'd4', pg_temp.h('fcsk_live_D4'), 'x', 'x');

-- Fixtures with fixed old updated_at values: triggers off while loading.
SET session_replication_role = replica;
INSERT INTO public.organizations(id, owner_id, name) VALUES ('00000000-0000-4000-8000-0000000000f1', :'B', 'Org B');
INSERT INTO public.organization_members(org_id, user_id) VALUES ('00000000-0000-4000-8000-0000000000f1', :'A');
DO $$
DECLARE
  a uuid := '00000000-0000-4000-8000-0000000000b1';
  b uuid := '00000000-0000-4000-8000-0000000000b2';
  e uuid := '00000000-0000-4000-8000-0000000000b5';
  old timestamptz := '2020-01-01T00:00:00Z';
BEGIN
  INSERT INTO public.beans(id, user_id, name, origin, region, farm, variety, process, altitude_masl, vendor,
      purchase_date, cost_per_kg, tasting_notes, low_stock_threshold_grams, created_at, updated_at) VALUES
    ('00000000-0000-4000-8000-000000000a01', a, 'Bean 1', 'Ethiopia', 'Guji', 'Hambela', 'Heirloom', 'Washed', 2100,
      'Vendor', '2026-10-14', 18400, 'Jasmine', 5000, old, '2026-01-01T00:00:00Z'),
    ('00000000-0000-4000-8000-000000000a02', a, 'Bean 2', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0, old, '2026-01-01T00:00:00Z'),
    ('00000000-0000-4000-8000-000000000a03', a, 'Bean 3', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0, old, '2026-01-01T00:00:00Z'),
    ('00000000-0000-4000-8000-000000000a04', a, 'Bean 4', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0, old, '2026-02-01T00:00:00.123456Z'),
    ('00000000-0000-4000-8000-000000000b01', b, 'B bean', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0, old, old);
  INSERT INTO public.blends(id, user_id, name, description, created_at, updated_at) VALUES
    ('00000000-0000-4000-8000-000000000a11', a, 'House', 'Two beans', old, old),
    ('00000000-0000-4000-8000-000000000a12', a, 'Touch insert', NULL, old, old),
    ('00000000-0000-4000-8000-000000000a13', a, 'Touch delete', NULL, old, old),
    ('00000000-0000-4000-8000-000000000b11', b, 'B blend', NULL, old, old),
    ('00000000-0000-4000-8000-000000000e11', e, 'E blend', NULL, old, old);
  INSERT INTO public.blend_components(blend_id, bean_id, ratio_pct) VALUES
    ('00000000-0000-4000-8000-000000000a11', '00000000-0000-4000-8000-000000000a01', 60),
    ('00000000-0000-4000-8000-000000000a11', '00000000-0000-4000-8000-000000000a02', 40),
    ('00000000-0000-4000-8000-000000000a13', '00000000-0000-4000-8000-000000000a01', 100),
    ('00000000-0000-4000-8000-000000000b11', '00000000-0000-4000-8000-000000000b01', 100);
  INSERT INTO public.roast_sessions(id, user_id, created_by, bean_id, weight_grams, output_weight_grams, status,
      roasted_at, duration_seconds, charge_temp_celsius, drop_temp_celsius, events, color_whole, color_ground,
      machine_name, machine_brand, batch_name, notes, tsv_path, heater_events, updated_at) VALUES
    ('00000000-0000-4000-8000-000000000a21', a, a, '00000000-0000-4000-8000-000000000a01', 12000, 10260, 'completed',
      '2026-11-30T15:30:00Z', 640, 205.0, 210,
      '[{"id":"e1","type":"Charge","time_sec":0,"temp_c":205.0,"note":null},
        {"id":"e2","type":"TP","time_sec":92,"temp_c":88.4},
        {"id":"e3","type":"Heater","time_sec":100,"applied_control":{"heater":70}},
        {"id":"e4","type":"Yellow","time_sec":268,"temp_c":158.1,"gas":"5"},
        {"id":"e5","type":"FC Start","time_sec":498.5,"temp_c":196.3,"note":"pop"},
        {"id":"e6","type":"Control","time_sec":500,"airflow":"3"},
        {"id":"e7","type":"Drop","time_sec":612,"temp_c":209.6},
        {"type":"Bad","time_sec":"abc"}, "garbage", {"type":"Big","time_sec":1e30},
        {"id":"e8","type":"End","time_sec":640}]',
      '71.2', 'n/a', 'W15A', 'Giesen', '#0412', 'Notes', 'profiles/' || a || '/00000000-0000-4000-8000-000000000a21.tsv',
      '[{"t":1}]', old),
    -- Path pointing at B's curve: must never be served.
    ('00000000-0000-4000-8000-000000000a22', a, a, NULL, 1000, NULL, 'completed', '2026-11-30T14:59:59Z', 600, NULL, NULL,
      '{"not":"an array"}', NULL, NULL, NULL, NULL, NULL, NULL,
      'profiles/' || b || '/00000000-0000-4000-8000-000000000b21.tsv', NULL, old),
    ('00000000-0000-4000-8000-000000000a23', a, a, NULL, 1000, NULL, 'completed', '2026-12-05T00:00:00Z', 600, NULL, NULL,
      '[]', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, old),
    ('00000000-0000-4000-8000-000000000b21', b, b, '00000000-0000-4000-8000-000000000b01', 1000, NULL, 'completed',
      '2026-12-01T03:00:00Z', 600, NULL, NULL, '[]', NULL, NULL, NULL, NULL, NULL, NULL,
      'profiles/' || b || '/00000000-0000-4000-8000-000000000b21.tsv', NULL, old);
  INSERT INTO public.roast_profiles(id, user_id, name, target_level, source_session_id, machine_name, machine_brand,
      dev_pct, batch_size_kg, updated_at) VALUES
    ('00000000-0000-4000-8000-000000000a31', a, 'Light 12kg', 'Light', '00000000-0000-4000-8000-000000000a21', 'W15A', 'Giesen', 18.4, 12, old),
    ('00000000-0000-4000-8000-000000000b31', b, 'B profile', 'Dark', '00000000-0000-4000-8000-000000000b21', NULL, NULL, NULL, NULL, old);
  UPDATE public.roast_sessions SET profile_id = '00000000-0000-4000-8000-000000000a31' WHERE id = '00000000-0000-4000-8000-000000000a21';
  INSERT INTO public.cupping_events(id, user_id, title, held_at, updated_at) VALUES
    ('00000000-0000-4000-8000-000000000a41', a, 'QC', '2026-11-27T05:00:00Z', old),
    ('00000000-0000-4000-8000-000000000a42', a, 'Touch sample', '2026-11-27T05:00:00Z', old),
    ('00000000-0000-4000-8000-000000000a43', a, 'Touch result', '2026-11-27T05:00:00Z', old),
    ('00000000-0000-4000-8000-000000000a44', a, 'Cascade', '2026-11-27T05:00:00Z', old),
    ('00000000-0000-4000-8000-000000000b41', b, 'B QC', '2026-11-27T05:00:00Z', old);
  INSERT INTO public.cupping_samples(id, event_id, user_id, roast_session_id, label, sort_order) VALUES
    ('00000000-0000-4000-8000-000000000a51', '00000000-0000-4000-8000-000000000a41', a, '00000000-0000-4000-8000-000000000a21', 'A', 0),
    ('00000000-0000-4000-8000-000000000a53', '00000000-0000-4000-8000-000000000a43', a, NULL, 'X', 0),
    ('00000000-0000-4000-8000-000000000a54', '00000000-0000-4000-8000-000000000a44', a, NULL, 'Y', 0),
    ('00000000-0000-4000-8000-000000000b51', '00000000-0000-4000-8000-000000000b41', b, NULL, 'B', 0);
  INSERT INTO public.cuppings(user_id, sample_id, scores, total_score, defects, descriptors, cupped_at, cupped_by) VALUES
    (a, '00000000-0000-4000-8000-000000000a51', '{"flavor":8.5}', 86.25, 0, ARRAY['jasmine'], '2026-11-27T05:32:10Z', 'Kim'),
    (a, '00000000-0000-4000-8000-000000000a54', '{}', 80, 0, ARRAY[]::text[], '2026-11-27T05:32:10Z', 'Kim'),
    (b, '00000000-0000-4000-8000-000000000b51', '{}', 80, 0, ARRAY[]::text[], '2026-11-27T05:32:10Z', 'Kim');
  INSERT INTO public.products(id, user_id, name, sku, net_weight_grams, bean_id, updated_at) VALUES
    ('00000000-0000-4000-8000-000000000a61', a, 'Ethiopia 200g', 'ETH-200', 200, '00000000-0000-4000-8000-000000000a01', old),
    ('00000000-0000-4000-8000-000000000b61', b, 'B product', NULL, 200, NULL, old);
  INSERT INTO public.orders(id, user_id, platform, platform_order_id, status, ordered_at, buyer_name, currency,
      total_amount, raw, updated_at) VALUES
    ('00000000-0000-4000-8000-000000000a71', a, 'naver', 'N1', 'paid', '2026-11-26T13:41:00Z', 'Buyer Name', 'KRW', 99000, '{"addr":"secret"}', old),
    ('00000000-0000-4000-8000-000000000a72', a, 'manual', 'M2', 'paid', '2026-11-26T13:41:00Z', NULL, NULL, NULL, NULL, old),
    ('00000000-0000-4000-8000-000000000b71', b, 'manual', 'B1', 'paid', '2026-11-26T13:41:00Z', NULL, NULL, NULL, NULL, old);
  INSERT INTO public.order_lines(order_id, user_id, platform_line_id, product_id, title, quantity, unit_price, status) VALUES
    ('00000000-0000-4000-8000-000000000a71', a, 'L1', '00000000-0000-4000-8000-000000000a61', 'Ethiopia 200g', 2, 49500, 'active');
  INSERT INTO public.bean_stock_events(user_id, bean_id, delta_grams, event_type) VALUES
    (a, '00000000-0000-4000-8000-000000000a01', 50000, 'purchase'),
    (a, '00000000-0000-4000-8000-000000000a01', -1800, 'roast');
  INSERT INTO public.roasted_stock_events(user_id, bean_id, delta_grams, event_type) VALUES
    (a, '00000000-0000-4000-8000-000000000a01', 10260, 'roast_inbound');
  INSERT INTO public.product_stock_events(user_id, product_id, delta_units, event_type) VALUES
    (a, '00000000-0000-4000-8000-000000000a61', 12, 'roast_inbound');

  -- Plans. One-off batch on 12-01. Daily and biweekly rules from year 1 (L7), a monthly rule,
  -- exceptions on the daily rule: 12-02 moved to 12-03, 12-04 cancelled. B has its own rule.
  INSERT INTO public.roast_day_plans(id, user_id, date) VALUES
    ('00000000-0000-4000-8000-000000000a81', a, '2026-12-01'),
    ('00000000-0000-4000-8000-000000000a83', a, '2026-12-03'),
    ('00000000-0000-4000-8000-000000000a84', a, '2026-12-04'),
    ('00000000-0000-4000-8000-000000000b81', b, '2026-12-01');
  INSERT INTO public.recurrence_rules(id, user_id, rrule, dtstart, bean_id, bean_name, batch_size_kg,
      target_roasted_kg, yield_pct) VALUES
    ('00000000-0000-4000-8000-000000000a91', a, 'FREQ=DAILY', '0001-01-01', '00000000-0000-4000-8000-000000000a01', 'Daily', 12, 30, 0.85),
    ('00000000-0000-4000-8000-000000000a92', a, 'FREQ=WEEKLY;INTERVAL=2', '0001-01-01', NULL, 'Biweekly', 10, 10, 1),
    ('00000000-0000-4000-8000-000000000a93', a, 'FREQ=MONTHLY', '2026-01-31', NULL, 'Monthly', 10, 10, 1),
    ('00000000-0000-4000-8000-000000000b91', b, 'FREQ=DAILY', '2026-11-01', NULL, 'B daily', 10, 10, 1);
  INSERT INTO public.roast_plan_batches(id, plan_id, order_index, bean_name, bean_id, target_roasted_kg, batch_size_kg,
      yield_pct, status, recurrence_rule_id, original_date, scheduled_date, exception_type, roast_profile_id) VALUES
    ('00000000-0000-4000-8000-000000000aa1', '00000000-0000-4000-8000-000000000a81', 1, 'One-off',
      '00000000-0000-4000-8000-000000000a01', 30.9, 12, 0.86, 'pending', NULL, NULL, NULL, NULL, '00000000-0000-4000-8000-000000000a31'),
    ('00000000-0000-4000-8000-000000000aa2', '00000000-0000-4000-8000-000000000a83', 0, 'Daily', NULL, 30, 12, 0.85, 'pending',
      '00000000-0000-4000-8000-000000000a91', '2026-12-02', '2026-12-03', 'modified', NULL),
    ('00000000-0000-4000-8000-000000000aa3', '00000000-0000-4000-8000-000000000a84', 0, 'Daily', NULL, 30, 12, 0.85, 'pending',
      '00000000-0000-4000-8000-000000000a91', '2026-12-04', '2026-12-04', 'cancelled', NULL),
    ('00000000-0000-4000-8000-000000000ba1', '00000000-0000-4000-8000-000000000b81', 0, 'B one-off', NULL, 10, 10, 1, 'pending',
      NULL, NULL, NULL, NULL, NULL);
END $$;
SET session_replication_role = origin;

------------------------------------------------------------------------------------------
-- Call limits (api_key_hit)
------------------------------------------------------------------------------------------
:as_gw
DO $$
DECLARE r jsonb;
BEGIN
  ASSERT private.api_key_hit(pg_temp.h('fcsk_live_nope')) = '{"error":"invalid_key"}', 'unknown key';
  ASSERT private.api_key_hit(NULL) = '{"error":"invalid_key"}', 'null key';
  -- 60 per key per minute, then rate_limited with Retry-After seconds.
  FOR i IN 1..60 LOOP
    r := private.api_key_hit(pg_temp.h('fcsk_live_D1'));
    ASSERT r = '{"ok":true}', format('call %s: %s', i, r);
  END LOOP;
  r := private.api_key_hit(pg_temp.h('fcsk_live_D1'));
  ASSERT r ->> 'error' = 'rate_limited' AND (r ->> 'retry_after')::int BETWEEN 1 AND 60, r::text;
  ASSERT pg_temp.keys(r) = 'error,retry_after', r::text;
  -- Workspace: 180 per minute across keys. The 61st call above did not spend workspace budget.
  FOR i IN 1..60 LOOP
    ASSERT private.api_key_hit(pg_temp.h('fcsk_live_D2')) = '{"ok":true}', 'd2';
    ASSERT private.api_key_hit(pg_temp.h('fcsk_live_D3')) = '{"ok":true}', 'd3';
  END LOOP;
  r := private.api_key_hit(pg_temp.h('fcsk_live_D4'));
  ASSERT r ->> 'error' = 'rate_limited' AND (r ->> 'retry_after')::int BETWEEN 1 AND 60, 'workspace limit: ' || r::text;
  -- Below Pro+: still counted here; api_read refuses it below.
  ASSERT private.api_key_hit(pg_temp.h('fcsk_live_C')) = '{"ok":true}', 'downgraded key not counted';
  -- The gateway cannot read key rows or call the lookup directly.
  BEGIN PERFORM 1 FROM private.api_keys; RAISE EXCEPTION 'gateway read api_keys';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM private.api_key_access(pg_temp.h('fcsk_live_A')); RAISE EXCEPTION 'gateway called api_key_access';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
:as_admin
DO $$ BEGIN
  ASSERT (SELECT rl_count FROM private.api_keys WHERE name = 'Old') = 1, 'downgraded key count';
  ASSERT (SELECT last_used_at FROM private.api_keys WHERE name = 'Old') = now(), 'last_used_at not set';
  ASSERT (SELECT rl_count FROM private.api_owner_limits WHERE workspace_owner_id = '00000000-0000-4000-8000-0000000000b4') = 181;
END $$;
-- last_used_at moves at most once a minute; an old window restarts the count.
UPDATE private.api_keys SET last_used_at = now() - interval '30 seconds', rl_window = now() - interval '5 minutes', rl_count = 999
  WHERE name = 'ERP';
:as_gw
SELECT private.api_key_hit(:'ka') = '{"ok":true}' AS ok \gset
:as_admin
DO $$ BEGIN
  ASSERT (SELECT rl_count FROM private.api_keys WHERE name = 'ERP') = 1, 'window did not restart';
  ASSERT (SELECT last_used_at FROM private.api_keys WHERE name = 'ERP') = now() - interval '30 seconds', 'last_used_at moved within a minute';
END $$;
UPDATE private.api_keys SET last_used_at = now() - interval '2 minutes' WHERE name = 'ERP';
:as_gw
SELECT private.api_key_hit(:'ka') AS ok \gset
:as_admin
DO $$ BEGIN
  ASSERT (SELECT last_used_at FROM private.api_keys WHERE name = 'ERP') = now(), 'last_used_at not refreshed';
END $$;

------------------------------------------------------------------------------------------
-- api_read
------------------------------------------------------------------------------------------
:as_gw
\set key :knope
\set op me
\set args '{}'
\set name invalid_key
:rd
\set key :kc
\set name downgraded
:rd
\set key :ka
\set name me
:rd
\set key :kb
\set name me_b
:rd
\set key :ka
\set op beans.list
\set args '{"limit": 2}'
\set name beans_p1
:rd
SELECT (val -> 'data' -> 'next') AS nxt FROM t_res WHERE name = 'beans_p1' \gset
SELECT jsonb_build_object('limit', 2, 'after', :'nxt'::jsonb) AS args \gset
\set name beans_p2
:rd
\set args '{"limit": 10, "updated_since": "2026-02-01T00:00:00.123456Z"}'
\set name beans_since
:rd
\set op beans.get
\set args '{"id": "00000000-0000-4000-8000-000000000a01"}'
\set name bean
:rd
\set op blends.get
\set args '{"id": "00000000-0000-4000-8000-000000000a11"}'
\set name blend
:rd
\set op blends.list
\set args '{"limit": 100}'
\set name blends
:rd
\set op roasts.get
\set args '{"id": "00000000-0000-4000-8000-000000000a21"}'
\set name roast
:rd
\set op roasts.list
\set args '{"limit": 100}'
\set name roasts_all
:rd
\set args '{"limit": 100, "roasted_from": "2026-12-01"}'
\set name roasts_from
:rd
\set args '{"limit": 100, "roasted_to": "2026-11-30"}'
\set name roasts_to
:rd
\set args '{"limit": 100, "bean_id": "00000000-0000-4000-8000-000000000a01", "profile_id": "00000000-0000-4000-8000-000000000a31"}'
\set name roasts_bean_profile
:rd
\set args '{"limit": 100, "bean_id": "00000000-0000-4000-8000-000000000b01"}'
\set name roasts_other_bean
:rd
\set op profiles.get
\set args '{"id": "00000000-0000-4000-8000-000000000a31"}'
\set name profile
:rd
\set op profiles.list
\set args '{"limit": 100}'
\set name profiles
:rd
\set op cuppings.get
\set args '{"id": "00000000-0000-4000-8000-000000000a41"}'
\set name cupping
:rd
\set op cuppings.list
\set args '{"limit": 100}'
\set name cuppings
:rd
\set op products.get
\set args '{"id": "00000000-0000-4000-8000-000000000a61"}'
\set name product
:rd
\set op products.list
\set args '{"limit": 100}'
\set name products
:rd
\set op orders.list
\set args '{"limit": 100}'
\set name orders
:rd
\set op stock.green
\set args '{}'
\set name stock_green
:rd
\set op stock.roasted
\set name stock_roasted
:rd
\set op stock.products
\set name stock_products
:rd
\set op roast_curve_path
\set args '{"id": "00000000-0000-4000-8000-000000000a21"}'
\set name curve_ok
:rd
\set args '{"id": "00000000-0000-4000-8000-000000000a22"}'
\set name curve_tampered
:rd
\set args '{"id": "00000000-0000-4000-8000-000000000a23"}'
\set name curve_none
:rd
\set args '{"id": "00000000-0000-4000-8000-000000000b21"}'
\set name curve_other
:rd
INSERT INTO t_res VALUES ('plans_t0', to_jsonb(clock_timestamp()));
\set op plans
\set args '{"from": "2026-12-01", "to": "2026-12-07"}'
\set name plans
:rd
INSERT INTO t_res VALUES ('plans_t1', to_jsonb(clock_timestamp()));
\set args '{"from": "2026-12-01", "to": "2027-03-03"}'
\set name plans_92
:rd

-- Another workspace's ids, while A is a team member of B: not_found, never B's row.
\set op beans.get
\set args '{"id": "00000000-0000-4000-8000-000000000b01"}'
\set name x_bean
:rd
\set op blends.get
\set args '{"id": "00000000-0000-4000-8000-000000000b11"}'
\set name x_blend
:rd
\set op roasts.get
\set args '{"id": "00000000-0000-4000-8000-000000000b21"}'
\set name x_roast
:rd
\set op profiles.get
\set args '{"id": "00000000-0000-4000-8000-000000000b31"}'
\set name x_profile
:rd
\set op cuppings.get
\set args '{"id": "00000000-0000-4000-8000-000000000b41"}'
\set name x_cupping
:rd
\set op products.get
\set args '{"id": "00000000-0000-4000-8000-000000000b61"}'
\set name x_product
:rd
\set op beans.get
\set args '{"id": "00000000-0000-4000-8000-0000000000ff"}'
\set name missing
:rd

-- Malformed input never raises.
\set op beans.list
\set args '[]'
\set name bad_array
:rd
\set args '{"limit": 0}'
\set name bad_limit0
:rd
\set args '{"limit": 101}'
\set name bad_limit101
:rd
\set args '{"limit": "5"}'
\set name bad_limit_str
:rd
\set args '{"limit": 5.5}'
\set name bad_limit_frac
:rd
\set args '{"limit": 5, "foo": 1}'
\set name bad_unknown_arg
:rd
\set args '{"limit": 5, "roasted_from": "2026-12-01"}'
\set name bad_roast_filter_on_beans
:rd
\set args '{"limit": 5, "after": {"updated_at": "x", "id": "y"}}'
\set name bad_after
:rd
\set args '{"limit": 5, "after": {"updated_at": "2026-01-01T00:00:00Z"}}'
\set name bad_after_partial
:rd
\set args '{"limit": 5, "updated_since": "2026-02-31T00:00:00Z"}'
\set name bad_since_date
:rd
\set op roasts.list
\set args '{"limit": 5, "roasted_from": "2026-13-45"}'
\set name bad_date
:rd
\set op beans.get
\set args '{"id": "not-a-uuid"}'
\set name bad_id
:rd
\set args '{"id": "00000000-0000-4000-8000-000000000a01", "limit": 5}'
\set name bad_get_extra
:rd
\set op plans
\set args '{"from": "2026-12-01", "to": "2027-03-04"}'
\set name bad_plans_range
:rd
\set args '{"from": "2026-02-30", "to": "2026-03-01"}'
\set name bad_plans_date
:rd
\set args '{"from": "2026-12-07", "to": "2026-12-01"}'
\set name bad_plans_order
:rd
\set op stock.green
\set args '{"limit": 5}'
\set name bad_stock_args
:rd
\set op beans.delete
\set args '{}'
\set name bad_op
:rd
\set op ''
\set name bad_empty_op
:rd
SAVEPOINT c;
SELECT private.api_read(:'ka', NULL, NULL) AS r \gset
ROLLBACK TO SAVEPOINT c;
INSERT INTO t_res VALUES ('bad_null_op', :'r');

-- Filter values that try to change the claims are rejected before any query.
\set op roasts.list
\set args '{"limit": 5, "bean_id": "x'' OR set_config(''request.jwt.claims'', ''{\\"firstcrack_workspace_owner_id\\":\\"00000000-0000-4000-8000-0000000000b2\\"}'', true) IS NOT NULL --"}'
\set name inject_bean
:rd
\set args '{"limit": 5, "updated_since": "2026-01-01T00:00:00Z'' OR set_config(''request.jwt.claims'', ''{}'', true) IS NOT NULL --"}'
\set name inject_since
:rd
\set args '{"limit": 5, "profile_id": "00000000-0000-4000-8000-000000000b31"}'
\set name other_profile_filter
:rd

-- The read transaction refuses writes, even for a superuser in the same transaction.
SAVEPOINT c;
SELECT private.api_read(:'ka', 'me', '{}') AS r \gset
RESET ROLE;
RESET SESSION AUTHORIZATION;
DO $$ BEGIN
  INSERT INTO public.beans(user_id, name) VALUES ('00000000-0000-4000-8000-0000000000b1', 'write');
  RAISE EXCEPTION 'write accepted after api_read';
EXCEPTION WHEN read_only_sql_transaction THEN NULL;
END $$;
ROLLBACK TO SAVEPOINT c;

-- A key deleted between the two calls is refused by api_read.
:as_admin
SAVEPOINT del;
DELETE FROM private.api_keys WHERE name = 'ERP';
:as_gw
SAVEPOINT c;
SELECT private.api_read(:'ka', 'me', '{}') AS r \gset
ROLLBACK TO SAVEPOINT c;
:as_admin
ROLLBACK TO SAVEPOINT del;
INSERT INTO t_res VALUES ('deleted_key', :'r');

------------------------------------------------------------------------------------------
-- Assertions
------------------------------------------------------------------------------------------
:as_admin
DO $$
DECLARE
  r jsonb;
  item jsonb;
  bad text;
  n text;
  a text := '00000000-0000-4000-8000-0000000000b1';
BEGIN
  ASSERT (SELECT val FROM t_res WHERE name = 'invalid_key') = '{"error":"invalid_key"}';
  ASSERT (SELECT val FROM t_res WHERE name = 'downgraded') = '{"error":"insufficient_plan"}';
  ASSERT (SELECT val FROM t_res WHERE name = 'deleted_key') = '{"error":"invalid_key"}';

  r := (SELECT t.val -> 'data' FROM t_res t WHERE name = 'me');
  ASSERT r = jsonb_build_object('workspace', jsonb_build_object('id', a, 'name', 'Roastery A'),
    'plan', 'pro_plus', 'key', jsonb_build_object('name', 'ERP', 'scope', 'read')), r::text;
  ASSERT (SELECT t.val -> 'data' -> 'workspace' ->> 'name' FROM t_res t WHERE name = 'me_b') = 'Org B';

  -- Pagination: 4 beans, three share one updated_at. No row repeats or goes missing.
  r := (SELECT t.val -> 'data' FROM t_res t WHERE name = 'beans_p1');
  ASSERT pg_temp.keys(r) = 'items,next' AND jsonb_array_length(r -> 'items') = 2, r::text;
  ASSERT pg_temp.keys(r -> 'next') = 'id,updated_at', r::text;
  ASSERT r -> 'next' ->> 'id' = r -> 'items' -> 1 ->> 'id', 'next is the last item';
  ASSERT (SELECT jsonb_array_length(t.val -> 'data' -> 'items') FROM t_res t WHERE name = 'beans_p2') = 2;
  ASSERT (SELECT t.val -> 'data' -> 'next' FROM t_res t WHERE name = 'beans_p2') = 'null'::jsonb, 'last page has next';
  ASSERT (SELECT count(DISTINCT i ->> 'id') FROM t_res t, jsonb_array_elements(t.val -> 'data' -> 'items') i
    WHERE name IN ('beans_p1', 'beans_p2')) = 4, 'pages repeat or drop rows';
  ASSERT (SELECT t.val -> 'data' -> 'items' -> 1 ->> 'updated_at' FROM t_res t WHERE name = 'beans_p2')
    = '2026-02-01T00:00:00.123456+00:00', 'microseconds lost';
  -- updated_since is inclusive.
  r := (SELECT t.val -> 'data' FROM t_res t WHERE name = 'beans_since');
  ASSERT jsonb_array_length(r -> 'items') = 1 AND r -> 'items' -> 0 ->> 'name' = 'Bean 4', r::text;

  -- Item shapes (docs reference pages).
  item := (SELECT t.val -> 'data' FROM t_res t WHERE name = 'bean');
  ASSERT pg_temp.keys(item) = 'altitude_masl,cost_per_kg,created_at,farm,id,low_stock_threshold_grams,name,origin,process,purchase_date,region,tasting_notes,updated_at,variety,vendor', pg_temp.keys(item);
  ASSERT item ->> 'purchase_date' = '2026-10-14' AND (item ->> 'cost_per_kg')::int = 18400, item::text;

  item := (SELECT t.val -> 'data' FROM t_res t WHERE name = 'blend');
  ASSERT pg_temp.keys(item) = 'components,description,id,name,updated_at', pg_temp.keys(item);
  ASSERT item -> 'components' = '[{"bean_id":"00000000-0000-4000-8000-000000000a01","ratio_pct":60},{"bean_id":"00000000-0000-4000-8000-000000000a02","ratio_pct":40}]', item::text;
  ASSERT (SELECT jsonb_array_length(t.val -> 'data' -> 'items') FROM t_res t WHERE name = 'blends') = 3;

  item := (SELECT t.val -> 'data' FROM t_res t WHERE name = 'roast');
  ASSERT pg_temp.keys(item) = 'ambient_humidity_pct,ambient_temp_celsius,batch_name,bean_id,blend_id,charge_temp_celsius,color_change_time_ms,color_ground,color_whole,density_g_per_l,drop_temp_celsius,duration_ms,events,first_crack_time_ms,id,loss_pct,machine,moisture_pct,notes,output_weight_grams,plan_batch_id,profile_batch_number,profile_id,roast_level,roasted_at,status,technician_name,total_batch_number,updated_at,weight_grams', pg_temp.keys(item);
  ASSERT item -> 'events' = '[{"note":null,"type":"Charge","time_ms":0,"temp_celsius":205.0},{"note":null,"type":"TP","time_ms":92000,"temp_celsius":88.4},{"note":null,"type":"Yellow","time_ms":268000,"temp_celsius":158.1},{"note":"pop","type":"FC","time_ms":498500,"temp_celsius":196.3},{"note":null,"type":"Drop","time_ms":612000,"temp_celsius":209.6},{"note":null,"type":"End","time_ms":640000,"temp_celsius":null}]', item -> 'events';
  ASSERT (item ->> 'duration_ms')::int = 612000 AND (item ->> 'color_change_time_ms')::int = 268000
    AND (item ->> 'first_crack_time_ms')::int = 498500, item::text;
  ASSERT (item ->> 'loss_pct')::numeric = 14.50 AND (item ->> 'color_whole')::numeric = 71.2
    AND item -> 'color_ground' = 'null' AND item -> 'machine' = '{"name":"W15A","brand":"Giesen"}'
    AND item ->> 'technician_name' = 'Alex' AND item ->> 'profile_id' = '00000000-0000-4000-8000-000000000a31', item::text;
  ASSERT item::text NOT LIKE '%heater%' AND item::text NOT LIKE '%tsv%' AND item::text NOT LIKE '%airflow%', 'control data leaked';
  -- Malformed events column: empty list and End-based duration, no failure for the page.
  r := (SELECT t.val -> 'data' FROM t_res t WHERE name = 'roasts_all');
  ASSERT jsonb_array_length(r -> 'items') = 3, r::text;
  ASSERT (SELECT i -> 'events' = '[]'::jsonb AND (i ->> 'duration_ms')::int = 600000
    FROM jsonb_array_elements(r -> 'items') i WHERE i ->> 'id' = '00000000-0000-4000-8000-000000000a22'), 'bad events row';
  -- Asia/Seoul dates: 2026-11-30T15:30Z is 12-01 00:30 KST, 14:59:59Z is 11-30 23:59:59 KST.
  ASSERT (SELECT string_agg(i ->> 'id', ',' ORDER BY i ->> 'id') FROM t_res t, jsonb_array_elements(t.val -> 'data' -> 'items') i
    WHERE name = 'roasts_from') = '00000000-0000-4000-8000-000000000a21,00000000-0000-4000-8000-000000000a23', 'roasted_from';
  ASSERT (SELECT string_agg(i ->> 'id', ',') FROM t_res t, jsonb_array_elements(t.val -> 'data' -> 'items') i
    WHERE name = 'roasts_to') = '00000000-0000-4000-8000-000000000a22', 'roasted_to';
  ASSERT (SELECT string_agg(i ->> 'id', ',') FROM t_res t, jsonb_array_elements(t.val -> 'data' -> 'items') i
    WHERE name = 'roasts_bean_profile') = '00000000-0000-4000-8000-000000000a21', 'bean/profile filter';
  ASSERT (SELECT jsonb_array_length(t.val -> 'data' -> 'items') FROM t_res t WHERE name = 'roasts_other_bean') = 0;

  item := (SELECT t.val -> 'data' FROM t_res t WHERE name = 'profile');
  ASSERT pg_temp.keys(item) = 'batch_size_kg,charge_temp_celsius,default_bean_id,default_blend_id,description,dev_pct,dev_time_sec,drop_temp_celsius,duration_sec,id,loss_pct,machine,name,source_roast_id,target_level,updated_at', pg_temp.keys(item);
  ASSERT item ->> 'source_roast_id' = '00000000-0000-4000-8000-000000000a21' AND (item ->> 'dev_pct')::numeric = 18.4, item::text;
  ASSERT (SELECT jsonb_array_length(t.val -> 'data' -> 'items') FROM t_res t WHERE name = 'profiles') = 1;

  item := (SELECT t.val -> 'data' FROM t_res t WHERE name = 'cupping');
  ASSERT pg_temp.keys(item) = 'ended_at,held_at,id,samples,title,updated_at', pg_temp.keys(item);
  ASSERT pg_temp.keys(item -> 'samples' -> 0) = 'id,label,results,roast_id', item::text;
  ASSERT pg_temp.keys(item -> 'samples' -> 0 -> 'results' -> 0) = 'cupped_at,defects,descriptors,scores,total_score', item::text;
  ASSERT item -> 'samples' -> 0 -> 'results' -> 0 -> 'descriptors' = '["jasmine"]' AND item::text NOT LIKE '%Kim%', item::text;
  ASSERT (SELECT jsonb_array_length(t.val -> 'data' -> 'items') FROM t_res t WHERE name = 'cuppings') = 4;

  item := (SELECT t.val -> 'data' FROM t_res t WHERE name = 'product');
  ASSERT pg_temp.keys(item) = 'bean_id,blend_id,id,is_active,name,net_weight_grams,sku,updated_at', pg_temp.keys(item);
  ASSERT (SELECT jsonb_array_length(t.val -> 'data' -> 'items') FROM t_res t WHERE name = 'products') = 1;

  r := (SELECT t.val -> 'data' FROM t_res t WHERE name = 'orders');
  ASSERT jsonb_array_length(r -> 'items') = 2, r::text;
  item := (SELECT i FROM jsonb_array_elements(r -> 'items') i WHERE i ->> 'platform_order_id' = 'N1');
  ASSERT pg_temp.keys(item) = 'fulfilled_at,id,order_lines,ordered_at,platform,platform_order_id,status,updated_at', pg_temp.keys(item);
  ASSERT pg_temp.keys(item -> 'order_lines' -> 0) = 'id,product_id,quantity,status,title', item::text;
  ASSERT r::text NOT LIKE '%Buyer%' AND r::text NOT LIKE '%99000%' AND r::text NOT LIKE '%49500%'
    AND r::text NOT LIKE '%secret%', 'buyer or amount leaked';

  r := (SELECT t.val -> 'data' FROM t_res t WHERE name = 'stock_green');
  ASSERT pg_temp.keys(r) = 'items' AND jsonb_array_length(r -> 'items') = 4, r::text;
  ASSERT r -> 'items' -> 0 = '{"name":"Bean 1","bean_id":"00000000-0000-4000-8000-000000000a01","on_hand_grams":48200,"low_stock_threshold_grams":5000}', r::text;
  ASSERT (SELECT t.val -> 'data' FROM t_res t WHERE name = 'stock_roasted')
    = '{"items":[{"bean_id":"00000000-0000-4000-8000-000000000a01","blend_id":null,"on_hand_grams":10260}]}';
  ASSERT (SELECT t.val -> 'data' FROM t_res t WHERE name = 'stock_products')
    = '{"items":[{"sku":"ETH-200","name":"Ethiopia 200g","is_active":true,"product_id":"00000000-0000-4000-8000-000000000a61","on_hand_units":12}]}';

  -- Curve key is built by the server; tsv_path only says a curve exists (H1).
  ASSERT (SELECT t.val FROM t_res t WHERE name = 'curve_ok')
    = jsonb_build_object('data', jsonb_build_object('key', 'profiles/' || a || '/00000000-0000-4000-8000-000000000a21.tsv'));
  ASSERT (SELECT t.val FROM t_res t WHERE name = 'curve_tampered') = '{"error":"curve_not_found"}';
  ASSERT (SELECT t.val FROM t_res t WHERE name = 'curve_none') = '{"error":"curve_not_found"}';
  ASSERT (SELECT t.val FROM t_res t WHERE name = 'curve_other') = '{"error":"not_found"}';

  FOREACH n IN ARRAY ARRAY['x_bean', 'x_blend', 'x_roast', 'x_profile', 'x_cupping', 'x_product', 'missing'] LOOP
    ASSERT (SELECT t.val FROM t_res t WHERE name = n) = '{"error":"not_found"}', n;
  END LOOP;
  FOREACH n IN ARRAY ARRAY['bad_array', 'bad_limit0', 'bad_limit101', 'bad_limit_str', 'bad_limit_frac',
    'bad_unknown_arg', 'bad_roast_filter_on_beans', 'bad_after', 'bad_after_partial', 'bad_since_date', 'bad_date',
    'bad_id', 'bad_get_extra', 'bad_plans_range', 'bad_plans_date', 'bad_plans_order', 'bad_stock_args', 'bad_op',
    'bad_empty_op', 'bad_null_op', 'inject_bean', 'inject_since'] LOOP
    ASSERT (SELECT t.val FROM t_res t WHERE name = n) = '{"error":"invalid_request"}', n || ': ' || (SELECT t.val FROM t_res t WHERE name = n);
  END LOOP;
  ASSERT (SELECT t.val -> 'data' -> 'items' FROM t_res t WHERE name = 'other_profile_filter') = '[]';
  -- Nothing of B's reached any A response.
  ASSERT NOT EXISTS (SELECT 1 FROM t_res t WHERE name NOT IN ('me_b') AND (t.val::text LIKE '%0000000000b2%'
    OR t.val::text LIKE '%-000000000b%' OR t.val::text LIKE '%B daily%' OR t.val::text LIKE '%B one-off%')), 'B data leaked';

  -- Plans: one-off, moved exception, cancelled date, rules from year 1 with the right phase.
  ASSERT (SELECT (t1.val #>> '{}')::timestamptz - (t0.val #>> '{}')::timestamptz FROM t_res t0, t_res t1
    WHERE t0.name = 'plans_t0' AND t1.name = 'plans_t1') < interval '1 second', 'plans too slow';
  r := (SELECT t.val -> 'data' FROM t_res t WHERE name = 'plans');
  ASSERT pg_temp.keys(r) = 'days', r::text;
  ASSERT (SELECT string_agg(d ->> 'date', ',' ORDER BY ord) FROM jsonb_array_elements(r -> 'days') WITH ORDINALITY x(d, ord))
    = (SELECT string_agg(to_char(x, 'YYYY-MM-DD'), ',' ORDER BY x) FROM (
        SELECT unnest('{2026-12-01,2026-12-03,2026-12-05,2026-12-06,2026-12-07}'::date[]) UNION
        SELECT public.expand_rrule_in_range('FREQ=WEEKLY;INTERVAL=2', '0001-01-01', '2026-12-01', '2026-12-07')) y(x)), r::text;
  ASSERT (SELECT string_agg(b ->> 'id', ',' ORDER BY b ->> 'id') FROM jsonb_array_elements(r -> 'days') d,
      jsonb_array_elements(d -> 'batches') b WHERE b ->> 'id' LIKE '00000000-0000-4000-8000-000000000a91:%')
    = '00000000-0000-4000-8000-000000000a91:2026-12-01,00000000-0000-4000-8000-000000000a91:2026-12-03,00000000-0000-4000-8000-000000000a91:2026-12-05,00000000-0000-4000-8000-000000000a91:2026-12-06,00000000-0000-4000-8000-000000000a91:2026-12-07', 'daily instances';
  ASSERT (SELECT d ->> 'date' FROM jsonb_array_elements(r -> 'days') d, jsonb_array_elements(d -> 'batches') b
    WHERE b ->> 'id' = '00000000-0000-4000-8000-000000000aa2') = '2026-12-03', 'moved exception';
  ASSERT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'days') d, jsonb_array_elements(d -> 'batches') b
    WHERE b ->> 'id' = '00000000-0000-4000-8000-000000000aa3'), 'cancelled shown';
  item := (SELECT b FROM jsonb_array_elements(r -> 'days') d, jsonb_array_elements(d -> 'batches') b
    WHERE b ->> 'id' = '00000000-0000-4000-8000-000000000aa1');
  ASSERT item = '{"id":"00000000-0000-4000-8000-000000000aa1","status":"pending","bean_id":"00000000-0000-4000-8000-000000000a01","blend_id":null,"profile_id":"00000000-0000-4000-8000-000000000a31","batch_count":3,"batch_size_kg":12,"target_roasted_kg":30.9}', item::text;
  ASSERT (SELECT (b ->> 'batch_count')::int FROM jsonb_array_elements(r -> 'days') d, jsonb_array_elements(d -> 'batches') b
    WHERE b ->> 'id' = '00000000-0000-4000-8000-000000000a91:2026-12-01') = 3, 'virtual batch_count';
  ASSERT (SELECT array_agg(substr(b ->> 'id', 38) ORDER BY 1) FROM jsonb_array_elements(r -> 'days') d,
      jsonb_array_elements(d -> 'batches') b WHERE b ->> 'id' LIKE '00000000-0000-4000-8000-000000000a92:%')
    IS NOT DISTINCT FROM (SELECT array_agg(to_char(x, 'YYYY-MM-DD') ORDER BY 1)
      FROM public.expand_rrule_in_range('FREQ=WEEKLY;INTERVAL=2', '0001-01-01', '2026-12-01', '2026-12-07') x), 'biweekly phase';
  ASSERT (SELECT array_agg(substr(b ->> 'id', 38) ORDER BY 1) FROM t_res t, jsonb_array_elements(t.val -> 'data' -> 'days') d,
      jsonb_array_elements(d -> 'batches') b WHERE t.name = 'plans_92' AND b ->> 'id' LIKE '00000000-0000-4000-8000-000000000a92:%')
    IS NOT DISTINCT FROM (SELECT array_agg(to_char(x, 'YYYY-MM-DD') ORDER BY 1)
      FROM public.expand_rrule_in_range('FREQ=WEEKLY;INTERVAL=2', '0001-01-01', '2026-12-01', '2027-03-03') x), 'biweekly phase 92';
  ASSERT (SELECT array_agg(substr(b ->> 'id', 38) ORDER BY 1) FROM t_res t, jsonb_array_elements(t.val -> 'data' -> 'days') d,
      jsonb_array_elements(d -> 'batches') b WHERE t.name = 'plans_92' AND b ->> 'id' LIKE '00000000-0000-4000-8000-000000000a93:%')
    = ARRAY['2026-12-28', '2027-01-28', '2027-02-28'], 'monthly unchanged';
  ASSERT pg_temp.keys(r -> 'days' -> 0) = 'batches,date';
END $$;

------------------------------------------------------------------------------------------
-- RESTRICTIVE policies, not only the owner filter: as firstcrack_mcp_data with A's claims,
-- B's rows stay hidden although A is a team member of B (M3).
------------------------------------------------------------------------------------------
SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true) \g /dev/null
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.recurrence_rules WHERE user_id = '00000000-0000-4000-8000-0000000000b2') = 1,
    'control: team member sees the team rule in the app';
END $$;
SET ROLE firstcrack_mcp_data;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"firstcrack_mcp_data","firstcrack_workspace_owner_id":"00000000-0000-4000-8000-0000000000b1"}', true) \g /dev/null
DO $$
DECLARE b uuid := '00000000-0000-4000-8000-0000000000b2';
BEGIN
  ASSERT (SELECT count(*) FROM public.recurrence_rules WHERE user_id = b) = 0, 'recurrence_rules';
  ASSERT (SELECT count(*) FROM public.roast_day_plans WHERE user_id = b) = 0, 'roast_day_plans';
  ASSERT (SELECT count(*) FROM public.roast_plan_batches WHERE id = '00000000-0000-4000-8000-000000000ba1') = 0, 'roast_plan_batches';
  ASSERT (SELECT count(*) FROM public.blends WHERE user_id = b) = 0, 'blends';
  ASSERT (SELECT count(*) FROM public.blend_components WHERE blend_id = '00000000-0000-4000-8000-000000000b11') = 0, 'blend_components';
  ASSERT (SELECT count(*) FROM public.roast_sessions WHERE user_id = b) = 0, 'roast_sessions';
  ASSERT (SELECT count(*) FROM public.roast_profiles WHERE user_id = b) = 0, 'roast_profiles';
  ASSERT (SELECT count(*) FROM public.cupping_events WHERE user_id = b) = 0, 'cupping_events';
  ASSERT (SELECT count(*) FROM public.cupping_samples WHERE user_id = b) = 0, 'cupping_samples';
  ASSERT (SELECT count(*) FROM public.cuppings WHERE user_id = b) = 0, 'cuppings';
  ASSERT (SELECT count(*) FROM public.recurrence_rules) = 3, 'own rules visible';
  ASSERT (SELECT count(*) FROM public.blend_components) = 3, 'own components visible';
  ASSERT (SELECT count(*) FROM public.roast_plan_batches) = 3, 'own batches visible';
  -- Columns outside the API stay unreadable.
  BEGIN PERFORM buyer_name FROM public.orders; RAISE EXCEPTION 'buyer_name readable';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM heater_events FROM public.roast_sessions; RAISE EXCEPTION 'heater_events readable';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM unit_price FROM public.order_lines; RAISE EXCEPTION 'unit_price readable';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
:as_admin

------------------------------------------------------------------------------------------
-- updated_at triggers and parent touches (design 3.2). now() is fixed for the transaction and
-- every fixture row starts at 2020-01-01.
------------------------------------------------------------------------------------------
UPDATE public.blends SET name = 'House 2' WHERE id = '00000000-0000-4000-8000-000000000a11';
UPDATE public.products SET name = 'Ethiopia 250g' WHERE id = '00000000-0000-4000-8000-000000000a61';
UPDATE public.cupping_events SET title = 'QC 2' WHERE id = '00000000-0000-4000-8000-000000000a41';
UPDATE public.orders SET status = 'preparing' WHERE id = '00000000-0000-4000-8000-000000000a71';
INSERT INTO public.blend_components(blend_id, bean_id, ratio_pct)
  VALUES ('00000000-0000-4000-8000-000000000a12', '00000000-0000-4000-8000-000000000a01', 100);
DELETE FROM public.blend_components WHERE blend_id = '00000000-0000-4000-8000-000000000a13';
INSERT INTO public.cupping_samples(event_id, user_id, label)
  VALUES ('00000000-0000-4000-8000-000000000a42', '00000000-0000-4000-8000-0000000000b1', 'Z');
INSERT INTO public.cuppings(user_id, sample_id, scores, total_score)
  VALUES ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-000000000a53', '{}', 82);
INSERT INTO public.order_lines(order_id, user_id, platform_line_id, title, quantity, status)
  VALUES ('00000000-0000-4000-8000-000000000a72', '00000000-0000-4000-8000-0000000000b1', 'L9', 'x', 1, 'active');
-- Deleting a parent cascades to children whose touch finds no parent: no error.
DELETE FROM public.cupping_events WHERE id = '00000000-0000-4000-8000-000000000a44';
DO $$ BEGIN
  ASSERT (SELECT updated_at FROM public.blends WHERE id = '00000000-0000-4000-8000-000000000a11') = now(), 'blends trigger';
  ASSERT (SELECT updated_at FROM public.products WHERE id = '00000000-0000-4000-8000-000000000a61') = now(), 'products trigger';
  ASSERT (SELECT updated_at FROM public.cupping_events WHERE id = '00000000-0000-4000-8000-000000000a41') = now(), 'cupping_events trigger';
  ASSERT (SELECT updated_at FROM public.orders WHERE id = '00000000-0000-4000-8000-000000000a71') = now(), 'orders trigger';
  ASSERT (SELECT updated_at FROM public.blends WHERE id = '00000000-0000-4000-8000-000000000a12') = now(), 'component insert touch';
  ASSERT (SELECT updated_at FROM public.blends WHERE id = '00000000-0000-4000-8000-000000000a13') = now(), 'component delete touch';
  ASSERT (SELECT updated_at FROM public.cupping_events WHERE id = '00000000-0000-4000-8000-000000000a42') = now(), 'sample touch';
  ASSERT (SELECT updated_at FROM public.cupping_events WHERE id = '00000000-0000-4000-8000-000000000a43') = now(), 'result touch';
  ASSERT (SELECT updated_at FROM public.orders WHERE id = '00000000-0000-4000-8000-000000000a72') = now(), 'line touch';
  -- Untouched rows keep their value.
  ASSERT (SELECT updated_at FROM public.blends WHERE id = '00000000-0000-4000-8000-000000000b11') = '2020-01-01T00:00:00Z', 'unrelated blend touched';
  -- One set_updated_at trigger per sync table.
  ASSERT (SELECT count(*) FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgfoid = 'public.set_updated_at()'::regprocedure
    AND t.tgrelid IN ('public.beans'::regclass, 'public.blends'::regclass, 'public.roast_sessions'::regclass,
      'public.roast_profiles'::regclass, 'public.cupping_events'::regclass, 'public.products'::regclass,
      'public.orders'::regclass)) = 7, 'set_updated_at trigger count';
END $$;

-- A read-only workspace: its child write that works today keeps working, the blend touch is
-- dropped instead of failing it, and the gate on the blend itself still holds.
SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b5","role":"authenticated"}', true) \g /dev/null
INSERT INTO public.blend_components(blend_id, bean_id, ratio_pct)
  VALUES ('00000000-0000-4000-8000-000000000e11', '00000000-0000-4000-8000-000000000a01', 100);
DO $$ BEGIN
  UPDATE public.blends SET name = 'x' WHERE id = '00000000-0000-4000-8000-000000000e11';
  RAISE EXCEPTION 'read-only gate missing';
EXCEPTION WHEN check_violation THEN
  ASSERT SQLERRM = 'read_only_plan', SQLERRM;
END $$;
:as_admin
DO $$ BEGIN
  ASSERT (SELECT updated_at FROM public.blends WHERE id = '00000000-0000-4000-8000-000000000e11') = '2020-01-01T00:00:00Z', 'gated touch applied';
  ASSERT (SELECT count(*) FROM public.blend_components WHERE blend_id = '00000000-0000-4000-8000-000000000e11') = 1, 'gated child write lost';
END $$;

-- Cascading deletes run the touches on parents that are going away: no error.
DELETE FROM public.beans WHERE id = '00000000-0000-4000-8000-000000000a01';
DELETE FROM auth.users WHERE id = :'A';
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.blends WHERE user_id = '00000000-0000-4000-8000-0000000000b1'), 'account delete left blends';
  ASSERT NOT EXISTS (SELECT 1 FROM public.orders WHERE user_id = '00000000-0000-4000-8000-0000000000b1'), 'account delete left orders';
END $$;

\echo open_api_read: all checks passed
ROLLBACK;
