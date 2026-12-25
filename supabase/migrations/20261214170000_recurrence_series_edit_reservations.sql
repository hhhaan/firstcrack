-- Series edits leave no batch that can never be roasted in the reservation.
--
-- split_recurrence_rule ended the old rule at p_from_date - 1 but left its rows dated on or
-- after the cut on the old rule. save_roast_op refuses those rows, the successor did not see
-- their edits or cancellations, and the reservation still counted them, so the green stock of
-- an edited day was reserved twice and a cancelled day came back as a virtual occurrence.
-- "Delete this and following" (until only) and "delete all" (status only) leave rows behind
-- the same way.
--
-- (1) The split moves every old-rule row dated on or after the cut to the successor. Edited
--     rows keep their own values, cancelled days stay cancelled, and done or in-progress rows
--     keep their history on the date and stop a second virtual occurrence there.
-- (2) A rule-linked row is reserved only while save_roast_op would accept it: rule active and
--     original_date inside [dtstart, until]. Rows without a rule are unchanged.
-- Both functions are rewritten in place so the signature, security, search_path and grants stay.

DO $migration$
DECLARE
  v_def text;
  v_edit text[];
BEGIN
  v_def := pg_get_functiondef('public.split_recurrence_rule(uuid,date,jsonb)'::regprocedure);
  v_edit := ARRAY[$a$
  RETURNING * INTO v_row;

  RETURN v_row;
$a$, $a$
  RETURNING * INTO v_row;

  -- Edited, cancelled and roasted occurrences from the cut on belong to the successor.
  UPDATE public.roast_plan_batches
  SET recurrence_rule_id = v_row.id
  WHERE recurrence_rule_id = p_rule_id
    AND original_date >= p_from_date;

  RETURN v_row;
$a$];
  IF (length(v_def) - length(replace(v_def, v_edit[1], ''))) <> length(v_edit[1]) THEN
    RAISE EXCEPTION 'split_recurrence_rule anchor not found exactly once: %', v_edit[1];
  END IF;
  EXECUTE replace(v_def, v_edit[1], v_edit[2]);

  v_def := pg_get_functiondef('public.get_stock_summary_rows(uuid,integer,uuid)'::regprocedure);
  v_edit := ARRAY[$a$
      AND (b.scheduled_date IS NULL OR b.scheduled_date <= CURRENT_DATE + p_horizon_days)
$a$, $a$
      AND (b.scheduled_date IS NULL OR b.scheduled_date <= CURRENT_DATE + p_horizon_days)
      AND (
        b.recurrence_rule_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.recurrence_rules rr
          WHERE rr.id = b.recurrence_rule_id
            AND rr.status = 'active'
            AND b.original_date >= rr.dtstart
            AND (rr."until" IS NULL OR b.original_date <= rr."until")
        )
      )
$a$];
  IF (length(v_def) - length(replace(v_def, v_edit[1], ''))) <> length(v_edit[1]) THEN
    RAISE EXCEPTION 'get_stock_summary_rows anchor not found exactly once: %', v_edit[1];
  END IF;
  EXECUTE replace(v_def, v_edit[1], v_edit[2]);
END $migration$;
