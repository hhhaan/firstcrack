-- Limits on member-written data (20261225070000_oversized_member_data.sql).
-- Isolated local database only. Everything rolls back.
--   docker exec -i <local db container> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/oversized_member_data.sql
BEGIN;
INSERT INTO auth.users(id, email, aud, role, instance_id) VALUES
  ('f0000000-0000-4000-8000-000000000001','limits-owner@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
  ('f0000000-0000-4000-8000-000000000002','limits-other@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000');
INSERT INTO public.profiles(id) VALUES
  ('f0000000-0000-4000-8000-000000000001'), ('f0000000-0000-4000-8000-000000000002') ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET plan = 'team' WHERE id::text LIKE 'f0000000-%';

INSERT INTO public.beans(id, user_id, name) VALUES
  ('f1000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', 'Daily'),
  ('f1000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000001', 'Planned');
INSERT INTO public.roast_day_plans(id, user_id, date)
  VALUES ('f2000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', CURRENT_DATE);
INSERT INTO public.roast_plan_batches(id, plan_id, bean_id, bean_name, batch_size_kg, target_roasted_kg, yield_pct, status)
  VALUES ('f3000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001',
          'f1000000-0000-4000-8000-000000000002', 'Planned', 1, 3, 1, 'pending');

SELECT set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000001', true),
       set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

-- A rule stored before the migration must still be cancellable and must not block deleting its bean.
INSERT INTO public.beans(id, user_id, name)
  VALUES ('f1000000-0000-4000-8000-000000000003', 'f0000000-0000-4000-8000-000000000001', 'Old rule');
SET LOCAL session_replication_role = replica;
INSERT INTO public.recurrence_rules(id, user_id, rrule, dtstart, bean_id, bean_name)
  VALUES ('f4000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', 'FREQ=SECONDLY', CURRENT_DATE,
          'f1000000-0000-4000-8000-000000000003', 'old');
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  owner_id constant uuid := 'f0000000-0000-4000-8000-000000000001';
  rule text;
  rule_id uuid;
  reserved integer;
  horizon integer;
BEGIN
  DELETE FROM public.beans WHERE id = 'f1000000-0000-4000-8000-000000000003';
  UPDATE public.recurrence_rules SET status = 'cancelled' WHERE id = 'f4000000-0000-4000-8000-000000000001';
  ASSERT FOUND, 'an old rule can be cancelled';
  BEGIN
    UPDATE public.recurrence_rules SET rrule = 'FREQ=HOURLY' WHERE id = 'f4000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'accepted an updated rule';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Every form buildRRule produces, with and without the RRULE: prefix, and date parts of older clients.
  FOREACH rule IN ARRAY ARRAY[
    'RRULE:FREQ=DAILY', 'RRULE:FREQ=WEEKLY', 'RRULE:FREQ=WEEKLY;INTERVAL=2', 'RRULE:FREQ=MONTHLY',
    'RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20261225T145959Z', 'RRULE:FREQ=WEEKLY;COUNT=4', 'FREQ=WEEKLY',
    E'DTSTART:20261225T000000Z\nRRULE:FREQ=WEEKLY;COUNT=3', 'FREQ=WEEKLY;BYDAY=MO,TH;WKST=MO'
  ] LOOP
    INSERT INTO public.recurrence_rules(user_id, rrule, dtstart, bean_name)
      VALUES (owner_id, rule, CURRENT_DATE, 'x') RETURNING id INTO rule_id;
    UPDATE public.recurrence_rules SET "until" = CURRENT_DATE WHERE id = rule_id;
    ASSERT FOUND, 'an accepted rule must stay editable: ' || rule;
    DELETE FROM public.recurrence_rules WHERE id = rule_id;
  END LOOP;

  FOREACH rule IN ARRAY ARRAY[
    'FREQ=SECONDLY', 'FREQ=HOURLY', 'FREQ=YEARLY', 'FREQ=DAILY;BYHOUR=1,2', 'FREQ=DAILY;BYMINUTE=1', 'FREQ=DAILY;BYSECOND=1',
    'FREQ=DAILY;FREQ=SECONDLY', 'FREQ=DAILY;INTERVAL=0', 'FREQ=DAILY;COUNT=99999999', 'FREQ=DAILY;BYDAY=TU', E'FREQ=DAILY\nRRULE:FREQ=SECONDLY', '', 'junk'
  ] LOOP
    BEGIN
      INSERT INTO public.recurrence_rules(user_id, rrule, dtstart, bean_name) VALUES (owner_id, rule, CURRENT_DATE, 'x');
      RAISE EXCEPTION 'accepted rule: %', rule;
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;

  INSERT INTO public.recurrence_rules(user_id, rrule, dtstart, bean_id, bean_name, batch_size_kg, target_roasted_kg, yield_pct)
    VALUES (owner_id, 'RRULE:FREQ=DAILY', CURRENT_DATE, 'f1000000-0000-4000-8000-000000000001', 'Daily', 1, 1, 1);

  -- One occurrence a day, today included, and never more than 366 days ahead.
  FOREACH horizon IN ARRAY ARRAY[-5, 0, 28, 365, 366, 5000, 2147483647] LOOP
    SELECT reserved_grams INTO reserved
      FROM public.get_stock_summary_rows(owner_id, horizon, 'f1000000-0000-4000-8000-000000000001');
    ASSERT reserved = 1000 * (LEAST(GREATEST(horizon, 0), 366) + 1), format('horizon %s reserved %s', horizon, reserved);
  END LOOP;
  SELECT reserved_grams INTO reserved
    FROM public.get_stock_summary_rows(owner_id, NULL, 'f1000000-0000-4000-8000-000000000001');
  ASSERT reserved = 29000, 'a missing horizon uses the default';
  ASSERT public.get_user_stock_summaries(owner_id, 2147483647) = public.get_user_stock_summaries(owner_id, 366), 'user summaries';
  ASSERT public.get_bean_stock_summary('f1000000-0000-4000-8000-000000000001', 2147483647)
       = public.get_bean_stock_summary('f1000000-0000-4000-8000-000000000001', 366), 'bean summary';
  ASSERT public.get_bean_reserved_stock('f1000000-0000-4000-8000-000000000001', 2147483647) = 367000, 'bean reserved';
  PERFORM public.compute_inventory_alerts(owner_id, 2147483647);
  ASSERT (SELECT a.reserved_grams = 367000 FROM public.inventory_alerts a
          WHERE a.bean_id = 'f1000000-0000-4000-8000-000000000001' AND a.reason = 'schedule'), 'alerts';
END $$;

-- An exception planted in another workspace's plan must not hide an occurrence.
RESET ROLE;
SET LOCAL session_replication_role = replica;
INSERT INTO public.roast_day_plans(id, user_id, date)
  VALUES ('f2000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000002', CURRENT_DATE);
INSERT INTO public.roast_plan_batches(plan_id, recurrence_rule_id, original_date, scheduled_date, bean_name, batch_size_kg, target_roasted_kg, exception_type)
  SELECT 'f2000000-0000-4000-8000-000000000002', id, CURRENT_DATE, CURRENT_DATE, 'x', 1, 1, 'modified'
  FROM public.recurrence_rules WHERE bean_id = 'f1000000-0000-4000-8000-000000000001';
SET LOCAL session_replication_role = origin;
DO $$ BEGIN
  ASSERT (SELECT reserved_grams = 1000 FROM public.get_stock_summary_rows(
    'f0000000-0000-4000-8000-000000000001', 0, 'f1000000-0000-4000-8000-000000000001')), 'foreign exception counted';
END $$;

-- The daily job reads every workspace, so another tenant's session with this batch id must not count.
RESET ROLE;
SET LOCAL session_replication_role = replica;
INSERT INTO public.roast_sessions(user_id, weight_grams, status, plan_batch_id) VALUES
  ('f0000000-0000-4000-8000-000000000002', 1000, 'completed', 'f3000000-0000-4000-8000-000000000001');
SET LOCAL session_replication_role = origin;
DO $$ BEGIN
  ASSERT (SELECT reserved_grams = 3000 FROM public.get_stock_summary_rows(
    'f0000000-0000-4000-8000-000000000001', 28, 'f1000000-0000-4000-8000-000000000002')), 'foreign session counted';
END $$;
SET LOCAL session_replication_role = replica;
INSERT INTO public.roast_sessions(user_id, weight_grams, status, plan_batch_id) VALUES
  ('f0000000-0000-4000-8000-000000000001', 1000, 'completed', 'f3000000-0000-4000-8000-000000000001');
SET LOCAL session_replication_role = origin;
DO $$ BEGIN
  ASSERT (SELECT reserved_grams = 2000 FROM public.get_stock_summary_rows(
    'f0000000-0000-4000-8000-000000000001', 28, 'f1000000-0000-4000-8000-000000000002')), 'own session not counted';
END $$;

-- History edits.
CREATE FUNCTION public.limits_test_base_events() RETURNS jsonb LANGUAGE sql AS $$
  SELECT '[{"id":"c","type":"Charge","time_sec":0},{"id":"d","type":"Drop","time_sec":600}]'::jsonb
$$;
CREATE FUNCTION public.limits_test_notes(n integer) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_agg(jsonb_build_object('id', 'n' || i, 'type', 'Note', 'time_sec', i % 600, 'note', 'x')) FROM generate_series(1, n) i
$$;
INSERT INTO public.roast_sessions(id, user_id, weight_grams, status, roasted_at, events) VALUES
  ('f5000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', 1000, 'completed', now(), public.limits_test_base_events()),
  ('f5000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000001', 1000, 'completed', now(),
   public.limits_test_base_events() || public.limits_test_notes(6000) || jsonb_build_array(
     jsonb_build_object('id', 'long', 'type', 'Note', 'time_sec', 5, 'note', repeat('y', 20000))));
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  small constant uuid := 'f5000000-0000-4000-8000-000000000001';
  large constant uuid := 'f5000000-0000-4000-8000-000000000002';
  base constant jsonb := public.limits_test_base_events();
  stored jsonb;
  saved public.roast_sessions;
  attempt jsonb;
  steps jsonb;
  started timestamptz;
BEGIN
  FOREACH attempt IN ARRAY ARRAY[
    base || public.limits_test_notes(4999),
    base || jsonb_build_array(jsonb_build_object('id', 'n', 'type', 'Note', 'time_sec', 5, 'note', repeat('x', 10001))),
    base || (SELECT jsonb_agg(jsonb_build_object('id', 'n' || i, 'type', 'Note', 'time_sec', 5, 'note', repeat('x', 9000)))
             FROM generate_series(1, 120) i)
  ] LOOP
    BEGIN
      PERFORM public.update_roast_session_record(small, base, NULL, attempt, NULL, 210, 600, NULL);
      RAISE EXCEPTION 'oversized events accepted';
    EXCEPTION WHEN SQLSTATE 'PT422' THEN ASSERT SQLERRM = 'roast_record_invalid_events';
    END;
  END LOOP;

  SELECT jsonb_agg(jsonb_build_object('t', i, 'bt', 100, 'heater', 50)) INTO steps FROM generate_series(1, 1001) i;
  BEGIN
    PERFORM public.update_roast_session_record(small, base, NULL, base, steps, 210, 600, NULL);
    RAISE EXCEPTION 'oversized heat plan accepted';
  EXCEPTION WHEN SQLSTATE 'PT422' THEN ASSERT SQLERRM = 'roast_record_invalid_heater';
  END;

  -- At the limits the edit is saved, and the checks no longer grow with the square of the event count.
  started := clock_timestamp();
  saved := public.update_roast_session_record(small, base, NULL, base || public.limits_test_notes(4998), steps - 1000, 210, 600, NULL);
  ASSERT jsonb_array_length(saved.events) = 5000 AND jsonb_array_length(saved.heater_events) = 1000, 'limit edit saved';
  ASSERT clock_timestamp() - started < interval '3 seconds', 'edit too slow';

  -- A record stored above the limits stays editable, but may not grow.
  SELECT events INTO stored FROM public.roast_sessions WHERE id = large;
  saved := public.update_roast_session_record(
    large, stored, NULL, jsonb_set(stored, '{6002,time_sec}', '9'), NULL, 210, 600, NULL);
  ASSERT saved.events #>> '{6002,time_sec}' = '9', 'large record editable';
  BEGIN
    PERFORM public.update_roast_session_record(large, saved.events, NULL,
      saved.events || '[{"id":"more","type":"Note","time_sec":5,"note":"x"}]', NULL, 210, 600, NULL);
    RAISE EXCEPTION 'large record grew';
  EXCEPTION WHEN SQLSTATE 'PT422' THEN NULL;
  END;
END $$;

-- A heat plan stored above the limit may shrink but not grow.
RESET ROLE;
CREATE FUNCTION public.limits_test_steps(n integer) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_agg(jsonb_build_object('t', i, 'bt', 100, 'heater', 50)) FROM generate_series(1, n) i
$$;
UPDATE public.roast_sessions SET heater_events = public.limits_test_steps(1500) WHERE id = 'f5000000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
DO $$
DECLARE stored jsonb;
BEGIN
  SELECT events INTO stored FROM public.roast_sessions WHERE id = 'f5000000-0000-4000-8000-000000000002';
  PERFORM public.update_roast_session_record('f5000000-0000-4000-8000-000000000002', stored, public.limits_test_steps(1500),
    stored, public.limits_test_steps(1400), 210, 600, NULL);
  BEGIN
    PERFORM public.update_roast_session_record('f5000000-0000-4000-8000-000000000002', stored, public.limits_test_steps(1400),
      stored, public.limits_test_steps(1401), 210, 600, NULL);
    RAISE EXCEPTION 'large heat plan grew';
  EXCEPTION WHEN SQLSTATE 'PT422' THEN NULL;
  END;
END $$;

-- Thousands of stored long notes stay cheap to check.
RESET ROLE;
INSERT INTO public.roast_sessions(id, user_id, weight_grams, status, roasted_at, events) VALUES
  ('f5000000-0000-4000-8000-000000000003', 'f0000000-0000-4000-8000-000000000001', 1000, 'completed', now(),
   public.limits_test_base_events() || (SELECT jsonb_agg(jsonb_build_object(
     'id', 'l' || i, 'type', 'Note', 'time_sec', 5, 'note', repeat('z', 10016) || i)) FROM generate_series(1, 3000) i));
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  stored jsonb;
  started timestamptz;
BEGIN
  SELECT events INTO stored FROM public.roast_sessions WHERE id = 'f5000000-0000-4000-8000-000000000003';
  started := clock_timestamp();
  PERFORM public.update_roast_session_record('f5000000-0000-4000-8000-000000000003', stored, NULL,
    jsonb_set(stored, '{5,time_sec}', '9'), NULL, 210, 600, NULL);
  RAISE NOTICE 'long notes: %', clock_timestamp() - started;
  ASSERT clock_timestamp() - started < interval '5 seconds', 'long note check too slow';
END $$;
ROLLBACK;
