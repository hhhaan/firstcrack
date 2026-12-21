-- Roast work order state per plan batch: who roasts it, whether it is on hold and why, and the
-- pre-roast checklist. Kept beside roast_plan_batches (1:1) instead of widening its status CHECK,
-- so schedule, deduction and planned-quantity logic keep reading the batch row unchanged.
--
-- Rules:
--   * A hold never changes the batch status, its planned output or any stock ledger. It only
--     refuses a start (trigger on roast_plan_batches below) until someone clears it by hand.
--   * The owner is derived from the batch before any gate runs; clients cannot write user_id.
--   * An assignee must be the workspace owner or a member of the owner's organization.
--   * Checklist items are stable keys, never translated labels.
--   * Same write gates as the batch itself: read-only/expired profiles and starter plans are
--     refused by the existing trigger functions.

CREATE TABLE public.roast_batch_work_states (
  plan_batch_id uuid PRIMARY KEY REFERENCES public.roast_plan_batches(id) ON DELETE CASCADE,
  -- Always overwritten from the batch by trg_derive_work_state_owner; clients cannot write it.
  user_id uuid NOT NULL DEFAULT auth.uid(),
  assignee_id uuid,
  hold_reason text CHECK (hold_reason IS NULL OR char_length(btrim(hold_reason)) BETWEEN 1 AND 500),
  held_at timestamptz,
  held_by uuid,
  checklist text[] NOT NULL DEFAULT '{}'
    CHECK (checklist <@ ARRAY['preheat','lot','profile','weigh','clean']::text[]),
  updated_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((hold_reason IS NULL) = (held_at IS NULL))
);

CREATE INDEX roast_batch_work_states_user_idx ON public.roast_batch_work_states (user_id);

-- Owner or member of the owner's organization. Access-checked so it cannot be used to probe
-- membership of workspaces the caller cannot see.
CREATE FUNCTION public.is_workspace_member(p_owner uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_workspace_access(p_owner) AND (
    p_user = p_owner OR EXISTS (
      SELECT 1 FROM organizations o JOIN organization_members m ON m.org_id = o.id
      WHERE o.owner_id = p_owner AND m.user_id = p_user));
$$;
REVOKE ALL ON FUNCTION public.is_workspace_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_workspace_member(uuid, uuid) TO authenticated;

-- Runs first (BEFORE triggers fire in name order: trg_derive… < trg_readonly… < trg_starter…), so
-- the write gates judge the batch's real owner, never a user_id the client sent.
CREATE FUNCTION public.derive_work_state_owner() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_owner uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.plan_batch_id IS DISTINCT FROM OLD.plan_batch_id THEN
    RAISE EXCEPTION 'work_state_batch_immutable' USING ERRCODE = '23514';
  END IF;
  SELECT p.user_id INTO v_owner
  FROM roast_plan_batches b JOIN roast_day_plans p ON p.id = b.plan_id
  WHERE b.id = NEW.plan_batch_id;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'work_state_batch_not_found' USING ERRCODE = '23503';
  END IF;
  NEW.user_id := v_owner;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.roast_batch_work_state_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.assignee_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.assignee_id IS DISTINCT FROM OLD.assignee_id)
     AND NOT public.is_workspace_member(NEW.user_id, NEW.assignee_id) THEN
    RAISE EXCEPTION 'work_assignee_not_member' USING ERRCODE = '23514';
  END IF;

  NEW.hold_reason := NULLIF(btrim(NEW.hold_reason), '');
  IF NEW.hold_reason IS NULL THEN
    NEW.held_at := NULL;
    NEW.held_by := NULL;
  ELSIF TG_OP = 'INSERT' OR OLD.hold_reason IS NULL THEN
    NEW.held_at := now();
    NEW.held_by := auth.uid();
  ELSE
    NEW.held_at := OLD.held_at;
    NEW.held_by := OLD.held_by;
  END IF;

  SELECT coalesce(array_agg(DISTINCT k ORDER BY k), '{}') INTO NEW.checklist FROM unnest(NEW.checklist) k;
  NEW.updated_by := auth.uid();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_derive_work_state_owner BEFORE INSERT OR UPDATE ON public.roast_batch_work_states
  FOR EACH ROW EXECUTE FUNCTION public.derive_work_state_owner();
CREATE TRIGGER trg_work_state_guard BEFORE INSERT OR UPDATE ON public.roast_batch_work_states
  FOR EACH ROW EXECUTE FUNCTION public.roast_batch_work_state_guard();
-- Existing gates, attached the same way as on the batch and ledger tables.
CREATE TRIGGER trg_readonly_write_block BEFORE INSERT OR UPDATE ON public.roast_batch_work_states
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_writable();
CREATE TRIGGER trg_starter_paid_feature BEFORE INSERT OR DELETE OR UPDATE ON public.roast_batch_work_states
  FOR EACH ROW EXECUTE FUNCTION private.enforce_starter_paid_feature();
CREATE TRIGGER trg_work_states_updated_at BEFORE UPDATE ON public.roast_batch_work_states
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.roast_batch_work_states ENABLE ROW LEVEL SECURITY;
CREATE POLICY work_states_select ON public.roast_batch_work_states FOR SELECT TO authenticated
  USING (public.has_workspace_access(user_id));
CREATE POLICY work_states_insert ON public.roast_batch_work_states FOR INSERT TO authenticated
  WITH CHECK (public.has_workspace_access(user_id));
CREATE POLICY work_states_update ON public.roast_batch_work_states FOR UPDATE TO authenticated
  USING (public.has_workspace_access(user_id)) WITH CHECK (public.has_workspace_access(user_id));
-- Column grants: user_id and the hold stamps are server-written only. No DELETE grant: clearing a
-- state is an update; the row goes away with its batch. plan_batch_id is updatable only so an
-- upsert can name it; the owner trigger refuses any change.
REVOKE ALL ON public.roast_batch_work_states FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.roast_batch_work_states TO authenticated;
GRANT INSERT (plan_batch_id, assignee_id, hold_reason, checklist) ON public.roast_batch_work_states TO authenticated;
GRANT UPDATE (plan_batch_id, assignee_id, hold_reason, checklist) ON public.roast_batch_work_states TO authenticated;
GRANT ALL ON public.roast_batch_work_states TO service_role;

-- A held batch cannot be started. A start is a write to 'in-progress' that either changes the
-- status or changes nothing else (the start path writes status alone, also for the second roast
-- of a multi-roast batch). Edits that change other fields, session saves, progress sync and
-- completion are never blocked: a hold stops new starts, not roasts that already happened.
CREATE FUNCTION public.refuse_start_of_held_batch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'in-progress'
     AND (OLD.status IS DISTINCT FROM 'in-progress'
          -- batch_count is generated, so NEW holds NULL for it in a BEFORE trigger.
          OR (to_jsonb(NEW) - ARRAY['status','updated_at','batch_count']) IS NOT DISTINCT FROM
             (to_jsonb(OLD) - ARRAY['status','updated_at','batch_count']))
     AND EXISTS (
    SELECT 1 FROM roast_batch_work_states WHERE plan_batch_id = NEW.id AND hold_reason IS NOT NULL) THEN
    RAISE EXCEPTION 'batch_on_hold' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.refuse_start_of_held_batch() FROM PUBLIC, anon;

CREATE TRIGGER trg_refuse_start_of_held_batch BEFORE UPDATE OF status ON public.roast_plan_batches
  FOR EACH ROW EXECUTE FUNCTION public.refuse_start_of_held_batch();
