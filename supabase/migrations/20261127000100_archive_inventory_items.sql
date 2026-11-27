-- Archive instead of delete (2026-11-27): a bean, blend or product that anything else refers to is
-- archived, and only an unreferenced one is deleted. Hard delete cascaded the ledgers and channel
-- mappings away, which silently rewrote past stock and cost.
--
--   * beans.archived_at / blends.archived_at. Products reuse is_active (false = archived).
--   * remove_bean / remove_blend / remove_product decide and return 'archived' | 'deleted'.
--     "Referenced" = every FK that a delete would cascade or null out. inventory_alerts are
--     derived, so they do not count.
--   * A bean in a non-archived blend is refused (`bean_in_active_blend`): archiving it would leave
--     the blend drawing on a hidden bean.
--   * Restoring a bean or product is a plain column update. restore_blend also restores the
--     blend's archived component beans, so an active blend never draws on a hidden bean.
--   * Archived rows stay writable: archiving hides an item from pickers, it does not freeze its
--     ledger (channel orders still deduct from an inactive product).
--
-- No DELETE trigger or FK change: account and workspace deletion cascade through these tables.
-- ponytail: direct DELETE is still granted, so old app builds keep hard-deleting. Revoke it once
-- every supported build calls these functions.

ALTER TABLE public.beans ADD COLUMN archived_at timestamptz;
ALTER TABLE public.blends ADD COLUMN archived_at timestamptz;

CREATE FUNCTION public.remove_bean(p_bean_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  PERFORM 1 FROM beans WHERE id = p_bean_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'bean_not_found' USING ERRCODE = 'no_data_found';
  END IF;
  IF EXISTS (
    SELECT 1 FROM blend_components bc JOIN blends bl ON bl.id = bc.blend_id
    WHERE bc.bean_id = p_bean_id AND bl.archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'bean_in_active_blend' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM bean_stock_events WHERE bean_id = p_bean_id)
    OR EXISTS (SELECT 1 FROM roasted_stock_events WHERE bean_id = p_bean_id)
    OR EXISTS (SELECT 1 FROM roast_sessions WHERE bean_id = p_bean_id)
    OR EXISTS (SELECT 1 FROM roast_profile_sources WHERE bean_id = p_bean_id)
    OR EXISTS (SELECT 1 FROM roast_profiles WHERE default_bean_id = p_bean_id)
    OR EXISTS (SELECT 1 FROM roast_plan_batches WHERE bean_id = p_bean_id)
    OR EXISTS (SELECT 1 FROM recurrence_rules WHERE bean_id = p_bean_id)
    OR EXISTS (SELECT 1 FROM products WHERE bean_id = p_bean_id)
    OR EXISTS (SELECT 1 FROM blend_components WHERE bean_id = p_bean_id)
  THEN
    UPDATE beans SET archived_at = now() WHERE id = p_bean_id AND archived_at IS NULL;
    RETURN 'archived';
  END IF;
  DELETE FROM beans WHERE id = p_bean_id;
  RETURN 'deleted';
END $$;

CREATE FUNCTION public.remove_blend(p_blend_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  PERFORM 1 FROM blends WHERE id = p_blend_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'blend_not_found' USING ERRCODE = 'no_data_found';
  END IF;
  IF EXISTS (SELECT 1 FROM roasted_stock_events WHERE blend_id = p_blend_id)
    OR EXISTS (SELECT 1 FROM roast_sessions WHERE blend_id = p_blend_id)
    OR EXISTS (SELECT 1 FROM roast_profile_sources WHERE blend_id = p_blend_id)
    OR EXISTS (SELECT 1 FROM roast_profiles WHERE default_blend_id = p_blend_id)
    OR EXISTS (SELECT 1 FROM roast_plan_batches WHERE blend_id = p_blend_id)
    OR EXISTS (SELECT 1 FROM recurrence_rules WHERE blend_id = p_blend_id)
    OR EXISTS (SELECT 1 FROM products WHERE blend_id = p_blend_id)
  THEN
    UPDATE blends SET archived_at = now() WHERE id = p_blend_id AND archived_at IS NULL;
    RETURN 'archived';
  END IF;
  DELETE FROM blends WHERE id = p_blend_id;
  RETURN 'deleted';
END $$;

CREATE FUNCTION public.restore_blend(p_blend_id uuid) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
  UPDATE blends SET archived_at = NULL WHERE id = p_blend_id;
  UPDATE beans SET archived_at = NULL
  WHERE archived_at IS NOT NULL
    AND id IN (SELECT bean_id FROM blend_components WHERE blend_id = p_blend_id);
$$;

CREATE FUNCTION public.remove_product(p_product_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  PERFORM 1 FROM products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'no_data_found';
  END IF;
  IF EXISTS (SELECT 1 FROM product_stock_events WHERE product_id = p_product_id)
    OR EXISTS (SELECT 1 FROM order_lines WHERE product_id = p_product_id)
    OR EXISTS (SELECT 1 FROM product_channel_skus WHERE product_id = p_product_id)
  THEN
    UPDATE products SET is_active = false WHERE id = p_product_id AND is_active;
    RETURN 'archived';
  END IF;
  DELETE FROM products WHERE id = p_product_id;
  RETURN 'deleted';
END $$;

REVOKE ALL ON FUNCTION public.remove_bean(uuid), public.remove_blend(uuid), public.remove_product(uuid),
  public.restore_blend(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_bean(uuid), public.remove_blend(uuid), public.remove_product(uuid),
  public.restore_blend(uuid) TO authenticated;
