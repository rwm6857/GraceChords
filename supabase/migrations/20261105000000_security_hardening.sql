-- =============================================================================
-- GraceChords: security hardening (2026-11-05)
-- Production already has these changes (catalog verified 2026-12-06).
-- This file records the migration for other environments and future reference.
--
-- Findings from a live-database audit (pg_policies / grants / triggers read
-- against the linked project). Every change below closes a gap that was
-- reachable with an ordinary signed-in account:
--
--   1. teams_insert accepted any created_by, so a team could be attributed to
--      someone else.
--   2. team_members_insert was `auth.uid() IS NOT NULL`: any user could insert
--      themself into ANY team (as 'leader', even) and so read that team's
--      setlists and comments via is_team_member(). Now only a team leader adds
--      members, plus the one bootstrap case: a team's creator seating
--      themself as its first leader.
--   3. setlists_insert was `auth.uid() IS NOT NULL`: a user could create
--      setlists owned by someone else, or attach one to a team they are not in.
--   4. setlists_update had no WITH CHECK, so an 'edit'-mode team member could
--      take ownership (owner_id := self) and then delete the setlist, or move it
--      out of / between teams. A trigger now makes owner_id immutable and
--      reserves team_id / edit_mode changes for the owner.
--   5. setlist_comments_insert never checked user_id, so a comment could be
--      posted under another member's name.
--   6. Per-user insert rate limits on the free-text tables that feed other
--      people (editor review queue, admin reports, team comments) or cost
--      storage (personal songs, live sessions).
--   7. Length caps on user-written text/JSON (every cap is well above the
--      largest value currently stored, measured 2026-11-05), and an https-only
--      check on songs.gracetracks_url, which the song page renders as a link.
--   8. Drafts: bot_search_songs ignored songs.status, so it returned draft
--      songs whenever it ran under the service role (the /api/bot endpoints).
--   9. Dead webhooks: on_song_insert / on_post_publish POST to an Edge Function
--      (notify_telegram) that is no longer deployed, carrying a hardcoded
--      bearer token. Telegram announcements moved to the GitHub Action.
--  10. anon/authenticated held TRUNCATE (which RLS does not govern), TRIGGER and
--      REFERENCES on every public table. PostgREST cannot issue them, so this is
--      defence in depth only.
--
-- Teams are not yet surfaced in either app, so 1–4 change no live UI flow.
-- Idempotent and re-runnable. Revert: 20261105000000_security_hardening.down.sql
-- =============================================================================

BEGIN;

-- 1. teams ---------------------------------------------------------------------
DROP POLICY IF EXISTS "teams_insert" ON public.teams;
CREATE POLICY "teams_insert" ON public.teams
  FOR INSERT WITH CHECK (created_by = auth.uid());

-- 2. team_members --------------------------------------------------------------
DROP POLICY IF EXISTS "team_members_insert" ON public.team_members;
CREATE POLICY "team_members_insert" ON public.team_members
  FOR INSERT WITH CHECK (
    public.is_team_leader(team_id)
    OR (
      user_id = auth.uid()
      AND role = 'leader'
      AND EXISTS (
        SELECT 1 FROM public.teams t
        WHERE t.id = team_members.team_id AND t.created_by = auth.uid()
      )
    )
  );

-- 3. setlists insert -----------------------------------------------------------
DROP POLICY IF EXISTS "setlists_insert" ON public.setlists;
CREATE POLICY "setlists_insert" ON public.setlists
  FOR INSERT WITH CHECK (
    owner_id = auth.uid()
    AND (team_id IS NULL OR public.is_team_member(team_id))
  );

-- 4. setlists update guard -----------------------------------------------------
-- A policy WITH CHECK cannot see OLD, so ownership/team moves are guarded here.
-- auth.uid() is NULL for the service role and the SQL editor; those pass.
CREATE OR REPLACE FUNCTION public.guard_setlists_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'setlist owner cannot be changed';
  END IF;
  IF (NEW.team_id IS DISTINCT FROM OLD.team_id OR NEW.edit_mode IS DISTINCT FROM OLD.edit_mode)
     AND OLD.owner_id <> auth.uid() THEN
    RAISE EXCEPTION 'only the setlist owner can change its team or edit mode';
  END IF;
  IF NEW.team_id IS DISTINCT FROM OLD.team_id
     AND NEW.team_id IS NOT NULL
     AND NOT public.is_team_member(NEW.team_id) THEN
    RAISE EXCEPTION 'cannot move a setlist into a team you are not a member of';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.guard_setlists_update() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_setlists_update ON public.setlists;
CREATE TRIGGER guard_setlists_update
  BEFORE UPDATE ON public.setlists
  FOR EACH ROW EXECUTE FUNCTION public.guard_setlists_update();

-- 5. setlist_comments ----------------------------------------------------------
DROP POLICY IF EXISTS "setlist_comments_insert" ON public.setlist_comments;
CREATE POLICY "setlist_comments_insert" ON public.setlist_comments
  FOR INSERT WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.setlists sl
      WHERE sl.id = setlist_comments.setlist_id
        AND (sl.owner_id = auth.uid() OR (sl.team_id IS NOT NULL AND public.is_team_member(sl.team_id)))
    )
  );

-- 6. Insert rate limits --------------------------------------------------------
-- TG_ARGV: [0] owner column, [1] max rows, [2] window (interval literal).
-- Counts the caller's own rows created inside the window. Service-role and
-- SQL-editor writes (auth.uid() IS NULL) are not throttled, and neither are
-- admins/owners, so bulk moderation or imports are never blocked.
CREATE OR REPLACE FUNCTION public.enforce_insert_rate_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count int;
BEGIN
  IF auth.uid() IS NULL OR public.has_min_role('admin') THEN
    RETURN NEW;
  END IF;
  EXECUTE format(
    'SELECT count(*) FROM %I.%I WHERE %I = $1 AND created_at > now() - $2::interval',
    TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_ARGV[0]
  ) INTO v_count USING auth.uid(), TG_ARGV[2];
  IF v_count >= TG_ARGV[1]::int THEN
    RAISE EXCEPTION 'RATE_LIMITED: too many new % rows, try again later', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.enforce_insert_rate_limit() FROM PUBLIC, anon, authenticated;

CREATE INDEX IF NOT EXISTS setlist_comments_user_created_idx ON public.setlist_comments (user_id, created_at);
CREATE INDEX IF NOT EXISTS song_suggestions_user_created_idx ON public.song_suggestions (suggested_by, created_at);
CREATE INDEX IF NOT EXISTS reports_reporter_created_idx ON public.reports (reporter_id, created_at);
CREATE INDEX IF NOT EXISTS personal_songs_owner_created_idx ON public.personal_songs (owner_id, created_at);
CREATE INDEX IF NOT EXISTS sessions_controller_created_idx ON public.sessions (controller_id, created_at);

DROP TRIGGER IF EXISTS rate_limit_insert ON public.setlist_comments;
CREATE TRIGGER rate_limit_insert BEFORE INSERT ON public.setlist_comments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_insert_rate_limit('user_id', '30', '10 minutes');

DROP TRIGGER IF EXISTS rate_limit_insert ON public.song_suggestions;
CREATE TRIGGER rate_limit_insert BEFORE INSERT ON public.song_suggestions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_insert_rate_limit('suggested_by', '20', '1 hour');

DROP TRIGGER IF EXISTS rate_limit_insert ON public.reports;
CREATE TRIGGER rate_limit_insert BEFORE INSERT ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.enforce_insert_rate_limit('reporter_id', '20', '1 hour');

DROP TRIGGER IF EXISTS rate_limit_insert ON public.personal_songs;
CREATE TRIGGER rate_limit_insert BEFORE INSERT ON public.personal_songs
  FOR EACH ROW EXECUTE FUNCTION public.enforce_insert_rate_limit('owner_id', '60', '1 hour');

DROP TRIGGER IF EXISTS rate_limit_insert ON public.sessions;
CREATE TRIGGER rate_limit_insert BEFORE INSERT ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_insert_rate_limit('controller_id', '30', '1 hour');

-- 7. Length caps ---------------------------------------------------------------
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_display_name_length;
ALTER TABLE public.users ADD CONSTRAINT users_display_name_length
  CHECK (display_name IS NULL OR char_length(display_name) <= 100);
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_preferences_size;
ALTER TABLE public.users ADD CONSTRAINT users_preferences_size
  CHECK (preferences IS NULL OR octet_length(preferences::text) <= 16384);

ALTER TABLE public.setlists DROP CONSTRAINT IF EXISTS setlists_text_length;
ALTER TABLE public.setlists ADD CONSTRAINT setlists_text_length
  CHECK (char_length(name) <= 200 AND (notes IS NULL OR char_length(notes) <= 5000));

ALTER TABLE public.setlist_songs DROP CONSTRAINT IF EXISTS setlist_songs_text_length;
ALTER TABLE public.setlist_songs ADD CONSTRAINT setlist_songs_text_length
  CHECK ((notes IS NULL OR char_length(notes) <= 2000)
     AND (key_override IS NULL OR char_length(key_override) <= 16)
     AND (verse_ref IS NULL OR char_length(verse_ref) <= 200));

ALTER TABLE public.setlist_comments DROP CONSTRAINT IF EXISTS setlist_comments_body_length;
ALTER TABLE public.setlist_comments ADD CONSTRAINT setlist_comments_body_length
  CHECK (char_length(body) BETWEEN 1 AND 2000);

ALTER TABLE public.teams DROP CONSTRAINT IF EXISTS teams_name_length;
ALTER TABLE public.teams ADD CONSTRAINT teams_name_length
  CHECK (char_length(name) <= 100);

ALTER TABLE public.personal_songs DROP CONSTRAINT IF EXISTS personal_songs_text_length;
ALTER TABLE public.personal_songs ADD CONSTRAINT personal_songs_text_length
  CHECK (char_length(title) <= 300
     AND (artist IS NULL OR char_length(artist) <= 300)
     AND (chordpro_content IS NULL OR char_length(chordpro_content) <= 100000));

ALTER TABLE public.song_suggestions DROP CONSTRAINT IF EXISTS song_suggestions_payload_size;
ALTER TABLE public.song_suggestions ADD CONSTRAINT song_suggestions_payload_size
  CHECK (payload IS NULL OR octet_length(payload::text) <= 262144);

ALTER TABLE public.reports DROP CONSTRAINT IF EXISTS reports_reason_length;
ALTER TABLE public.reports ADD CONSTRAINT reports_reason_length
  CHECK (reason IS NULL OR char_length(reason) <= 1000);

ALTER TABLE public.sessions DROP CONSTRAINT IF EXISTS sessions_items_size;
ALTER TABLE public.sessions ADD CONSTRAINT sessions_items_size
  CHECK (octet_length(items::text) <= 262144);

-- songs.gracetracks_url is rendered as a link; only https may be stored
-- (a javascript: URL written by an editor would run in an admin's session).
ALTER TABLE public.songs DROP CONSTRAINT IF EXISTS songs_gracetracks_url_https;
ALTER TABLE public.songs ADD CONSTRAINT songs_gracetracks_url_https
  CHECK (gracetracks_url IS NULL OR gracetracks_url ~* '^https://');

-- 8. bot_search_songs: published songs only -----------------------------------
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
     and s.status = 'published'
     and qn.q <> ''
     and word_similarity(qn.q, s.search_text) >= 0.2
   order by score desc, s.title asc
   limit greatest(1, coalesce(limit_count, 8));
$function$;

-- 9. Dead Edge Function webhooks ----------------------------------------------
DROP TRIGGER IF EXISTS on_song_insert ON public.songs;
DROP TRIGGER IF EXISTS on_post_publish ON public.posts;

-- 10. Privileges RLS does not govern -------------------------------------------
REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

COMMIT;

-- =============================================================================
-- Verification (run after applying):
--   select policyname, with_check from pg_policies
--    where tablename in ('teams','team_members','setlists','setlist_comments') and cmd = 'INSERT';
--   select tgname from pg_trigger where tgname in ('rate_limit_insert','guard_setlists_update');
--   select count(*) from information_schema.role_table_grants
--    where table_schema = 'public' and grantee in ('anon','authenticated')
--      and privilege_type in ('TRUNCATE','TRIGGER','REFERENCES');               -- expect 0
-- =============================================================================
