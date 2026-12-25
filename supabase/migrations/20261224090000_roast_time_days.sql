-- Lifetime roasting totals for Settings > Roasting stats, one entry per local day.
-- jsonb instead of rows: PostgREST caps a row set at 1000, which is about three years of days.
-- Roast time follows deriveRoastMetrics (src/shared/lib/roast-delta.ts): Charge is 0, so it is the
-- first valid Drop time, then the first valid End, then the stored record end.
CREATE FUNCTION public.get_roast_time_days(p_user_id uuid, p_timezone text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('day', d.day, 'seconds', d.seconds, 'batches', d.batches, 'grams', d.grams)
      ORDER BY d.day
    ),
    '[]'::jsonb
  )
  FROM (
    SELECT
      (s.roasted_at AT TIME ZONE p_timezone)::date AS day,
      COALESCE(round(sum(COALESCE(
        (jsonb_path_query_first(s.events, '$[*] ? (@.type == "Drop" && @.time_sec >= 0).time_sec') #>> '{}')::numeric,
        (jsonb_path_query_first(s.events, '$[*] ? (@.type == "End" && @.time_sec >= 0).time_sec') #>> '{}')::numeric,
        greatest(s.duration_seconds, 0)
      ))), 0)::bigint AS seconds,
      count(*) AS batches,
      COALESCE(sum(s.weight_grams), 0)::bigint AS grams
    FROM public.roast_sessions s
    WHERE s.user_id = p_user_id AND s.status = 'completed' AND s.roasted_at IS NOT NULL
    GROUP BY 1
  ) d;
$$;
REVOKE ALL ON FUNCTION public.get_roast_time_days(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_roast_time_days(uuid, text) TO authenticated;
