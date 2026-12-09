-- W15A split from giesen_standard into giesen_w15a (drum 34–49 Hz). Same 15 kg roaster, so Starter
-- blocks the new key too. Body is 20261130040000's enforce_starter_roast with one key added.
CREATE OR REPLACE FUNCTION private.enforce_starter_roast() RETURNS trigger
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
    'giesen_standard','giesen_w140a_v1','giesen_w15a','giesen_w140a_v2','giesen_w15e','giesen_w30a','giesen_w30a_pro',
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
