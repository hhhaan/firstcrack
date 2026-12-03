-- Open API read path: per-minute call limits, the key check, and the read dispatcher that the
-- firstcrack-api Edge Function calls. Contract: supabase/functions/firstcrack-api/CONTRACT.md.
-- Design: docs/research/open-api-p0-design.md (2.2, 2.4, 3.2, 3.3, 5).
-- skip-grant-check: private.api_* stays revoked from anon and authenticated. Nothing here is a
-- PostgREST RPC; the Edge Function reaches these functions over a gateway LOGIN credential.
--
-- The gateway LOGIN role for the API (member of firstcrack_mcp_gateway only) and its timeouts
-- are created by the operator, not here:
--   ALTER ROLE <api login> SET lock_timeout = '1s';
--   ALTER ROLE <api login> SET statement_timeout = '5s';
--   ALTER ROLE <api login> SET idle_in_transaction_session_timeout = '5s';
-- It must not be a member of firstcrack_api_keys, firstcrack_mcp_data, firstcrack_mcp_store,
-- firstcrack_mcp_writer, service_role or authenticated (checked by _shared/mcp-oauth/postgres.ts).
--
-- roasted_from / roasted_to are read as Asia/Seoul calendar dates (user decision 2026-12-03).
-- No workspace timezone is stored, so this is one constant (API_DATE_TZ in private.api_read).

-- 1. Call limit counters (design 2.2). One-minute windows, so nothing needs cleanup.
ALTER TABLE private.api_keys
  ADD COLUMN rl_window timestamptz,
  ADD COLUMN rl_count integer NOT NULL DEFAULT 0;

-- Per-workspace counter. A counter on the key row alone resets on "delete and reissue" and grows
-- with every extra key (M1).
CREATE TABLE private.api_owner_limits (
  workspace_owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  rl_window timestamptz NOT NULL,
  rl_count integer NOT NULL DEFAULT 0
);
ALTER TABLE private.api_owner_limits OWNER TO firstcrack_api_keys;
ALTER TABLE private.api_owner_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.api_owner_limits FROM PUBLIC, anon, authenticated;

-- 2. First call per request, in its own short transaction. One atomic UPDATE per counter and no
-- lock held while reading anything else (H2). The plan is not checked here, so a downgraded key
-- is still counted (M1). Never raises for expected cases.
CREATE FUNCTION private.api_key_hit(p_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  KEY_LIMIT_PER_MINUTE CONSTANT integer := 60;         -- 2026-11-27 decision
  WORKSPACE_LIMIT_PER_MINUTE CONSTANT integer := 180;  -- 2026-12-03 decision
  v_window timestamptz := date_trunc('minute', now());
  v_retry integer;
  v_owner uuid;
  v_key_count integer;
  v_owner_count integer;
BEGIN
  v_retry := greatest(1, least(60, ceil(extract(epoch FROM v_window + interval '1 minute' - now()))::integer));

  UPDATE private.api_keys SET
    rl_count = CASE WHEN rl_window = v_window THEN rl_count + 1 ELSE 1 END,
    rl_window = v_window,
    last_used_at = CASE WHEN last_used_at IS NULL OR last_used_at <= now() - interval '1 minute'
      THEN now() ELSE last_used_at END
  WHERE hash = p_hash
  RETURNING workspace_owner_id, rl_count INTO v_owner, v_key_count;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'invalid_key');
  END IF;
  -- A key already over its own limit does not also spend the workspace budget of the other keys.
  IF v_key_count > KEY_LIMIT_PER_MINUTE THEN
    RETURN jsonb_build_object('error', 'rate_limited', 'retry_after', v_retry);
  END IF;

  INSERT INTO private.api_owner_limits AS l (workspace_owner_id, rl_window, rl_count)
    VALUES (v_owner, v_window, 1)
    ON CONFLICT (workspace_owner_id) DO UPDATE SET
      rl_count = CASE WHEN l.rl_window = EXCLUDED.rl_window THEN l.rl_count + 1 ELSE 1 END,
      rl_window = EXCLUDED.rl_window
    RETURNING rl_count INTO v_owner_count;
  IF v_owner_count > WORKSPACE_LIMIT_PER_MINUTE THEN
    RETURN jsonb_build_object('error', 'rate_limited', 'retry_after', v_retry);
  END IF;
  RETURN jsonb_build_object('ok', true);
EXCEPTION WHEN lock_not_available THEN
  -- lock_timeout on the key row means a burst on this key: same answer as the limit.
  RETURN jsonb_build_object('error', 'rate_limited', 'retry_after', 1);
END $$;

-- 3. Lock-free key lookup for private.api_read. firstcrack_mcp_data cannot read private.api_keys.
CREATE FUNCTION private.api_key_access(p_hash text)
RETURNS TABLE (id uuid, workspace_owner_id uuid, name text, scope text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT k.id, k.workspace_owner_id, k.name, k.scope FROM private.api_keys k WHERE k.hash = p_hash;
$$;

ALTER FUNCTION private.api_key_hit(text) OWNER TO firstcrack_api_keys;
ALTER FUNCTION private.api_key_access(text) OWNER TO firstcrack_api_keys;
REVOKE ALL ON FUNCTION private.api_key_hit(text), private.api_key_access(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.api_key_hit(text) TO firstcrack_mcp_gateway;
GRANT EXECUTE ON FUNCTION private.api_key_access(text) TO firstcrack_mcp_data;
-- One plan list for key creation and key use (same function as create_api_key).
GRANT EXECUTE ON FUNCTION private.api_key_plan_ok(uuid) TO firstcrack_mcp_data;

-- 5. Column-level reads for firstcrack_mcp_data: only what the API returns, plus the columns the
-- owner filters, joins and policies need. Buyer data, amounts, tracking, raw payloads,
-- heater_events and machine protocol fields stay out (design 3.3).
GRANT SELECT(region, farm, variety, process, altitude_masl, vendor, purchase_date, cost_per_kg,
  tasting_notes, created_at, updated_at) ON public.beans TO firstcrack_mcp_data;
GRANT SELECT(id, user_id, name, description, updated_at) ON public.blends TO firstcrack_mcp_data;
GRANT SELECT(id, blend_id, bean_id, ratio_pct) ON public.blend_components TO firstcrack_mcp_data;
GRANT SELECT(id, user_id, batch_name, status, roasted_at, created_by, bean_id, blend_id, profile_id,
  plan_batch_id, weight_grams, output_weight_grams, duration_seconds, charge_temp_celsius,
  drop_temp_celsius, events, roast_level, color_whole, color_ground, density_g_per_l, moisture_pct,
  ambient_temp_celsius, ambient_humidity_pct, machine_name, machine_brand, profile_batch_number,
  total_batch_number, notes, tsv_path, updated_at) ON public.roast_sessions TO firstcrack_mcp_data;
GRANT SELECT(id, user_id, name, description, target_level, batch_size_kg, charge_temp_celsius,
  drop_temp_celsius, duration_sec, dev_time_sec, dev_pct, loss_pct, default_bean_id, default_blend_id,
  source_session_id, machine_name, machine_brand, updated_at) ON public.roast_profiles TO firstcrack_mcp_data;
GRANT SELECT(id, user_id, title, held_at, ended_at, updated_at) ON public.cupping_events TO firstcrack_mcp_data;
GRANT SELECT(id, event_id, user_id, roast_session_id, label, sort_order) ON public.cupping_samples TO firstcrack_mcp_data;
GRANT SELECT(id, user_id, sample_id, total_score, scores, descriptors, defects, cupped_at)
  ON public.cuppings TO firstcrack_mcp_data;
GRANT SELECT(net_weight_grams, bean_id, blend_id, updated_at) ON public.products TO firstcrack_mcp_data;
GRANT SELECT(updated_at) ON public.orders TO firstcrack_mcp_data;
GRANT SELECT(id, user_id, date) ON public.roast_day_plans TO firstcrack_mcp_data;
GRANT SELECT(id, plan_id, order_index, bean_name, roast_profile_id, bean_id, blend_id, batch_count,
  batch_size_kg, target_roasted_kg, yield_pct, status, recurrence_rule_id, original_date,
  scheduled_date, exception_type) ON public.roast_plan_batches TO firstcrack_mcp_data;
GRANT SELECT(id, user_id, rrule, dtstart, "until", status, bean_id, blend_id, roast_profile_id,
  bean_name, batch_size_kg, target_roasted_kg, yield_pct) ON public.recurrence_rules TO firstcrack_mcp_data;

-- Same RESTRICTIVE shape as 20261026120000: the claims owner, never a team workspace the key
-- owner can also open (M3). The PERMISSIVE has_workspace_access policies already exist.
DO $$ DECLARE table_name text; BEGIN
  FOREACH table_name IN ARRAY ARRAY['blends', 'roast_sessions', 'roast_profiles', 'cupping_events',
    'cupping_samples', 'cuppings', 'roast_day_plans', 'recurrence_rules'] LOOP
    EXECUTE format('CREATE POLICY mcp_grant_scope ON public.%I AS RESTRICTIVE FOR SELECT TO firstcrack_mcp_data
      USING (user_id = (auth.jwt() ->> ''firstcrack_workspace_owner_id'')::uuid AND public.has_workspace_access(user_id))', table_name);
  END LOOP;
END $$;
CREATE POLICY mcp_grant_scope ON public.blend_components AS RESTRICTIVE FOR SELECT TO firstcrack_mcp_data
  USING (EXISTS (SELECT 1 FROM public.blends b WHERE b.id = blend_components.blend_id
    AND b.user_id = (auth.jwt() ->> 'firstcrack_workspace_owner_id')::uuid AND public.has_workspace_access(b.user_id)));
CREATE POLICY mcp_grant_scope ON public.roast_plan_batches AS RESTRICTIVE FOR SELECT TO firstcrack_mcp_data
  USING (EXISTS (SELECT 1 FROM public.roast_day_plans p WHERE p.id = roast_plan_batches.plan_id
    AND p.user_id = (auth.jwt() ->> 'firstcrack_workspace_owner_id')::uuid AND public.has_workspace_access(p.user_id)));

-- Plans expand recurring rules. 20261202000000 already pinned this function's search_path.
GRANT EXECUTE ON FUNCTION public.expand_rrule_in_range(text, date, date, date, date),
  public.calc_plan_batch_count(numeric, numeric, numeric, integer) TO firstcrack_mcp_data;

-- 4. Second call per request. Owned by firstcrack_mcp_data (non-owner of every customer table,
-- no BYPASSRLS), so RLS applies to every read below. Rules (design 2.4, M1, M2):
--   * Static SQL only: filter values are always bound variables, never spliced into query text.
--     The safety block at the end fails the migration if that keyword shows up in this body.
--   * Every query also filters on the local v_owner_id, not only on the claims GUC.
--   * Expected failures return {error}; bad casts inside an op return invalid_request.
CREATE FUNCTION private.api_read(p_hash text, p_op text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  API_DATE_TZ CONSTANT text := 'Asia/Seoul';  -- user decision 2026-12-03
  MAX_PLAN_DAYS CONSTANT integer := 92;
  UUID_RE CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  DATE_RE CONSTANT text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
  TS_RE CONSTANT text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$';
  v_key record;
  v_owner_id uuid;
  v_plan text;
  v_args jsonb := p_args;
  v_res text;
  v_lim integer;
  v_id uuid;
  v_since timestamptz;
  v_after_ts timestamptz;
  v_after_id uuid;
  v_from date;
  v_to date;
  v_bean uuid;
  v_profile uuid;
  v_rows jsonb;
  v_next jsonb;
  v_data jsonb;
  v_path text;
BEGIN
  SELECT * INTO v_key FROM private.api_key_access(p_hash);
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'invalid_key'); END IF;
  v_owner_id := v_key.workspace_owner_id;

  -- MCP-shaped claims so the existing RESTRICTIVE policies apply. The subject is always the
  -- workspace owner from the key row; the caller cannot choose it.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_owner_id, 'role', 'firstcrack_mcp_data',
    'firstcrack_workspace_owner_id', v_owner_id, 'firstcrack_access', 'read',
    'client_id', 'api_key:' || v_key.id)::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_owner_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'firstcrack_mcp_data', true);
  PERFORM set_config('transaction_read_only', 'on', true);

  -- Plan after the claims (L2). Same list as key creation.
  IF NOT private.api_key_plan_ok(v_owner_id) THEN
    RETURN jsonb_build_object('error', 'insufficient_plan');
  END IF;

  IF v_args IS NULL THEN v_args := '{}'::jsonb; END IF;
  IF jsonb_typeof(v_args) IS DISTINCT FROM 'object' OR p_op IS NULL THEN
    RETURN jsonb_build_object('error', 'invalid_request');
  END IF;

  BEGIN
    -- Argument shapes per op family.
    IF p_op IN ('beans.list', 'blends.list', 'roasts.list', 'profiles.list', 'cuppings.list',
                'products.list', 'orders.list') THEN
      IF (v_args - ARRAY['limit', 'updated_since', 'after', 'roasted_from', 'roasted_to', 'bean_id', 'profile_id']) <> '{}'::jsonb
         OR (p_op <> 'roasts.list' AND (v_args - ARRAY['limit', 'updated_since', 'after']) <> '{}'::jsonb) THEN
        RETURN jsonb_build_object('error', 'invalid_request');
      END IF;
      IF NOT v_args ? 'limit' THEN
        v_lim := 50;
      ELSIF jsonb_typeof(v_args -> 'limit') = 'number' AND (v_args ->> 'limit') ~ '^[0-9]{1,3}$' THEN
        v_lim := (v_args ->> 'limit')::integer;
      ELSE
        RETURN jsonb_build_object('error', 'invalid_request');
      END IF;
      IF v_lim NOT BETWEEN 1 AND 100 THEN RETURN jsonb_build_object('error', 'invalid_request'); END IF;
      IF v_args ? 'updated_since' THEN
        IF jsonb_typeof(v_args -> 'updated_since') <> 'string' OR (v_args ->> 'updated_since') !~ TS_RE THEN
          RETURN jsonb_build_object('error', 'invalid_request');
        END IF;
        v_since := (v_args ->> 'updated_since')::timestamptz;
      END IF;
      IF v_args ? 'after' THEN
        IF jsonb_typeof(v_args -> 'after') <> 'object'
           OR (v_args -> 'after') - ARRAY['updated_at', 'id'] <> '{}'::jsonb
           OR jsonb_typeof(v_args -> 'after' -> 'updated_at') IS DISTINCT FROM 'string'
           OR jsonb_typeof(v_args -> 'after' -> 'id') IS DISTINCT FROM 'string'
           OR (v_args -> 'after' ->> 'updated_at') !~ TS_RE
           OR (v_args -> 'after' ->> 'id') !~ UUID_RE THEN
          RETURN jsonb_build_object('error', 'invalid_request');
        END IF;
        v_after_ts := (v_args -> 'after' ->> 'updated_at')::timestamptz;
        v_after_id := (v_args -> 'after' ->> 'id')::uuid;
      END IF;
      IF v_args ? 'roasted_from' THEN
        IF jsonb_typeof(v_args -> 'roasted_from') <> 'string' OR (v_args ->> 'roasted_from') !~ DATE_RE THEN
          RETURN jsonb_build_object('error', 'invalid_request');
        END IF;
        v_from := (v_args ->> 'roasted_from')::date;
      END IF;
      IF v_args ? 'roasted_to' THEN
        IF jsonb_typeof(v_args -> 'roasted_to') <> 'string' OR (v_args ->> 'roasted_to') !~ DATE_RE THEN
          RETURN jsonb_build_object('error', 'invalid_request');
        END IF;
        v_to := (v_args ->> 'roasted_to')::date;
      END IF;
      IF v_args ? 'bean_id' THEN
        IF jsonb_typeof(v_args -> 'bean_id') <> 'string' OR (v_args ->> 'bean_id') !~ UUID_RE THEN
          RETURN jsonb_build_object('error', 'invalid_request');
        END IF;
        v_bean := (v_args ->> 'bean_id')::uuid;
      END IF;
      IF v_args ? 'profile_id' THEN
        IF jsonb_typeof(v_args -> 'profile_id') <> 'string' OR (v_args ->> 'profile_id') !~ UUID_RE THEN
          RETURN jsonb_build_object('error', 'invalid_request');
        END IF;
        v_profile := (v_args ->> 'profile_id')::uuid;
      END IF;
    ELSIF p_op IN ('beans.get', 'blends.get', 'roasts.get', 'profiles.get', 'cuppings.get',
                   'products.get', 'roast_curve_path') THEN
      IF (v_args - 'id') <> '{}'::jsonb OR jsonb_typeof(v_args -> 'id') IS DISTINCT FROM 'string'
         OR (v_args ->> 'id') !~ UUID_RE THEN
        RETURN jsonb_build_object('error', 'invalid_request');
      END IF;
      v_id := (v_args ->> 'id')::uuid;
      v_lim := 1;
    ELSIF p_op = 'plans' THEN
      IF (v_args - ARRAY['from', 'to']) <> '{}'::jsonb
         OR jsonb_typeof(v_args -> 'from') IS DISTINCT FROM 'string' OR (v_args ->> 'from') !~ DATE_RE
         OR jsonb_typeof(v_args -> 'to') IS DISTINCT FROM 'string' OR (v_args ->> 'to') !~ DATE_RE THEN
        RETURN jsonb_build_object('error', 'invalid_request');
      END IF;
      v_from := (v_args ->> 'from')::date;
      v_to := (v_args ->> 'to')::date;
      IF v_to < v_from OR v_to - v_from > MAX_PLAN_DAYS THEN
        RETURN jsonb_build_object('error', 'invalid_request');
      END IF;
    ELSIF p_op IN ('me', 'stock.green', 'stock.roasted', 'stock.products') THEN
      IF v_args <> '{}'::jsonb THEN RETURN jsonb_build_object('error', 'invalid_request'); END IF;
    ELSE
      RETURN jsonb_build_object('error', 'invalid_request');
    END IF;

    v_res := split_part(p_op, '.', 1);

    -- Row ops: one query per resource serves both .list (v_id NULL) and .get (v_lim 1).
    -- Each item carries id and updated_at, which the shared tail below turns into `next`.
    IF v_res = 'beans' THEN
      SELECT coalesce(jsonb_agg(q.item ORDER BY q.updated_at, q.id), '[]'::jsonb) INTO v_rows FROM (
        SELECT b.updated_at, b.id, jsonb_build_object(
          'id', b.id, 'name', b.name, 'origin', b.origin, 'region', b.region, 'farm', b.farm,
          'variety', b.variety, 'process', b.process, 'altitude_masl', b.altitude_masl, 'vendor', b.vendor,
          'purchase_date', b.purchase_date, 'cost_per_kg', b.cost_per_kg, 'tasting_notes', b.tasting_notes,
          'low_stock_threshold_grams', b.low_stock_threshold_grams,
          'created_at', b.created_at, 'updated_at', b.updated_at) AS item
        FROM public.beans b
        WHERE b.user_id = v_owner_id AND (v_id IS NULL OR b.id = v_id)
          AND (v_since IS NULL OR b.updated_at >= v_since)
          AND (v_after_ts IS NULL OR (b.updated_at, b.id) > (v_after_ts, v_after_id))
        ORDER BY b.updated_at, b.id LIMIT v_lim + 1) q;
    ELSIF v_res = 'blends' THEN
      SELECT coalesce(jsonb_agg(q.item ORDER BY q.updated_at, q.id), '[]'::jsonb) INTO v_rows FROM (
        SELECT bl.updated_at, bl.id, jsonb_build_object(
          'id', bl.id, 'name', bl.name, 'description', bl.description,
          'components', (SELECT coalesce(jsonb_agg(jsonb_build_object('bean_id', c.bean_id, 'ratio_pct', c.ratio_pct)
              ORDER BY c.ratio_pct DESC, c.bean_id), '[]'::jsonb)
            FROM public.blend_components c WHERE c.blend_id = bl.id),
          'updated_at', bl.updated_at) AS item
        FROM public.blends bl
        WHERE bl.user_id = v_owner_id AND (v_id IS NULL OR bl.id = v_id)
          AND (v_since IS NULL OR bl.updated_at >= v_since)
          AND (v_after_ts IS NULL OR (bl.updated_at, bl.id) > (v_after_ts, v_after_id))
        ORDER BY bl.updated_at, bl.id LIMIT v_lim + 1) q;
    ELSIF v_res = 'roasts' THEN
      SELECT coalesce(jsonb_agg(q.item ORDER BY q.updated_at, q.id), '[]'::jsonb) INTO v_rows FROM (
        SELECT s.updated_at, s.id, jsonb_build_object(
          'id', s.id, 'batch_name', s.batch_name, 'status', s.status, 'roasted_at', s.roasted_at,
          -- Only the owner's own name is visible to this role; a team member's record gives null.
          'technician_name', (SELECT p.display_name FROM public.profiles p WHERE p.id = s.created_by),
          'bean_id', s.bean_id, 'blend_id', s.blend_id, 'profile_id', s.profile_id,
          'plan_batch_id', s.plan_batch_id, 'weight_grams', s.weight_grams,
          'output_weight_grams', s.output_weight_grams,
          'loss_pct', CASE WHEN s.weight_grams > 0 AND s.output_weight_grams IS NOT NULL
            THEN round((s.weight_grams - s.output_weight_grams) * 100.0 / s.weight_grams, 2) END,
          'duration_ms', coalesce(ev.drop_ms, s.duration_seconds::bigint * 1000),
          'charge_temp_celsius', s.charge_temp_celsius, 'drop_temp_celsius', s.drop_temp_celsius,
          'color_change_time_ms', ev.yellow_ms, 'first_crack_time_ms', ev.fc_ms,
          'roast_level', s.roast_level,
          'color_whole', CASE WHEN btrim(s.color_whole) ~ '^-?[0-9]{1,6}(\.[0-9]{1,6})?$' THEN btrim(s.color_whole)::numeric END,
          'color_ground', CASE WHEN btrim(s.color_ground) ~ '^-?[0-9]{1,6}(\.[0-9]{1,6})?$' THEN btrim(s.color_ground)::numeric END,
          'density_g_per_l', s.density_g_per_l, 'moisture_pct', s.moisture_pct,
          'ambient_temp_celsius', s.ambient_temp_celsius, 'ambient_humidity_pct', s.ambient_humidity_pct,
          'machine', CASE WHEN s.machine_name IS NOT NULL OR s.machine_brand IS NOT NULL
            THEN jsonb_build_object('name', s.machine_name, 'brand', s.machine_brand) END,
          'profile_batch_number', s.profile_batch_number, 'total_batch_number', s.total_batch_number,
          'notes', s.notes, 'events', ev.events, 'updated_at', s.updated_at) AS item
        -- Pick the page first, so events are parsed for at most limit + 1 rows.
        FROM (
          SELECT p.id FROM public.roast_sessions p
          WHERE p.user_id = v_owner_id AND (v_id IS NULL OR p.id = v_id)
            AND (v_since IS NULL OR p.updated_at >= v_since)
            AND (v_after_ts IS NULL OR (p.updated_at, p.id) > (v_after_ts, v_after_id))
            AND (v_from IS NULL OR p.roasted_at >= (v_from::timestamp AT TIME ZONE API_DATE_TZ))
            AND (v_to IS NULL OR p.roasted_at < ((v_to + 1)::timestamp AT TIME ZONE API_DATE_TZ))
            AND (v_bean IS NULL OR p.bean_id = v_bean)
            AND (v_profile IS NULL OR p.profile_id = v_profile)
          ORDER BY p.updated_at, p.id LIMIT v_lim + 1
        ) page
        JOIN public.roast_sessions s ON s.id = page.id AND s.user_id = v_owner_id
        CROSS JOIN LATERAL (
          -- Phase events only. Heater/fan/drum control rows and their fields are dropped.
          -- Malformed elements are skipped, so one bad row never fails the page.
          SELECT coalesce(jsonb_agg(jsonb_build_object('type', e.type, 'time_ms', e.time_ms,
                   'temp_celsius', e.temp_c, 'note', e.note) ORDER BY e.time_ms, e.ord), '[]'::jsonb) AS events,
                 min(e.time_ms) FILTER (WHERE e.type = 'Yellow') AS yellow_ms,
                 min(e.time_ms) FILTER (WHERE e.type = 'FC') AS fc_ms,
                 min(e.time_ms) FILTER (WHERE e.type = 'Drop') AS drop_ms
          FROM (
            SELECT x.ord,
              CASE WHEN x.el ->> 'type' IN ('FC Start', 'First Crack') THEN 'FC' ELSE x.el ->> 'type' END AS type,
              round((x.el ->> 'time_sec')::numeric * 1000)::bigint AS time_ms,
              CASE WHEN jsonb_typeof(x.el -> 'temp_c') = 'number' THEN (x.el ->> 'temp_c')::numeric END AS temp_c,
              CASE WHEN jsonb_typeof(x.el -> 'note') = 'string' THEN x.el ->> 'note' END AS note
            FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.events) = 'array' THEN s.events ELSE '[]'::jsonb END)
              WITH ORDINALITY AS x(el, ord)
            WHERE jsonb_typeof(x.el) = 'object'
              AND jsonb_typeof(x.el -> 'type') = 'string' AND btrim(x.el ->> 'type') <> ''
              AND jsonb_typeof(x.el -> 'time_sec') = 'number'
              AND abs(CASE WHEN jsonb_typeof(x.el -> 'time_sec') = 'number' THEN (x.el ->> 'time_sec')::numeric END) < 1000000
              AND x.el ->> 'type' NOT IN ('Heater', 'Control', 'Fan', 'Drum', 'Now')
          ) e
        ) ev) q;
    ELSIF v_res = 'profiles' THEN
      SELECT coalesce(jsonb_agg(q.item ORDER BY q.updated_at, q.id), '[]'::jsonb) INTO v_rows FROM (
        SELECT rp.updated_at, rp.id, jsonb_build_object(
          'id', rp.id, 'name', rp.name, 'description', rp.description, 'target_level', rp.target_level,
          'batch_size_kg', rp.batch_size_kg, 'charge_temp_celsius', rp.charge_temp_celsius,
          'drop_temp_celsius', rp.drop_temp_celsius, 'duration_sec', rp.duration_sec,
          'dev_time_sec', rp.dev_time_sec, 'dev_pct', rp.dev_pct, 'loss_pct', rp.loss_pct,
          'default_bean_id', rp.default_bean_id, 'default_blend_id', rp.default_blend_id,
          'source_roast_id', rp.source_session_id,
          'machine', CASE WHEN rp.machine_name IS NOT NULL OR rp.machine_brand IS NOT NULL
            THEN jsonb_build_object('name', rp.machine_name, 'brand', rp.machine_brand) END,
          'updated_at', rp.updated_at) AS item
        FROM public.roast_profiles rp
        WHERE rp.user_id = v_owner_id AND (v_id IS NULL OR rp.id = v_id)
          AND (v_since IS NULL OR rp.updated_at >= v_since)
          AND (v_after_ts IS NULL OR (rp.updated_at, rp.id) > (v_after_ts, v_after_id))
        ORDER BY rp.updated_at, rp.id LIMIT v_lim + 1) q;
    ELSIF v_res = 'cuppings' THEN
      SELECT coalesce(jsonb_agg(q.item ORDER BY q.updated_at, q.id), '[]'::jsonb) INTO v_rows FROM (
        SELECT ce.updated_at, ce.id, jsonb_build_object(
          'id', ce.id, 'title', ce.title, 'held_at', ce.held_at, 'ended_at', ce.ended_at,
          'samples', (SELECT coalesce(jsonb_agg(jsonb_build_object(
              'id', cs.id, 'label', cs.label, 'roast_id', cs.roast_session_id,
              'results', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                  'total_score', c.total_score, 'scores', c.scores, 'descriptors', to_jsonb(c.descriptors),
                  'defects', c.defects, 'cupped_at', c.cupped_at) ORDER BY c.cupped_at, c.id), '[]'::jsonb)
                FROM public.cuppings c WHERE c.sample_id = cs.id AND c.user_id = v_owner_id))
              ORDER BY cs.sort_order, cs.id), '[]'::jsonb)
            FROM public.cupping_samples cs WHERE cs.event_id = ce.id AND cs.user_id = v_owner_id),
          'updated_at', ce.updated_at) AS item
        FROM public.cupping_events ce
        WHERE ce.user_id = v_owner_id AND (v_id IS NULL OR ce.id = v_id)
          AND (v_since IS NULL OR ce.updated_at >= v_since)
          AND (v_after_ts IS NULL OR (ce.updated_at, ce.id) > (v_after_ts, v_after_id))
        ORDER BY ce.updated_at, ce.id LIMIT v_lim + 1) q;
    ELSIF v_res = 'products' THEN
      SELECT coalesce(jsonb_agg(q.item ORDER BY q.updated_at, q.id), '[]'::jsonb) INTO v_rows FROM (
        SELECT pr.updated_at, pr.id, jsonb_build_object(
          'id', pr.id, 'name', pr.name, 'sku', pr.sku, 'is_active', pr.is_active,
          'net_weight_grams', pr.net_weight_grams, 'bean_id', pr.bean_id, 'blend_id', pr.blend_id,
          'updated_at', pr.updated_at) AS item
        FROM public.products pr
        WHERE pr.user_id = v_owner_id AND (v_id IS NULL OR pr.id = v_id)
          AND (v_since IS NULL OR pr.updated_at >= v_since)
          AND (v_after_ts IS NULL OR (pr.updated_at, pr.id) > (v_after_ts, v_after_id))
        ORDER BY pr.updated_at, pr.id LIMIT v_lim + 1) q;
    ELSIF v_res = 'orders' THEN
      -- MCP list_orders DTO plus updated_at. No buyer, amounts or tracking.
      SELECT coalesce(jsonb_agg(q.item ORDER BY q.updated_at, q.id), '[]'::jsonb) INTO v_rows FROM (
        SELECT o.updated_at, o.id, jsonb_build_object(
          'id', o.id, 'platform', o.platform, 'platform_order_id', o.platform_order_id, 'status', o.status,
          'ordered_at', o.ordered_at, 'fulfilled_at', o.fulfilled_at,
          'order_lines', (SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.id), '[]'::jsonb) FROM (
              SELECT ol.id, ol.product_id, ol.title, ol.quantity, ol.status FROM public.order_lines ol
              WHERE ol.order_id = o.id AND ol.user_id = v_owner_id ORDER BY ol.id LIMIT 1000) l),
          'updated_at', o.updated_at) AS item
        FROM public.orders o
        WHERE o.user_id = v_owner_id
          AND (v_since IS NULL OR o.updated_at >= v_since)
          AND (v_after_ts IS NULL OR (o.updated_at, o.id) > (v_after_ts, v_after_id))
        ORDER BY o.updated_at, o.id LIMIT v_lim + 1) q;
    END IF;

    IF v_res IN ('beans', 'blends', 'roasts', 'profiles', 'cuppings', 'products', 'orders') THEN
      IF v_id IS NOT NULL THEN
        IF jsonb_array_length(v_rows) = 0 THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
        RETURN jsonb_build_object('data', v_rows -> 0);
      END IF;
      IF jsonb_array_length(v_rows) > v_lim THEN
        -- updated_at stays the full-precision text from the row; Edge signs it back verbatim.
        v_next := jsonb_build_object('updated_at', v_rows -> (v_lim - 1) -> 'updated_at',
                                     'id', v_rows -> (v_lim - 1) -> 'id');
        v_rows := v_rows - v_lim;
      END IF;
      RETURN jsonb_build_object('data', jsonb_build_object('items', v_rows, 'next', v_next));
    END IF;

    IF p_op = 'roast_curve_path' THEN
      SELECT s.tsv_path INTO v_path FROM public.roast_sessions s WHERE s.id = v_id AND s.user_id = v_owner_id;
      IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
      -- The server builds the R2 key. tsv_path is client-writable, so it only says "a curve exists" (H1).
      IF v_path IS NULL OR v_path <> 'profiles/' || v_owner_id::text || '/' || v_id::text || '.tsv' THEN
        RETURN jsonb_build_object('error', 'curve_not_found');
      END IF;
      RETURN jsonb_build_object('data', jsonb_build_object('key',
        'profiles/' || v_owner_id::text || '/' || v_id::text || '.tsv'));
    END IF;

    IF p_op = 'me' THEN
      SELECT p.plan, jsonb_build_object('id', p.id, 'name', coalesce(
          (SELECT o.name FROM public.organizations o WHERE o.owner_id = v_owner_id ORDER BY o.id LIMIT 1),
          nullif(btrim(p.business_name), ''), nullif(btrim(p.display_name), '')))
        INTO v_plan, v_data
        FROM public.profiles p WHERE p.id = v_owner_id;
      RETURN jsonb_build_object('data', jsonb_build_object('workspace', v_data, 'plan', v_plan,
        'key', jsonb_build_object('name', v_key.name, 'scope', v_key.scope)));
    END IF;

    -- Stock: MCP aggregates (20261026120000), whole list, no cursor.
    IF p_op = 'stock.green' THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('bean_id', b.id, 'name', b.name,
          'on_hand_grams', coalesce((SELECT sum(e.delta_grams)::integer FROM public.bean_stock_events e
            WHERE e.bean_id = b.id AND e.user_id = v_owner_id AND e.event_type IS DISTINCT FROM 'expected_inbound'), 0),
          'low_stock_threshold_grams', b.low_stock_threshold_grams) ORDER BY b.name, b.id), '[]'::jsonb)
        INTO v_rows FROM public.beans b WHERE b.user_id = v_owner_id;
      RETURN jsonb_build_object('data', jsonb_build_object('items', v_rows));
    ELSIF p_op = 'stock.roasted' THEN
      SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.bean_id, q.blend_id), '[]'::jsonb) INTO v_rows FROM (
        SELECT e.bean_id, e.blend_id, coalesce(sum(e.delta_grams), 0)::integer AS on_hand_grams
        FROM public.roasted_stock_events e WHERE e.user_id = v_owner_id GROUP BY e.bean_id, e.blend_id) q;
      RETURN jsonb_build_object('data', jsonb_build_object('items', v_rows));
    ELSIF p_op = 'stock.products' THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('product_id', p.id, 'name', p.name, 'sku', p.sku,
          'is_active', p.is_active,
          'on_hand_units', coalesce((SELECT sum(e.delta_units)::integer FROM public.product_stock_events e
            WHERE e.product_id = p.id AND e.user_id = v_owner_id), 0)) ORDER BY p.name, p.id), '[]'::jsonb)
        INTO v_rows FROM public.products p WHERE p.user_id = v_owner_id;
      RETURN jsonb_build_object('data', jsonb_build_object('items', v_rows));
    END IF;

    IF p_op = 'plans' THEN
      -- Same sources as the app's listForDateRange: one-off batches by their day plan, modified
      -- recurrence exceptions on their scheduled date, and active rules expanded in the range.
      WITH rules AS (
        SELECT r.id, r.rrule, r.dtstart, r."until", r.bean_id, r.blend_id, r.roast_profile_id,
          r.batch_size_kg, r.target_roasted_kg, r.yield_pct, r.bean_name,
          -- Whole days per period, the same FREQ/INTERVAL tests as expand_rrule_in_range.
          -- 0 = monthly: its repeated "+1 month" clamps month ends, so a jump would move dates.
          CASE WHEN r.rrule LIKE '%FREQ=DAILY%' THEN 1
               WHEN r.rrule LIKE '%FREQ=WEEKLY%' THEN 7 * CASE WHEN r.rrule LIKE '%INTERVAL=2%' THEN 2 ELSE 1 END
               ELSE 0 END AS period
        FROM public.recurrence_rules r
        WHERE r.user_id = v_owner_id AND r.status = 'active'
          AND (r."until" IS NULL OR r."until" >= v_from)
      ), batches AS (
        SELECT coalesce(b.scheduled_date, p.date) AS day, b.order_index, b.bean_name, b.id::text AS id,
          b.bean_id, b.blend_id, b.roast_profile_id,
          public.calc_plan_batch_count(b.target_roasted_kg, b.batch_size_kg, b.yield_pct, b.batch_count) AS batch_count,
          b.batch_size_kg, b.target_roasted_kg, b.status
        FROM public.roast_plan_batches b
        JOIN public.roast_day_plans p ON p.id = b.plan_id AND p.user_id = v_owner_id
        WHERE b.recurrence_rule_id IS NULL AND p.date BETWEEN v_from AND v_to
        UNION ALL
        SELECT b.scheduled_date, b.order_index, b.bean_name, b.id::text, b.bean_id, b.blend_id, b.roast_profile_id,
          public.calc_plan_batch_count(b.target_roasted_kg, b.batch_size_kg, b.yield_pct, b.batch_count),
          b.batch_size_kg, b.target_roasted_kg, b.status
        FROM public.roast_plan_batches b
        JOIN public.roast_day_plans p ON p.id = b.plan_id AND p.user_id = v_owner_id
        JOIN rules r ON r.id = b.recurrence_rule_id
        WHERE b.exception_type = 'modified' AND b.scheduled_date BETWEEN v_from AND v_to
        UNION ALL
        -- Virtual instances keep the app's "<rule id>:<date>" id. A rule that starts long before
        -- the range starts at a whole number of periods later, so expand_rrule_in_range walks
        -- about a year instead of from year 1 (L7). Weekday and phase stay the same.
        SELECT d.day, 0, r.bean_name, r.id::text || ':' || to_char(d.day, 'YYYY-MM-DD'), r.bean_id, r.blend_id,
          r.roast_profile_id, public.calc_plan_batch_count(r.target_roasted_kg, r.batch_size_kg, r.yield_pct, NULL),
          r.batch_size_kg, r.target_roasted_kg, 'pending'
        FROM rules r
        CROSS JOIN LATERAL public.expand_rrule_in_range(r.rrule,
          CASE WHEN r.period > 0 AND r.dtstart < v_from - 366
            THEN r.dtstart + ((v_from - 366 - r.dtstart) / r.period) * r.period ELSE r.dtstart END,
          v_from, v_to, r."until") AS d(day)
        WHERE NOT EXISTS (
          SELECT 1 FROM public.roast_plan_batches x
          JOIN public.roast_day_plans xp ON xp.id = x.plan_id AND xp.user_id = v_owner_id
          WHERE x.recurrence_rule_id = r.id AND x.original_date = d.day)
      ), days AS (
        SELECT bt.day, jsonb_agg(jsonb_build_object('id', bt.id, 'bean_id', bt.bean_id, 'blend_id', bt.blend_id,
            'profile_id', bt.roast_profile_id, 'batch_count', bt.batch_count, 'batch_size_kg', bt.batch_size_kg,
            'target_roasted_kg', bt.target_roasted_kg, 'status', bt.status)
            ORDER BY bt.order_index, bt.bean_name, bt.id) AS batches
        FROM batches bt GROUP BY bt.day
      )
      SELECT coalesce(jsonb_agg(jsonb_build_object('date', to_char(d.day, 'YYYY-MM-DD'), 'batches', d.batches)
          ORDER BY d.day), '[]'::jsonb)
        INTO v_rows FROM days d;
      RETURN jsonb_build_object('data', jsonb_build_object('days', v_rows));
    END IF;

    RETURN jsonb_build_object('error', 'invalid_request');
  EXCEPTION WHEN data_exception THEN
    -- Bad casts and out-of-range values only. Permission and other errors still raise.
    RETURN jsonb_build_object('error', 'invalid_request');
  END;
END $$;

-- ALTER ... OWNER needs the new owner to hold CREATE on the schema (see 20261026120000).
GRANT CREATE ON SCHEMA private TO firstcrack_mcp_data;
ALTER FUNCTION private.api_read(text, text, jsonb) OWNER TO firstcrack_mcp_data;
REVOKE CREATE ON SCHEMA private FROM firstcrack_mcp_data;
REVOKE ALL ON FUNCTION private.api_read(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.api_read(text, text, jsonb) TO firstcrack_mcp_gateway;

-- 6. updated_at for changed-since sync (design 3.2). beans, roast_sessions and roast_profiles
-- already have set_updated_at triggers; add the same trigger to the other sync tables.
DO $$ DECLARE table_name text; BEGIN
  FOREACH table_name IN ARRAY ARRAY['beans', 'blends', 'roast_sessions', 'roast_profiles',
    'cupping_events', 'products', 'orders'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc f ON f.oid = t.tgfoid
        WHERE t.tgrelid = format('public.%I', table_name)::regclass AND NOT t.tgisinternal
          AND f.oid = 'public.set_updated_at()'::regprocedure) THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()',
        table_name || '_updated_at', table_name);
    END IF;
  END LOOP;
END $$;

-- A child change also moves its parent's updated_at, so a sync client sees the new components,
-- samples, results or lines (design 3.2). The touch never waits and never fails the child write:
--   * SECURITY DEFINER (owner postgres, the table owner): invite cuppers, Edge Functions and team
--     members touch the parent whatever their own grants or RLS on it.
--   * FOR NO KEY UPDATE SKIP LOCKED: no new lock waits or deadlocks against writers that lock
--     parent then child (order sync, cupping submit). A parent that another transaction holds is
--     skipped; that writer is updating the parent itself.
--   * updated_at IS DISTINCT FROM now(): one parent row version per transaction, not per child row.
--   * blends: the parent UPDATE runs the plan write gates (enforce_profile_writable,
--     enforce_starter_paid_feature). Those raise check_violation; the touch is dropped instead,
--     so a child write that is allowed today stays allowed.
CREATE FUNCTION private.api_touch_blend() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_id uuid;
BEGIN
  FOR v_id IN SELECT DISTINCT x FROM unnest(ARRAY[
      CASE WHEN TG_OP <> 'INSERT' THEN OLD.blend_id END,
      CASE WHEN TG_OP <> 'DELETE' THEN NEW.blend_id END]) x WHERE x IS NOT NULL LOOP
    BEGIN
      UPDATE public.blends SET updated_at = now() WHERE id = (
        SELECT b.id FROM public.blends b WHERE b.id = v_id AND b.updated_at IS DISTINCT FROM now()
        FOR NO KEY UPDATE SKIP LOCKED);
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;
  RETURN NULL;
END $$;

CREATE FUNCTION private.api_touch_cupping_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_ids uuid[];
BEGIN
  IF TG_TABLE_NAME = 'cupping_samples' THEN
    v_ids := ARRAY[CASE WHEN TG_OP <> 'INSERT' THEN OLD.event_id END, CASE WHEN TG_OP <> 'DELETE' THEN NEW.event_id END];
  ELSE
    SELECT array_agg(s.event_id) INTO v_ids FROM public.cupping_samples s
      WHERE s.id IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.sample_id END, CASE WHEN TG_OP <> 'DELETE' THEN NEW.sample_id END);
  END IF;
  UPDATE public.cupping_events SET updated_at = now() WHERE id IN (
    SELECT e.id FROM public.cupping_events e WHERE e.id = ANY(v_ids) AND e.updated_at IS DISTINCT FROM now()
    ORDER BY e.id FOR NO KEY UPDATE SKIP LOCKED);
  RETURN NULL;
END $$;

CREATE FUNCTION private.api_touch_order() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.orders SET updated_at = now() WHERE id IN (
    SELECT o.id FROM public.orders o
    WHERE o.id IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.order_id END, CASE WHEN TG_OP <> 'DELETE' THEN NEW.order_id END)
      AND o.updated_at IS DISTINCT FROM now()
    ORDER BY o.id FOR NO KEY UPDATE SKIP LOCKED);
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION private.api_touch_blend(), private.api_touch_cupping_event(), private.api_touch_order()
  FROM PUBLIC, anon, authenticated;
CREATE TRIGGER api_touch_blend AFTER INSERT OR UPDATE OR DELETE ON public.blend_components
  FOR EACH ROW EXECUTE FUNCTION private.api_touch_blend();
CREATE TRIGGER api_touch_cupping_event AFTER INSERT OR UPDATE OR DELETE ON public.cupping_samples
  FOR EACH ROW EXECUTE FUNCTION private.api_touch_cupping_event();
CREATE TRIGGER api_touch_cupping_event AFTER INSERT OR UPDATE OR DELETE ON public.cuppings
  FOR EACH ROW EXECUTE FUNCTION private.api_touch_cupping_event();
CREATE TRIGGER api_touch_order AFTER INSERT OR UPDATE OR DELETE ON public.order_lines
  FOR EACH ROW EXECUTE FUNCTION private.api_touch_order();

-- 7. Safety checks (design 5). Any failure aborts the migration.
DO $$
DECLARE
  rel record;
  data_role oid := 'firstcrack_mcp_data'::regrole;
  fn text;
BEGIN
  FOR rel IN SELECT c.oid, c.relname, c.relkind, c.relrowsecurity FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
        AND has_any_column_privilege('firstcrack_mcp_data', c.oid, 'SELECT') LOOP
    IF rel.relkind NOT IN ('r', 'p') OR NOT rel.relrowsecurity THEN
      RAISE EXCEPTION 'firstcrack_mcp_data can read public.% without RLS', rel.relname;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = rel.oid AND p.polpermissive
        AND p.polcmd IN ('r', '*') AND (0 = ANY(p.polroles) OR data_role = ANY(p.polroles))) THEN
      RAISE EXCEPTION 'no PERMISSIVE policy applies to firstcrack_mcp_data on public.%', rel.relname;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = rel.oid AND NOT p.polpermissive
        AND p.polcmd IN ('r', '*') AND data_role = ANY(p.polroles)) THEN
      RAISE EXCEPTION 'no RESTRICTIVE firstcrack_mcp_data policy on public.%', rel.relname;
    END IF;
  END LOOP;

  IF pg_get_functiondef('private.api_read'::regproc) ~* '\mexecute\M' THEN
    RAISE EXCEPTION 'private.api_read must use static SQL only';
  END IF;

  FOREACH fn IN ARRAY ARRAY['private.api_key_hit(text)', 'private.api_key_access(text)',
    'private.api_read(text,text,jsonb)'] LOOP
    IF has_function_privilege('anon', fn, 'EXECUTE') OR has_function_privilege('authenticated', fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'anon or authenticated can call %', fn;
    END IF;
  END LOOP;
  IF has_function_privilege('firstcrack_mcp_gateway', 'private.api_key_access(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'gateway can call private.api_key_access directly';
  END IF;
  IF has_table_privilege('firstcrack_mcp_gateway', 'private.api_keys', 'SELECT')
     OR has_table_privilege('firstcrack_mcp_data', 'private.api_keys', 'SELECT')
     OR has_table_privilege('authenticated', 'private.api_owner_limits', 'SELECT') THEN
    RAISE EXCEPTION 'API key tables are readable outside their functions';
  END IF;
END $$;
