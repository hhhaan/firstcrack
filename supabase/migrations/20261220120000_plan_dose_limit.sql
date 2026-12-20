-- Per-plan green dose cap per batch. Starter keeps its own 5 kg rule in
-- trg_00_enforce_starter_roast. Enterprise-class plans (enterprise, tester,
-- legacy team) have no plan cap; the RPCs' 500000 g sanity bound still applies.
-- Every other plan (pro, pro_plus, trial, trial-event, free, read_only, unknown)
-- may save up to 45000 g. Loring S70 shares the loring_smart_roast key with
-- S7/S15/S35, so the cap closes the 70 kg gap without a registry split.
-- Mirrors PLAN_MAX_DOSE_GRAMS / planMaxDoseGrams in src/shared/lib/features/plan-matrix.ts
-- (scripts/check-plan-caps.mjs checks parity).
CREATE FUNCTION private.enforce_plan_dose_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_plan text;
BEGIN
  IF NEW.status IS DISTINCT FROM 'completed' THEN RETURN NEW; END IF;
  -- Edits of saved history that do not raise the dose stay allowed, so roasts
  -- saved before this cap (or before a downgrade) remain editable and lowerable.
  IF TG_OP = 'UPDATE' AND OLD.status = 'completed'
    AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id
    AND (NEW.weight_grams IS NOT DISTINCT FROM OLD.weight_grams
         OR NEW.weight_grams <= OLD.weight_grams) THEN RETURN NEW; END IF;
  IF NEW.weight_grams IS NULL OR NEW.weight_grams <= 45000 THEN RETURN NEW; END IF;
  -- trg_00_enforce_starter_roast fires first (trigger names sort) and already
  -- holds FOR UPDATE on this profile whenever this point is reached: its skip
  -- condition implies ours. A plain read adds no lock and no new lock order.
  SELECT p.plan INTO v_plan FROM public.profiles p WHERE p.id = NEW.user_id;
  IF v_plan IN ('starter', 'enterprise', 'tester', 'team') THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'plan_dose_limit' USING ERRCODE = '23514',
    DETAIL = format('used=%s cap=%s', NEW.weight_grams, 45000);
END;
$$;
REVOKE ALL ON FUNCTION private.enforce_plan_dose_limit() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_01_enforce_plan_dose_limit BEFORE INSERT OR UPDATE ON public.roast_sessions
  FOR EACH ROW EXECUTE FUNCTION private.enforce_plan_dose_limit();
