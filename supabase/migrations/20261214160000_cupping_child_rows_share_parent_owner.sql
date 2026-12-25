-- Cupping child rows must share their parent's owner.
--
-- RLS on cupping_samples / cuppings / cupping_invites only checks the row's own user_id, and foreign
-- keys skip RLS. Anyone who learned another owner's event or sample id (every invite/results link
-- holder does) could insert rows with user_id = self that point at it: a planted sample or score
-- shows on the victim's public results page, and a planted invite keeps opening the victim's event.
-- The victim can neither see nor delete those rows.
--
-- A BEFORE INSERT OR UPDATE trigger (like guard_inventory_ledger) requires every referenced parent
-- to have the same user_id. It also covers service-role writers, and on UPDATE it checks only when
-- user_id or that reference changes, so unrelated updates of existing rows keep working.
-- SECURITY INVOKER: an authenticated caller cannot see another owner's parent, so it fails closed;
-- a workspace member writing user_id = owner sees the owner's parents and passes.
-- roast_session_id is guarded too: the public cupping functions read its bean with the service role.

CREATE FUNCTION private.guard_cupping_parent_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  new_row jsonb := to_jsonb(NEW);
  old_row jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END;
  owner_changed boolean := old_row IS NULL OR new_row->>'user_id' IS DISTINCT FROM old_row->>'user_id';
  ref record;
  owned boolean;
BEGIN
  FOR ref IN
    SELECT * FROM (VALUES
      ('event_id', 'cupping_events'),
      ('sample_id', 'cupping_samples'),
      ('invite_id', 'cupping_invites'),
      ('roast_session_id', 'roast_sessions')
    ) AS r(col, parent)
    WHERE new_row ? r.col
  LOOP
    CONTINUE WHEN new_row->>ref.col IS NULL;
    CONTINUE WHEN NOT owner_changed AND new_row->>ref.col IS NOT DISTINCT FROM old_row->>ref.col;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE id = $1 AND user_id = $2)', ref.parent)
      INTO owned USING (new_row->>ref.col)::uuid, NEW.user_id;
    IF NOT owned THEN
      RAISE EXCEPTION 'cupping_parent_owner_mismatch'
        USING ERRCODE = '23514', DETAIL = format('%s.%s', TG_TABLE_NAME, ref.col);
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION private.guard_cupping_parent_owner() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER guard_cupping_parent_owner BEFORE INSERT OR UPDATE ON public.cupping_samples
  FOR EACH ROW EXECUTE FUNCTION private.guard_cupping_parent_owner();
CREATE TRIGGER guard_cupping_parent_owner BEFORE INSERT OR UPDATE ON public.cuppings
  FOR EACH ROW EXECUTE FUNCTION private.guard_cupping_parent_owner();
CREATE TRIGGER guard_cupping_parent_owner BEFORE INSERT OR UPDATE ON public.cupping_invites
  FOR EACH ROW EXECUTE FUNCTION private.guard_cupping_parent_owner();
