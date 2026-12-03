-- Open API key RPCs (20261203120000_open_api_keys.sql).
-- Run on a local stack as a superuser, so the file can switch to `authenticator` the way PostgREST
-- connects. Everything rolls back.
--   docker exec -i <local db container> psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < supabase/tests/open_api_keys.sql
\set owner '00000000-0000-4000-8000-0000000000a1'
\set other '00000000-0000-4000-8000-0000000000a2'
\set as_owner 'SET SESSION AUTHORIZATION authenticator; SET ROLE authenticated; SELECT set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}'', true) \\g /dev/null'
\set as_other 'SET SESSION AUTHORIZATION authenticator; SET ROLE authenticated; SELECT set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a2","role":"authenticated"}'', true) \\g /dev/null'
-- as_admin clears the claims too: protect_profiles_billing_columns keeps the old plan while auth.uid() is set.
\set as_admin 'RESET ROLE; RESET SESSION AUTHORIZATION; SELECT set_config(''request.jwt.claims'', '''', true) \\g /dev/null'

BEGIN;
INSERT INTO auth.users(id, email, aud, role)
  VALUES (:'owner', 'api-owner@example.test', 'authenticated', 'authenticated'),
         (:'other', 'api-other@example.test', 'authenticated', 'authenticated');
INSERT INTO public.profiles(id) VALUES (:'owner'), (:'other') ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET plan = 'pro_plus' WHERE id = :'owner';
UPDATE public.profiles SET plan = 'pro' WHERE id = :'other';

-- A session that is not PostgREST cannot act as a user by setting claims.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true) \g /dev/null
DO $$ BEGIN
  PERFORM public.create_api_key('direct');
  RAISE EXCEPTION 'direct SQL call accepted';
EXCEPTION WHEN insufficient_privilege THEN
  ASSERT SQLERRM = 'api_key_forbidden', SQLERRM;
END $$;

-- Create, the secret's shape, and the list.
:as_owner
DO $$
DECLARE r jsonb; l jsonb;
BEGIN
  r := public.create_api_key('  ERP integration  ');
  ASSERT r ->> 'secret' ~ '^fcsk_live_[A-Za-z0-9_-]{43}$', r ->> 'secret';
  ASSERT r ->> 'display' = left(r ->> 'secret', 14) || '…' || right(r ->> 'secret', 4), r ->> 'display';
  PERFORM set_config('test.secret', r ->> 'secret', true);
  l := public.list_api_keys();
  ASSERT (l ->> 'can_create')::boolean, 'pro_plus cannot create';
  ASSERT jsonb_array_length(l -> 'keys') = 1;
  ASSERT l -> 'keys' -> 0 ->> 'name' = 'ERP integration', 'name not trimmed';
  ASSERT NOT (l -> 'keys' -> 0) ? 'secret' AND NOT (l -> 'keys' -> 0) ? 'hash', 'list leaks key material';
END $$;
DO $$
DECLARE bad text;
BEGIN
  FOREACH bad IN ARRAY ARRAY['', '   ', repeat('a', 61)] LOOP
    BEGIN
      PERFORM public.create_api_key(bad);
      RAISE EXCEPTION 'bad name accepted: %', bad;
    EXCEPTION WHEN invalid_parameter_value THEN
      ASSERT SQLERRM = 'api_key_invalid_name', SQLERRM;
    END;
  END LOOP;
  BEGIN
    PERFORM public.create_api_key(NULL);
    RAISE EXCEPTION 'null name accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END $$;
-- authenticated cannot read the key table directly.
DO $$ BEGIN
  PERFORM 1 FROM private.api_keys;
  RAISE EXCEPTION 'authenticated read private.api_keys';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;

-- Only the hash is stored.
:as_admin
DO $$ BEGIN
  ASSERT (SELECT hash FROM private.api_keys WHERE workspace_owner_id = '00000000-0000-4000-8000-0000000000a1')
    = encode(sha256(convert_to(current_setting('test.secret'), 'UTF8')), 'hex'), 'stored hash mismatch';
  ASSERT NOT EXISTS (SELECT 1 FROM private.api_keys k
    WHERE to_jsonb(k)::text LIKE '%' || current_setting('test.secret') || '%'), 'secret stored';
END $$;

-- At most 10 keys.
:as_owner
-- The failing call sits in its own block: a caught exception rolls back everything in its block.
DO $$ BEGIN
  FOR i IN 2..10 LOOP PERFORM public.create_api_key('key ' || i); END LOOP;
  BEGIN
    PERFORM public.create_api_key('key 11');
    RAISE EXCEPTION '11th key accepted';
  EXCEPTION WHEN program_limit_exceeded THEN
    ASSERT SQLERRM = 'api_key_limit', SQLERRM;
  END;
  ASSERT jsonb_array_length(public.list_api_keys() -> 'keys') = 10;
END $$;

-- At most 20 issues in 24 hours, and deleting does not give issues back.
DO $$
DECLARE k jsonb;
BEGIN
  FOR k IN SELECT * FROM jsonb_array_elements(public.list_api_keys() -> 'keys') LOOP
    PERFORM public.delete_api_key((k ->> 'id')::uuid);
  END LOOP;
  ASSERT jsonb_array_length(public.list_api_keys() -> 'keys') = 0, 'delete left keys';
  FOR i IN 11..20 LOOP PERFORM public.create_api_key('key ' || i); END LOOP;
  PERFORM public.delete_api_key((public.list_api_keys() -> 'keys' -> 0 ->> 'id')::uuid);
  BEGIN
    PERFORM public.create_api_key('key 21');
    RAISE EXCEPTION '21st issue accepted';
  EXCEPTION WHEN program_limit_exceeded THEN
    ASSERT SQLERRM = 'api_key_issue_limit', SQLERRM;
  END;
END $$;
SELECT set_config('test.owner_key', public.list_api_keys() -> 'keys' -> 0 ->> 'id', true) \g /dev/null

-- Issues older than 24 hours stop counting.
:as_admin
UPDATE private.api_key_issues SET created_at = now() - interval '25 hours'
  WHERE workspace_owner_id = :'owner';
:as_owner
DO $$ BEGIN PERFORM public.create_api_key('after a day'); END $$;

-- Pro (below Pro+): cannot create, sees an empty list, and cannot touch the owner's key.
:as_other
DO $$
DECLARE l jsonb := public.list_api_keys();
BEGIN
  ASSERT NOT (l ->> 'can_create')::boolean AND jsonb_array_length(l -> 'keys') = 0, l::text;
  BEGIN
    PERFORM public.create_api_key('pro key');
    RAISE EXCEPTION 'pro plan created a key';
  EXCEPTION WHEN insufficient_privilege THEN
    ASSERT SQLERRM = 'insufficient_plan', SQLERRM;
  END;
  PERFORM public.delete_api_key(current_setting('test.owner_key')::uuid);
END $$;
:as_admin
DO $$ BEGIN
  ASSERT EXISTS (SELECT 1 FROM private.api_keys WHERE id = current_setting('test.owner_key')::uuid),
    'another user deleted the key';
END $$;

-- Owner drops below Pro+: still lists and deletes, cannot create.
UPDATE public.profiles SET plan = 'pro' WHERE id = :'owner';
:as_owner
DO $$
DECLARE l jsonb := public.list_api_keys();
BEGIN
  ASSERT NOT (l ->> 'can_create')::boolean AND jsonb_array_length(l -> 'keys') > 0, l::text;
  PERFORM public.delete_api_key(current_setting('test.owner_key')::uuid);
  ASSERT jsonb_array_length(public.list_api_keys() -> 'keys') = jsonb_array_length(l -> 'keys') - 1;
END $$;

-- Anonymous sign-ins are refused.
:as_admin
UPDATE public.profiles SET plan = 'pro_plus' WHERE id = :'owner';
SET SESSION AUTHORIZATION authenticator;
SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","is_anonymous":true}', true) \g /dev/null
DO $$ BEGIN
  PERFORM public.list_api_keys();
  RAISE EXCEPTION 'anonymous user accepted';
EXCEPTION WHEN insufficient_privilege THEN
  ASSERT SQLERRM = 'api_key_forbidden', SQLERRM;
END $$;

-- anon cannot call the RPCs at all.
SET ROLE anon;
DO $$ BEGIN
  PERFORM public.list_api_keys();
  RAISE EXCEPTION 'anon executed list_api_keys';
EXCEPTION WHEN insufficient_privilege THEN
  ASSERT SQLERRM LIKE 'permission denied%', SQLERRM;
END $$;

:as_admin
\echo open_api_keys: all checks passed
ROLLBACK;
