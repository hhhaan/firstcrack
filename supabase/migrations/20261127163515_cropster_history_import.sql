-- Historical imports retain provenance and use the normal plan/Charge/batch gates.
-- skip-grant-check: provenance is private and written only by the ownership-checked import RPC.
ALTER TABLE public.roast_sessions
  ADD COLUMN import_source text,
  ADD COLUMN import_external_id text,
  ADD CONSTRAINT roast_sessions_import_identity CHECK (
    (import_source IS NULL AND import_external_id IS NULL)
    OR (import_source IS NOT NULL AND import_source = 'cropster' AND import_external_id IS NOT NULL AND import_external_id ~ '^PR-?[0-9]{1,20}$')
  );
CREATE UNIQUE INDEX roast_sessions_import_identity_idx
  ON public.roast_sessions(user_id, import_source, import_external_id)
  WHERE import_source IS NOT NULL;

CREATE TABLE private.roast_import_sources (
  session_id uuid PRIMARY KEY REFERENCES public.roast_sessions(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  summary_file text NOT NULL,
  curve_file text,
  source_roasted_at timestamptz NOT NULL,
  initial_curve_fields jsonb NOT NULL,
  source_summary jsonb NOT NULL,
  curve_summary jsonb,
  tsv_sha256 text,
  bbp_sha256 text,
  UNIQUE(user_id, external_id)
);
ALTER TABLE private.roast_import_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.roast_import_sources FROM PUBLIC, anon, authenticated;
GRANT ALL ON private.roast_import_sources TO service_role;

CREATE FUNCTION private.guard_roast_import_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.import_source IS DISTINCT FROM OLD.import_source
    OR NEW.import_external_id IS DISTINCT FROM OLD.import_external_id) THEN
    RAISE EXCEPTION 'import identity is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.import_source IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM private.roast_import_sources s WHERE s.session_id = NEW.id
      AND s.user_id = NEW.user_id AND s.external_id = NEW.import_external_id
  ) THEN RAISE EXCEPTION 'import requires provenance' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_roast_import_identity() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER a00_guard_roast_import_identity BEFORE INSERT OR UPDATE ON public.roast_sessions
  FOR EACH ROW EXECUTE FUNCTION private.guard_roast_import_identity();

CREATE FUNCTION public.import_cropster_roast(
  p_owner_id uuid, p_external_id text, p_session jsonb, p_file_name text,
  p_tsv_path text DEFAULT NULL, p_bbp_tsv_path text DEFAULT NULL,
  p_tsv_sha256 text DEFAULT NULL, p_bbp_sha256 text DEFAULT NULL, p_source_summary jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row public.roast_sessions;
  v_id uuid;
  v_imported boolean := false;
  v_enriched boolean := false;
  v_error text;
  v_source private.roast_import_sources;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_workspace_access(p_owner_id) THEN
    RAISE EXCEPTION 'workspace access denied' USING ERRCODE = '42501';
  END IF;
  v_error := public.profile_write_error(p_owner_id);
  IF p_external_id IS NULL OR p_external_id !~ '^PR-?[0-9]{1,20}$'
    OR p_file_name IS NULL OR length(p_file_name) NOT BETWEEN 1 AND 255
    OR (p_tsv_sha256 IS NOT NULL AND p_tsv_sha256 !~ '^[0-9a-f]{64}$')
    OR (p_bbp_sha256 IS NOT NULL AND p_bbp_sha256 !~ '^[0-9a-f]{64}$')
    OR jsonb_typeof(p_source_summary) IS DISTINCT FROM 'object' OR octet_length(p_source_summary::text) > 32768
    OR jsonb_typeof(p_session) IS DISTINCT FROM 'object' OR octet_length(p_session::text) > 65536 THEN
    RAISE EXCEPTION 'invalid Cropster import metadata' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(p_session->>'roasted_at', '') IS NULL OR NULLIF(p_session->>'weight_grams', '') IS NULL
    OR NOT isfinite((p_session->>'roasted_at')::timestamptz)
    OR (p_session->>'weight_grams')::numeric < 0
    OR COALESCE(round((p_session->>'output_weight_grams')::numeric)::integer, 0) < 0
    OR COALESCE(round((p_session->>'duration_seconds')::numeric)::integer, 0) < 0
    OR COALESCE(round((p_session->>'bbp_seconds')::numeric)::integer, 0) < 0
    OR jsonb_typeof(COALESCE(p_session->'events', '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'invalid Cropster historical date, weight, duration or events' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'cropster:' || p_owner_id::text || ':' || p_external_id, 0));
  SELECT * INTO v_row FROM public.roast_sessions
    WHERE user_id = p_owner_id AND import_source = 'cropster' AND import_external_id = p_external_id FOR UPDATE;
  IF NOT FOUND THEN
    IF v_error IS NOT NULL THEN RAISE EXCEPTION '%', v_error USING ERRCODE = '23514'; END IF;
    v_id := gen_random_uuid();
    IF p_tsv_path IS NOT NULL OR p_bbp_tsv_path IS NOT NULL THEN
      RAISE EXCEPTION 'create import summary before uploading curves' USING ERRCODE = '22023';
    END IF;
    INSERT INTO private.roast_import_sources(session_id,user_id,external_id,summary_file,source_roasted_at,initial_curve_fields,tsv_sha256,bbp_sha256,source_summary)
      VALUES(v_id,p_owner_id,p_external_id,p_file_name,(p_session->>'roasted_at')::timestamptz,
        jsonb_build_object('events',COALESCE(p_session->'events','[]'::jsonb),'duration_seconds',p_session->'duration_seconds',
          'charge_temp_celsius',p_session->'charge_temp_celsius','drop_temp_celsius',p_session->'drop_temp_celsius',
          'bbp_seconds',p_session->'bbp_seconds'),p_tsv_sha256,p_bbp_sha256,p_source_summary);
    INSERT INTO public.roast_sessions(
      id,user_id,status,import_source,import_external_id,created_by,created_at,roasted_at,
      weight_grams,output_weight_grams,batch_name,bean_label,notes,duration_seconds,
      charge_temp_celsius,drop_temp_celsius,ambient_temp_celsius,ambient_humidity_pct,machine_name,bbp_seconds,events
    ) VALUES (
      v_id,p_owner_id,'completed','cropster',p_external_id,auth.uid(),(p_session->>'roasted_at')::timestamptz,
      (p_session->>'roasted_at')::timestamptz,round((p_session->>'weight_grams')::numeric)::integer,
      round((p_session->>'output_weight_grams')::numeric)::integer,NULLIF(p_session->>'batch_name',''),
      NULLIF(p_session->>'bean_label',''),NULLIF(p_session->>'notes',''),
      round((p_session->>'duration_seconds')::numeric)::integer,round((p_session->>'charge_temp_celsius')::numeric)::integer,
      round((p_session->>'drop_temp_celsius')::numeric)::integer,(p_session->>'ambient_temp_celsius')::numeric,
      (p_session->>'ambient_humidity_pct')::numeric,NULLIF(p_session->>'machine_name',''),
      round((p_session->>'bbp_seconds')::numeric)::integer,COALESCE(p_session->'events','[]'::jsonb)
    ) RETURNING * INTO v_row;
    v_imported := true;
  END IF;
  SELECT * INTO STRICT v_source FROM private.roast_import_sources WHERE session_id = v_row.id FOR UPDATE;
  IF v_source.source_roasted_at IS DISTINCT FROM (p_session->>'roasted_at')::timestamptz
    OR (v_source.tsv_sha256 IS NOT NULL AND p_tsv_sha256 IS NOT NULL AND v_source.tsv_sha256 <> p_tsv_sha256)
    OR (v_source.bbp_sha256 IS NOT NULL AND p_bbp_sha256 IS NOT NULL AND v_source.bbp_sha256 <> p_bbp_sha256) THEN
    RAISE EXCEPTION 'Cropster source conflicts with previously imported roast' USING ERRCODE = '23514';
  END IF;
  UPDATE private.roast_import_sources SET tsv_sha256 = COALESCE(tsv_sha256,p_tsv_sha256),
    bbp_sha256 = COALESCE(bbp_sha256,p_bbp_sha256) WHERE session_id = v_row.id;
  IF (p_tsv_path IS NOT NULL AND p_tsv_sha256 IS NULL) OR (p_bbp_tsv_path IS NOT NULL AND p_bbp_sha256 IS NULL) THEN
    RAISE EXCEPTION 'import curve hash required' USING ERRCODE = '22023';
  END IF;
  IF (p_tsv_path IS NOT NULL AND p_tsv_path <> 'profiles/' || p_owner_id::text || '/' || v_row.id::text || '.tsv')
    OR (p_bbp_tsv_path IS NOT NULL AND p_bbp_tsv_path <> 'profiles/' || p_owner_id::text || '/' || v_row.id::text || '.bbp.tsv') THEN
    RAISE EXCEPTION 'invalid import curve key' USING ERRCODE = '22023';
  END IF;
  IF (v_row.tsv_path IS NULL AND p_tsv_path IS NOT NULL)
    OR (v_row.bbp_tsv_path IS NULL AND p_bbp_tsv_path IS NOT NULL) THEN
    -- Existing history edits survive re-import. Only newly available curve/event fields are enriched.
    IF v_error IS NOT NULL THEN
      -- Existing paid save may finish curve sync after its final allowed Charge/expiry.
      UPDATE public.roast_sessions SET tsv_path = COALESCE(tsv_path,p_tsv_path),
        bbp_tsv_path = COALESCE(bbp_tsv_path,p_bbp_tsv_path)
        WHERE id = v_row.id RETURNING * INTO v_row;
    ELSE
    UPDATE public.roast_sessions SET
      events = CASE WHEN tsv_path IS NULL AND p_tsv_path IS NOT NULL AND events IS NOT DISTINCT FROM v_source.initial_curve_fields->'events' THEN COALESCE(p_session->'events','[]'::jsonb) ELSE events END,
      duration_seconds = CASE WHEN tsv_path IS NULL AND p_tsv_path IS NOT NULL AND duration_seconds IS NOT DISTINCT FROM round((v_source.initial_curve_fields->>'duration_seconds')::numeric)::integer THEN round((p_session->>'duration_seconds')::numeric)::integer ELSE duration_seconds END,
      charge_temp_celsius = CASE WHEN tsv_path IS NULL AND p_tsv_path IS NOT NULL AND charge_temp_celsius IS NOT DISTINCT FROM round((v_source.initial_curve_fields->>'charge_temp_celsius')::numeric)::integer THEN round((p_session->>'charge_temp_celsius')::numeric)::integer ELSE charge_temp_celsius END,
      drop_temp_celsius = CASE WHEN tsv_path IS NULL AND p_tsv_path IS NOT NULL AND drop_temp_celsius IS NOT DISTINCT FROM round((v_source.initial_curve_fields->>'drop_temp_celsius')::numeric)::integer THEN round((p_session->>'drop_temp_celsius')::numeric)::integer ELSE drop_temp_celsius END,
      bbp_seconds = CASE WHEN bbp_tsv_path IS NULL AND p_bbp_tsv_path IS NOT NULL AND bbp_seconds IS NOT DISTINCT FROM round((v_source.initial_curve_fields->>'bbp_seconds')::numeric)::integer THEN round((p_session->>'bbp_seconds')::numeric)::integer ELSE bbp_seconds END,
      tsv_path = COALESCE(tsv_path,p_tsv_path),bbp_tsv_path = COALESCE(bbp_tsv_path,p_bbp_tsv_path)
      WHERE id = v_row.id RETURNING * INTO v_row;
    END IF;
    UPDATE private.roast_import_sources SET curve_file = p_file_name, curve_summary = p_source_summary WHERE session_id = v_row.id;
    v_enriched := true;
  END IF;
  RETURN jsonb_build_object('session_id',v_row.id,'imported',v_imported,'enriched',v_enriched,
    'tsv_path',v_row.tsv_path,'bbp_tsv_path',v_row.bbp_tsv_path);
END;
$$;
REVOKE ALL ON FUNCTION public.import_cropster_roast(uuid,text,jsonb,text,text,text,text,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_cropster_roast(uuid,text,jsonb,text,text,text,text,text,jsonb) TO authenticated;
