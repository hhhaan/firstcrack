-- Negative inventory policy (2026-11-27): no write ever fails because a ledger balance would go
-- below zero — app and MCP alike, one rule. The ledger records what physically happened; a short
-- ledger means a purchase/adjustment is missing, and it stays negative until someone repairs it.
-- A roast must always save, even when the recorded green stock is short.
--
--   * Drops the balance triggers from 20261101051354 (guard_inventory_*_balance).
--   * guard_inventory_ledger keeps only the reference-owner check. Its workspace advisory lock and
--     READ COMMITTED requirement only existed to make those balance checks accurate, so app writes
--     no longer fail with `inventory_busy`. The trigger is renamed guard_inventory_owner.
--   * private.mcp_write keeps its own request-level lock (same-request-ID retries), unchanged.
--   * fulfill_order / insert_packaging_op / insert_product_stock_events_batch lose their
--     insufficient_* checks. Locks, terminal-order skips and idempotency are unchanged.
--   * fulfill_order refuses orders with an active unmapped line (`order_has_unmapped_lines`), and
--     insert_product_stock_events_batch skips auto-fulfilment for them: the order stays shipped
--     and unfulfilled until the line is linked and fulfilled by hand.
--   * save_blend: blend row + components in one transaction (create left zero-component blends).
--
-- CREATE OR REPLACE keeps owners and grants (bodies verified identical to production on 2026-11-27).

DO $$ DECLARE tab text; BEGIN
  FOREACH tab IN ARRAY ARRAY['bean_stock_events', 'roasted_stock_events', 'product_stock_events'] LOOP
    EXECUTE format('DROP TRIGGER guard_inventory_insert_balance ON public.%I', tab);
    EXECUTE format('DROP TRIGGER guard_inventory_update_balance ON public.%I', tab);
    EXECUTE format('DROP TRIGGER guard_inventory_delete_balance ON public.%I', tab);
    EXECUTE format('ALTER TRIGGER guard_inventory_lock ON public.%I RENAME TO guard_inventory_owner', tab);
  END LOOP;
END $$;
DROP FUNCTION private.guard_inventory_balance();

CREATE OR REPLACE FUNCTION private.guard_inventory_ledger() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE new_row jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  new_row := to_jsonb(NEW);
  IF new_row->>'bean_id' IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.beans WHERE id = (new_row->>'bean_id')::uuid AND user_id = NEW.user_id
  ) THEN RAISE EXCEPTION 'inventory_reference_owner_mismatch' USING ERRCODE = '23514'; END IF;
  IF new_row->>'blend_id' IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.blends WHERE id = (new_row->>'blend_id')::uuid AND user_id = NEW.user_id
  ) THEN RAISE EXCEPTION 'inventory_reference_owner_mismatch' USING ERRCODE = '23514'; END IF;
  IF new_row->>'product_id' IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.products WHERE id = (new_row->>'product_id')::uuid AND user_id = NEW.user_id
  ) THEN RAISE EXCEPTION 'inventory_reference_owner_mismatch' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.fulfill_order(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $function$
DECLARE
  v_status text;
  v_fulfilled_at timestamptz;
BEGIN
  -- #109: serialize against cancel_order / concurrent fulfill of the same order
  SELECT o.status, o.fulfilled_at INTO v_status, v_fulfilled_at
  FROM orders o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found'
      USING ERRCODE = 'no_data_found',
            DETAIL = format('order_id=%s', p_order_id);
  END IF;

  -- #109: cancelled / refunded are terminal — fail closed, never deduct
  IF v_status IN ('cancelled', 'refunded') THEN
    RAISE EXCEPTION 'order_terminal_not_fulfillable'
      USING ERRCODE = 'check_violation',
            DETAIL = format('order_id=%s status=%s', p_order_id, v_status);
  END IF;

  -- An unmapped line would be stamped fulfilled with no deduction and can never be linked afterwards.
  -- A repeat call on an already fulfilled order stays a no-op.
  IF v_fulfilled_at IS NULL AND EXISTS (
    SELECT 1 FROM order_lines ol
    WHERE ol.order_id = p_order_id AND ol.status = 'active' AND ol.product_id IS NULL
  ) THEN
    RAISE EXCEPTION 'order_has_unmapped_lines'
      USING ERRCODE = 'check_violation',
            DETAIL = format('order_id=%s', p_order_id);
  END IF;

  INSERT INTO product_stock_events (user_id, product_id, delta_units, event_type, reference_id, created_by)
  SELECT ol.user_id, ol.product_id, -ol.quantity, 'order_fulfillment', ol.id, auth.uid()
  FROM order_lines ol
  WHERE ol.order_id = p_order_id AND ol.status = 'active' AND ol.product_id IS NOT NULL
  ON CONFLICT (reference_id, product_id, event_type) WHERE reference_id IS NOT NULL DO NOTHING;

  UPDATE orders SET fulfilled_at = now(), updated_at = now()
  WHERE id = p_order_id AND fulfilled_at IS NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.insert_packaging_op(p_product_events jsonb, p_roasted_events jsonb)
RETURNS void
LANGUAGE plpgsql
AS $function$
BEGIN
  INSERT INTO product_stock_events (user_id, product_id, delta_units, event_type, reference_id, note)
  SELECT
    (e->>'user_id')::uuid,
    (e->>'product_id')::uuid,
    (e->>'delta_units')::integer,
    (e->>'event_type')::text,
    NULLIF(e->>'reference_id', '')::uuid,
    NULLIF(e->>'note', '')
  FROM jsonb_array_elements(p_product_events) AS e
  ON CONFLICT DO NOTHING;

  INSERT INTO roasted_stock_events (user_id, bean_id, blend_id, delta_grams, event_type, reference_id, note, is_estimate)
  SELECT (e->>'user_id')::uuid, (e->>'bean_id')::uuid, (e->>'blend_id')::uuid,
         (e->>'delta_grams')::integer, e->>'event_type', (e->>'reference_id')::uuid,
         e->>'note', COALESCE((e->>'is_estimate')::boolean, false)
  FROM jsonb_array_elements(p_roasted_events) AS e
  ON CONFLICT DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION public.insert_product_stock_events_batch(p_events jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
AS $function$
DECLARE
  v_skipped jsonb := '[]'::jsonb;
BEGIN
  -- #109: serialize against fulfill_order / cancel_order on every referenced order.
  -- Deterministic ORDER BY id avoids deadlocks between overlapping batches.
  PERFORM 1
  FROM orders o
  WHERE o.id IN (
    SELECT ol.order_id
    FROM order_lines ol
    WHERE ol.id IN (
      SELECT NULLIF(e->>'reference_id', '')::uuid
      FROM jsonb_array_elements(p_events) AS e
      WHERE (e->>'event_type') IN ('order_fulfillment', 'order_cancel')
    )
  )
  ORDER BY o.id
  FOR UPDATE;

  -- Fulfillment that fulfill_order would refuse → skip + report, never deduct: a terminal order
  -- (#109), or an unfulfilled order with an active unmapped line. Channel auto-fulfil comes
  -- through here, so it follows the same rule as the button.
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'reference_id', t.reference_id,
           'order_id', t.order_id,
           'order_status', t.status,
           'reason', t.reason)), '[]'::jsonb)
    INTO v_skipped
  FROM (
    SELECT DISTINCT ol.id AS reference_id, ol.order_id, o.status,
      CASE WHEN o.status IN ('cancelled', 'refunded') THEN 'order_terminal_not_fulfillable'
           ELSE 'order_has_unmapped_lines' END AS reason
    FROM jsonb_array_elements(p_events) AS e
    JOIN order_lines ol ON ol.id = NULLIF(e->>'reference_id', '')::uuid
    JOIN orders o ON o.id = ol.order_id
    WHERE (e->>'event_type') = 'order_fulfillment'
      AND (o.status IN ('cancelled', 'refunded')
        OR (o.fulfilled_at IS NULL AND EXISTS (
          SELECT 1 FROM order_lines u
          WHERE u.order_id = o.id AND u.status = 'active' AND u.product_id IS NULL)))
  ) t;

  INSERT INTO product_stock_events (user_id, product_id, delta_units, event_type, reference_id, note, created_by)
  SELECT
    (e->>'user_id')::uuid,
    (e->>'product_id')::uuid,
    (e->>'delta_units')::integer,
    (e->>'event_type')::text,
    NULLIF(e->>'reference_id', '')::uuid,
    NULLIF(e->>'note', ''),
    COALESCE(NULLIF(e->>'created_by', '')::uuid, auth.uid())
  FROM jsonb_array_elements(p_events) AS e
  WHERE NOT (
    (e->>'event_type') = 'order_fulfillment'
    AND NULLIF(e->>'reference_id', '')::uuid IN (
      SELECT (s->>'reference_id')::uuid FROM jsonb_array_elements(v_skipped) AS s
    )
  )
  ON CONFLICT (reference_id, product_id, event_type) WHERE reference_id IS NOT NULL DO NOTHING;

  RETURN jsonb_build_object('skipped', v_skipped);
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_blend(
  p_blend_id uuid, p_user_id uuid, p_name text, p_description text, p_components jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_id uuid := p_blend_id;
BEGIN
  IF NOT public.has_workspace_access(p_user_id) THEN
    RAISE EXCEPTION 'access_denied';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO blends (user_id, name, description)
    VALUES (p_user_id, p_name, p_description)
    RETURNING id INTO v_id;
  ELSE
    UPDATE blends SET name = p_name, description = p_description, updated_at = now()
    WHERE id = v_id AND user_id = p_user_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'blend not found or access denied'; END IF;
    DELETE FROM blend_components WHERE blend_id = v_id;
  END IF;
  INSERT INTO blend_components (blend_id, bean_id, ratio_pct)
  SELECT v_id, (c->>'bean_id')::uuid, (c->>'ratio_pct')::numeric
  FROM jsonb_array_elements(p_components) AS c;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_blend(uuid, uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_blend(uuid, uuid, text, text, jsonb) TO authenticated;
