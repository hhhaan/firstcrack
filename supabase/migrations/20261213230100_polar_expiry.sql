-- Webhook delivery can lag the paid-through date. Use the same decision for
-- event projection, user writes and scheduled reconciliation.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE INDEX IF NOT EXISTS polar_subscription_state_user_idx
  ON public.polar_subscription_state(user_id) WHERE plan IS NOT NULL;

CREATE FUNCTION public.get_polar_entitlement(p_user_id uuid)
RETURNS TABLE(effective_plan text, customer_id text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT s.plan, s.polar_customer_id
  FROM public.polar_subscription_state s
  WHERE s.user_id = p_user_id AND s.plan IS NOT NULL
    AND (s.payload->>'current_period_end')::timestamptz > statement_timestamp()
    AND (s.payload->>'ended_at' IS NULL OR (s.payload->>'ended_at')::timestamptz > statement_timestamp())
    AND (s.payload->>'status' IN ('active','trialing')
      OR (s.payload->>'status' = 'canceled' AND (s.payload->>'cancel_at_period_end')::boolean IS TRUE))
    AND (s.plan <> 'starter' OR (
      lower(s.payload->>'currency') IN ('krw','jpy','usd') AND s.payload->>'recurring_interval' = 'month'
      AND (s.payload->>'current_period_start')::timestamptz <= statement_timestamp()))
  ORDER BY CASE s.plan WHEN 'enterprise' THEN 3 WHEN 'pro_plus' THEN 2 WHEN 'pro' THEN 1 ELSE 0 END DESC,
    s.event_at DESC, s.polar_organization_id DESC, s.polar_subscription_id
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.get_polar_entitlement(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_polar_entitlement(uuid) TO service_role;

-- Preserve the shared landing/Edge signature, identity checks, event ordering
-- and profile lock. Replace only the final entitlement lookup.
DO $migration$
DECLARE
  def text := pg_get_functiondef('public.apply_polar_subscription_event(uuid,text,timestamptz,uuid,text,jsonb,text)'::regprocedure);
  first_pos integer := strpos(def, 'SELECT plan,polar_customer_id INTO v_plan,v_customer FROM public.polar_subscription_state');
  last_pos integer := strpos(def, 'UPDATE public.profiles SET plan=CASE');
BEGIN
  IF first_pos = 0 OR last_pos <= first_pos THEN RAISE EXCEPTION 'Review Polar entitlement projection'; END IF;
  EXECUTE left(def, first_pos - 1) || $lookup$SELECT effective_plan, customer_id INTO v_plan, v_customer
    FROM public.get_polar_entitlement(v_user);
  $lookup$ || substr(def, last_pos);
END
$migration$;

-- Manually assigned plans without a corresponding Polar subscription are
-- outside the reconciliation domain.
CREATE FUNCTION private.polar_plan_expired(p_user_id uuid, p_plan text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT p_plan IN ('starter','pro','pro_plus','enterprise')
    AND EXISTS (SELECT 1 FROM public.polar_subscription_state s WHERE s.user_id = p_user_id AND s.plan = p_plan)
    AND NOT EXISTS (SELECT 1 FROM public.get_polar_entitlement(p_user_id) e WHERE e.effective_plan = p_plan);
$$;
REVOKE ALL ON FUNCTION private.polar_plan_expired(uuid,text) FROM PUBLIC, anon, authenticated;

-- Recheck under the same profile lock used by apply_polar_subscription_event.
CREATE FUNCTION private.reconcile_polar_expiry() RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  account record;
  entitlement record;
BEGIN
  FOR account IN
    SELECT p.id, p.plan FROM public.profiles p
    WHERE private.polar_plan_expired(p.id,p.plan)
    ORDER BY p.id LIMIT 500 FOR UPDATE OF p SKIP LOCKED
  LOOP
    SELECT * INTO entitlement FROM public.get_polar_entitlement(account.id);
    UPDATE public.profiles SET plan = coalesce(entitlement.effective_plan,'read_only'),
      polar_customer_id = coalesce(entitlement.customer_id,polar_customer_id)
    WHERE id = account.id AND plan = account.plan AND plan IS DISTINCT FROM entitlement.effective_plan;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION private.reconcile_polar_expiry() FROM PUBLIC, anon, authenticated;

-- Deny writes during the gap before the next sweep. Keep existing admission
-- semantics for a Charge that is completing in this transaction.
CREATE OR REPLACE FUNCTION public.profile_write_error(p_user_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE u record; v_plan text;
BEGIN
  SELECT plan INTO v_plan FROM public.profiles WHERE id = p_user_id;
  IF v_plan = 'read_only' THEN RETURN 'read_only_plan'; END IF;
  IF EXISTS (SELECT 1 FROM private.roast_charge_batches WHERE user_id = p_user_id
    AND state = 'completed' AND completed_xid = txid_current()) THEN RETURN NULL; END IF;
  IF private.polar_plan_expired(p_user_id,v_plan) THEN RETURN 'read_only_plan'; END IF;
  IF v_plan IN ('trial','trial-event') THEN
    SELECT * INTO u FROM private.roast_charge_usage(p_user_id);
    IF u.denial_code IN ('trial_expired','trial_event_expired') THEN RETURN u.denial_code; END IF;
    IF u.used_batches >= u.batch_cap THEN RETURN u.denial_code; END IF;
  END IF;
  RETURN NULL;
END;
$$;

-- New reservations, offline Charges without admission, and legacy saves
-- must also check expiry before creating a usage record.
DO $migration$
DECLARE
  usage_def text := pg_get_functiondef('private.roast_charge_usage(uuid)'::regprocedure);
  record_def text := pg_get_functiondef('private.record_roast_charge(uuid,uuid,timestamptz)'::regprocedure);
  usage_check text := $old$IF plan IS NULL OR plan = 'read_only' THEN$old$;
  record_check text := $old$IF v_plan NOT IN ('pro_plus','tester','enterprise','team') OR v_plan IS NULL THEN$old$;
BEGIN
  IF strpos(usage_def,usage_check) = 0 OR strpos(record_def,record_check) = 0 THEN
    RAISE EXCEPTION 'Review roast Charge admission';
  END IF;
  EXECUTE replace(usage_def,usage_check,
    $new$IF plan IS NULL OR plan = 'read_only' OR private.polar_plan_expired(p_user_id,plan) THEN$new$);
  EXECUTE replace(record_def,record_check,
    $new$IF private.polar_plan_expired(p_user_id,v_plan) THEN
      RAISE EXCEPTION 'read_only_plan' USING ERRCODE = '23514';
    END IF;
    $new$ || record_check);
END
$migration$;

-- pg_cron is installed by the order-sync migration.
SELECT cron.schedule('reconcile-polar-expiry', '* * * * *', 'SELECT private.reconcile_polar_expiry()');
COMMIT;
