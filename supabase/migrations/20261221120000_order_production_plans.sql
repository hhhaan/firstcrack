-- Order-driven production plans.
--
-- Turns the roasting requirements of open paid orders into one-off schedule batches and records
-- which order lines each batch serves. Nothing here touches a stock ledger: batches deduct stock
-- through the existing complete-batch / roast-save paths only.
--
-- * roast_plan_batches.source marks batches created from orders ('orders') apart from manual ones.
-- * production_allocations links order lines to the batch roasted grams meant for them (N:M).
-- * production_plan_runs makes a plan request idempotent and keeps an audit trail.
-- * get_roasting_requirements subtracts the remaining output of open order batches, so a second
--   generation for the same demand finds nothing left to plan.
-- * create_order_production_plan writes day plan + batches + allocations in one transaction,
--   serialized per workspace, and refuses a batch the remaining demand does not need.

-- ── 1. Batch source ───────────────────────────────────────────────────────────

ALTER TABLE public.roast_plan_batches
  ADD COLUMN source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'orders'));

COMMENT ON COLUMN public.roast_plan_batches.source IS
  'manual = added on the schedule; orders = created by create_order_production_plan.';

-- ── 2. Order line ↔ batch allocations ─────────────────────────────────────────

CREATE TABLE public.production_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  plan_batch_id uuid NOT NULL REFERENCES public.roast_plan_batches(id) ON DELETE CASCADE,
  order_line_id uuid NOT NULL REFERENCES public.order_lines(id) ON DELETE CASCADE,
  bean_id uuid NOT NULL REFERENCES public.beans(id) ON DELETE CASCADE,
  roasted_grams integer NOT NULL CHECK (roasted_grams > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_batch_id, order_line_id, bean_id)
);

COMMENT ON TABLE public.production_allocations IS
  'Planned roasted grams of a schedule batch reserved for an order line. Informational: stock moves only through the ledgers.';

CREATE INDEX production_allocations_line_idx ON public.production_allocations(order_line_id);
CREATE INDEX production_allocations_owner_idx ON public.production_allocations(user_id);

ALTER TABLE public.production_allocations ENABLE ROW LEVEL SECURITY;

CREATE POLICY production_allocations_select ON public.production_allocations
  FOR SELECT TO authenticated USING (public.has_workspace_access(user_id));

-- Inserts come from create_order_production_plan (SECURITY INVOKER). The batch and the line must
-- belong to the same workspace as the row.
CREATE POLICY production_allocations_insert ON public.production_allocations
  FOR INSERT TO authenticated WITH CHECK (
    public.has_workspace_access(user_id)
    AND EXISTS (
      SELECT 1 FROM public.roast_plan_batches b JOIN public.roast_day_plans d ON d.id = b.plan_id
      WHERE b.id = plan_batch_id AND d.user_id = production_allocations.user_id)
    AND EXISTS (
      SELECT 1 FROM public.order_lines l
      WHERE l.id = order_line_id AND l.user_id = production_allocations.user_id)
  );

REVOKE ALL ON public.production_allocations FROM PUBLIC, anon;
GRANT SELECT, INSERT ON public.production_allocations TO authenticated;
GRANT ALL ON public.production_allocations TO service_role;

-- ── 3. Plan request log (idempotency + audit) ─────────────────────────────────

CREATE TABLE public.production_plan_runs (
  request_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  plan_date date NOT NULL,
  result jsonb NOT NULL,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX production_plan_runs_owner_idx ON public.production_plan_runs(user_id, created_at DESC);

ALTER TABLE public.production_plan_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY production_plan_runs_select ON public.production_plan_runs
  FOR SELECT TO authenticated USING (public.has_workspace_access(user_id));
CREATE POLICY production_plan_runs_insert ON public.production_plan_runs
  FOR INSERT TO authenticated WITH CHECK (public.has_workspace_access(user_id));

REVOKE ALL ON public.production_plan_runs FROM PUBLIC, anon;
GRANT SELECT, INSERT ON public.production_plan_runs TO authenticated;
GRANT ALL ON public.production_plan_runs TO service_role;

-- ── 4. Plan gate (mirrors ORDER_INTEGRATION_PLANS in src/shared/lib/features/plan-matrix.ts) ─

-- Returns false for a workspace the caller cannot open, so it reveals nothing about other owners.
CREATE OR REPLACE FUNCTION public.order_integration_allowed(p_owner uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.has_workspace_access(p_owner) AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_owner AND plan IN ('enterprise', 'team', 'tester', 'trial-event'));
$$;

REVOKE ALL ON FUNCTION public.order_integration_allowed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.order_integration_allowed(uuid) TO authenticated;

-- ── 5. Remaining output of open order batches ─────────────────────────────────
-- A batch's remaining slots are batch_count minus linked sessions (the same count
-- deduct_plan_batch_remaining uses). Saved sessions and a completed batch already appear as
-- roasted stock, so only the slots still to roast count as planned.

CREATE OR REPLACE FUNCTION public.order_planned_roasted_grams(p_user_id uuid)
RETURNS TABLE (bean_id uuid, roast_profile_id uuid, roasted_grams numeric)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $$
  SELECT b.bean_id, b.roast_profile_id,
    SUM(GREATEST(b.batch_count - s.sessions, 0) * b.batch_size_kg * 1000 * b.yield_pct) AS roasted_grams
  FROM public.roast_plan_batches b
  JOIN public.roast_day_plans d ON d.id = b.plan_id
  CROSS JOIN LATERAL (
    SELECT count(*)::integer AS sessions FROM public.roast_sessions rs WHERE rs.plan_batch_id = b.id
  ) s
  WHERE d.user_id = p_user_id
    AND b.source = 'orders'
    AND b.status IN ('pending', 'in-progress')
    AND b.exception_type IS NULL
    AND b.bean_id IS NOT NULL
    AND NOT public.roast_deduction_blocked(b.id)
  GROUP BY b.bean_id, b.roast_profile_id;
$$;

REVOKE ALL ON FUNCTION public.order_planned_roasted_grams(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.order_planned_roasted_grams(uuid) TO authenticated;

-- ── 6. Roasting requirements with planned output ──────────────────────────────
-- Same demand, stock and bulk math as 20261205120000 (#895). Added:
--   beans[].open_roasted_grams / open_green_grams  demand before planned batches
--   beans[].planned_roasted_grams                  remaining output of open order batches
--   beans[].roasted_grams_needed / green_grams_needed now exclude that planned output
--   planned[]        every (bean, profile) with planned output, including ones whose demand vanished
--   unmapped         open order lines without a product: excluded from every number above
-- Changed: single-bean bulk left after single-origin products now covers blend components
-- (post-roast blending), so roasted component batches keep a blend order covered.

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
    component_demand AS (
      SELECT
        COALESCE(bc.bean_id, u.bean_id) AS bean_id,
        u.roast_profile_id,
        (u.blend_id IS NOT NULL) AS via_blend,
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
      GROUP BY 1, 2, 3
    ),
    -- Post-roast blending: a blend's components are roasted as single beans and blended later,
    -- so single-bean bulk left after single-origin products covers blend components. Without
    -- this, roasting the planned components would reopen the blend demand until blending.
    bean_residual AS (
      SELECT b.bean_id, GREATEST(0, b.grams - COALESCE(s.need, 0)) AS grams
      FROM (
        SELECT substr(bk.bulk_key, 6)::uuid AS bean_id, bk.grams
        FROM bulk bk WHERE bk.bulk_key LIKE 'bean:%'
      ) b
      LEFT JOIN (
        SELECT sf.bean_id, SUM(sf.shortfall_units::numeric * sf.net_weight_grams) AS need
        FROM shortfall sf WHERE sf.blend_id IS NULL AND sf.bean_id IS NOT NULL
        GROUP BY sf.bean_id
      ) s ON s.bean_id = b.bean_id
    ),
    blend_cover AS (
      SELECT cd.bean_id,
        GREATEST(0, 1 - COALESCE(MAX(r.grams), 0) / NULLIF(SUM(cd.roasted_grams), 0)) AS factor
      FROM component_demand cd
      LEFT JOIN bean_residual r ON r.bean_id = cd.bean_id
      WHERE cd.via_blend
      GROUP BY cd.bean_id
    ),
    bean_demand AS (
      SELECT d.bean_id, d.roast_profile_id, SUM(d.roasted_grams) AS roasted_grams, SUM(d.green_grams) AS green_grams
      FROM (
        SELECT cd.bean_id, cd.roast_profile_id,
          cd.roasted_grams * CASE WHEN cd.via_blend THEN COALESCE(bf.factor, 1) ELSE 1 END AS roasted_grams,
          cd.green_grams * CASE WHEN cd.via_blend THEN COALESCE(bf.factor, 1) ELSE 1 END AS green_grams
        FROM component_demand cd
        LEFT JOIN blend_cover bf ON bf.bean_id = cd.bean_id
      ) d
      GROUP BY d.bean_id, d.roast_profile_id
      HAVING SUM(d.roasted_grams) > 0
    ),
    planned AS (
      SELECT * FROM public.order_planned_roasted_grams(p_user_id) pl WHERE pl.roasted_grams > 0
    ),
    remaining AS (
      SELECT
        bd.*,
        COALESCE(pl.roasted_grams, 0) AS planned_grams,
        GREATEST(0, bd.roasted_grams - COALESCE(pl.roasted_grams, 0)) AS roasted_left
      FROM bean_demand bd
      LEFT JOIN planned pl
        ON pl.bean_id = bd.bean_id AND pl.roast_profile_id IS NOT DISTINCT FROM bd.roast_profile_id
    ),
    green_stock AS (
      SELECT e.bean_id, SUM(e.delta_grams)::integer AS grams
      FROM public.bean_stock_events e
      JOIN (SELECT DISTINCT bd.bean_id FROM bean_demand bd) d ON d.bean_id = e.bean_id
      GROUP BY e.bean_id
    ),
    unmapped AS (
      SELECT count(*)::integer AS lines, count(DISTINCT ol.order_id)::integer AS orders
      FROM public.order_lines ol
      JOIN public.orders o ON o.id = ol.order_id
      WHERE ol.user_id = p_user_id
        AND ol.status = 'active'
        AND ol.product_id IS NULL
        AND o.status IN ('paid', 'preparing')
        AND o.fulfilled_at IS NULL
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
          'bean_id', r.bean_id,
          'roast_profile_id', r.roast_profile_id,
          'roasted_grams_needed', ROUND(r.roasted_left)::integer,
          'green_grams_needed', ROUND(
            CASE WHEN r.roasted_grams > 0 THEN r.green_grams * r.roasted_left / r.roasted_grams ELSE 0 END
          )::integer,
          'open_roasted_grams', ROUND(r.roasted_grams)::integer,
          'open_green_grams', ROUND(r.green_grams)::integer,
          'planned_roasted_grams', ROUND(r.planned_grams)::integer,
          'green_available', COALESCE(gs.grams, 0)
        ))
        FROM remaining r
        LEFT JOIN green_stock gs ON gs.bean_id = r.bean_id
      ), '[]'::jsonb),
      'planned', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'bean_id', pl.bean_id,
          'roast_profile_id', pl.roast_profile_id,
          'roasted_grams', ROUND(pl.roasted_grams)::integer
        ))
        FROM planned pl
      ), '[]'::jsonb),
      'unmapped', (SELECT jsonb_build_object('lines', u.lines, 'orders', u.orders) FROM unmapped u)
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_roasting_requirements(uuid) TO authenticated;

-- ── 7. Create an order production plan ────────────────────────────────────────
-- p_batches: [{ bean_id, roast_profile_id|null, batch_count, batch_size_kg, yield_pct, machine_id?, green_lot?, notes? }]
-- One row per (bean, profile); batch_count equal batches of batch_size_kg green each.
--
-- Guards, all inside one transaction under a per-workspace advisory lock:
--   access_denied / feature_not_available   workspace access and Enterprise-class plan
--   production_already_planned              the group has no remaining demand (planned or stocked)
--   production_plan_exceeds_need            the last batch is not needed ((n-1) batches cover it)
--   duplicate_plan_group                    the same (bean, profile) twice in one request
-- A replay of the same p_request_id returns the stored result without writing again.
--
-- Allocations walk the group's open lines oldest order first. The share stock already covers is
-- skipped first, then the still-unroasted share of earlier allocations (the same remaining slots
-- order_planned_roasted_grams counts), then this plan's output is assigned. A batch that came out
-- short therefore leaves its line open for a top-up batch.

CREATE OR REPLACE FUNCTION public.create_order_production_plan(
  p_user_id uuid,
  p_date date,
  p_batches jsonb,
  p_request_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_existing public.production_plan_runs;
  v_req jsonb;
  v_row jsonb;
  v_item jsonb;
  v_plan_id uuid;
  v_order_index integer;
  v_bean uuid;
  v_profile uuid;
  v_count integer;
  v_size numeric;
  v_yield numeric;
  v_need numeric;
  v_open numeric;
  v_output numeric;
  v_bean_name text;
  v_batch_id uuid;
  v_generated integer;
  v_seen text[] := ARRAY[]::text[];
  v_key text;
  v_batches jsonb := '[]'::jsonb;
  v_alloc_count integer := 0;
  v_line record;
  v_total_need numeric;
  v_stock_credit numeric;
  v_line_left numeric;
  v_take integer;
  v_cover numeric;
  v_result jsonb;
BEGIN
  IF p_user_id IS NULL OR NOT public.has_workspace_access(p_user_id) THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501';
  END IF;
  IF NOT public.order_integration_allowed(p_user_id) THEN
    RAISE EXCEPTION 'feature_not_available' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_date IS NULL THEN
    RAISE EXCEPTION 'invalid production plan' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_batches) IS DISTINCT FROM 'array' OR jsonb_array_length(p_batches) = 0
     OR jsonb_array_length(p_batches) > 100 THEN
    RAISE EXCEPTION 'invalid production plan' USING ERRCODE = '22023';
  END IF;

  -- One planner per workspace at a time: the requirement read below must see the batches the
  -- previous plan wrote.
  PERFORM pg_advisory_xact_lock(hashtextextended('order_production_plan:' || p_user_id::text, 0));

  SELECT * INTO v_existing FROM public.production_plan_runs WHERE request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.user_id <> p_user_id THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501';
    END IF;
    RETURN v_existing.result || jsonb_build_object('replayed', true);
  END IF;

  v_req := public.get_roasting_requirements(p_user_id);

  SELECT id INTO v_plan_id FROM public.roast_day_plans
  WHERE user_id = p_user_id AND date = p_date ORDER BY created_at LIMIT 1;
  IF v_plan_id IS NULL THEN
    INSERT INTO public.roast_day_plans(user_id, date, notes) VALUES (p_user_id, p_date, '')
    ON CONFLICT DO NOTHING RETURNING id INTO v_plan_id;
    IF v_plan_id IS NULL THEN
      SELECT id INTO v_plan_id FROM public.roast_day_plans
      WHERE user_id = p_user_id AND date = p_date ORDER BY created_at LIMIT 1;
    END IF;
  END IF;

  SELECT COALESCE(max(order_index) + 1, 0) INTO v_order_index
  FROM public.roast_plan_batches WHERE plan_id = v_plan_id;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_batches) LOOP
    BEGIN
      v_bean := (v_item->>'bean_id')::uuid;
      v_profile := NULLIF(v_item->>'roast_profile_id', '')::uuid;
      v_count := (v_item->>'batch_count')::integer;
      v_size := (v_item->>'batch_size_kg')::numeric;
      v_yield := (v_item->>'yield_pct')::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'invalid production plan' USING ERRCODE = '22023';
    END;
    IF v_bean IS NULL OR v_count IS NULL OR v_count < 1 OR v_count > 100
       OR v_size IS NULL OR v_size <= 0 OR v_size > 1000
       OR v_yield IS NULL OR v_yield <= 0 OR v_yield > 1 THEN
      RAISE EXCEPTION 'invalid production plan' USING ERRCODE = '22023';
    END IF;
    -- Grams resolution keeps batch_count exact (see the generated column).
    v_size := round(v_size, 3);
    v_yield := round(v_yield, 4);

    v_key := v_bean::text || ':' || COALESCE(v_profile::text, '');
    IF v_key = ANY (v_seen) THEN
      RAISE EXCEPTION 'duplicate_plan_group' USING ERRCODE = '22023';
    END IF;
    v_seen := v_seen || v_key;

    SELECT name INTO v_bean_name FROM public.beans WHERE id = v_bean AND user_id = p_user_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'bean not found' USING ERRCODE = 'no_data_found';
    END IF;

    SELECT r INTO v_row FROM jsonb_array_elements(v_req->'beans') r
    WHERE (r->>'bean_id')::uuid = v_bean
      AND NULLIF(r->>'roast_profile_id', '')::uuid IS NOT DISTINCT FROM v_profile;
    v_need := COALESCE((v_row->>'roasted_grams_needed')::numeric, 0);
    v_open := COALESCE((v_row->>'open_roasted_grams')::numeric, 0);
    IF v_need <= 0 THEN
      RAISE EXCEPTION 'production_already_planned'
        USING ERRCODE = '23505', DETAIL = format('bean_id=%s roast_profile_id=%s', v_bean, v_profile);
    END IF;

    v_output := v_size * 1000 * v_yield;
    IF (v_count - 1) * v_output >= v_need THEN
      RAISE EXCEPTION 'production_plan_exceeds_need'
        USING ERRCODE = '22023', DETAIL = format('bean_id=%s needed_grams=%s', v_bean, round(v_need));
    END IF;

    INSERT INTO public.roast_plan_batches(
      plan_id, bean_id, bean_name, roast_profile_id, batch_type, machine_id, green_lot, notes,
      batch_size_kg, yield_pct, target_roasted_kg, order_index, status, source)
    VALUES (
      v_plan_id, v_bean, v_bean_name, v_profile, 'Single Origin',
      NULLIF(v_item->>'machine_id', ''), COALESCE(v_item->>'green_lot', ''), COALESCE(v_item->>'notes', ''),
      v_size, v_yield, v_count * v_size * v_yield, v_order_index, 'pending', 'orders')
    RETURNING id, batch_count INTO v_batch_id, v_generated;
    IF v_generated <> v_count THEN
      RAISE EXCEPTION 'batch count mismatch' USING ERRCODE = '22023';
    END IF;
    v_order_index := v_order_index + 1;

    -- Allocations for this batch.
    v_output := v_count * v_size * 1000 * v_yield;
    SELECT COALESCE(SUM(l.need), 0) INTO v_total_need FROM (
      SELECT ol.quantity * p.net_weight_grams * COALESCE(bc.ratio_pct, 100) / 100.0 AS need
      FROM public.order_lines ol
      JOIN public.orders o ON o.id = ol.order_id
      JOIN public.products p ON p.id = ol.product_id
      LEFT JOIN public.blend_components bc ON bc.blend_id = p.blend_id
      WHERE ol.user_id = p_user_id AND ol.status = 'active'
        AND o.status IN ('paid', 'preparing') AND o.fulfilled_at IS NULL
        AND COALESCE(bc.bean_id, p.bean_id) = v_bean
        AND p.roast_profile_id IS NOT DISTINCT FROM v_profile
    ) l;
    v_stock_credit := GREATEST(0, v_total_need - v_open);

    FOR v_line IN
      SELECT ol.id,
        ol.quantity * p.net_weight_grams * COALESCE(bc.ratio_pct, 100) / 100.0 AS need,
        -- Only the unroasted share of earlier allocations still counts: roasted output is
        -- already in v_stock_credit, so counting it again would leave a short line unallocated.
        COALESCE((SELECT SUM(a.roasted_grams * GREATEST(b.batch_count - s.sessions, 0)::numeric / b.batch_count)
                  FROM public.production_allocations a
                  JOIN public.roast_plan_batches b ON b.id = a.plan_batch_id
                  CROSS JOIN LATERAL (
                    SELECT count(*)::integer AS sessions FROM public.roast_sessions rs WHERE rs.plan_batch_id = b.id
                  ) s
                  WHERE a.order_line_id = ol.id AND a.bean_id = v_bean
                    AND b.status IN ('pending', 'in-progress') AND b.exception_type IS NULL
                    AND b.batch_count > 0 AND NOT public.roast_deduction_blocked(b.id)), 0) AS allocated
      FROM public.order_lines ol
      JOIN public.orders o ON o.id = ol.order_id
      JOIN public.products p ON p.id = ol.product_id
      LEFT JOIN public.blend_components bc ON bc.blend_id = p.blend_id
      WHERE ol.user_id = p_user_id AND ol.status = 'active'
        AND o.status IN ('paid', 'preparing') AND o.fulfilled_at IS NULL
        AND COALESCE(bc.bean_id, p.bean_id) = v_bean
        AND p.roast_profile_id IS NOT DISTINCT FROM v_profile
      ORDER BY o.ordered_at, o.id, ol.id
    LOOP
      EXIT WHEN v_output < 1;
      v_line_left := v_line.need;
      IF v_stock_credit > 0 THEN
        v_cover := LEAST(v_stock_credit, v_line_left);
        v_stock_credit := v_stock_credit - v_cover;
        v_line_left := v_line_left - v_cover;
      END IF;
      v_line_left := v_line_left - v_line.allocated;
      CONTINUE WHEN v_line_left < 1;
      v_take := floor(LEAST(v_line_left, v_output))::integer;
      CONTINUE WHEN v_take < 1;
      INSERT INTO public.production_allocations(user_id, plan_batch_id, order_line_id, bean_id, roasted_grams)
      VALUES (p_user_id, v_batch_id, v_line.id, v_bean, v_take);
      v_output := v_output - v_take;
      v_alloc_count := v_alloc_count + 1;
    END LOOP;

    v_batches := v_batches || jsonb_build_object(
      'id', v_batch_id, 'bean_id', v_bean, 'roast_profile_id', v_profile,
      'batch_count', v_count, 'batch_size_kg', v_size);
  END LOOP;

  v_result := jsonb_build_object(
    'plan_id', v_plan_id, 'plan_date', p_date, 'batches', v_batches, 'allocations', v_alloc_count);
  INSERT INTO public.production_plan_runs(request_id, user_id, plan_date, result)
  VALUES (p_request_id, p_user_id, p_date, v_result);
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.create_order_production_plan(uuid, date, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_order_production_plan(uuid, date, jsonb, uuid) TO authenticated;

-- ── 8. Trace an order to its batches and roasts ───────────────────────────────

CREATE OR REPLACE FUNCTION public.get_order_production_trace(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_owner uuid;
BEGIN
  SELECT user_id INTO v_owner FROM public.orders WHERE id = p_order_id;
  IF v_owner IS NULL OR NOT public.has_workspace_access(v_owner) THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'order_line_id', a.order_line_id,
      'bean_id', a.bean_id,
      'roasted_grams', a.roasted_grams,
      'plan_batch_id', b.id,
      'plan_date', d.date,
      'bean_name', b.bean_name,
      'green_lot', b.green_lot,
      'roast_profile_id', b.roast_profile_id,
      'batch_status', b.status,
      'session_ids', COALESCE((
        SELECT jsonb_agg(rs.id) FROM public.roast_sessions rs WHERE rs.plan_batch_id = b.id
      ), '[]'::jsonb)
    ) ORDER BY d.date, b.order_index)
    FROM public.production_allocations a
    JOIN public.order_lines ol ON ol.id = a.order_line_id
    JOIN public.roast_plan_batches b ON b.id = a.plan_batch_id
    JOIN public.roast_day_plans d ON d.id = b.plan_id
    WHERE ol.order_id = p_order_id
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.get_order_production_trace(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_order_production_trace(uuid) TO authenticated;
