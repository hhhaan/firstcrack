-- Reversals use the immutable deduction. A later marketplace snapshot may
-- change quantity or remap a line without changing what actually shipped.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.cancel_order(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public, extensions, pg_temp AS $$
BEGIN
  PERFORM 1 FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'no_data_found',
      DETAIL = format('order_id=%s', p_order_id);
  END IF;

  INSERT INTO product_stock_events(user_id, product_id, delta_units, event_type, reference_id)
  SELECT f.user_id, f.product_id, -f.delta_units, 'order_cancel', f.reference_id
  FROM order_lines l JOIN product_stock_events f
    ON f.reference_id = l.id AND f.user_id = l.user_id AND f.event_type = 'order_fulfillment'
  WHERE l.order_id = p_order_id
  ON CONFLICT (reference_id, product_id, event_type) WHERE reference_id IS NOT NULL DO NOTHING;

  UPDATE orders SET status = 'cancelled', updated_at = now()
  WHERE id = p_order_id AND status <> 'cancelled';
END;
$$;

-- Keep the rest of the channel merge (including the per-order locks) intact.
DO $migration$
DECLARE
  def text := pg_get_functiondef('public.sync_channel_orders_batch(uuid,uuid,jsonb)'::regprocedure);
  old_restore text := $old$SELECT jsonb_build_object('user_id',p_user_id,'product_id',l.product_id,'delta_units',l.diff_quantity,
        'event_type','order_cancel','reference_id',l.line_id) event FROM _channel_lines l
      WHERE l.product_id IS NOT NULL AND l.diff_quantity<>0 AND l.diff_status='active'
        AND l.payload->>'status' IN ('cancelled','refunded') AND l.fulfilled_at IS NOT NULL$old$;
BEGIN
  IF strpos(def, old_restore) = 0 THEN RAISE EXCEPTION 'Review channel cancellation projection'; END IF;
  EXECUTE replace(def, old_restore, $new$SELECT jsonb_build_object('user_id',p_user_id,'product_id',f.product_id,'delta_units',-f.delta_units,
        'event_type','order_cancel','reference_id',l.line_id) event FROM _channel_lines l
      JOIN public.product_stock_events f ON f.reference_id=l.line_id AND f.user_id=p_user_id
        AND f.event_type='order_fulfillment'
      WHERE l.diff_status='active' AND l.payload->>'status' IN ('cancelled','refunded')
        AND NOT EXISTS (SELECT 1 FROM public.product_stock_events c
          WHERE c.reference_id=f.reference_id AND c.product_id=f.product_id AND c.event_type='order_cancel')$new$);
END
$migration$;

-- One operation per call (desktop and MCP). The production receipt already
-- guards a changed SKU. A unique-index no-op must also match the original
-- units and bulk input, even when the retry waited for another writer.
CREATE OR REPLACE FUNCTION public.insert_packaging_op(p_product_events jsonb, p_roasted_events jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public, extensions, pg_temp AS $$
DECLARE
  p product_stock_events;
  r roasted_stock_events;
  stored roasted_stock_events;
BEGIN
  IF jsonb_array_length(p_product_events) IS DISTINCT FROM 1
     OR coalesce(jsonb_array_length(p_roasted_events), -1) NOT IN (0,1) THEN
    RAISE EXCEPTION 'invalid_packaging_operation' USING ERRCODE = '22023';
  END IF;
  p := jsonb_populate_record(NULL::product_stock_events, p_product_events->0);
  r := jsonb_populate_record(NULL::roasted_stock_events, p_roasted_events->0);
  IF p.event_type IS DISTINCT FROM 'roast_inbound' OR p.reference_id IS NULL OR
     (jsonb_array_length(p_roasted_events) = 1 AND
       (r.event_type IS DISTINCT FROM 'packaging' OR r.reference_id IS DISTINCT FROM p.reference_id
        OR r.user_id IS DISTINCT FROM p.user_id)) THEN
    RAISE EXCEPTION 'invalid_packaging_operation' USING ERRCODE = '22023';
  END IF;

  INSERT INTO product_stock_events(user_id, product_id, delta_units, event_type, reference_id, note)
  VALUES (p.user_id, p.product_id, p.delta_units, p.event_type, p.reference_id, nullif(p.note, ''))
  ON CONFLICT (reference_id, product_id, event_type) WHERE reference_id IS NOT NULL DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO stored FROM roasted_stock_events
    WHERE reference_id = p.reference_id AND event_type = 'packaging';
    IF NOT EXISTS (SELECT 1 FROM product_stock_events e WHERE e.reference_id = p.reference_id
        AND e.user_id = p.user_id AND e.product_id = p.product_id AND e.event_type = p.event_type
        AND e.delta_units = p.delta_units)
      OR (stored.user_id, stored.bean_id, stored.blend_id, stored.delta_grams, stored.reference_id)
         IS DISTINCT FROM (r.user_id, r.bean_id, r.blend_id, r.delta_grams, r.reference_id) THEN
      RAISE EXCEPTION 'production_exists' USING ERRCODE = '23505';
    END IF;
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM products s WHERE s.id = p.product_id AND s.user_id = p.user_id
    AND (s.bean_id, s.blend_id) IS NOT DISTINCT FROM (r.bean_id, r.blend_id)
    AND (r.reference_id IS NULL OR r.delta_grams = -p.delta_units::bigint * s.net_weight_grams)) THEN
    RAISE EXCEPTION 'packaging_source_mismatch' USING ERRCODE = '23514';
  END IF;
  IF r.reference_id IS NOT NULL THEN
    INSERT INTO roasted_stock_events(user_id, bean_id, blend_id, delta_grams, event_type, reference_id, note, is_estimate)
    VALUES (r.user_id, r.bean_id, r.blend_id, r.delta_grams, r.event_type, r.reference_id, r.note, coalesce(r.is_estimate,false));
  END IF;
END;
$$;
COMMIT;
