-- The expired-plan grace for completing a plan batch never applied: roast_plan_batches.batch_count
-- is a stored generated column, and in a BEFORE trigger NEW holds NULL for it. So the
-- "only status changed" comparison always differed on batch_count, and `count(*) >= NEW.batch_count`
-- was NULL. Expired or read-only workspaces were refused when marking an already-roasted batch done.
--
-- Same body as 20261104150333_trial_event_access.sql except:
--   * batch_count is left out of the comparison (it cannot change while its inputs are compared);
--   * completed sessions are checked against OLD.batch_count.
-- CREATE OR REPLACE keeps the owner, the ACL revoked in 20261202000000 and the trigger.
CREATE OR REPLACE FUNCTION public.enforce_profile_writable_plan_batch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
  gate_err text;
BEGIN
  -- #124: gate USER writes only; service_role / postgres automation is exempt.
  IF auth.role() IS DISTINCT FROM 'authenticated' THEN
    RETURN NEW;
  END IF;

  SELECT user_id INTO v_user FROM public.roast_day_plans
  WHERE id = COALESCE(NEW.plan_id, OLD.plan_id);

  -- Finishing the derived progress of a committed roast is allowed after
  -- expiry. Only status may change, and the saved sessions must prove completion.
  IF TG_OP = 'UPDATE' AND NEW.status = 'done' AND OLD.status <> 'cancelled'
     AND NEW.exception_type IS DISTINCT FROM 'cancelled'
     -- batch_count is generated: NEW holds NULL for it until after BEFORE triggers.
     AND (to_jsonb(NEW) - ARRAY['status','updated_at','batch_count']) IS NOT DISTINCT FROM
         (to_jsonb(OLD) - ARRAY['status','updated_at','batch_count'])
     AND EXISTS (SELECT 1 FROM private.roast_charge_batches e JOIN public.roast_sessions r ON r.id = e.session_id
       WHERE e.user_id = v_user AND e.state = 'completed' AND r.plan_batch_id = NEW.id)
     AND (SELECT count(*) FROM public.roast_sessions WHERE plan_batch_id = NEW.id AND status = 'completed') >= OLD.batch_count
  THEN RETURN NEW; END IF;

  gate_err := public.profile_write_error(v_user);
  -- Match day-plan grace so summary/recovery can materialize the occurrence before saving.
  IF gate_err IN ('trial_expired','trial_event_expired','trial_batch_cap','trial_event_batch_cap')
     AND EXISTS (SELECT 1 FROM private.roast_charge_batches WHERE user_id = v_user
       AND state IN ('reserved','charged') AND usage_at > clock_timestamp() - interval '24 hours')
  THEN RETURN NEW; END IF;
  IF gate_err IS NOT NULL THEN
    RAISE EXCEPTION '%', gate_err
      USING ERRCODE = 'check_violation',
            DETAIL = format('table=%s user=%s', TG_TABLE_NAME, v_user);
  END IF;
  RETURN NEW;
END;
$$;
