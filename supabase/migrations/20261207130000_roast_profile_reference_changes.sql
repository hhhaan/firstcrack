-- When a profile's reference batch changes, keep what it was, so a mistaken click can be undone.
-- Written by a trigger: every path that changes source_session_id is recorded.
CREATE TABLE public.roast_profile_reference_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  profile_id uuid NOT NULL REFERENCES public.roast_profiles(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- No foreign key to roast_sessions: the record outlives a deleted batch.
  from_session_id uuid,
  to_session_id uuid,
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX roast_profile_reference_changes_profile
  ON public.roast_profile_reference_changes (profile_id, changed_at DESC);
ALTER TABLE public.roast_profile_reference_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.roast_profile_reference_changes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.roast_profile_reference_changes TO authenticated;
GRANT ALL ON public.roast_profile_reference_changes TO service_role;
CREATE POLICY roast_profile_reference_changes_select ON public.roast_profile_reference_changes
  FOR SELECT TO authenticated USING (public.has_workspace_access(user_id));

CREATE FUNCTION private.record_profile_reference_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.roast_profile_reference_changes
    (profile_id, user_id, from_session_id, to_session_id, changed_by)
    VALUES (NEW.id, NEW.user_id, OLD.source_session_id, NEW.source_session_id, public.request_user_id());
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.record_profile_reference_change() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER record_profile_reference_change AFTER UPDATE OF source_session_id ON public.roast_profiles
  FOR EACH ROW WHEN (OLD.source_session_id IS DISTINCT FROM NEW.source_session_id)
  EXECUTE FUNCTION private.record_profile_reference_change();

