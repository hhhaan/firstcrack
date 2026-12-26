-- The daily job computes alerts for every user in one transaction. One user's bad row aborted the run for
-- everyone and rolled back the retention deletes that follow. Each user now fails alone.

CREATE OR REPLACE FUNCTION public.compute_inventory_alerts_for_all_users(
  p_horizon_days integer DEFAULT 28
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_run_id uuid;
  v_user_id uuid;
  v_count integer := 0;
  v_failed integer := 0;
  v_first_error text;
BEGIN
  IF NOT pg_try_advisory_xact_lock(867530901) THEN
    RAISE NOTICE 'inventory alert compute already running';
    RETURN NULL;
  END IF;

  INSERT INTO inventory_alert_runs (status)
  VALUES ('running')
  RETURNING id INTO v_run_id;

  FOR v_user_id IN
    SELECT DISTINCT user_id FROM beans
  LOOP
    BEGIN
      PERFORM compute_inventory_alerts(v_user_id, p_horizon_days);
      v_count := v_count + 1;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      v_first_error := COALESCE(v_first_error, v_user_id || ': ' || SQLERRM);
    END;
  END LOOP;

  -- Do not raise: that would roll back the other users' alerts and this row.
  UPDATE inventory_alert_runs
  SET status = CASE WHEN v_failed = 0 THEN 'success' ELSE 'error' END,
      finished_at = now(),
      users_processed = v_count,
      error_message = CASE WHEN v_failed > 0 THEN v_failed || ' failed; first ' || v_first_error END
  WHERE id = v_run_id;

  RETURN v_run_id;
END;
$$;

-- Adding days to '-infinity' never reaches the range, so such a dtstart looped until a timeout, which the
-- handler above cannot catch. Daily and weekly rules now jump to the range instead of walking there.
CREATE OR REPLACE FUNCTION public.expand_rrule_in_range(
  p_rrule text,
  p_dtstart date,
  p_range_start date,
  p_range_end date,
  p_until date DEFAULT NULL
) RETURNS SETOF date
LANGUAGE plpgsql
STABLE
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_effective_start date;
  v_effective_end date;
  v_current date;
  v_period integer;
BEGIN
  v_effective_start := GREATEST(p_dtstart, p_range_start);
  v_effective_end := LEAST(p_range_end, COALESCE(p_until, p_range_end));

  IF NOT (isfinite(p_dtstart) AND isfinite(v_effective_start) AND isfinite(v_effective_end)) THEN
    RETURN;
  END IF;

  IF v_effective_start > v_effective_end THEN
    RETURN;
  END IF;

  IF p_rrule LIKE '%FREQ=DAILY%' THEN
    v_period := 1;
  ELSIF p_rrule LIKE '%FREQ=WEEKLY%' THEN
    v_period := CASE WHEN p_rrule LIKE '%INTERVAL=2%' THEN 14 ELSE 7 END;
  END IF;

  IF v_period IS NOT NULL THEN
    v_current := p_dtstart + ((v_effective_start - p_dtstart + v_period - 1) / v_period) * v_period;
    WHILE v_current <= v_effective_end LOOP
      RETURN NEXT v_current;
      v_current := v_current + v_period;
    END LOOP;
    RETURN;
  END IF;

  -- Monthly walks from dtstart: each "+1 month" clamps to the month's end, so a jump would move dates.
  IF p_rrule LIKE '%FREQ=MONTHLY%' THEN
    v_current := p_dtstart;
    WHILE v_current < v_effective_start LOOP
      v_current := (v_current + INTERVAL '1 month')::date;
    END LOOP;
    WHILE v_current <= v_effective_end LOOP
      RETURN NEXT v_current;
      v_current := (v_current + INTERVAL '1 month')::date;
    END LOOP;
    RETURN;
  END IF;

  RETURN;
END;
$$;

-- Signed-in clients, the service role and firstcrack_mcp_data keep their access.
GRANT EXECUTE ON FUNCTION public.expand_rrule_in_range(text, date, date, date, date) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.expand_rrule_in_range(text, date, date, date, date) FROM PUBLIC, anon;
