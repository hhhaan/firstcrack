-- A signed OAuth state proves who started a Cafe24 connection, not who approved it. Anyone could send their own
-- authorize link to another mall's administrator and receive that mall's tokens. The callback now parks the grant
-- here and shows a code only in the approving browser; the user who started must type it in the app.
-- skip-grant-check: holds access tokens, service_role only like sales_channel_secrets.
CREATE TABLE public.cafe24_oauth_pending (
  id              uuid PRIMARY KEY,
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  owner_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  shop_identifier text NOT NULL,
  display_name    text NOT NULL,
  credentials     jsonb NOT NULL,
  code            text NOT NULL,
  attempts        integer NOT NULL DEFAULT 0,
  expires_at      timestamptz NOT NULL
);

ALTER TABLE public.cafe24_oauth_pending ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cafe24_oauth_pending FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.cafe24_oauth_pending TO service_role;

-- Counts the attempt before comparing, so parallel guesses share the limit of 5. A right code consumes the row.
CREATE FUNCTION public.claim_cafe24_oauth_pending(p_id uuid, p_user_id uuid, p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_row public.cafe24_oauth_pending%ROWTYPE;
BEGIN
  UPDATE public.cafe24_oauth_pending
  SET attempts = attempts + 1
  WHERE id = p_id AND user_id = p_user_id AND expires_at > now() AND attempts < 5
  RETURNING * INTO v_row;

  IF NOT FOUND THEN RETURN jsonb_build_object('result', 'expired'); END IF;
  IF v_row.code <> p_code THEN RETURN jsonb_build_object('result', 'wrong_code'); END IF;

  DELETE FROM public.cafe24_oauth_pending WHERE id = p_id;
  RETURN jsonb_build_object(
    'result', 'ok',
    'owner_id', v_row.owner_id,
    'shop_identifier', v_row.shop_identifier,
    'display_name', v_row.display_name,
    'credentials', v_row.credentials
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_cafe24_oauth_pending(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_cafe24_oauth_pending(uuid, uuid, text) TO service_role;

-- Abandoned grants hold live tokens, so they do not stay.
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'cafe24-oauth-pending-cleanup',
      '17 * * * *',
      'DELETE FROM public.cafe24_oauth_pending WHERE expires_at < now()'
    );
  END IF;
END;
$cron$;
