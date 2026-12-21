-- Trial clock and self-delete guard on profiles (20261214140000_profiles_trial_clock_guard.sql).
-- Isolated local database only. Everything rolls back.
--   docker exec -i <local db container> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/profiles_trial_clock_guard.sql
BEGIN;
INSERT INTO auth.users(id, email, aud, role, instance_id) VALUES
  ('a0000000-0000-4000-8000-000000000001','clock-a@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
  ('a0000000-0000-4000-8000-000000000002','clock-b@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
  ('a0000000-0000-4000-8000-000000000003','clock-c@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000');
UPDATE public.profiles SET plan = 'trial', created_at = now() - interval '30 days'
  WHERE id = 'a0000000-0000-4000-8000-000000000001';
DELETE FROM public.profiles WHERE id = 'a0000000-0000-4000-8000-000000000003';
DO $$ BEGIN
  ASSERT public.profile_write_error('a0000000-0000-4000-8000-000000000001') = 'trial_expired', 'fixture trial is expired';
END $$;

-- Expired trial user tries to restart the trial clock.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
UPDATE public.profiles SET created_at = now(), display_name = 'Renamed'
  WHERE id = 'a0000000-0000-4000-8000-000000000001';
INSERT INTO public.profiles(id, created_at) VALUES ('a0000000-0000-4000-8000-000000000001', now())
  ON CONFLICT (id) DO UPDATE SET created_at = excluded.created_at;
DO $$
DECLARE n integer;
BEGIN
  ASSERT (SELECT created_at FROM public.profiles WHERE id = 'a0000000-0000-4000-8000-000000000001')
    = now() - interval '30 days', 'client cannot rewrite created_at';
  ASSERT (SELECT display_name FROM public.profiles WHERE id = 'a0000000-0000-4000-8000-000000000001')
    = 'Renamed', 'harmless profile columns stay client-writable';
  DELETE FROM public.profiles WHERE id = 'a0000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 0, 'client cannot delete its own profile';
END $$;

-- A missing profile recreated by the client starts its trial now, not at a chosen date.
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
INSERT INTO public.profiles(id, created_at) VALUES ('a0000000-0000-4000-8000-000000000003', now() + interval '1 year');
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT created_at FROM public.profiles WHERE id = 'a0000000-0000-4000-8000-000000000003') = now(),
    'client insert cannot choose created_at';
  ASSERT EXISTS (SELECT 1 FROM public.profiles WHERE id = 'a0000000-0000-4000-8000-000000000001'), 'profile survives';
  ASSERT public.profile_write_error('a0000000-0000-4000-8000-000000000001') = 'trial_expired', 'trial stays expired';
END $$;

-- Service role keeps full control.
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
DO $$
DECLARE n integer;
BEGIN
  UPDATE public.profiles SET created_at = now() - interval '1 day'
    WHERE id = 'a0000000-0000-4000-8000-000000000001';
  ASSERT (SELECT created_at FROM public.profiles WHERE id = 'a0000000-0000-4000-8000-000000000001')
    = now() - interval '1 day', 'service role can update created_at';
  DELETE FROM public.profiles WHERE id = 'a0000000-0000-4000-8000-000000000002';
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 1, 'service role can delete a profile';
END $$;
RESET ROLE;
ROLLBACK;
