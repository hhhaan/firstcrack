-- Account deletion cascade (20261219120000_account_deletion_foreign_keys.sql).
-- Isolated local database only. Everything rolls back.
--   docker exec -i <local db container> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/account_deletion_cascade.sql
BEGIN;
INSERT INTO auth.users(id, email, aud, role, instance_id) VALUES
  ('d0000000-0000-4000-8000-000000000001','delete-a@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
  ('d0000000-0000-4000-8000-000000000002','delete-b@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000');

-- The three rows whose foreign keys used to block deletion. Account b gets a log too.
INSERT INTO public.machine_connection_logs(user_id, roaster_key, protocol) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'test', 'modbus'),
  ('d0000000-0000-4000-8000-000000000002', 'test', 'modbus');
INSERT INTO public.billing_customers(polar_organization_id, polar_customer_id, user_id)
  VALUES ('3b6494cb-8248-47d1-a5f2-65ff7ca9b8a8', 'cus_delete_test', 'd0000000-0000-4000-8000-000000000001');
INSERT INTO public.polar_subscription_state(polar_organization_id, polar_subscription_id, user_id, payload, event_at)
  VALUES ('3b6494cb-8248-47d1-a5f2-65ff7ca9b8a8', 'sub_delete_test', 'd0000000-0000-4000-8000-000000000001', '{}', now());

-- A profile made from a session: roast_profiles.source_session_id is ON DELETE RESTRICT, and both
-- rows go in the same cascade.
INSERT INTO public.roast_sessions(id, user_id, weight_grams)
  VALUES ('d1000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 1000);
INSERT INTO public.roast_profiles(user_id, name, target_level, source_session_id)
  VALUES ('d0000000-0000-4000-8000-000000000001', 'Delete test', 'Medium', 'd1000000-0000-4000-8000-000000000001');

DELETE FROM auth.users WHERE id = 'd0000000-0000-4000-8000-000000000001';

DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = 'd0000000-0000-4000-8000-000000000001'), 'profile deleted';
  ASSERT NOT EXISTS (SELECT 1 FROM public.machine_connection_logs WHERE user_id = 'd0000000-0000-4000-8000-000000000001'), 'connection logs deleted';
  ASSERT NOT EXISTS (SELECT 1 FROM public.billing_customers WHERE user_id = 'd0000000-0000-4000-8000-000000000001'), 'billing customer deleted';
  ASSERT NOT EXISTS (SELECT 1 FROM public.polar_subscription_state WHERE user_id = 'd0000000-0000-4000-8000-000000000001'), 'subscription state deleted';
  ASSERT NOT EXISTS (SELECT 1 FROM public.roast_sessions WHERE user_id = 'd0000000-0000-4000-8000-000000000001'), 'sessions deleted';
  ASSERT NOT EXISTS (SELECT 1 FROM public.roast_profiles WHERE user_id = 'd0000000-0000-4000-8000-000000000001'), 'profiles deleted';
  ASSERT EXISTS (SELECT 1 FROM public.profiles WHERE id = 'd0000000-0000-4000-8000-000000000002'), 'other account untouched';
  ASSERT EXISTS (SELECT 1 FROM public.machine_connection_logs WHERE user_id = 'd0000000-0000-4000-8000-000000000002'), 'other account log kept';
END $$;
ROLLBACK;
