-- =============================================================================
-- Revert 20261105000000_security_hardening.sql
--
-- Data-lossless: restores the previous policies, function body and grants
-- exactly as they were live on 2026-11-05 (copied from pg_policies). Reopens
-- every gap the up migration closed, except the dead webhooks (see bottom).
-- =============================================================================

BEGIN;

DROP POLICY IF EXISTS "teams_insert" ON public.teams;
CREATE POLICY "teams_insert" ON public.teams
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "team_members_insert" ON public.team_members;
CREATE POLICY "team_members_insert" ON public.team_members
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "setlists_insert" ON public.setlists;
CREATE POLICY "setlists_insert" ON public.setlists
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

DROP TRIGGER IF EXISTS guard_setlists_update ON public.setlists;
DROP FUNCTION IF EXISTS public.guard_setlists_update();

DROP POLICY IF EXISTS "setlist_comments_insert" ON public.setlist_comments;
CREATE POLICY "setlist_comments_insert" ON public.setlist_comments
  FOR INSERT WITH CHECK (
    auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.setlists sl
      WHERE sl.id = setlist_comments.setlist_id
        AND (sl.owner_id = auth.uid() OR (sl.team_id IS NOT NULL AND public.is_team_member(sl.team_id)))
    )
  );

DROP TRIGGER IF EXISTS rate_limit_insert ON public.setlist_comments;
DROP TRIGGER IF EXISTS rate_limit_insert ON public.song_suggestions;
DROP TRIGGER IF EXISTS rate_limit_insert ON public.reports;
DROP TRIGGER IF EXISTS rate_limit_insert ON public.personal_songs;
DROP TRIGGER IF EXISTS rate_limit_insert ON public.sessions;
DROP FUNCTION IF EXISTS public.enforce_insert_rate_limit();
DROP INDEX IF EXISTS public.setlist_comments_user_created_idx;
DROP INDEX IF EXISTS public.song_suggestions_user_created_idx;
DROP INDEX IF EXISTS public.reports_reporter_created_idx;
DROP INDEX IF EXISTS public.personal_songs_owner_created_idx;
DROP INDEX IF EXISTS public.sessions_controller_created_idx;

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_display_name_length;
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_preferences_size;
ALTER TABLE public.setlists DROP CONSTRAINT IF EXISTS setlists_text_length;
ALTER TABLE public.setlist_songs DROP CONSTRAINT IF EXISTS setlist_songs_text_length;
ALTER TABLE public.setlist_comments DROP CONSTRAINT IF EXISTS setlist_comments_body_length;
ALTER TABLE public.teams DROP CONSTRAINT IF EXISTS teams_name_length;
ALTER TABLE public.personal_songs DROP CONSTRAINT IF EXISTS personal_songs_text_length;
ALTER TABLE public.song_suggestions DROP CONSTRAINT IF EXISTS song_suggestions_payload_size;
ALTER TABLE public.reports DROP CONSTRAINT IF EXISTS reports_reason_length;
ALTER TABLE public.sessions DROP CONSTRAINT IF EXISTS sessions_items_size;
ALTER TABLE public.songs DROP CONSTRAINT IF EXISTS songs_gracetracks_url_https;

CREATE OR REPLACE FUNCTION public.bot_search_songs(q text, limit_count integer DEFAULT 8)
 RETURNS TABLE(id uuid, slug text, title text, default_key text, artist text, score real)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with q_norm as (
    select regexp_replace(lower(trim(coalesce(q, ''))), '\s+', ' ', 'g') as q
  )
  select s.id,
         s.slug,
         s.title,
         s.default_key,
         s.artist,
         word_similarity(qn.q, s.search_text)::real as score
    from public.songs s
         cross join q_norm qn
   where s.is_deleted = false
     and qn.q <> ''
     and word_similarity(qn.q, s.search_text) >= 0.2
   order by score desc, s.title asc
   limit greatest(1, coalesce(limit_count, 8));
$function$;

-- The on_song_insert / on_post_publish webhooks are deliberately NOT restored:
-- their target Edge Function no longer exists and they embedded a credential.

GRANT TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public TO anon, authenticated;

COMMIT;
