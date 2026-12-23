-- Daily inventory maintenance (20261224020000_isolate_inventory_maintenance.sql).
-- Isolated local database only. Everything rolls back.
--   docker exec -i <local db container> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/inventory_maintenance_isolation.sql
BEGIN;
SET LOCAL statement_timeout = '20s';
INSERT INTO auth.users(id, email, aud, role, instance_id)
SELECT ('f0000000-0000-4000-8000-00000000000' || n)::uuid, 'maintenance-' || n || '@x.test', 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' FROM generate_series(1, 4) n;
INSERT INTO public.profiles(id) SELECT ('f0000000-0000-4000-8000-00000000000' || n)::uuid FROM generate_series(1, 4) n
  ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET plan = 'team' WHERE id::text LIKE 'f0000000-%';
INSERT INTO public.beans(id, user_id, name)
SELECT ('f1000000-0000-4000-8000-00000000000' || n)::uuid, ('f0000000-0000-4000-8000-00000000000' || n)::uuid, 'Bean'
FROM generate_series(1, 4) n;

-- 1 is healthy with a reservation and no stock. 2 overflows a batch weight, 3 the ledger sum, 4 has an endless rule.
INSERT INTO public.recurrence_rules(user_id, bean_id, rrule, dtstart, batch_size_kg, target_roasted_kg, yield_pct) VALUES
  ('f0000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'FREQ=DAILY', CURRENT_DATE, 1, 0.8, 0.8),
  ('f0000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000002', 'FREQ=DAILY', CURRENT_DATE, 1000000000, 1, 0.8),
  ('f0000000-0000-4000-8000-000000000004', 'f1000000-0000-4000-8000-000000000004', 'FREQ=DAILY', '-infinity', 1, 0.8, 0.8);
INSERT INTO public.bean_stock_events(user_id, bean_id, delta_grams, event_type) VALUES
  ('f0000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000003', 2000000000, 'adjustment'),
  ('f0000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000003', 2000000000, 'adjustment');
INSERT INTO public.inventory_alert_runs(id, started_at, status)
  VALUES ('f2000000-0000-4000-8000-000000000001', now() - interval '91 days', 'success');

SELECT public.run_daily_inventory_maintenance();

DO $$
DECLARE run public.inventory_alert_runs;
BEGIN
  SELECT * INTO run FROM public.inventory_alert_runs WHERE started_at = now();
  ASSERT run.status = 'error' AND run.finished_at IS NOT NULL, 'failure recorded';
  ASSERT run.error_message LIKE '2 failed; first f0000000-%', run.error_message;
  ASSERT EXISTS (SELECT 1 FROM public.inventory_alerts WHERE user_id = 'f0000000-0000-4000-8000-000000000001' AND reason = 'schedule'),
    'healthy user still gets alerts';
  ASSERT NOT EXISTS (SELECT 1 FROM public.inventory_alert_runs WHERE id = 'f2000000-0000-4000-8000-000000000001'),
    'retention still runs';

  -- Same dates as before for ordinary rules.
  ASSERT ARRAY(SELECT public.expand_rrule_in_range('FREQ=DAILY', '2026-01-01', '2026-03-01', '2026-03-03'))
    = ARRAY['2026-03-01', '2026-03-02', '2026-03-03']::date[];
  ASSERT ARRAY(SELECT public.expand_rrule_in_range('FREQ=WEEKLY', '2026-01-01', '2026-01-09', '2026-01-22'))
    = ARRAY['2026-01-15', '2026-01-22']::date[];
  ASSERT ARRAY(SELECT public.expand_rrule_in_range('FREQ=WEEKLY;INTERVAL=2', '2026-01-01', '2026-01-02', '2026-02-10', '2026-01-29'))
    = ARRAY['2026-01-15', '2026-01-29']::date[];
  ASSERT ARRAY(SELECT public.expand_rrule_in_range('FREQ=WEEKLY', '2026-01-15', '2026-01-01', '2026-01-22'))
    = ARRAY['2026-01-15', '2026-01-22']::date[];
  ASSERT ARRAY(SELECT public.expand_rrule_in_range('FREQ=MONTHLY', '2026-01-31', '2026-02-01', '2026-04-30'))
    = ARRAY['2026-02-28', '2026-03-28', '2026-04-28']::date[];

  ASSERT NOT has_function_privilege('anon', 'public.expand_rrule_in_range(text,date,date,date,date)', 'execute');
  ASSERT has_function_privilege('authenticated', 'public.expand_rrule_in_range(text,date,date,date,date)', 'execute');
  ASSERT has_function_privilege('service_role', 'public.expand_rrule_in_range(text,date,date,date,date)', 'execute');
  ASSERT has_function_privilege('firstcrack_mcp_data', 'public.expand_rrule_in_range(text,date,date,date,date)', 'execute');
END $$;
ROLLBACK;
