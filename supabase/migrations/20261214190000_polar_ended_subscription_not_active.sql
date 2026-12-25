-- Polar reports an immediately revoked subscription as `canceled` with `ended_at` set while
-- `current_period_end` is still ahead. A later `subscription.updated` then re-entitled the
-- ended Pro/Pro+/Enterprise subscription until period end. Require ended_at to be absent or
-- in the future, as the Starter branch already does. Function body only; no schema change.
DO $migration$
DECLARE
  def text := pg_get_functiondef(
    'public.apply_polar_subscription_event(uuid,text,timestamptz,uuid,text,jsonb,text)'::regprocedure);
  old_canceled text := $$(payload->>'status' = 'canceled' AND (payload->>'current_period_end')::timestamptz > now())$$;
BEGIN
  IF (length(def) - length(replace(def, old_canceled, ''))) / length(old_canceled) <> 1 THEN
    RAISE EXCEPTION 'Polar paid-period cancellation has changed; review ended subscriptions';
  END IF;
  EXECUTE replace(def, old_canceled, $new$(payload->>'status' = 'canceled' AND (payload->>'current_period_end')::timestamptz > now()
       AND (payload->>'ended_at' IS NULL OR (payload->>'ended_at')::timestamptz > now()))$new$);
END
$migration$;
