-- Schema-only rollback. Retains soft-deleted songs and their audit records.
BEGIN;
DROP FUNCTION IF EXISTS public.gc_soft_delete_song(uuid);
DROP FUNCTION IF EXISTS song_editor_private.soft_delete_song(uuid);
DROP SCHEMA IF EXISTS song_editor_private;
COMMIT;
