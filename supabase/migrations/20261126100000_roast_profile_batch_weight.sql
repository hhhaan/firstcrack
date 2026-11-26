-- Profile batch weight + loss rate: the save form prefills green weight and estimated roasted output
-- for roasts started from a profile (QuestBean production totals). loss_pct is percent lost (18 = 18%).
ALTER TABLE public.roast_profiles
  ADD COLUMN batch_size_kg numeric CHECK (batch_size_kg > 0),
  ADD COLUMN loss_pct numeric CHECK (loss_pct >= 0 AND loss_pct < 100);

CREATE OR REPLACE FUNCTION public.save_roast_profile_sources(p_profile jsonb, p_sources jsonb, p_id uuid DEFAULT NULL)
RETURNS public.roast_profiles LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_profile public.roast_profiles;
  v_source jsonb;
  v_source_count integer;
  v_only_source public.roast_profile_sources;
BEGIN
  IF jsonb_typeof(p_sources) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'sources must be an array' USING ERRCODE = '22023'; END IF;
  IF p_id IS NULL THEN
    v_profile := jsonb_populate_record(NULL::public.roast_profiles,
      p_profile || jsonb_build_object('id', gen_random_uuid(), 'created_at', now(), 'updated_at', now()));
    INSERT INTO public.roast_profiles SELECT (v_profile).* RETURNING * INTO v_profile;
  ELSE
    SELECT * INTO v_profile FROM public.roast_profiles WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'profile not found'; END IF;
    v_profile := jsonb_populate_record(v_profile, p_profile - 'id' - 'user_id' - 'created_at' - 'updated_at');
    UPDATE public.roast_profiles SET
      name = v_profile.name, description = v_profile.description, target_level = v_profile.target_level,
      heater_events = v_profile.heater_events,
      batch_size_kg = v_profile.batch_size_kg, loss_pct = v_profile.loss_pct,
      default_bean_id = v_profile.default_bean_id, default_blend_id = v_profile.default_blend_id
      WHERE id = p_id RETURNING * INTO v_profile;
  END IF;
  DELETE FROM public.roast_profile_sources WHERE profile_id = v_profile.id;
  FOR v_source IN SELECT value FROM jsonb_array_elements(p_sources) LOOP
    INSERT INTO public.roast_profile_sources(profile_id, bean_id, blend_id)
      VALUES(v_profile.id, NULLIF(v_source->>'bean_id', '')::uuid, NULLIF(v_source->>'blend_id', '')::uuid)
      ON CONFLICT DO NOTHING;
  END LOOP;
  SELECT count(*) INTO v_source_count FROM public.roast_profile_sources WHERE profile_id = v_profile.id;
  SELECT * INTO v_only_source FROM public.roast_profile_sources WHERE profile_id = v_profile.id LIMIT 1;
  -- Only a single registered source can be expressed by legacy defaults.
  UPDATE public.roast_profiles SET
    default_bean_id = CASE WHEN v_source_count = 1 THEN v_only_source.bean_id END,
    default_blend_id = CASE WHEN v_source_count = 1 THEN v_only_source.blend_id END
    WHERE id = v_profile.id RETURNING * INTO v_profile;
  RETURN v_profile;
END;
$$;
REVOKE ALL ON FUNCTION public.save_roast_profile_sources(jsonb, jsonb, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_roast_profile_sources(jsonb, jsonb, uuid) TO authenticated;
