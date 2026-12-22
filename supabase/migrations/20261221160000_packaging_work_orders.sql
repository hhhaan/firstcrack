-- Packaging work orders (Phase 8): what to pack for open orders, and each packaging completion.
--
-- * No second ledger writer. A completion books through insert_packaging_op, the same two legs as
--   packaging from the products table: product roast_inbound (+units) and roasted packaging
--   (-units x net weight). Lost coffee is a separate roasted write_off, so the packaging row always
--   equals the goods made. fulfill_order then deducts products only: roasted stock moves once.
-- * No stored work order status. Need comes from get_roasting_requirements (one open-order filter),
--   a partial completion is several runs, and what is left is demand minus stock on hand.
-- * packaging_runs is append-only for clients: SELECT only, written by the two RPCs below. The run
--   id is the reference of every ledger row it books, including the inspection write-off.
-- * Short roasted stock never refuses a completion (negative inventory policy, 20261127000000).
-- * Source roasts are declared by the packer, never guessed: the roasted ledger is per bean or
--   blend, not per roast.

-- ── 1. Product packaging spec ─────────────────────────────────────────────────
-- Every sales option (200 g whole bean, 200 g hand drip) is already its own product through
-- product_channel_skus, so grind and material belong to the product, not to parsed order text.

ALTER TABLE public.products
  ADD COLUMN grind text CONSTRAINT products_grind_check
    CHECK (grind IN ('whole_bean', 'espresso', 'moka_pot', 'hand_drip', 'drip_machine', 'french_press', 'cold_brew')),
  ADD COLUMN package_material text CONSTRAINT products_package_material_check
    CHECK (char_length(btrim(package_material)) BETWEEN 1 AND 80);

COMMENT ON COLUMN public.products.grind IS 'Grind this product is sold in. NULL = not specified (never treated as whole bean).';
COMMENT ON COLUMN public.products.package_material IS 'Packaging material used for this product, free text.';

-- ── 2. Completions ────────────────────────────────────────────────────────────

CREATE TABLE public.packaging_runs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq                bigint GENERATED ALWAYS AS IDENTITY,
  -- Client op id shared by the runs of one submit: a replay returns them instead of booking again.
  request_id         uuid NOT NULL,
  user_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- Plain ids plus a name snapshot, no FK: the history outlives a deleted product or roast.
  product_id         uuid NOT NULL,
  product_name       text NOT NULL,
  bean_id            uuid,
  blend_id           uuid,
  net_weight_grams   integer NOT NULL,
  grind              text,
  package_material   text,
  units_packed       integer NOT NULL CHECK (units_packed >= 0),
  units_defect       integer NOT NULL DEFAULT 0 CHECK (units_defect >= 0),
  -- Coffee lost outside finished packs (grinder retention, spills).
  loss_grams         integer NOT NULL DEFAULT 0 CHECK (loss_grams >= 0),
  source_session_ids uuid[] NOT NULL DEFAULT '{}',
  checklist          text[] NOT NULL DEFAULT '{}'
    CHECK (checklist <@ ARRAY['lot', 'grind', 'weigh', 'seal', 'label']::text[]),
  assignee_id        uuid,
  note               text CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500),
  inspected_at       timestamptz,
  inspected_by       uuid,
  inspection_failed_units integer,
  inspection_note    text CHECK (inspection_note IS NULL OR char_length(inspection_note) BETWEEN 1 AND 500),
  created_by         uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT packaging_runs_request_product_unique UNIQUE (request_id, product_id),
  CONSTRAINT packaging_run_not_empty CHECK (units_packed + units_defect + loss_grams > 0),
  CONSTRAINT packaging_run_inspection CHECK (
    (inspected_at IS NULL AND inspection_failed_units IS NULL)
    OR (inspected_at IS NOT NULL AND inspection_failed_units BETWEEN 0 AND units_packed
        AND (inspection_failed_units = 0 OR inspection_note IS NOT NULL)))
);

COMMENT ON TABLE public.packaging_runs IS
  'One packaging completion per row (a partial completion is several rows). Written only by record_packaging_runs and inspect_packaging_run.';

CREATE INDEX packaging_runs_owner_idx ON public.packaging_runs(user_id, seq DESC);

ALTER TABLE public.packaging_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY packaging_runs_select ON public.packaging_runs
  FOR SELECT TO authenticated USING (public.has_workspace_access(user_id));
-- Default privileges grant ALL to anon/authenticated on new tables: take them back.
REVOKE ALL ON public.packaging_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.packaging_runs TO authenticated;
GRANT ALL ON public.packaging_runs TO service_role;

CREATE TRIGGER trg_readonly_write_block BEFORE INSERT OR UPDATE ON public.packaging_runs
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_writable();
CREATE TRIGGER trg_starter_paid_feature BEFORE INSERT OR DELETE OR UPDATE ON public.packaging_runs
  FOR EACH ROW EXECUTE FUNCTION private.enforce_starter_paid_feature();

-- ── 3. Record completions ─────────────────────────────────────────────────────
-- p_runs: [{product_id, units_packed, units_defect?, loss_grams?, source_session_ids?, checklist?,
--           assignee_id?, note?}], one row per product, all or nothing.
-- Errors: access_denied / feature_not_available (42501), invalid_packaging_run (22023),
-- packaging_product_not_found (P0002), work_assignee_not_member (23514),
-- packaging_source_mismatch (a source is not a weighed roast of that bean or blend; 23514),
-- packaging_source_failed_qc (23514).

CREATE FUNCTION public.record_packaging_runs(p_user_id uuid, p_request_id uuid, p_runs jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_item jsonb;
  v_product public.products;
  v_run public.packaging_runs;
  v_packed integer;
  v_defect integer;
  v_loss integer;
  v_sources uuid[];
  v_checklist text[];
  v_assignee uuid;
  v_note text;
  v_has_source boolean;
  v_lost bigint;
  v_ids uuid[];
  v_replayed boolean := false;
BEGIN
  IF p_user_id IS NULL OR NOT public.has_workspace_access(p_user_id) THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501';
  END IF;
  IF NOT public.order_integration_allowed(p_user_id) THEN
    RAISE EXCEPTION 'feature_not_available' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR jsonb_typeof(p_runs) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_runs) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'invalid_packaging_run' USING ERRCODE = '22023';
  END IF;

  -- Two copies of one request wait here; the second then replays the first.
  PERFORM pg_advisory_xact_lock(hashtextextended('packaging_request:' || p_request_id::text, 0));
  IF EXISTS (SELECT 1 FROM packaging_runs WHERE request_id = p_request_id AND user_id <> p_user_id) THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(id ORDER BY seq) INTO v_ids FROM packaging_runs WHERE request_id = p_request_id;
  v_replayed := v_ids IS NOT NULL;

  IF NOT v_replayed THEN
    -- One lock order for overlapping requests. NO KEY: order sync and dispatch only take key locks on products.
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_runs) ORDER BY value->>'product_id' LOOP
      BEGIN
        v_packed := COALESCE((v_item->>'units_packed')::integer, 0);
        v_defect := COALESCE((v_item->>'units_defect')::integer, 0);
        v_loss := COALESCE((v_item->>'loss_grams')::integer, 0);
        v_assignee := NULLIF(v_item->>'assignee_id', '')::uuid;
        SELECT * INTO v_product FROM products
          WHERE id = (v_item->>'product_id')::uuid AND user_id = p_user_id FOR NO KEY UPDATE;
        SELECT COALESCE(array_agg(DISTINCT s::uuid), '{}') INTO v_sources
          FROM jsonb_array_elements_text(COALESCE(v_item->'source_session_ids', '[]')) s;
        SELECT COALESCE(array_agg(DISTINCT k), '{}') INTO v_checklist
          FROM jsonb_array_elements_text(COALESCE(v_item->'checklist', '[]')) k;
      EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR invalid_parameter_value THEN
        RAISE EXCEPTION 'invalid_packaging_run' USING ERRCODE = '22023';
      END;
      v_note := NULLIF(btrim(v_item->>'note'), '');
      IF v_product.id IS NULL THEN
        RAISE EXCEPTION 'packaging_product_not_found' USING ERRCODE = 'P0002';
      END IF;
      v_has_source := v_product.bean_id IS NOT NULL OR v_product.blend_id IS NOT NULL;
      v_lost := v_defect::bigint * v_product.net_weight_grams + v_loss;
      IF v_packed < 0 OR v_defect < 0 OR v_loss < 0 OR v_packed::bigint + v_defect + v_loss = 0
         OR v_packed::bigint * v_product.net_weight_grams > 1000000000 OR v_lost > 1000000000
         OR char_length(v_note) > 500
         OR NOT v_checklist <@ ARRAY['lot', 'grind', 'weigh', 'seal', 'label']::text[]
         OR (NOT v_has_source AND (v_loss > 0 OR cardinality(v_sources) > 0)) THEN
        RAISE EXCEPTION 'invalid_packaging_run' USING ERRCODE = '22023';
      END IF;
      IF v_assignee IS NOT NULL AND NOT public.is_workspace_member(p_user_id, v_assignee) THEN
        RAISE EXCEPTION 'work_assignee_not_member' USING ERRCODE = '23514';
      END IF;

      IF cardinality(v_sources) > 0 THEN
        -- Same row record_roast_qc locks, so a fail lands wholly before or after this check.
        PERFORM 1 FROM roast_sessions WHERE id = ANY(v_sources) ORDER BY id FOR SHARE;
        IF (SELECT count(*) FROM roasted_stock_events e
            WHERE e.reference_id = ANY(v_sources) AND e.event_type = 'roast_inbound' AND e.user_id = p_user_id
              AND e.bean_id IS NOT DISTINCT FROM v_product.bean_id
              AND e.blend_id IS NOT DISTINCT FROM v_product.blend_id) <> cardinality(v_sources) THEN
          RAISE EXCEPTION 'packaging_source_mismatch' USING ERRCODE = '23514';
        END IF;
        IF EXISTS (SELECT 1 FROM unnest(v_sources) s WHERE private.roast_qc_failed(s)) THEN
          RAISE EXCEPTION 'packaging_source_failed_qc' USING ERRCODE = '23514';
        END IF;
      END IF;

      BEGIN
        INSERT INTO packaging_runs(request_id, user_id, product_id, product_name, bean_id, blend_id, net_weight_grams,
          grind, package_material, units_packed, units_defect, loss_grams, source_session_ids, checklist,
          assignee_id, note, created_by)
        VALUES (p_request_id, p_user_id, v_product.id, v_product.name, v_product.bean_id, v_product.blend_id,
          v_product.net_weight_grams, v_product.grind, v_product.package_material, v_packed, v_defect, v_loss,
          v_sources, v_checklist, v_assignee, v_note, auth.uid())
        RETURNING * INTO v_run;
      EXCEPTION WHEN unique_violation THEN
        -- The same product twice in one request.
        RAISE EXCEPTION 'invalid_packaging_run' USING ERRCODE = '22023';
      END;

      IF v_packed > 0 THEN
        PERFORM public.insert_packaging_op(
          jsonb_build_array(jsonb_build_object('user_id', p_user_id, 'product_id', v_product.id,
            'delta_units', v_packed, 'event_type', 'roast_inbound', 'reference_id', v_run.id, 'note', v_note)),
          CASE WHEN v_has_source THEN jsonb_build_array(jsonb_build_object('user_id', p_user_id,
            'bean_id', v_product.bean_id, 'blend_id', v_product.blend_id,
            'delta_grams', -v_packed * v_product.net_weight_grams, 'event_type', 'packaging',
            'reference_id', v_run.id, 'note', v_note)) ELSE '[]'::jsonb END);
      END IF;
      IF v_has_source AND v_lost > 0 THEN
        INSERT INTO roasted_stock_events(user_id, bean_id, blend_id, delta_grams, event_type, reference_id, note, created_by)
        VALUES (p_user_id, v_product.bean_id, v_product.blend_id, -v_lost, 'write_off', v_run.id, '포장 손실', auth.uid());
      END IF;
      v_ids := v_ids || v_run.id;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('run_ids', to_jsonb(v_ids), 'replayed', v_replayed);
END;
$$;

REVOKE ALL ON FUNCTION public.record_packaging_runs(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_packaging_runs(uuid, uuid, jsonb) TO authenticated;

-- ── 4. Inspect a completion ───────────────────────────────────────────────────
-- One decision per run. Failed units leave product stock as a write_off, which reopens the order
-- demand; their coffee was already deducted when packed. The same decision again is a replay.
-- Errors: packaging_run_not_found (P0002), access_denied, feature_not_available (42501),
-- invalid_packaging_inspection (22023), packaging_already_inspected (23514).

CREATE FUNCTION public.inspect_packaging_run(p_run_id uuid, p_failed_units integer, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_run public.packaging_runs;
  v_note text := NULLIF(btrim(p_note), '');
BEGIN
  SELECT * INTO v_run FROM packaging_runs WHERE id = p_run_id FOR UPDATE;
  -- One answer for a missing run and another workspace's run.
  IF v_run.id IS NULL OR NOT public.has_workspace_access(v_run.user_id) THEN
    RAISE EXCEPTION 'packaging_run_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.order_integration_allowed(v_run.user_id) THEN
    RAISE EXCEPTION 'feature_not_available' USING ERRCODE = '42501';
  END IF;
  IF p_failed_units IS NULL OR p_failed_units NOT BETWEEN 0 AND v_run.units_packed
     OR (p_failed_units > 0 AND v_note IS NULL) OR char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_packaging_inspection' USING ERRCODE = '22023';
  END IF;
  IF v_run.inspected_at IS NOT NULL THEN
    IF v_run.inspection_failed_units = p_failed_units AND v_run.inspection_note IS NOT DISTINCT FROM v_note THEN
      RETURN jsonb_build_object('id', v_run.id, 'replayed', true);
    END IF;
    RAISE EXCEPTION 'packaging_already_inspected' USING ERRCODE = '23514';
  END IF;

  UPDATE packaging_runs SET inspected_at = now(), inspected_by = auth.uid(),
    inspection_failed_units = p_failed_units, inspection_note = v_note WHERE id = v_run.id;
  IF p_failed_units > 0 THEN
    INSERT INTO product_stock_events(user_id, product_id, delta_units, event_type, reference_id, note, created_by)
    VALUES (v_run.user_id, v_run.product_id, -p_failed_units, 'write_off', v_run.id, '포장 검수 불합격', auth.uid());
  END IF;
  RETURN jsonb_build_object('id', v_run.id, 'replayed', false);
END;
$$;

REVOKE ALL ON FUNCTION public.inspect_packaging_run(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inspect_packaging_run(uuid, integer, text) TO authenticated;

-- ── 5. Read the work order ────────────────────────────────────────────────────
-- products[]  open demand per product, with the bulk of its own bean or blend. Products that share
--             a source each carry the same bulk: the client splits it. order refs hold the order
--             number and units only, never buyer data.
-- sources[]   recent weighed roasts per bean or blend that a packer can declare as the lot.
-- runs[]      latest completions, with a flag when a declared roast failed QC afterwards.

CREATE FUNCTION public.get_packaging_work_order(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  IF p_user_id IS NULL OR NOT public.has_workspace_access(p_user_id) THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501';
  END IF;
  IF NOT public.order_integration_allowed(p_user_id) THEN
    RAISE EXCEPTION 'feature_not_available' USING ERRCODE = '42501';
  END IF;
  RETURN (
    WITH need AS (
      SELECT (r->>'product_id')::uuid AS product_id, (r->>'ordered_units')::integer AS ordered_units,
        (r->>'on_hand_units')::integer AS on_hand_units, (r->>'shortfall_units')::integer AS shortfall_units
      FROM jsonb_array_elements(public.get_roasting_requirements(p_user_id)->'products') r
    ),
    item AS (
      SELECT n.*, p.name, p.sku, p.bean_id, p.blend_id, p.net_weight_grams, p.grind, p.package_material,
        COALESCE(bl.name, b.name) AS source_name
      FROM need n
      JOIN products p ON p.id = n.product_id AND p.user_id = p_user_id
      LEFT JOIN beans b ON b.id = p.bean_id
      LEFT JOIN blends bl ON bl.id = p.blend_id
    ),
    failed AS (
      SELECT q.session_id FROM (
        SELECT DISTINCT ON (e.session_id) e.session_id, e.decision
        FROM roast_qc_events e WHERE e.user_id = p_user_id ORDER BY e.session_id, e.seq DESC
      ) q WHERE q.decision = 'fail'
    ),
    src AS (
      SELECT DISTINCT bean_id, blend_id FROM item WHERE bean_id IS NOT NULL OR blend_id IS NOT NULL
    ),
    bulk AS (
      SELECT s.bean_id, s.blend_id, COALESCE(SUM(e.delta_grams), 0)::bigint AS grams
      FROM src s
      LEFT JOIN roasted_stock_events e ON e.user_id = p_user_id
        AND e.bean_id IS NOT DISTINCT FROM s.bean_id AND e.blend_id IS NOT DISTINCT FROM s.blend_id
      GROUP BY 1, 2
    ),
    order_ref AS (
      SELECT ol.product_id, o.id AS order_id, o.platform, o.platform_order_id, o.ordered_at,
        SUM(ol.quantity)::integer AS units
      FROM order_lines ol JOIN orders o ON o.id = ol.order_id
      WHERE ol.user_id = p_user_id AND ol.status = 'active' AND ol.product_id IS NOT NULL
        AND o.status IN ('paid', 'preparing') AND o.fulfilled_at IS NULL
      GROUP BY ol.product_id, o.id
    ),
    lot AS (
      SELECT s.bean_id, s.blend_id, x.*
      FROM src s
      CROSS JOIN LATERAL (
        SELECT e.reference_id AS session_id, rs.roasted_at, rs.total_batch_number, rs.batch_name, e.delta_grams AS output_grams
        FROM roasted_stock_events e JOIN roast_sessions rs ON rs.id = e.reference_id
        WHERE e.user_id = p_user_id AND e.event_type = 'roast_inbound'
          AND e.bean_id IS NOT DISTINCT FROM s.bean_id AND e.blend_id IS NOT DISTINCT FROM s.blend_id
          AND e.reference_id NOT IN (SELECT f.session_id FROM failed f)
        ORDER BY rs.roasted_at DESC NULLS LAST, rs.id LIMIT 12
      ) x
    ),
    run AS (
      SELECT * FROM packaging_runs WHERE user_id = p_user_id ORDER BY seq DESC LIMIT 30
    )
    SELECT jsonb_build_object(
      'products', COALESCE((
        SELECT jsonb_agg(to_jsonb(i) || jsonb_build_object(
          'bulk_grams', (SELECT b.grams FROM bulk b
            WHERE b.bean_id IS NOT DISTINCT FROM i.bean_id AND b.blend_id IS NOT DISTINCT FROM i.blend_id),
          'orders', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('order_id', r.order_id, 'platform', r.platform,
              'platform_order_id', r.platform_order_id, 'units', r.units) ORDER BY r.ordered_at, r.order_id)
            FROM order_ref r WHERE r.product_id = i.product_id), '[]'::jsonb)
        ) ORDER BY i.name, i.product_id) FROM item i), '[]'::jsonb),
      'sources', COALESCE((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.roasted_at DESC NULLS LAST, l.session_id) FROM lot l), '[]'::jsonb),
      'runs', COALESCE((
        SELECT jsonb_agg((to_jsonb(r) - ARRAY['user_id', 'request_id', 'created_by', 'inspected_by', 'seq']) || jsonb_build_object(
          'sources', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('session_id', s.id, 'roasted_at', s.roasted_at,
              'total_batch_number', s.total_batch_number, 'batch_name', s.batch_name,
              'failed_qc', s.id IN (SELECT f.session_id FROM failed f)) ORDER BY s.roasted_at, s.id)
            FROM roast_sessions s WHERE s.id = ANY(r.source_session_ids) AND s.user_id = p_user_id), '[]'::jsonb)
        ) ORDER BY r.seq DESC) FROM run r), '[]'::jsonb)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_packaging_work_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_packaging_work_order(uuid) TO authenticated;
