-- notify-signup rejects requests without x-webhook-secret (401 since the check landed).
-- Send the shared Vault secret (same one notify_roast_slack uses), like notify_roast_slack does.
CREATE OR REPLACE FUNCTION public.notify_signup_slack()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_secret text;
BEGIN
  BEGIN
    SELECT decrypted_secret INTO v_secret
    FROM vault.decrypted_secrets WHERE name = 'notify_roast_secret';
    IF NULLIF(v_secret, '') IS NULL THEN
      RAISE WARNING 'notify_signup_slack skipped: Vault secret missing';
      RETURN NEW;
    END IF;

    -- Only the fields notify-signup needs — never full auth.users (encrypted_password, tokens, …).
    PERFORM net.http_post(
      url := 'https://vjdgdolfxvnxushxrmff.supabase.co/functions/v1/notify-signup',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-webhook-secret', v_secret
      ),
      body := jsonb_build_object(
        'type', 'INSERT',
        'table', TG_TABLE_NAME,
        'schema', TG_TABLE_SCHEMA,
        'record', jsonb_build_object(
          'id', NEW.id,
          'email', NEW.email,
          'created_at', NEW.created_at,
          'raw_user_meta_data', NEW.raw_user_meta_data
        )
      )
    );
  EXCEPTION WHEN OTHERS THEN
    -- Never block signups if Slack enqueue fails.
    RAISE WARNING 'notify_signup_slack failed: %', SQLERRM;
  END;

  RETURN NEW;
END;
$$;
