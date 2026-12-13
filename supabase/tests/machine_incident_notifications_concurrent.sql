-- Local paired sessions: setup, eight parallel calls, verify, then cleanup.
\if :{?setup}
INSERT INTO auth.users (id, email) VALUES
  ('e1300000-0000-4000-8000-000000000099', 'incident-concurrency@test.local') ON CONFLICT DO NOTHING;
INSERT INTO auth.users (id, email)
SELECT ('e1390000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid, 'incident-concurrent-' || n || '@test.local'
  FROM generate_series(1,8) n ON CONFLICT DO NOTHING;
INSERT INTO public.organizations (id, owner_id, name)
  VALUES ('e1300000-0000-4000-8000-000000000098', 'e1300000-0000-4000-8000-000000000099', 'Incident concurrency')
  ON CONFLICT DO NOTHING;
INSERT INTO public.organization_members (org_id, user_id)
SELECT 'e1300000-0000-4000-8000-000000000098', ('e1390000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
  FROM generate_series(1,8) n ON CONFLICT DO NOTHING;
DELETE FROM private.machine_incident_notifications WHERE workspace_owner_id = 'e1300000-0000-4000-8000-000000000099';
\elif :{?call}
\if :{?actor}
\else
\set actor 'e1300000-0000-4000-8000-000000000099'
\endif
BEGIN;
SET LOCAL ROLE service_role;
SELECT public.claim_machine_incident_notification(
  :'actor', 'e1300000-0000-4000-8000-000000000099', :'incident_id', 'opened');
SELECT pg_sleep(0.2);
COMMIT;
\elif :{?verify}
SELECT set_config('test.incident_claims', :'expected', false);
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM private.machine_incident_notifications
    WHERE workspace_owner_id = 'e1300000-0000-4000-8000-000000000099') = current_setting('test.incident_claims')::integer,
    'concurrent workers must share deduplication and quota';
END $$;
\elif :{?cleanup}
DELETE FROM auth.users WHERE id = 'e1300000-0000-4000-8000-000000000099';
DELETE FROM auth.users WHERE id::text LIKE 'e1390000-0000-4000-8000-%';
\else
\warn 'use setup, call + incident_id, verify + expected, or cleanup'
\quit 1
\endif
