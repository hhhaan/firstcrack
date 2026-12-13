-- Isolated local database only. All fixtures and claims roll back.
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('e1300000-0000-4000-8000-000000000001', 'incident-owner@test.local'),
  ('e1300000-0000-4000-8000-000000000002', 'incident-member@test.local'),
  ('e1300000-0000-4000-8000-000000000003', 'incident-second-owner@test.local'),
  ('e1300000-0000-4000-8000-000000000004', 'incident-second-member@test.local'),
  ('e1300000-0000-4000-8000-000000000005', 'incident-outsider@test.local');
INSERT INTO public.organizations (id, owner_id, name) VALUES
  ('e1300000-0000-4000-8000-000000000011', 'e1300000-0000-4000-8000-000000000001', 'Incident workspace'),
  ('e1300000-0000-4000-8000-000000000012', 'e1300000-0000-4000-8000-000000000003', 'Second workspace');
INSERT INTO public.organization_members (org_id, user_id) VALUES
  ('e1300000-0000-4000-8000-000000000011', 'e1300000-0000-4000-8000-000000000002'),
  ('e1300000-0000-4000-8000-000000000011', 'e1300000-0000-4000-8000-000000000004'),
  ('e1300000-0000-4000-8000-000000000012', 'e1300000-0000-4000-8000-000000000002');

DO $$ BEGIN
  ASSERT NOT has_function_privilege('anon', 'public.claim_machine_incident_notification(uuid,uuid,text,text)', 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', 'public.claim_machine_incident_notification(uuid,uuid,text,text)', 'EXECUTE');
  ASSERT has_function_privilege('service_role', 'public.claim_machine_incident_notification(uuid,uuid,text,text)', 'EXECUTE');
  ASSERT NOT has_table_privilege('authenticated', 'private.machine_incident_notifications', 'SELECT');
  ASSERT NOT has_table_privilege('service_role', 'private.machine_incident_notifications', 'SELECT');
END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.claim_machine_incident_notification(
      'e1300000-0000-4000-8000-000000000001', 'e1300000-0000-4000-8000-000000000001', repeat('a',32), 'opened');
    ASSERT false, 'authenticated must not claim';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

-- Exercise the exact Edge caller role, without private-schema or auth.users grants.
SET LOCAL ROLE service_role;
DO $$
DECLARE
  owner uuid := 'e1300000-0000-4000-8000-000000000001';
  member uuid := 'e1300000-0000-4000-8000-000000000002';
  other uuid := 'e1300000-0000-4000-8000-000000000003';
BEGIN
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('A',32), 'opened') = 'invalid';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('a',31), 'opened') = 'invalid';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('a',32) || E'\n', 'opened') = 'invalid';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('a',32), 'secret') = 'invalid';
  ASSERT public.claim_machine_incident_notification(member, owner, NULL, 'opened') = 'invalid';
  ASSERT public.claim_machine_incident_notification(other, owner, repeat('a',32), 'opened') = 'forbidden';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('a',32), 'recovered') = 'out_of_order';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('a',32), 'prolonged') = 'out_of_order';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('a',32), 'opened') = 'claimed';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('a',32), 'opened') = 'duplicate';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('a',32), 'prolonged') = 'claimed';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('a',32), 'prolonged') = 'duplicate';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('a',32), 'recovered') = 'claimed';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('a',32), 'recovered') = 'duplicate';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('a',32), 'prolonged') = 'out_of_order';
  -- Actor quota spans workspaces, and recovery remains allowed after the quota fills.
  ASSERT public.claim_machine_incident_notification(member, other, repeat('b',32), 'opened') = 'claimed';
  ASSERT public.claim_machine_incident_notification(member, other, repeat('c',32), 'opened') = 'claimed';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('d',32), 'opened') = 'rate_limited';
  ASSERT public.claim_machine_incident_notification(member, other, repeat('b',32), 'recovered') = 'claimed';
END $$;

RESET ROLE;
DELETE FROM private.machine_incident_notifications;
SET LOCAL ROLE service_role;
DO $$
DECLARE
  owner uuid := 'e1300000-0000-4000-8000-000000000001';
  member uuid := 'e1300000-0000-4000-8000-000000000002';
  second_member uuid := 'e1300000-0000-4000-8000-000000000004';
BEGIN
  -- Workspace quota spans actors, even when each actor remains below their quota.
  ASSERT public.claim_machine_incident_notification(owner, owner, repeat('a',32), 'opened') = 'claimed';
  ASSERT public.claim_machine_incident_notification(member, owner, repeat('b',32), 'opened') = 'claimed';
  ASSERT public.claim_machine_incident_notification(second_member, owner, repeat('c',32), 'opened') = 'claimed';
  ASSERT public.claim_machine_incident_notification(second_member, owner, repeat('d',32), 'opened') = 'rate_limited';
END $$;
RESET ROLE;
UPDATE private.machine_incident_notifications SET opened_at = now() - interval '11 minutes';
SET LOCAL ROLE service_role;
DO $$ BEGIN
  ASSERT public.claim_machine_incident_notification(
    'e1300000-0000-4000-8000-000000000004', 'e1300000-0000-4000-8000-000000000001', repeat('d',32), 'opened') = 'claimed',
    'quota expires after ten minutes';
END $$;

RESET ROLE;
INSERT INTO private.machine_incident_notifications (actor_id, workspace_owner_id, incident_id, opened_at)
SELECT 'e1300000-0000-4000-8000-000000000001', 'e1300000-0000-4000-8000-000000000001',
  lpad(n::text, 32, '0'), now() - interval '8 days' FROM generate_series(1,105) n;
SET LOCAL ROLE service_role;
SELECT public.claim_machine_incident_notification(
  'e1300000-0000-4000-8000-000000000004', 'e1300000-0000-4000-8000-000000000001', repeat('d',32), 'opened');
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM private.machine_incident_notifications WHERE opened_at < now() - interval '7 days') = 5,
    'retention cleanup is capped at 100 per claim';
END $$;
ROLLBACK;
