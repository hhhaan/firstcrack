-- Inventory alert noise (2026-11-27).
--   * A dismissal survives recomputation while the alert persists.
--   * 'out' is raised only for beans used in the last 90 days or reserved by the schedule
--     (depleted old lots were noise).
--   * Archived beans raise no alerts; their existing alerts are dropped on the next recompute.
--
-- CREATE OR REPLACE keeps owner and grants (body otherwise identical to production on 2026-11-27).

CREATE OR REPLACE FUNCTION public.compute_inventory_alerts(
  p_user_id uuid,
  p_horizon_days integer DEFAULT 28
) RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_computed_at timestamptz := now();
  v_changed integer;
BEGIN
  IF NOT public.has_workspace_access(p_user_id) THEN
    RAISE EXCEPTION 'access_denied';
  END IF;

  WITH snapshot AS MATERIALIZED (
    SELECT s.*, b.low_stock_threshold_grams
    FROM public.get_stock_summary_rows(p_user_id, p_horizon_days, NULL) s
    JOIN public.beans b ON b.id = s.bean_id AND b.archived_at IS NULL
  ),
  candidates AS MATERIALIZED (
    SELECT s.*, 'out'::text AS reason
    FROM snapshot s
    WHERE s.current_grams <= 0
      AND (s.reserved_grams > 0 OR EXISTS (
        SELECT 1 FROM public.bean_stock_events e
        WHERE e.user_id = p_user_id AND e.bean_id = s.bean_id
          AND e.created_at > v_computed_at - interval '90 days'
      ))

    UNION ALL

    SELECT s.*, 'schedule'::text AS reason
    FROM snapshot s
    WHERE s.effective_grams < 0

    UNION ALL

    SELECT s.*, 'low'::text AS reason
    FROM snapshot s
    WHERE s.current_grams > 0
      AND s.current_grams <= s.low_stock_threshold_grams
  ),
  upserted AS (
    INSERT INTO public.inventory_alerts (
      user_id, bean_id, reason,
      current_grams, available_grams, reserved_grams, effective_grams,
      horizon_days, computed_at, dismissed_at
    )
    SELECT
      p_user_id, c.bean_id, c.reason,
      c.current_grams, c.available_grams, c.reserved_grams, c.effective_grams,
      p_horizon_days, v_computed_at, NULL
    FROM candidates c
    ON CONFLICT (user_id, bean_id, reason) DO UPDATE SET
      current_grams = EXCLUDED.current_grams,
      available_grams = EXCLUDED.available_grams,
      reserved_grams = EXCLUDED.reserved_grams,
      effective_grams = EXCLUDED.effective_grams,
      horizon_days = EXCLUDED.horizon_days,
      computed_at = EXCLUDED.computed_at
    RETURNING 1
  ),
  deleted AS (
    DELETE FROM public.inventory_alerts a
    WHERE a.user_id = p_user_id
      AND NOT EXISTS (
        SELECT 1
        FROM candidates c
        WHERE c.bean_id = a.bean_id
          AND c.reason = a.reason
      )
    RETURNING 1
  )
  SELECT (SELECT COUNT(*) FROM upserted) + (SELECT COUNT(*) FROM deleted)
  INTO v_changed;
END;
$$;
