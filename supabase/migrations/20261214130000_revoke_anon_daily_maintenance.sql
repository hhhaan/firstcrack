-- Close /rest/v1/rpc access to definer functions that only cron or triggers call.
-- Supabase default privileges grant EXECUTE on new public functions to anon and authenticated
-- by name, so the earlier REVOKE ... FROM PUBLIC left both roles able to call them.
--   - run_daily_inventory_maintenance walks every user and runs retention deletes.
--     pg_cron runs it as postgres.
--   - notify_signup_slack is a trigger function. EXECUTE is checked when the trigger is
--     created, not when it fires, so revoking it does not stop the trigger.
REVOKE EXECUTE ON FUNCTION
  public.run_daily_inventory_maintenance(),
  public.notify_signup_slack()
FROM anon, authenticated;
