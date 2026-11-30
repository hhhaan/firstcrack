-- KR, JP and US Starter: a flat monthly subscription, never a metered or overage product.
-- skip-grant-check: machine binding and quota data are private; read via checked RPC.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.profiles DROP CONSTRAINT profiles_plan_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_plan_check
  CHECK (plan IN ('trial', 'trial-event', 'read_only', 'free', 'starter',
    'pro', 'pro_plus', 'tester', 'team', 'enterprise'));
ALTER TABLE public.polar_subscription_state DROP CONSTRAINT polar_subscription_state_plan_check;
ALTER TABLE public.polar_subscription_state ADD CONSTRAINT polar_subscription_state_plan_check
  CHECK (plan IN ('starter', 'pro', 'pro_plus', 'enterprise'));

ALTER TABLE private.roast_charge_batches
  ADD COLUMN starter_period_start timestamptz,
  ADD COLUMN starter_period_end timestamptz,
  ADD COLUMN starter_machine_id text,
  ADD COLUMN starter_weight_grams integer,
  ADD CONSTRAINT starter_roast_reservation_shape CHECK (
    (starter_period_start IS NULL AND starter_period_end IS NULL AND starter_machine_id IS NULL AND starter_weight_grams IS NULL)
    OR
    (starter_period_start IS NOT NULL AND starter_period_end IS NOT NULL AND starter_machine_id IS NOT NULL
      AND starter_weight_grams IS NOT NULL AND starter_period_start < starter_period_end
      AND starter_weight_grams > 0)
  );

CREATE INDEX roast_charge_starter_period_idx
  ON private.roast_charge_batches(user_id, starter_period_start)
  WHERE starter_period_start IS NOT NULL;

CREATE TABLE private.starter_machine_bindings (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  machine_id text NOT NULL CHECK (length(machine_id) BETWEEN 1 AND 128)
);
ALTER TABLE private.starter_machine_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.starter_machine_bindings FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.starter_charge_usage(p_user_id uuid)
RETURNS TABLE(used_batches integer, reserved_batches integer, batch_cap integer,
  period_start timestamptz, period_end timestamptz, machine_id text, denial_code text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  batch_cap := 100;
  SELECT m.machine_id INTO machine_id FROM private.starter_machine_bindings m WHERE m.user_id = p_user_id;
  SELECT s.current_period_start, s.current_period_end INTO period_start, period_end
    FROM public.subscriptions s JOIN public.polar_subscription_state p
      ON p.polar_subscription_id = s.polar_subscription_id AND p.user_id = s.user_id
    WHERE s.user_id = p_user_id AND p.plan = 'starter'
      AND p.polar_organization_id = '3b6494cb-8248-47d1-a5f2-65ff7ca9b8a8'::uuid
      AND lower(s.currency) IN ('krw','jpy','usd') AND s.recurring_interval = 'month'
      AND s.current_period_start <= clock_timestamp() AND s.current_period_end > clock_timestamp()
      AND (s.ends_at IS NULL OR s.ends_at > clock_timestamp())
      AND (s.status = 'active' OR (s.status = 'canceled' AND s.cancel_at_period_end IS TRUE))
    ORDER BY s.current_period_start ASC, p.event_at DESC, s.polar_subscription_id
    LIMIT 1;

  -- Period start is the immutable quota key; a corrected end timestamp is not a reset.
  SELECT count(*) FILTER (WHERE b.state = 'completed')::integer,
         count(*) FILTER (WHERE b.state IN ('reserved','charged'))::integer
    INTO used_batches, reserved_batches
    FROM private.roast_charge_batches b
    WHERE b.user_id = p_user_id AND b.starter_period_start = period_start;

  denial_code := CASE
    WHEN period_start IS NULL THEN 'starter_period_unavailable'
    WHEN used_batches + reserved_batches >= batch_cap THEN 'starter_batch_cap'
    ELSE NULL END;
  RETURN NEXT;
END;
$$;
REVOKE ALL ON FUNCTION private.starter_charge_usage(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.get_roast_charge_usage(p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_workspace_access(p_user_id) THEN
    RAISE EXCEPTION 'workspace access denied' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id AND plan = 'starter') THEN
    RETURN (SELECT to_jsonb(u) || '{"plan":"starter"}'::jsonb FROM private.starter_charge_usage(p_user_id) u);
  END IF;
  RETURN (SELECT to_jsonb(u) FROM private.roast_charge_usage(p_user_id) u);
END;
$$;

CREATE FUNCTION private.reserve_starter_roast_charge(
  p_user_id uuid, p_session_id uuid, p_machine_id text, p_weight_grams integer
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE b private.roast_charge_batches; u record; v_plan text;
BEGIN
  IF auth.uid() IS NULL OR p_session_id IS NULL OR NOT public.has_workspace_access(p_user_id) THEN
    RAISE EXCEPTION 'workspace access denied' USING ERRCODE = '42501';
  END IF;
  SELECT p.plan INTO v_plan FROM public.profiles p WHERE p.id = p_user_id FOR UPDATE;
  IF v_plan IS DISTINCT FROM 'starter' THEN
    RAISE EXCEPTION 'starter_period_unavailable' USING ERRCODE = '23514';
  END IF;
  IF p_machine_id IS NULL OR length(btrim(p_machine_id)) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'starter_machine_limit' USING ERRCODE = '23514';
  END IF;
  IF p_weight_grams IS NULL OR p_weight_grams <= 0 THEN
    RAISE EXCEPTION 'starter_weight_required' USING ERRCODE = '23514';
  END IF;
  -- Starter is for roasters up to 5 kg (STARTER_MAX_DOSE_GRAMS in plan-matrix.ts).
  IF p_weight_grams > 5000 THEN
    RAISE EXCEPTION 'starter_dose_limit' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO u FROM private.starter_charge_usage(p_user_id);
  IF u.period_start IS NULL THEN
    RAISE EXCEPTION 'starter_period_unavailable' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO b FROM private.roast_charge_batches WHERE session_id = p_session_id;
  IF FOUND THEN
    IF b.user_id <> p_user_id OR b.state <> 'reserved'
      OR b.starter_machine_id IS DISTINCT FROM p_machine_id OR b.starter_weight_grams IS DISTINCT FROM p_weight_grams
      OR b.starter_period_start IS DISTINCT FROM u.period_start THEN
      RAISE EXCEPTION 'invalid roast Charge reservation' USING ERRCODE = '23514';
    END IF;
    RETURN p_session_id;
  END IF;
  IF u.machine_id IS NOT NULL AND u.machine_id <> p_machine_id THEN
    RAISE EXCEPTION 'starter_machine_limit' USING ERRCODE = '23514';
  END IF;
  IF u.denial_code IS NOT NULL THEN RAISE EXCEPTION '%', u.denial_code USING ERRCODE = '23514'; END IF;
  IF EXISTS (SELECT 1 FROM public.roast_sessions WHERE id = p_session_id) THEN
    RAISE EXCEPTION 'session already exists' USING ERRCODE = '23514';
  END IF;
  INSERT INTO private.starter_machine_bindings(user_id,machine_id) VALUES (p_user_id,p_machine_id)
    ON CONFLICT (user_id) DO NOTHING;
  INSERT INTO private.roast_charge_batches(session_id,user_id,state,starter_period_start,starter_period_end,
    starter_machine_id,starter_weight_grams)
    VALUES (p_session_id,p_user_id,'reserved',u.period_start,u.period_end,p_machine_id,p_weight_grams);
  RETURN p_session_id;
END;
$$;
REVOKE ALL ON FUNCTION private.reserve_starter_roast_charge(uuid,uuid,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.reserve_starter_roast_charge(uuid,uuid,text,integer) TO authenticated;

CREATE FUNCTION public.reserve_starter_roast_charge(p_user_id uuid, p_session_id uuid, p_machine_id text, p_weight_grams integer)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.reserve_starter_roast_charge(p_user_id,p_session_id,p_machine_id,p_weight_grams);
$$;
REVOKE ALL ON FUNCTION public.reserve_starter_roast_charge(uuid,uuid,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_starter_roast_charge(uuid,uuid,text,integer) TO authenticated;

-- A deliberately discarded Starter batch is not completed usage. This explicit
-- route also frees a charged slot; legacy plans retain their original rules.
CREATE FUNCTION private.discard_starter_roast_charge(p_user_id uuid,p_session_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR p_session_id IS NULL OR NOT public.has_workspace_access(p_user_id) THEN
    RAISE EXCEPTION 'workspace access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  UPDATE private.roast_charge_batches SET state = 'released'
    WHERE user_id = p_user_id AND session_id = p_session_id AND starter_weight_grams IS NOT NULL
      AND state IN ('reserved','charged');
END;
$$;
REVOKE ALL ON FUNCTION private.discard_starter_roast_charge(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.discard_starter_roast_charge(uuid,uuid) TO authenticated;
CREATE FUNCTION public.discard_starter_roast_charge(p_user_id uuid,p_session_id uuid) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.discard_starter_roast_charge(p_user_id,p_session_id);
$$;
REVOKE ALL ON FUNCTION public.discard_starter_roast_charge(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.discard_starter_roast_charge(uuid,uuid) TO authenticated;

CREATE FUNCTION private.enforce_starter_roast() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE b private.roast_charge_batches; v_plan text;
BEGIN
  IF NEW.status IS DISTINCT FROM 'completed' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'completed'
    AND NEW.weight_grams IS NOT DISTINCT FROM OLD.weight_grams
    AND NEW.machine_id IS NOT DISTINCT FROM OLD.machine_id
    AND NEW.machine_roaster_key IS NOT DISTINCT FROM OLD.machine_roaster_key
    AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id
    AND NEW.plan_batch_id IS NOT DISTINCT FROM OLD.plan_batch_id
    AND NEW.scheduled_at IS NOT DISTINCT FROM OLD.scheduled_at THEN RETURN NEW; END IF;
  -- Match reserve/record/release and the ordinary completion trigger's lock.
  SELECT p.plan INTO v_plan FROM public.profiles p WHERE p.id = NEW.user_id FOR UPDATE;
  SELECT * INTO b FROM private.roast_charge_batches WHERE session_id = NEW.id;
  IF b.starter_weight_grams IS NULL THEN
    IF v_plan = 'starter' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'completed') THEN
      RAISE EXCEPTION 'starter_reservation_required' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF b.user_id <> NEW.user_id OR b.state = 'released' THEN
    RAISE EXCEPTION 'starter_reservation_required' USING ERRCODE = '23514';
  END IF;
  IF NEW.machine_id IS DISTINCT FROM b.starter_machine_id
     OR lower(coalesce(NEW.machine_protocol,'')) IN ('virtual','simulator','demo') THEN
    RAISE EXCEPTION 'starter_machine_limit' USING ERRCODE = '23514';
  END IF;
  -- Keys whose every model is over 5 kg, plus factory lines. Mirrors
  -- STARTER_BLOCKED_ROASTER_KEYS in src/entities/machine/roasterAccess.ts (sync test).
  IF NEW.machine_roaster_key = ANY (ARRAY[
    'besca_bsc_automatic','besca_bsc_manual_v1','besca_bsc_manual_v2',
    'buhler_rm20_playone','buhler_rm20_simatic','buhler_rm20_simatic_legacy','buhler_rm60_240',
    'coffeetech_ghibli_touch','coffeetech_ghibli_usb',
    'giesen_standard','giesen_w140a_v1','giesen_w140a_v2','giesen_w15e','giesen_w30a','giesen_w30a_pro',
    'giesen_w45a_w60a','giesen_w6a_pro',
    'imf_rm','imf_rm_auto','imf_rm_control','imf_rm_legacy',
    'loring_smart_roast','loring_smart_roast_auto',
    'neuhaus_neoroast','neuhaus_rfb',
    'petroncini_asem','petroncini_maestro','petroncini_maestro_i06','petroncini_traditional',
    'probat_gug_control_s7','probat_gug_s7',
    'trinitas_t7']::text[]) THEN
    RAISE EXCEPTION 'starter_machine_capacity' USING ERRCODE = '23514';
  END IF;
  IF NEW.weight_grams > 5000 THEN
    RAISE EXCEPTION 'starter_dose_limit' USING ERRCODE = '23514';
  END IF;
  IF NEW.plan_batch_id IS NOT NULL OR NEW.scheduled_at IS NOT NULL THEN
    RAISE EXCEPTION 'starter_feature_not_included' USING ERRCODE = '23514';
  END IF;
  IF NEW.weight_grams IS NULL OR NEW.weight_grams <= 0 THEN
    RAISE EXCEPTION 'starter_weight_required' USING ERRCODE = '23514';
  END IF;
  -- Preserve the recorded consumption when editing old history lower. An
  -- intentional decrease before first save can free its unused reservation.
  UPDATE private.roast_charge_batches SET starter_weight_grams =
    CASE WHEN b.state = 'completed' THEN greatest(b.starter_weight_grams,NEW.weight_grams)
         ELSE NEW.weight_grams END
    WHERE session_id = NEW.id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.enforce_starter_roast() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_00_enforce_starter_roast BEFORE INSERT OR UPDATE ON public.roast_sessions
  FOR EACH ROW EXECUTE FUNCTION private.enforce_starter_roast();

-- Old unweighted preparation cannot bypass the new admission reservation.
DO $migration$
DECLARE def text := pg_get_functiondef('private.reserve_roast_charge(uuid,uuid)'::regprocedure);
  before_text text := '  SELECT * INTO b FROM private.roast_charge_batches WHERE session_id = p_session_id;';
BEGIN
  IF strpos(def, before_text) = 0 THEN RAISE EXCEPTION 'require review of roast Charge reserve signature'; END IF;
  EXECUTE replace(def, before_text, $body$  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id AND plan = 'starter') THEN
    RAISE EXCEPTION 'starter_reservation_required' USING ERRCODE = '23514';
  END IF;
$body$ || before_text);
END
$migration$;

-- An acknowledged Charge and explicit discard can cross in transit. A late
-- acknowledgement of a released Starter session must not recreate consumption.
DO $migration$
DECLARE def text := pg_get_functiondef('private.record_roast_charge(uuid,uuid,timestamptz)'::regprocedure);
  before_text text := $$  IF b.user_id <> p_user_id OR b.state = 'released' THEN$$;
BEGIN
  IF strpos(def,before_text) = 0 THEN RAISE EXCEPTION 'require review of roast Charge record signature'; END IF;
  EXECUTE replace(def,before_text, $body$  IF b.user_id = p_user_id AND b.state = 'released' AND b.starter_weight_grams IS NOT NULL THEN
    RETURN;
  END IF;
$body$ || before_text);
END
$migration$;

-- Existing privileged invocation checks, all event dedupe and identity logic
-- are unchanged. Add Starter as an explicitly lower-ranked paid entitlement.
DO $migration$
DECLARE def text := pg_get_functiondef(
  'public.apply_polar_subscription_event(uuid,text,timestamptz,uuid,text,jsonb,text)'::regprocedure);
  old_allowed text := $$p_plan NOT IN ('pro','pro_plus','enterprise')$$;
  old_activity text := $old$(payload->>'status' IN ('active','trialing') AND
      ((payload->>'current_period_end') IS NULL OR (payload->>'current_period_end')::timestamptz > now()))
    OR (payload->>'status' = 'canceled' AND (payload->>'current_period_end')::timestamptz > now())$old$;
  old_rank text := $$CASE plan WHEN 'enterprise' THEN 3 WHEN 'pro_plus' THEN 2 ELSE 1 END$$;
  old_downgrade text := $$plan IN ('pro','pro_plus','enterprise','read_only')$$;
BEGIN
  IF strpos(def, old_allowed) = 0 OR strpos(def,old_activity) = 0 OR strpos(def,old_rank) = 0
      OR strpos(def,old_downgrade) = 0 THEN
    RAISE EXCEPTION 'Polar subscription projection has changed; review regional Starter';
  END IF;
  def := replace(def, old_allowed, $new$p_plan NOT IN ('starter','pro','pro_plus','enterprise'))
     OR (p_plan = 'starter' AND (p_org_id IS DISTINCT FROM '3b6494cb-8248-47d1-a5f2-65ff7ca9b8a8'::uuid
        OR coalesce(lower(p_subscription->>'currency'),'') NOT IN ('krw','jpy','usd')
        OR (p_subscription->>'recurring_interval') IS DISTINCT FROM 'month')$new$);
  def := replace(def, old_activity, $new$
     (plan = 'starter' AND lower(payload->>'currency') IN ('krw','jpy','usd') AND payload->>'recurring_interval' = 'month'
       AND (payload->>'current_period_start')::timestamptz <= now()
       AND (payload->>'current_period_end')::timestamptz > now()
       AND (payload->>'ended_at' IS NULL OR (payload->>'ended_at')::timestamptz > now())
       AND (payload->>'status' = 'active' OR (payload->>'status' = 'canceled'
         AND (payload->>'cancel_at_period_end')::boolean IS TRUE)))
     OR (plan <> 'starter' AND ($new$ || old_activity || '))');
  def := replace(def, old_rank, $$CASE plan WHEN 'enterprise' THEN 3 WHEN 'pro_plus' THEN 2 WHEN 'pro' THEN 1 ELSE 0 END$$);
  def := replace(def, old_downgrade, $$plan IN ('starter','pro','pro_plus','enterprise','read_only')$$);
  EXECUTE def;
END
$migration$;

-- User-facing paid tools are not writable through direct authenticated calls
-- either. Service operations keep their existing separately scoped checks.
CREATE FUNCTION private.enforce_starter_paid_feature() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE owner_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_TABLE_NAME = 'roast_plan_batches' THEN
    SELECT p.user_id INTO owner_id FROM public.roast_day_plans p
      WHERE p.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.plan_id ELSE NEW.plan_id END;
  ELSIF TG_TABLE_NAME = 'blend_components' THEN
    SELECT b.user_id INTO owner_id FROM public.blends b
      WHERE b.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.blend_id ELSE NEW.blend_id END;
  ELSE
    owner_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = owner_id AND plan = 'starter') THEN
    RAISE EXCEPTION 'starter_feature_not_included' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.enforce_starter_paid_feature() FROM PUBLIC, anon, authenticated;
DO $migration$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['roast_day_plans','roast_plan_batches','recurrence_rules','beans','blends',
    'blend_components','bean_stock_events','roasted_stock_events','product_stock_events'] LOOP
    EXECUTE format('CREATE TRIGGER trg_starter_paid_feature BEFORE INSERT OR UPDATE OR DELETE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION private.enforce_starter_paid_feature()',t);
  END LOOP;
END
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
