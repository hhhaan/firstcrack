-- Definer functions that only cron or triggers call (20261214130000_revoke_anon_daily_maintenance.sql).
-- Isolated local database only. Read-only checks.
--   docker exec -i <local db container> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/definer_cron_execute.sql
DO $$ BEGIN
  ASSERT NOT has_function_privilege('anon', 'public.run_daily_inventory_maintenance()', 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', 'public.run_daily_inventory_maintenance()', 'EXECUTE');
  ASSERT has_function_privilege('service_role', 'public.run_daily_inventory_maintenance()', 'EXECUTE');
  ASSERT has_function_privilege('postgres', 'public.run_daily_inventory_maintenance()', 'EXECUTE');
  ASSERT NOT has_function_privilege('anon', 'public.notify_signup_slack()', 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', 'public.notify_signup_slack()', 'EXECUTE');
END $$;
