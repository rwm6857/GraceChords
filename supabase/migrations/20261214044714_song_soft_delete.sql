BEGIN;

-- The catalog SELECT policy hides deleted rows, including the new row of
-- an ordinary client UPDATE. Keep that policy and the admin-only editor action.
CREATE SCHEMA IF NOT EXISTS song_editor_private;
REVOKE ALL ON SCHEMA song_editor_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA song_editor_private TO authenticated;

CREATE OR REPLACE FUNCTION song_editor_private.soft_delete_song(p_song_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_slug text;
  v_title text;
BEGIN
  IF v_actor IS NULL OR public.has_min_role('admin') IS NOT TRUE THEN
    RAISE EXCEPTION 'Only admins can delete catalog songs.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.songs
  SET is_deleted = true, updated_at = now(), updated_by = v_actor
  WHERE id = p_song_id AND is_deleted = false
  RETURNING slug, title INTO v_slug, v_title;

  IF FOUND THEN
    INSERT INTO public.editor_audit_log (actor_id, action, song_id, song_slug, song_title)
    VALUES (v_actor, 'deleted', p_song_id, v_slug, v_title);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION song_editor_private.soft_delete_song(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION song_editor_private.soft_delete_song(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.gc_soft_delete_song(p_song_id uuid)
RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
  SELECT song_editor_private.soft_delete_song(p_song_id);
$$;

REVOKE ALL ON FUNCTION public.gc_soft_delete_song(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gc_soft_delete_song(uuid) TO authenticated;

COMMIT;
