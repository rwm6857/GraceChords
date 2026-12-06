-- Schema rollback. Published charts and catalog group links are retained.
-- This does not recover legacy language spellings or personal draft link intent.
BEGIN;
DROP FUNCTION IF EXISTS public.gc_review_song_translation(uuid, uuid);
DROP FUNCTION IF EXISTS public.gc_save_song_translation(uuid, uuid, jsonb);
ALTER TABLE public.personal_songs DROP COLUMN IF EXISTS translation_source_song_id;
ALTER TABLE public.songs DROP COLUMN IF EXISTS legacy_setcode_order;
DROP INDEX IF EXISTS public.songs_one_chart_per_group_language;
DROP TRIGGER IF EXISTS normalize_song_language ON public.personal_songs;
DROP TRIGGER IF EXISTS normalize_song_language ON public.songs;
DROP FUNCTION IF EXISTS public.gc_normalize_song_language();
DROP FUNCTION IF EXISTS public.gc_song_language(text);
COMMIT;
