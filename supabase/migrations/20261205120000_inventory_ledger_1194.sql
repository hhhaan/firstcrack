-- #1194 inventory ledger fixes (#891, #894/#917, #895, #897).
-- Negative stock stays allowed: nothing here blocks on a shortage.

-- ── #891 batch complete counts its remaining sessions under the batch lock ──────
-- The client used to send grams it counted before this TX. A session saved in between
-- was deducted twice. The lock order matches save_roast_op: rule, then batch.

CREATE OR REPLACE FUNCTION public.deduct_plan_batch_remaining(p_batch_id uuid, p_shrink_factor numeric)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_rule_id uuid;
  v_batch roast_plan_batches;
  v_owner uuid;
  v_sessions integer;
  v_grams integer;
  v_inbound integer;
  v_blend_name text;
  v_count integer;
  v_comp record;
  v_i integer := 0;
  v_allocated integer := 0;
  v_share integer;
BEGIN
  IF p_shrink_factor IS NULL OR p_shrink_factor <= 0 OR p_shrink_factor > 1 THEN
    RAISE EXCEPTION 'invalid shrink factor' USING ERRCODE = '22023';
  END IF;

  SELECT recurrence_rule_id INTO v_rule_id FROM roast_plan_batches WHERE id = p_batch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'plan batch not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF v_rule_id IS NOT NULL THEN
    PERFORM 1 FROM recurrence_rules WHERE id = v_rule_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'plan recurrence not found'; END IF;
  END IF;
  SELECT * INTO v_batch FROM roast_plan_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'plan batch not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF v_batch.recurrence_rule_id IS DISTINCT FROM v_rule_id THEN
    RAISE EXCEPTION 'plan recurrence changed; retry required' USING ERRCODE = '40001';
  END IF;

  SELECT user_id INTO v_owner FROM roast_day_plans WHERE id = v_batch.plan_id FOR SHARE;
  IF v_owner IS NULL OR NOT public.has_workspace_access(v_owner) THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501';
  END IF;
  IF v_batch.exception_type = 'cancelled' OR v_batch.status = 'cancelled' THEN
    RAISE EXCEPTION 'plan batch cancelled';
  END IF;
  IF v_batch.bean_id IS NULL AND v_batch.blend_id IS NULL THEN
    RETURN 0;
  END IF;

  IF public.roast_deduction_blocked(p_batch_id) THEN
    RAISE EXCEPTION 'roast_already_deducted'
      USING ERRCODE = 'unique_violation', DETAIL = format('reference_id=%s', p_batch_id);
  END IF;

  -- Sessions committed before this lock already took their own stock.
  SELECT count(*)::integer INTO v_sessions FROM roast_sessions WHERE plan_batch_id = p_batch_id;
  v_grams := round(GREATEST(COALESCE(v_batch.batch_count, 0) - v_sessions, 0) * v_batch.batch_size_kg * 1000)::integer;
  IF v_grams <= 0 THEN
    RETURN 0;
  END IF;

  IF v_batch.blend_id IS NOT NULL THEN
    -- Same split as save_roast_op: by bean id, the last component takes the rounding rest.
    SELECT count(*)::integer INTO v_count FROM blend_components WHERE blend_id = v_batch.blend_id;
    IF v_count = 0 THEN
      RAISE EXCEPTION 'blend has no components' USING ERRCODE = '23514';
    END IF;
    SELECT name INTO v_blend_name FROM blends WHERE id = v_batch.blend_id;
    FOR v_comp IN
      SELECT bean_id, ratio_pct FROM blend_components WHERE blend_id = v_batch.blend_id ORDER BY bean_id
    LOOP
      v_i := v_i + 1;
      IF v_i = v_count THEN
        v_share := v_grams - v_allocated;
      ELSE
        v_share := round(v_grams * (v_comp.ratio_pct / 100.0))::integer;
      END IF;
      v_allocated := v_allocated + v_share;
      IF v_share > 0 THEN
        INSERT INTO bean_stock_events (user_id, bean_id, delta_grams, event_type, reference_id, note, created_by)
        VALUES (v_owner, v_comp.bean_id, -v_share, 'roast', p_batch_id,
                COALESCE(v_blend_name, 'blend') || ' 블렌드 차감', auth.uid())
        ON CONFLICT (reference_id, bean_id) WHERE reference_id IS NOT NULL DO NOTHING;
      END IF;
    END LOOP;
  ELSE
    INSERT INTO bean_stock_events (user_id, bean_id, delta_grams, event_type, reference_id, created_by)
    VALUES (v_owner, v_batch.bean_id, -v_grams, 'roast', p_batch_id, auth.uid())
    ON CONFLICT (reference_id, bean_id) WHERE reference_id IS NOT NULL DO NOTHING;
  END IF;

  -- Estimate for the sessions that were never saved; upsert_roasted_inbound trims it later.
  v_inbound := round(v_grams * p_shrink_factor)::integer;
  IF v_inbound > 0 THEN
    INSERT INTO roasted_stock_events (user_id, bean_id, blend_id, delta_grams, event_type, reference_id, is_estimate, created_by)
    VALUES (v_owner,
            CASE WHEN v_batch.blend_id IS NOT NULL THEN NULL ELSE v_batch.bean_id END,
            v_batch.blend_id, v_inbound, 'roast_inbound', p_batch_id, true, auth.uid())
    ON CONFLICT (reference_id) WHERE event_type = 'roast_inbound' DO NOTHING;
  END IF;

  RETURN v_grams;
END;
$$;

REVOKE ALL ON FUNCTION public.deduct_plan_batch_remaining(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deduct_plan_batch_remaining(uuid, numeric) TO authenticated;

-- ── #894 / #917 session output after a batch estimate ──────────────────────────
-- The batch roast_inbound only estimates sessions that did not exist at batch
-- complete. A session saved before it is outside the estimate: its output is its own
-- inbound (#917). A session created afterwards is inside it: a measured output takes
-- that session's share out of the batch row, and the last share deletes the row. An
-- existing session inbound is corrected in place (#894).

CREATE OR REPLACE FUNCTION public.upsert_roasted_inbound(
  p_session_id uuid, p_user_id uuid, p_grams integer, p_is_estimate boolean
) RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_bean_id uuid;
  v_blend_id uuid;
  v_batch_id uuid;
  v_session_at timestamptz;
  v_batch_event uuid;
  v_batch_at timestamptz;
  v_batch_grams integer;
  v_batch_estimate boolean;
  v_has_session boolean;
  v_batch_count integer;
  v_before integer;
  v_claimed integer;
  v_remaining integer;
  v_kept integer;
BEGIN
  IF p_grams <= 0 THEN RETURN; END IF;

  SELECT s.bean_id, COALESCE(s.blend_id, b.blend_id), s.plan_batch_id, s.created_at
    INTO v_bean_id, v_blend_id, v_batch_id, v_session_at
  FROM roast_sessions s
  LEFT JOIN roast_plan_batches b ON b.id = s.plan_batch_id
  WHERE s.id = p_session_id;
  IF NOT FOUND THEN RETURN; END IF;

  IF v_blend_id IS NOT NULL THEN
    v_bean_id := NULL;
  ELSIF v_bean_id IS NULL THEN
    RETURN;
  END IF;

  v_has_session := EXISTS (
    SELECT 1 FROM roasted_stock_events WHERE reference_id = p_session_id AND event_type = 'roast_inbound'
  );

  IF v_batch_id IS NOT NULL AND NOT v_has_session THEN
    -- Serialize sessions trimming the same batch estimate.
    SELECT id, created_at, delta_grams, is_estimate
      INTO v_batch_event, v_batch_at, v_batch_grams, v_batch_estimate
    FROM roasted_stock_events
    WHERE reference_id = v_batch_id AND event_type = 'roast_inbound'
    FOR UPDATE;

    v_has_session := EXISTS (
      SELECT 1 FROM roasted_stock_events WHERE reference_id = p_session_id AND event_type = 'roast_inbound'
    );

    IF v_batch_event IS NOT NULL AND NOT v_has_session AND v_session_at > v_batch_at THEN
      -- Another estimate on top of the batch estimate would count the session twice.
      IF p_is_estimate OR NOT v_batch_estimate THEN
        RETURN;
      END IF;

      SELECT batch_count INTO v_batch_count FROM roast_plan_batches WHERE id = v_batch_id;
      SELECT count(*)::integer INTO v_before
      FROM roast_sessions WHERE plan_batch_id = v_batch_id AND created_at <= v_batch_at;
      SELECT count(*)::integer INTO v_claimed
      FROM roast_sessions s
      WHERE s.plan_batch_id = v_batch_id
        AND s.created_at > v_batch_at
        AND s.id <> p_session_id
        AND EXISTS (
          SELECT 1 FROM roasted_stock_events e WHERE e.reference_id = s.id AND e.event_type = 'roast_inbound'
        );

      v_remaining := COALESCE(v_batch_count, 0) - COALESCE(v_before, 0) - COALESCE(v_claimed, 0);
      IF v_remaining = 1 THEN
        DELETE FROM roasted_stock_events WHERE id = v_batch_event;
      ELSIF v_remaining > 1 THEN
        v_kept := round(v_batch_grams::numeric * (v_remaining - 1) / v_remaining)::integer;
        IF v_kept <= 0 THEN
          DELETE FROM roasted_stock_events WHERE id = v_batch_event;
        ELSE
          UPDATE roasted_stock_events SET delta_grams = v_kept WHERE id = v_batch_event;
        END IF;
      END IF;
    END IF;
  END IF;

  INSERT INTO roasted_stock_events (user_id, bean_id, blend_id, delta_grams, event_type, reference_id, is_estimate, created_by)
  VALUES (p_user_id, v_bean_id, v_blend_id, p_grams, 'roast_inbound', p_session_id, p_is_estimate, auth.uid())
  ON CONFLICT (reference_id) WHERE event_type = 'roast_inbound'
  DO UPDATE SET delta_grams = EXCLUDED.delta_grams, is_estimate = EXCLUDED.is_estimate;
END;
$$;

GRANT EXECUTE ON FUNCTION public.upsert_roasted_inbound(uuid, uuid, integer, boolean) TO authenticated;

-- ── #897 blend output cannot exceed its inputs ─────────────────────────────────
-- Checked in the shared insert so every caller gets the same rule.

CREATE OR REPLACE FUNCTION public.insert_roasted_stock_events_batch(p_events jsonb) RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_bad record;
BEGIN
  SELECT reference_id, input_grams, output_grams INTO v_bad
  FROM (
    SELECT e->>'reference_id' AS reference_id,
           COALESCE(SUM(-(e->>'delta_grams')::integer) FILTER (WHERE e->>'event_type' = 'blend_consume'), 0) AS input_grams,
           COALESCE(SUM((e->>'delta_grams')::integer) FILTER (WHERE e->>'event_type' = 'blend_produce'), 0) AS output_grams
    FROM jsonb_array_elements(COALESCE(p_events, '[]'::jsonb)) AS e
    WHERE e->>'event_type' IN ('blend_consume', 'blend_produce')
    GROUP BY e->>'reference_id'
  ) op
  WHERE output_grams > input_grams
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'blend_output_exceeds_input'
      USING ERRCODE = '23514',
            DETAIL = format('reference_id=%s input_grams=%s output_grams=%s',
                            v_bad.reference_id, v_bad.input_grams, v_bad.output_grams);
  END IF;

  INSERT INTO roasted_stock_events (user_id, bean_id, blend_id, delta_grams, event_type, reference_id, note, is_estimate)
  SELECT (e->>'user_id')::uuid, (e->>'bean_id')::uuid, (e->>'blend_id')::uuid,
         (e->>'delta_grams')::integer, e->>'event_type', (e->>'reference_id')::uuid,
         e->>'note', COALESCE((e->>'is_estimate')::boolean, false)
  FROM jsonb_array_elements(p_events) AS e
  ON CONFLICT DO NOTHING;
END;
$$;

-- ── #895 roasting requirements subtract roasted bulk ───────────────────────────
-- Each bean or blend bulk pool covers its products' roasted grams once, shared in
-- proportion to their demand. Only the uncovered grams become green to roast.

CREATE OR REPLACE FUNCTION public.get_roasting_requirements(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  IF NOT public.has_workspace_access(p_user_id) THEN
    RAISE EXCEPTION 'access_denied';
  END IF;
  RETURN (
    WITH demand AS (
      SELECT ol.product_id, SUM(ol.quantity)::integer AS ordered_units
      FROM public.order_lines ol
      JOIN public.orders o ON o.id = ol.order_id
      WHERE ol.user_id = p_user_id
        AND ol.status = 'active'
        AND ol.product_id IS NOT NULL
        AND o.status IN ('paid', 'preparing')
        AND o.fulfilled_at IS NULL
      GROUP BY ol.product_id
    ),
    stock AS (
      SELECT e.product_id, SUM(e.delta_units)::integer AS units
      FROM public.product_stock_events e
      GROUP BY e.product_id
    ),
    shortfall AS (
      SELECT
        d.product_id,
        d.ordered_units,
        COALESCE(st.units, 0) AS on_hand_units,
        GREATEST(0, d.ordered_units - COALESCE(st.units, 0)) AS shortfall_units,
        p.name,
        p.bean_id,
        p.blend_id,
        p.roast_profile_id,
        p.net_weight_grams,
        p.yield_pct,
        CASE WHEN p.blend_id IS NOT NULL THEN 'blend:' || p.blend_id::text
             ELSE 'bean:' || p.bean_id::text END AS bulk_key
      FROM demand d
      JOIN public.products p ON p.id = d.product_id
      LEFT JOIN stock st ON st.product_id = d.product_id
    ),
    bulk AS (
      SELECT
        CASE WHEN e.blend_id IS NOT NULL THEN 'blend:' || e.blend_id::text
             ELSE 'bean:' || e.bean_id::text END AS bulk_key,
        GREATEST(0, SUM(e.delta_grams))::numeric AS grams
      FROM public.roasted_stock_events e
      WHERE e.user_id = p_user_id
      GROUP BY 1
    ),
    -- Fraction of each product's roasted grams the bulk pool cannot cover.
    uncovered AS (
      SELECT
        s.*,
        GREATEST(0, 1 - COALESCE(b.grams, 0)
          / NULLIF(SUM(s.shortfall_units::numeric * s.net_weight_grams) OVER (PARTITION BY s.bulk_key), 0)
        ) AS fraction
      FROM shortfall s
      LEFT JOIN bulk b ON b.bulk_key = s.bulk_key
      WHERE s.shortfall_units > 0
    ),
    bean_demand AS (
      SELECT
        COALESCE(bc.bean_id, u.bean_id) AS bean_id,
        u.roast_profile_id,
        SUM(
          u.shortfall_units * u.net_weight_grams * u.fraction
          * COALESCE(bc.ratio_pct, 100) / 100
        ) AS roasted_grams,
        SUM(
          u.shortfall_units * u.net_weight_grams * u.fraction
          * COALESCE(bc.ratio_pct, 100) / 100 / u.yield_pct
        ) AS green_grams
      FROM uncovered u
      LEFT JOIN public.blend_components bc ON bc.blend_id = u.blend_id
      WHERE u.fraction > 0
        AND (u.bean_id IS NOT NULL OR bc.bean_id IS NOT NULL)
      GROUP BY COALESCE(bc.bean_id, u.bean_id), u.roast_profile_id
    ),
    green_stock AS (
      SELECT e.bean_id, SUM(e.delta_grams)::integer AS grams
      FROM public.bean_stock_events e
      JOIN (SELECT DISTINCT bd.bean_id FROM bean_demand bd) d ON d.bean_id = e.bean_id
      GROUP BY e.bean_id
    )
    SELECT jsonb_build_object(
      'products', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'product_id', s.product_id,
          'name', s.name,
          'ordered_units', s.ordered_units,
          'on_hand_units', s.on_hand_units,
          'shortfall_units', s.shortfall_units
        ) ORDER BY s.name)
        FROM shortfall s
      ), '[]'::jsonb),
      'beans', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'bean_id', bd.bean_id,
          'roast_profile_id', bd.roast_profile_id,
          'roasted_grams_needed', ROUND(bd.roasted_grams)::integer,
          'green_grams_needed', ROUND(bd.green_grams)::integer,
          'green_available', COALESCE(gs.grams, 0)
        ))
        FROM bean_demand bd
        LEFT JOIN green_stock gs ON gs.bean_id = bd.bean_id
      ), '[]'::jsonb)
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_roasting_requirements(uuid) TO authenticated;
