-- A blend op reference applies one payload, whole or not at all.
--
-- insert_roasted_stock_events_batch inserted blend rows with ON CONFLICT DO NOTHING per row.
-- The client keeps one op id until it sees a success, so a resubmit after a lost response
-- can carry edited inputs under the reference that already committed. Only the rows that
-- did not collide were applied: a new input bean was consumed with nothing produced, and
-- the client was told the blend succeeded.
--
-- Blend rows of each reference are now compared with the stored rows after the insert, under
-- a per-reference lock. The same rows (user, event type, bean, blend, grams) are a retry and
-- change nothing. Anything else raises op_reference_reused (23505) and the call applies
-- nothing, including rows another user's reference hides through RLS and two rows for one
-- bean in a payload, which one reference cannot store. Other event types are unchanged.
-- Rewritten in place so the signature, security, search_path and grants stay.

DO $migration$
DECLARE
  v_def text;
  v_edit text[];
BEGIN
  v_def := pg_get_functiondef('public.insert_roasted_stock_events_batch(jsonb)'::regprocedure);
  FOREACH v_edit SLICE 1 IN ARRAY ARRAY[
    [$a$
  v_bad record;
$a$, $a$
  v_bad record;
  v_ref uuid;
$a$],
    [$a$
  INSERT INTO roasted_stock_events (user_id, bean_id, blend_id, delta_grams, event_type, reference_id, note, is_estimate)
$a$, $a$
  -- One blend op per reference at a time, in a fixed order.
  FOR v_ref IN
    SELECT DISTINCT (e->>'reference_id')::uuid
    FROM jsonb_array_elements(COALESCE(p_events, '[]'::jsonb)) AS e
    WHERE e->>'event_type' IN ('blend_consume', 'blend_produce') AND e->>'reference_id' IS NOT NULL
    ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('roasted_blend_op:' || v_ref::text, 0));
  END LOOP;

  INSERT INTO roasted_stock_events (user_id, bean_id, blend_id, delta_grams, event_type, reference_id, note, is_estimate)
$a$],
    [$a$
  ON CONFLICT DO NOTHING;
END;
$a$, $a$
  ON CONFLICT DO NOTHING;

  -- The stored blend rows of each reference must be exactly this payload's rows.
  SELECT op.ref INTO v_ref
  FROM (
    SELECT DISTINCT (e->>'reference_id')::uuid AS ref
    FROM jsonb_array_elements(COALESCE(p_events, '[]'::jsonb)) AS e
    WHERE e->>'event_type' IN ('blend_consume', 'blend_produce') AND e->>'reference_id' IS NOT NULL
  ) op
  WHERE EXISTS (
    (SELECT (e->>'user_id')::uuid, e->>'event_type', (e->>'bean_id')::uuid, (e->>'blend_id')::uuid,
            (e->>'delta_grams')::integer
     FROM jsonb_array_elements(p_events) AS e
     WHERE e->>'event_type' IN ('blend_consume', 'blend_produce') AND (e->>'reference_id')::uuid = op.ref
     EXCEPT ALL
     SELECT s.user_id, s.event_type, s.bean_id, s.blend_id, s.delta_grams
     FROM roasted_stock_events s
     WHERE s.reference_id = op.ref AND s.event_type IN ('blend_consume', 'blend_produce'))
    UNION ALL
    (SELECT s.user_id, s.event_type, s.bean_id, s.blend_id, s.delta_grams
     FROM roasted_stock_events s
     WHERE s.reference_id = op.ref AND s.event_type IN ('blend_consume', 'blend_produce')
     EXCEPT ALL
     SELECT (e->>'user_id')::uuid, e->>'event_type', (e->>'bean_id')::uuid, (e->>'blend_id')::uuid,
            (e->>'delta_grams')::integer
     FROM jsonb_array_elements(p_events) AS e
     WHERE e->>'event_type' IN ('blend_consume', 'blend_produce') AND (e->>'reference_id')::uuid = op.ref)
  )
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'op_reference_reused'
      USING ERRCODE = '23505', DETAIL = format('reference_id=%s', v_ref);
  END IF;
END;
$a$]
  ] LOOP
    IF (length(v_def) - length(replace(v_def, v_edit[1], ''))) <> length(v_edit[1]) THEN
      RAISE EXCEPTION 'insert_roasted_stock_events_batch anchor not found exactly once: %', v_edit[1];
    END IF;
    v_def := replace(v_def, v_edit[1], v_edit[2]);
  END LOOP;
  EXECUTE v_def;
END $migration$;
