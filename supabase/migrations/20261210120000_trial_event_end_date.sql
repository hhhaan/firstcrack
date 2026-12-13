-- Trial-event end date becomes editable per account. New grants still default to
-- 90 days (private.grant_trial_event). Usage, reservations and cap are unchanged.
-- Apply to production before deploying the Ops Console end-date editor.
BEGIN;
SET LOCAL lock_timeout = '5s';
-- The original CHECK pinned ends_at to started_at + 2160 hours and was unnamed.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.trial_event_grants'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%2160%'
  LOOP
    EXECUTE format('ALTER TABLE public.trial_event_grants DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.trial_event_grants DROP CONSTRAINT IF EXISTS trial_event_grants_ends_at_check;
ALTER TABLE public.trial_event_grants ADD CONSTRAINT trial_event_grants_ends_at_check
  CHECK (ends_at > started_at);
COMMENT ON COLUMN public.trial_event_grants.ends_at IS
  'Trial-event expiry; defaults to 90 days after started_at. Admin edits do not reset usage or cap.';

CREATE OR REPLACE FUNCTION public.admin_set_trial_event_end(p_user_id uuid, p_ends_on date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_plan text;
  v_ends_at timestamptz;
  g public.trial_event_grants;
BEGIN
  IF p_user_id IS NULL OR p_ends_on IS NULL OR NOT isfinite(p_ends_on) THEN
    RAISE EXCEPTION 'Invalid end date' USING ERRCODE = '22023';
  END IF;
  -- Same lock order as reservation/completion to serialize with active roasting.
  SELECT plan INTO v_plan FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_plan IS DISTINCT FROM 'trial-event' THEN
    RAISE EXCEPTION 'Trial-event account not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO g FROM public.trial_event_grants WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trial-event grant not found' USING ERRCODE = 'P0002';
  END IF;
  -- Keep the UTC time of day, so only whole days move and saving twice is a no-op.
  v_ends_at := (p_ends_on + (g.ends_at AT TIME ZONE 'UTC')::time) AT TIME ZONE 'UTC';
  IF v_ends_at <= clock_timestamp() OR v_ends_at <= g.started_at THEN
    RAISE EXCEPTION 'End date must be in the future' USING ERRCODE = '22023';
  END IF;
  UPDATE public.trial_event_grants SET ends_at = v_ends_at
    WHERE user_id = p_user_id RETURNING * INTO g;
  RETURN jsonb_build_object('user_id', g.user_id, 'batch_cap', g.batch_cap,
    'used_batches', g.used_batches, 'reserved_batches', g.reserved_batches, 'ends_at', g.ends_at);
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_set_trial_event_end(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_trial_event_end(uuid, date) TO service_role;
COMMENT ON FUNCTION public.admin_set_trial_event_end(uuid, date) IS
  'Ops Console only: set the trial-event end date (UTC), not an increment. Service role only.';
NOTIFY pgrst, 'reload schema';
COMMIT;
