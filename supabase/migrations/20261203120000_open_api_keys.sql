-- Open API keys: create, list, and delete from the web account page (/account/api-keys).
-- skip-grant-check: private.api_* stays revoked from anon and authenticated. The three public
-- RPCs grant EXECUTE to authenticated explicitly.
-- Calls with a key (private.api_key_hit, private.api_read, the firstcrack-api Edge Function)
-- come in a later migration. Design: docs/research/open-api-p0-design.md (2.2, 2.3).
--
-- firstcrack_api_keys owns the key tables and the RPCs, so a bug in an RPC reaches key rows and
-- the caller's own plan, never customer tables. Same role options as the MCP roles. The
-- WITH SET/INHERIT membership is for hosted Postgres 16+ (see 20261026120000).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'firstcrack_api_keys') THEN
    CREATE ROLE firstcrack_api_keys NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  IF current_setting('server_version_num')::integer >= 160000 THEN
    EXECUTE format('GRANT firstcrack_api_keys TO %I WITH SET TRUE, INHERIT TRUE', current_user);
  ELSE
    EXECUTE format('GRANT firstcrack_api_keys TO %I', current_user);
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS private;
GRANT USAGE ON SCHEMA private, public, extensions TO firstcrack_api_keys;
GRANT CREATE ON SCHEMA private TO firstcrack_api_keys;
GRANT EXECUTE ON FUNCTION public.request_user_id(), extensions.gen_random_bytes(integer) TO firstcrack_api_keys;

-- The plan check reads only the caller's own profile row. This policy needs a user JWT, so it
-- matches nothing on the later gateway path. Do not widen it to USING (true) there.
GRANT SELECT(id, plan) ON public.profiles TO firstcrack_api_keys;
CREATE POLICY api_keys_own_plan ON public.profiles FOR SELECT TO firstcrack_api_keys
  USING (id = public.request_user_id());

CREATE TABLE private.api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  hash text NOT NULL UNIQUE CHECK (hash ~ '^[0-9a-f]{64}$'),
  display_prefix text NOT NULL,
  display_suffix text NOT NULL,
  scope text NOT NULL DEFAULT 'read' CHECK (scope = 'read'),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE INDEX api_keys_owner_idx ON private.api_keys(workspace_owner_id, created_at DESC);

-- Issue log for the 24-hour limit. Deleting a key must not give the issue back.
CREATE TABLE private.api_key_issues (
  workspace_owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_key_issues_owner_idx ON private.api_key_issues(workspace_owner_id, created_at DESC);

ALTER TABLE private.api_keys OWNER TO firstcrack_api_keys;
ALTER TABLE private.api_key_issues OWNER TO firstcrack_api_keys;
ALTER TABLE private.api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.api_key_issues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.api_keys, private.api_key_issues FROM PUBLIC, anon, authenticated;

-- Plans that include the Open API (2026-11-27 decision). Same list as the MCP write gate.
CREATE FUNCTION private.api_key_plan_ok(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles
    WHERE id = p_user_id AND plan IN ('pro_plus', 'team', 'enterprise', 'tester'));
$$;

-- Shared guard: PostgREST calls only, signed-in non-anonymous user. session_user stays
-- 'authenticator' for every PostgREST request. A direct SQL session that sets JWT claims by hand
-- cannot act as another user through these RPCs.
CREATE FUNCTION private.api_key_caller() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.request_user_id();
  claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
BEGIN
  IF session_user <> 'authenticator' OR uid IS NULL
     OR coalesce((claims ->> 'is_anonymous')::boolean, false) THEN
    RAISE EXCEPTION 'api_key_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN uid;
END $$;

-- The public RPCs live in public so PostgREST exposes them. ALTER ... OWNER needs the new owner
-- to hold CREATE on the schema, so grant it only for the ownership change.
GRANT CREATE ON SCHEMA public TO firstcrack_api_keys;

CREATE FUNCTION public.create_api_key(p_name text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := private.api_key_caller();
  v_name text := btrim(p_name);
  secret text;
  new_id uuid;
  new_created timestamptz;
BEGIN
  IF NOT private.api_key_plan_ok(uid) THEN
    RAISE EXCEPTION 'insufficient_plan' USING ERRCODE = '42501';
  END IF;
  IF v_name IS NULL OR length(v_name) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'api_key_invalid_name' USING ERRCODE = '22023';
  END IF;
  -- Two tabs pressing Create at once must not get past the counts below together.
  PERFORM pg_advisory_xact_lock(hashtextextended('firstcrack.api_key:' || uid::text, 0));
  IF (SELECT count(*) FROM private.api_keys WHERE workspace_owner_id = uid) >= 10 THEN
    RAISE EXCEPTION 'api_key_limit' USING ERRCODE = '54000';
  END IF;
  DELETE FROM private.api_key_issues
    WHERE workspace_owner_id = uid AND created_at <= now() - interval '24 hours';
  IF (SELECT count(*) FROM private.api_key_issues WHERE workspace_owner_id = uid) >= 20 THEN
    RAISE EXCEPTION 'api_key_issue_limit' USING ERRCODE = '54000';
  END IF;

  -- 32 random bytes -> 43 base64url characters.
  secret := 'fcsk_live_' || rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  INSERT INTO private.api_keys(workspace_owner_id, name, hash, display_prefix, display_suffix)
    VALUES (uid, v_name, encode(sha256(convert_to(secret, 'UTF8')), 'hex'), left(secret, 14), right(secret, 4))
    RETURNING id, created_at INTO new_id, new_created;
  INSERT INTO private.api_key_issues(workspace_owner_id) VALUES (uid);

  -- The only place the secret appears. Named `secret` so Sentry's key-name scrubbing matches it.
  RETURN jsonb_build_object('id', new_id, 'secret', secret,
    'display', left(secret, 14) || '…' || right(secret, 4), 'created_at', new_created);
END $$;

-- No plan check: an owner below the plan still sees and deletes keys (M4).
CREATE FUNCTION public.list_api_keys() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := private.api_key_caller();
BEGIN
  RETURN jsonb_build_object(
    'can_create', private.api_key_plan_ok(uid),
    'keys', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name,
        'display', display_prefix || '…' || display_suffix,
        'created_at', created_at, 'last_used_at', last_used_at) ORDER BY created_at DESC)
      FROM private.api_keys WHERE workspace_owner_id = uid), '[]'::jsonb));
END $$;

-- Succeeds for a missing id too, so a caller cannot probe for another user's key.
CREATE FUNCTION public.delete_api_key(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := private.api_key_caller();
BEGIN
  DELETE FROM private.api_keys WHERE id = p_id AND workspace_owner_id = uid;
END $$;

ALTER FUNCTION private.api_key_plan_ok(uuid) OWNER TO firstcrack_api_keys;
ALTER FUNCTION private.api_key_caller() OWNER TO firstcrack_api_keys;
ALTER FUNCTION public.create_api_key(text) OWNER TO firstcrack_api_keys;
ALTER FUNCTION public.list_api_keys() OWNER TO firstcrack_api_keys;
ALTER FUNCTION public.delete_api_key(uuid) OWNER TO firstcrack_api_keys;
REVOKE CREATE ON SCHEMA public FROM firstcrack_api_keys;

-- Functions get EXECUTE for PUBLIC, and Supabase default privileges add anon, on creation.
REVOKE ALL ON FUNCTION private.api_key_plan_ok(uuid), private.api_key_caller()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_api_key(text), public.list_api_keys(), public.delete_api_key(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_api_key(text), public.list_api_keys(), public.delete_api_key(uuid)
  TO authenticated;

DO $$ BEGIN
  IF has_table_privilege('authenticated', 'private.api_keys', 'SELECT')
     OR has_table_privilege('anon', 'private.api_keys', 'SELECT') THEN
    RAISE EXCEPTION 'private.api_keys is readable outside its RPCs';
  END IF;
  IF has_function_privilege('anon', 'public.create_api_key(text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.list_api_keys()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.delete_api_key(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute an API key RPC';
  END IF;
  IF has_schema_privilege('firstcrack_api_keys', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'firstcrack_api_keys kept CREATE on public';
  END IF;
END $$;
