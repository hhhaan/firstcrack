-- Roasts, schedules and blends could still point at another workspace's bean, blend, profile, rule or plan
-- batch (see 20261225010000). Such a row exposed the bean through public cupping links, took the victim's
-- recurring dates and blocked the victim's deletes.
--
-- Only references that change are checked, so older rows stay editable and FK cascades keep working. The
-- triggers sort after the trg_* plan gates, so an expired plan is still the first error a client sees.

-- blend_id already has validate_roast_session_blend.
CREATE TRIGGER validate_roast_session_references
  BEFORE INSERT OR UPDATE OF user_id, bean_id, profile_id ON public.roast_sessions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_owner_references(
    'bean_id', 'beans',
    'profile_id', 'roast_profiles');

CREATE TRIGGER validate_recurrence_rule_references
  BEFORE INSERT OR UPDATE OF user_id, bean_id, blend_id, roast_profile_id ON public.recurrence_rules
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_owner_references(
    'bean_id', 'beans',
    'blend_id', 'blends',
    'roast_profile_id', 'roast_profiles');

-- source_session_id already has roast_profiles_same_owner_references.
CREATE TRIGGER validate_roast_profile_defaults
  BEFORE INSERT OR UPDATE OF user_id, default_bean_id, default_blend_id ON public.roast_profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_owner_references(
    'default_bean_id', 'beans',
    'default_blend_id', 'blends');

-- Plan batches and blend components have no user_id. Their owner is the owner of the day plan or the blend.
CREATE FUNCTION private.enforce_roast_session_plan_batch_owner() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.plan_batch_id IS NULL
     OR (TG_OP = 'UPDATE' AND NEW.plan_batch_id = OLD.plan_batch_id AND NEW.user_id = OLD.user_id) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.roast_plan_batches b JOIN public.roast_day_plans p ON p.id = b.plan_id
    WHERE b.id = NEW.plan_batch_id AND p.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'plan_batch_id owner mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER validate_roast_session_plan_batch
  BEFORE INSERT OR UPDATE OF user_id, plan_batch_id ON public.roast_sessions
  FOR EACH ROW EXECUTE FUNCTION private.enforce_roast_session_plan_batch_owner();

CREATE FUNCTION private.enforce_blend_component_owner() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_owner uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.bean_id = OLD.bean_id AND NEW.blend_id = OLD.blend_id THEN
    RETURN NEW;
  END IF;
  SELECT user_id INTO v_owner FROM public.blends WHERE id = NEW.blend_id;
  -- The row policy and the foreign key report a missing blend.
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.beans WHERE id = NEW.bean_id AND user_id = v_owner) THEN
    RAISE EXCEPTION 'bean_id owner mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER validate_blend_component_references
  BEFORE INSERT OR UPDATE OF blend_id, bean_id ON public.blend_components
  FOR EACH ROW EXECUTE FUNCTION private.enforce_blend_component_owner();

CREATE FUNCTION private.enforce_plan_batch_owner_references() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_owner uuid;
  v_column text;
BEGIN
  SELECT user_id INTO v_owner FROM public.roast_day_plans WHERE id = NEW.plan_id;
  -- The row policy and the foreign key report a missing plan.
  IF NOT FOUND THEN RETURN NEW; END IF;

  -- OLD is all NULL on INSERT, so every reference that is set counts as changed.
  v_column := CASE
    -- Moving a batch between workspaces would carry its references and its roasts across.
    WHEN OLD.plan_id <> NEW.plan_id AND NOT EXISTS (
      SELECT 1 FROM public.roast_day_plans WHERE id = OLD.plan_id AND user_id = v_owner) THEN 'plan_id'
    WHEN NEW.recurrence_rule_id IS NOT NULL AND NEW.recurrence_rule_id IS DISTINCT FROM OLD.recurrence_rule_id AND NOT EXISTS (
      SELECT 1 FROM public.recurrence_rules WHERE id = NEW.recurrence_rule_id AND user_id = v_owner) THEN 'recurrence_rule_id'
    WHEN NEW.bean_id IS NOT NULL AND NEW.bean_id IS DISTINCT FROM OLD.bean_id AND NOT EXISTS (
      SELECT 1 FROM public.beans WHERE id = NEW.bean_id AND user_id = v_owner) THEN 'bean_id'
    WHEN NEW.blend_id IS NOT NULL AND NEW.blend_id IS DISTINCT FROM OLD.blend_id AND NOT EXISTS (
      SELECT 1 FROM public.blends WHERE id = NEW.blend_id AND user_id = v_owner) THEN 'blend_id'
    WHEN NEW.roast_profile_id IS NOT NULL AND NEW.roast_profile_id IS DISTINCT FROM OLD.roast_profile_id AND NOT EXISTS (
      SELECT 1 FROM public.roast_profiles WHERE id = NEW.roast_profile_id AND user_id = v_owner) THEN 'roast_profile_id'
  END;
  IF v_column IS NOT NULL THEN
    RAISE EXCEPTION '% owner mismatch', v_column USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER validate_plan_batch_references
  BEFORE INSERT OR UPDATE OF plan_id, recurrence_rule_id, bean_id, blend_id, roast_profile_id ON public.roast_plan_batches
  FOR EACH ROW EXECUTE FUNCTION private.enforce_plan_batch_owner_references();

-- The checks above look at the row that holds the reference. A member could still move the parent to their own
-- workspace, reference it and move it back. No client changes the owner of these rows.
CREATE FUNCTION private.reject_owner_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION '% owner is immutable', TG_TABLE_NAME USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER validate_owner_unchanged BEFORE UPDATE OF user_id ON public.beans
  FOR EACH ROW WHEN (NEW.user_id IS DISTINCT FROM OLD.user_id) EXECUTE FUNCTION private.reject_owner_change();
CREATE TRIGGER validate_owner_unchanged BEFORE UPDATE OF user_id ON public.blends
  FOR EACH ROW WHEN (NEW.user_id IS DISTINCT FROM OLD.user_id) EXECUTE FUNCTION private.reject_owner_change();
CREATE TRIGGER validate_owner_unchanged BEFORE UPDATE OF user_id ON public.roast_profiles
  FOR EACH ROW WHEN (NEW.user_id IS DISTINCT FROM OLD.user_id) EXECUTE FUNCTION private.reject_owner_change();
-- guard_saved_roast_identity covers completed roasts only.
CREATE TRIGGER validate_owner_unchanged BEFORE UPDATE OF user_id ON public.roast_sessions
  FOR EACH ROW WHEN (NEW.user_id IS DISTINCT FROM OLD.user_id) EXECUTE FUNCTION private.reject_owner_change();
CREATE TRIGGER validate_owner_unchanged BEFORE UPDATE OF user_id ON public.recurrence_rules
  FOR EACH ROW WHEN (NEW.user_id IS DISTINCT FROM OLD.user_id) EXECUTE FUNCTION private.reject_owner_change();
CREATE TRIGGER validate_owner_unchanged BEFORE UPDATE OF user_id ON public.roast_day_plans
  FOR EACH ROW WHEN (NEW.user_id IS DISTINCT FROM OLD.user_id) EXECUTE FUNCTION private.reject_owner_change();

REVOKE ALL ON FUNCTION private.enforce_roast_session_plan_batch_owner(), private.enforce_blend_component_owner(),
  private.enforce_plan_batch_owner_references(), private.reject_owner_change() FROM PUBLIC, anon, authenticated;
