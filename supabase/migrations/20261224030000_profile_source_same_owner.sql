-- roast_profiles.source_session_id is ON DELETE RESTRICT and was checked for existence only. A profile in one
-- workspace could therefore block deletion of another owner's roast and account.
CREATE TRIGGER roast_profiles_same_owner_references
  BEFORE INSERT OR UPDATE OF user_id, source_session_id ON public.roast_profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_owner_references(
    'source_session_id', 'roast_sessions');
