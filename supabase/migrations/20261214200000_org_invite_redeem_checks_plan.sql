-- Redeeming an invite re-checks the owner's plan with the create_org_invite gate, so an
-- invite created on a team-class plan cannot add members after the owner downgrades.
-- Existing members are unchanged. Function body only; signature and grants are kept.
CREATE OR REPLACE FUNCTION public.redeem_org_invite(p_token text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_invite organization_invites%ROWTYPE;
  v_owner_id uuid;
  v_seat_limit integer;
  v_member_count integer;
  v_plan text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'access_denied';
  END IF;

  SELECT * INTO v_invite
  FROM organization_invites
  WHERE token = p_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invite_invalid';
  END IF;
  IF v_invite.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'invite_revoked';
  END IF;
  IF v_invite.expires_at <= now() THEN
    RAISE EXCEPTION 'invite_expired';
  END IF;
  IF v_invite.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'invite_already_used';
  END IF;

  SELECT owner_id, seat_limit INTO v_owner_id, v_seat_limit
  FROM organizations
  WHERE id = v_invite.org_id
  FOR UPDATE;

  -- Same gate as create_org_invite: an invite outlives a downgrade of its owner.
  SELECT plan INTO v_plan FROM profiles WHERE id = v_owner_id;
  IF v_plan IS NULL OR v_plan NOT IN ('enterprise', 'team', 'tester', 'trial-event') THEN
    RAISE EXCEPTION 'access_denied';
  END IF;

  IF v_plan = 'trial-event' AND public.profile_write_error(v_owner_id) IS NOT NULL THEN
    RAISE EXCEPTION 'trial_event_expired' USING ERRCODE = '23514';
  END IF;

  IF v_owner_id = v_uid THEN
    RAISE EXCEPTION 'already_member';
  END IF;

  IF EXISTS (
    SELECT 1 FROM organization_members
    WHERE org_id = v_invite.org_id AND user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'already_member';
  END IF;

  SELECT count(*)::integer INTO v_member_count
  FROM organization_members
  WHERE org_id = v_invite.org_id;

  IF v_member_count + 1 > v_seat_limit THEN
    RAISE EXCEPTION 'seat_limit_reached';
  END IF;

  BEGIN
    INSERT INTO organization_members (org_id, user_id, role)
    VALUES (v_invite.org_id, v_uid, 'member');
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'already_member';
  END;

  UPDATE organization_invites
  SET accepted_by = v_uid, accepted_at = now()
  WHERE id = v_invite.id;

  RETURN v_invite.org_id;
END;
$$;
