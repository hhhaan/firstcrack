-- Account deletion (delete-account Edge Function) removes auth.users, and the profile and
-- every owned row follow by cascade. Three foreign keys had no ON DELETE action, so a user
-- with a machine connection log or a Polar billing row could never be deleted.
-- machine_connection_logs predates the tracked migrations, hence IF EXISTS.
-- skip-grant-check: no new tables.

ALTER TABLE IF EXISTS public.machine_connection_logs
  DROP CONSTRAINT IF EXISTS machine_connection_logs_user_id_fkey,
  ADD CONSTRAINT machine_connection_logs_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- Polar stays the merchant of record and keeps the payment records. These two tables only
-- map the deleted account to its Polar customer and last subscription event.
ALTER TABLE IF EXISTS public.billing_customers
  DROP CONSTRAINT IF EXISTS billing_customers_user_id_fkey,
  ADD CONSTRAINT billing_customers_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE IF EXISTS public.polar_subscription_state
  DROP CONSTRAINT IF EXISTS polar_subscription_state_user_id_fkey,
  ADD CONSTRAINT polar_subscription_state_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
