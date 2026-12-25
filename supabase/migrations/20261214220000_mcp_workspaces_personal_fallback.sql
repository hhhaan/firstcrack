-- MCP list_my_workspaces returned [] for a connection approved for a personal workspace.
-- An organizations row only exists after the owner's first invite, but consent offers the
-- personal workspace to every user (_shared/mcp-oauth/identity.ts). For the owner's own
-- grant with no organization, return that workspace: id NULL, name as on the consent screen.
-- Body-only edit of private.mcp_read; owner, SECURITY DEFINER, search_path and grants stay.
DO $migration$
DECLARE
  v_def text := pg_get_functiondef('private.mcp_read(text,text,text,text,jsonb)'::regprocedure);
  v_old text := $old$(SELECT o.id, o.owner_id, o.name FROM public.organizations o WHERE o.owner_id = v_owner_id ORDER BY o.id LIMIT lim + 1 OFFSET off) q;$old$;
  v_new text := $new$(
            SELECT o.id, o.owner_id, o.name FROM public.organizations o WHERE o.owner_id = v_owner_id
            UNION ALL
            SELECT NULL::uuid, p.id, coalesce(nullif(btrim(p.business_name), ''), nullif(btrim(p.display_name), ''), 'Personal workspace')
            FROM public.profiles p
            WHERE p.id = v_owner_id AND v_owner_id = subject_id
                AND NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.owner_id = v_owner_id)
            ORDER BY 1 LIMIT lim + 1 OFFSET off
        ) q;$new$;
BEGIN
  IF (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION 'mcp_read list_my_workspaces anchor not found exactly once';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$migration$;
