-- Starter checkout now starts with a 14-day trial (landing start-pro). A trialing Starter
-- subscription is Starter: same entitlement, same limits, quota keyed on the trial period.
-- Before this, 'trialing' granted nothing and the trial user could not roast.
-- Function bodies only; no schema or type change.
DO $migration$
DECLARE
  def text := pg_get_functiondef(
    'public.apply_polar_subscription_event(uuid,text,timestamptz,uuid,text,jsonb,text)'::regprocedure);
  old_event text := $$(payload->>'status' = 'active' OR (payload->>'status' = 'canceled'$$;
  usage_def text := pg_get_functiondef('private.starter_charge_usage(uuid)'::regprocedure);
  old_usage text := $$(s.status = 'active' OR (s.status = 'canceled'$$;
BEGIN
  IF strpos(def, old_event) = 0 OR strpos(usage_def, old_usage) = 0 THEN
    RAISE EXCEPTION 'Starter entitlement has changed; review the Starter trial';
  END IF;
  EXECUTE replace(def, old_event, $$(payload->>'status' IN ('active','trialing') OR (payload->>'status' = 'canceled'$$);
  EXECUTE replace(usage_def, old_usage, $$(s.status IN ('active','trialing') OR (s.status = 'canceled'$$);
END
$migration$;
