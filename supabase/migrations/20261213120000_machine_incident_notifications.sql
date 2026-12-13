-- skip-grant-check: private notification claims are service-role only.
CREATE TABLE private.machine_incident_notifications (
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  incident_id text NOT NULL CHECK (incident_id ~ '^[0-9a-f]{32}$'),
  opened_at timestamptz NOT NULL DEFAULT now(),
  prolonged_at timestamptz,
  recovered_at timestamptz,
  PRIMARY KEY (actor_id, workspace_owner_id, incident_id)
);
CREATE INDEX machine_incident_notifications_actor_time
  ON private.machine_incident_notifications (actor_id, opened_at);
CREATE INDEX machine_incident_notifications_workspace_time
  ON private.machine_incident_notifications (workspace_owner_id, opened_at);
CREATE INDEX machine_incident_notifications_retention
  ON private.machine_incident_notifications (opened_at);
ALTER TABLE private.machine_incident_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.machine_incident_notifications FROM PUBLIC, anon, authenticated, service_role;

-- Claims are consumed before the external send, including ambiguous/failed sends.
CREATE FUNCTION public.claim_machine_incident_notification(
  p_actor_id uuid,
  p_workspace_owner_id uuid,
  p_incident_id text,
  p_outcome text
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_incident private.machine_incident_notifications%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR p_workspace_owner_id IS NULL
      OR p_incident_id IS NULL OR p_incident_id !~ '^[0-9a-f]{32}$'
      OR p_outcome IS NULL OR p_outcome NOT IN ('opened', 'prolonged', 'recovered') THEN
    RETURN 'invalid';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_actor_id)
      OR NOT (p_actor_id = p_workspace_owner_id OR EXISTS (
        SELECT 1 FROM public.organizations o
        JOIN public.organization_members m ON m.org_id = o.id
        WHERE o.owner_id = p_workspace_owner_id AND m.user_id = p_actor_id
      )) THEN
    RETURN 'forbidden';
  END IF;

  -- Fixed lock order serializes both independent quotas across Edge workers.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('machine-incident-actor:' || p_actor_id::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('machine-incident-workspace:' || p_workspace_owner_id::text, 0));

  -- Seven-day dedup history; cap work per request and do not introduce a scheduler.
  DELETE FROM private.machine_incident_notifications WHERE ctid IN (
    SELECT ctid FROM private.machine_incident_notifications
    WHERE opened_at < now() - interval '7 days' ORDER BY opened_at LIMIT 100
    FOR UPDATE SKIP LOCKED
  );
  SELECT * INTO v_incident FROM private.machine_incident_notifications
    WHERE actor_id = p_actor_id AND workspace_owner_id = p_workspace_owner_id AND incident_id = p_incident_id
    FOR UPDATE;

  IF NOT FOUND THEN
    IF p_outcome <> 'opened' THEN RETURN 'out_of_order'; END IF;
    IF (SELECT count(*) FROM private.machine_incident_notifications
        WHERE actor_id = p_actor_id AND opened_at >= now() - interval '10 minutes') >= 3
      OR (SELECT count(*) FROM private.machine_incident_notifications
        WHERE workspace_owner_id = p_workspace_owner_id AND opened_at >= now() - interval '10 minutes') >= 3 THEN
      RETURN 'rate_limited';
    END IF;
    INSERT INTO private.machine_incident_notifications (actor_id, workspace_owner_id, incident_id)
      VALUES (p_actor_id, p_workspace_owner_id, p_incident_id);
    RETURN 'claimed';
  END IF;

  IF p_outcome = 'opened' THEN RETURN 'duplicate'; END IF;
  IF p_outcome = 'prolonged' THEN
    IF v_incident.recovered_at IS NOT NULL THEN RETURN 'out_of_order'; END IF;
    IF v_incident.prolonged_at IS NOT NULL THEN RETURN 'duplicate'; END IF;
    UPDATE private.machine_incident_notifications SET prolonged_at = now()
      WHERE actor_id = p_actor_id AND workspace_owner_id = p_workspace_owner_id AND incident_id = p_incident_id;
  ELSE
    IF v_incident.recovered_at IS NOT NULL THEN RETURN 'duplicate'; END IF;
    UPDATE private.machine_incident_notifications SET recovered_at = now()
      WHERE actor_id = p_actor_id AND workspace_owner_id = p_workspace_owner_id AND incident_id = p_incident_id;
  END IF;
  RETURN 'claimed';
END;
$$;
REVOKE ALL ON FUNCTION public.claim_machine_incident_notification(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_machine_incident_notification(uuid, uuid, text, text) TO service_role;
