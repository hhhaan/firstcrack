-- A client cannot restart its trial or quota through its profile row (20261224060000_profile_trial_anchor.sql).
-- Isolated local database only. Everything rolls back.
--   docker exec -i <local db container> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/profile_trial_anchor.sql
BEGIN;
INSERT INTO auth.users(id, email, aud, role, instance_id) VALUES
  ('f0000000-0000-4000-8000-000000000001','trial-a@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
  ('f0000000-0000-4000-8000-000000000002','trial-b@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000');
INSERT INTO public.profiles(id) VALUES ('f0000000-0000-4000-8000-000000000001') ON CONFLICT (id) DO NOTHING;
-- Account b has no profile, so its client may still create the first one.
DELETE FROM public.profiles WHERE id = 'f0000000-0000-4000-8000-000000000002';

-- An expired trial with one used batch. Server sessions can still write both columns.
UPDATE public.profiles SET created_at = '2026-01-01T00:00:00Z', country_code = 'KR'
  WHERE id = 'f0000000-0000-4000-8000-000000000001';
INSERT INTO private.roast_charge_batches(session_id, user_id, state)
  VALUES ('f1000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', 'completed');
DO $$ BEGIN
  ASSERT (SELECT created_at = '2026-01-01T00:00:00Z' AND country_code = 'KR' FROM public.profiles
          WHERE id = 'f0000000-0000-4000-8000-000000000001'), 'server session writes both columns';
END $$;

SELECT set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000001', true),
       set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE me constant uuid := 'f0000000-0000-4000-8000-000000000001'; p public.profiles;
BEGIN
  -- A client that sends the whole row saves its own fields; the server-owned ones are ignored.
  UPDATE public.profiles SET display_name = 'Alex', created_at = '2099-01-01', country_code = 'US', plan = 'team'
    WHERE id = me RETURNING * INTO p;
  ASSERT p.display_name = 'Alex', 'own field saved';
  ASSERT p.created_at = '2026-01-01T00:00:00Z', 'created_at frozen on update';
  ASSERT p.country_code = 'KR', 'country_code frozen on update';
  ASSERT p.plan = 'trial', 'plan frozen on update';

  INSERT INTO public.profiles(id, display_name, created_at, country_code) VALUES (me, 'Sam', '2099-01-01', 'US')
    ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name, created_at = EXCLUDED.created_at,
      country_code = EXCLUDED.country_code
    RETURNING * INTO p;
  ASSERT p.display_name = 'Sam' AND p.created_at = '2026-01-01T00:00:00Z' AND p.country_code = 'KR', 'upsert keeps the anchor';

  BEGIN
    DELETE FROM public.profiles WHERE id = me;
    RAISE EXCEPTION 'client profile delete accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.profiles(id) VALUES (me);
    RAISE EXCEPTION 'client profile re-insert accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  -- Moving the row to another id would leave the ledger behind.
  BEGIN
    UPDATE public.profiles SET id = 'f0000000-0000-4000-8000-000000000002' WHERE id = me;
    RAISE EXCEPTION 'client profile id change accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

DO $$ DECLARE u record; BEGIN
  SELECT * INTO u FROM private.roast_charge_usage('f0000000-0000-4000-8000-000000000001');
  ASSERT u.denial_code = 'trial_expired' AND u.used_batches = 1, 'trial still expired with its usage';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.profiles'::regclass AND polcmd = 'd'), 'no delete policy';
  ASSERT NOT has_table_privilege('anon', 'public.profiles', 'DELETE'), 'anon has no delete grant';
END $$;

-- The first profile of an account without one starts now, whatever the client sends.
SELECT set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000002', true),
       set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE p public.profiles; BEGIN
  INSERT INTO public.profiles(id, created_at, country_code)
    VALUES ('f0000000-0000-4000-8000-000000000002', '2099-01-01', 'US') RETURNING * INTO p;
  ASSERT p.created_at = now() AND p.country_code IS NULL, 'insert is pinned';
END $$;
RESET ROLE;

-- Account deletion: Auth removes the user, and the profile and ledger cascade.
SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
DELETE FROM auth.users WHERE id = 'f0000000-0000-4000-8000-000000000001';
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = 'f0000000-0000-4000-8000-000000000001'), 'profile deleted';
  ASSERT NOT EXISTS (SELECT 1 FROM private.roast_charge_batches WHERE user_id = 'f0000000-0000-4000-8000-000000000001'), 'ledger deleted';
END $$;
ROLLBACK;
