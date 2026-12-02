-- Close the holes the hosted security advisor reported on 2026-12-02.

-- 1. public.active_subscriptions was a SECURITY DEFINER view over subscriptions, so it ignored
--    the caller's RLS. anon could SELECT it, and authenticated could INSERT/UPDATE/DELETE it
--    (a single-table view is auto-updatable, so writes reached subscriptions as the owner).
--    Nothing in the app or edge functions reads it, and it was created outside migrations.
DROP VIEW IF EXISTS public.active_subscriptions;

-- 2. SECURITY DEFINER functions that anyone could call through /rest/v1/rpc.
--    - Trigger and event-trigger functions: EXECUTE is checked when the trigger is created,
--      not when it fires, so revoking it does not stop the triggers.
--    - profile_write_error is only called from other SECURITY DEFINER functions, which run as
--      the owner. Called directly, it told anon any user's plan and write state.
--    - compute_inventory_alerts_for_all_users walks every user. pg_cron runs it as postgres.
--    Functions grant EXECUTE to PUBLIC by default, so PUBLIC is revoked too.
REVOKE EXECUTE ON FUNCTION
  public.compute_inventory_alerts_for_all_users(integer),
  public.profile_write_error(uuid),
  public.add_bean_stock_on_purchase(),
  public.deduct_bean_stock_on_roast(),
  public.enforce_batch_gate(),
  public.enforce_profile_writable(),
  public.enforce_profile_writable_plan_batch(),
  public.handle_new_user()
FROM PUBLIC, anon, authenticated;

-- rls_auto_enable exists only on the hosted project (created outside migrations).
DO $$
BEGIN
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
  END IF;
END
$$;

-- 3. Pin search_path on functions that inherited the caller's. The value matches the default
--    role search_path ("$user" has no schema here), so name resolution does not change.
ALTER FUNCTION public.get_product_current_stock(uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.insert_product_stock_events_batch(jsonb) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.fulfill_order(uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.calc_plan_batch_count(numeric, numeric, numeric, integer) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.expand_rrule_in_range(text, date, date, date, date) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.set_updated_at() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.deduct_bean_stock_on_roast() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.add_bean_stock_on_purchase() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.replace_blend_components(uuid, jsonb) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.create_order(jsonb, jsonb) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.upsert_roasted_inbound(uuid, uuid, integer, boolean) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.insert_roasted_stock_events_batch(jsonb) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.get_user_roasted_stock(uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.insert_packaging_op(jsonb, jsonb) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.insert_stock_events_batch(jsonb, jsonb) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.cancel_order(uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.delete_roast_session(uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.protect_profiles_billing_columns() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.check_blend_ratio_sum() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.get_bean_current_stock(uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.get_bean_available_stock(uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.roast_deduction_blocked(uuid) SET search_path = public, extensions, pg_temp;
