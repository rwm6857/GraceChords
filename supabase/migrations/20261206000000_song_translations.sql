BEGIN;

CREATE OR REPLACE FUNCTION public.gc_song_language(p_language text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
  SELECT CASE lower(btrim(coalesce(p_language, '')))
    WHEN '' THEN 'en'
    WHEN 'english' THEN 'en' WHEN 'eng' THEN 'en'
    WHEN 'spanish' THEN 'es' WHEN 'español' THEN 'es' WHEN 'spa' THEN 'es' WHEN 'sp' THEN 'es'
    WHEN 'korean' THEN 'ko' WHEN '한국어' THEN 'ko' WHEN 'kor' THEN 'ko'
    WHEN 'turkish' THEN 'tr' WHEN 'türkçe' THEN 'tr' WHEN 'tur' THEN 'tr'
    WHEN 'arabic' THEN 'ar' WHEN 'العربية' THEN 'ar' WHEN 'ara' THEN 'ar'
    ELSE split_part(replace(lower(btrim(p_language)), '_', '-'), '-', 1)
  END
$$;

-- An unknown legacy value or duplicate group/language aborts the migration so
-- an editor can resolve it without discarding a chart or guessing its language.
UPDATE public.songs SET language = public.gc_song_language(language)
 WHERE language IS DISTINCT FROM public.gc_song_language(language);
UPDATE public.personal_songs SET language = public.gc_song_language(language)
 WHERE language IS DISTINCT FROM public.gc_song_language(language);

CREATE OR REPLACE FUNCTION public.gc_normalize_song_language()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  NEW.language := public.gc_song_language(NEW.language);
  IF NEW.language !~ '^[a-z]{2,3}$' OR NEW.language = 'und' THEN
    RAISE EXCEPTION 'Choose a specific song language.' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT FROM public.songs WHERE language !~ '^[a-z]{2,3}$' OR language = 'und')
     OR EXISTS (SELECT FROM public.personal_songs WHERE language !~ '^[a-z]{2,3}$' OR language = 'und') THEN
    RAISE EXCEPTION 'Resolve unrecognized song languages before applying this migration.';
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS normalize_song_language ON public.songs;
CREATE TRIGGER normalize_song_language BEFORE INSERT OR UPDATE OF language ON public.songs
FOR EACH ROW EXECUTE FUNCTION public.gc_normalize_song_language();

DROP TRIGGER IF EXISTS normalize_song_language ON public.personal_songs;
CREATE TRIGGER normalize_song_language BEFORE INSERT OR UPDATE OF language ON public.personal_songs
FOR EACH ROW EXECUTE FUNCTION public.gc_normalize_song_language();

CREATE UNIQUE INDEX IF NOT EXISTS songs_one_chart_per_group_language
  ON public.songs (song_group_id, language)
  WHERE song_group_id IS NOT NULL AND is_deleted = false;

-- Keep the pre-translation title order for old compact set links. The
-- encoder assigned collision slots in catalog order, so adding a new title
-- ahead of an existing collision could otherwise open a different chart.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'songs' AND column_name = 'legacy_setcode_order'
  ) THEN
    ALTER TABLE public.songs ADD COLUMN legacy_setcode_order integer;
    WITH ordered AS (
      SELECT id, row_number() OVER (ORDER BY title, id)::integer AS ordinal
      FROM public.songs WHERE is_deleted = false AND status = 'published'
    )
    UPDATE public.songs AS song SET legacy_setcode_order = ordered.ordinal
      FROM ordered WHERE song.id = ordered.id;
  END IF;
END;
$$;

ALTER TABLE public.personal_songs
  ADD COLUMN IF NOT EXISTS translation_source_song_id uuid REFERENCES public.songs(id) ON DELETE SET NULL;

-- This single write entry point serializes group edits, including creation of
-- the first group. Row locks also protect against concurrent normal song edits.
CREATE OR REPLACE FUNCTION public.gc_save_song_translation(
  p_source_id uuid, p_chart_id uuid DEFAULT NULL, p_chart jsonb DEFAULT NULL
)
RETURNS public.songs
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_source public.songs%ROWTYPE;
  v_chart public.songs%ROWTYPE;
  v_group uuid;
  v_key text;
  v_language text;
  v_slug text;
BEGIN
  IF NOT public.has_min_role('editor') THEN
    RAISE EXCEPTION 'Only editors can link catalog translations.' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('gracechords.song_translations'));
  IF p_source_id IS NULL THEN
    UPDATE public.songs SET song_group_id = NULL
    WHERE id = p_chart_id AND NOT is_deleted RETURNING * INTO v_chart;
    IF NOT FOUND THEN RAISE EXCEPTION 'Chart is unavailable.'; END IF;
    RETURN v_chart;
  END IF;

  IF p_source_id = p_chart_id THEN RAISE EXCEPTION 'Choose a different source chart.'; END IF;
  SELECT * INTO v_source FROM public.songs WHERE id = p_source_id AND NOT is_deleted FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source chart is unavailable.'; END IF;
  v_group := coalesce(v_source.song_group_id, gen_random_uuid());

  IF p_chart_id IS NOT NULL THEN
    SELECT * INTO v_chart FROM public.songs WHERE id = p_chart_id AND NOT is_deleted FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Chart is unavailable.'; END IF;
    IF v_chart.song_group_id IS NOT NULL AND v_chart.song_group_id <> v_group THEN
      RAISE EXCEPTION 'Unlink this chart from its current song before linking it here.';
    END IF;
    v_language := v_chart.language;
    IF v_chart.song_group_id = v_group THEN RETURN v_chart; END IF;
  ELSE
    v_key := nullif(btrim(p_chart->>'default_key'), '');
    v_language := public.gc_song_language(p_chart->>'language');
    IF nullif(btrim(p_chart->>'title'), '') IS NULL OR v_key IS NULL OR
       nullif(btrim(p_chart->>'language'), '') IS NULL THEN
      RAISE EXCEPTION 'A translation requires a title, key, and language.';
    END IF;
  END IF;

  IF v_language = v_source.language OR EXISTS (
    SELECT FROM public.songs WHERE song_group_id = v_group AND language = v_language
      AND NOT is_deleted AND id IS DISTINCT FROM p_chart_id
  ) THEN
    RAISE EXCEPTION 'This song already has a chart in that language.' USING ERRCODE = '23505';
  END IF;

  UPDATE public.songs SET song_group_id = v_group
    WHERE id = p_source_id AND song_group_id IS NULL;

  IF p_chart_id IS NOT NULL THEN
    UPDATE public.songs SET song_group_id = v_group WHERE id = p_chart_id RETURNING * INTO v_chart;
  ELSE
    v_slug := CASE WHEN p_chart->>'title' ~ '[a-zA-Z0-9]'
      THEN public.gc_next_song_slug(p_chart->>'title')
      ELSE 'song_' || replace(gen_random_uuid()::text, '-', '') END;
    INSERT INTO public.songs (
      slug, title, artist, default_key, tempo, time_signature, country, language, tags,
      chordpro_content, youtube_id, pptx_url, song_group_id, status, created_by, updated_by
    ) VALUES (
      v_slug, btrim(p_chart->>'title'), p_chart->>'artist', v_key,
      (p_chart->>'tempo')::integer, p_chart->>'time_signature', p_chart->>'country', v_language,
      ARRAY(SELECT jsonb_array_elements_text(coalesce(p_chart->'tags', '[]'::jsonb))),
      coalesce(p_chart->>'chordpro_content', ''), p_chart->>'youtube_id', p_chart->>'pptx_url',
      v_group, coalesce(p_chart->>'status', 'draft'), auth.uid(), auth.uid()
    ) RETURNING * INTO v_chart;
  END IF;
  RETURN v_chart;
END;
$$;

REVOKE ALL ON FUNCTION public.gc_save_song_translation(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gc_save_song_translation(uuid, uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.gc_review_song_translation(p_suggestion_id uuid, p_source_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_result jsonb;
  v_type text;
BEGIN
  IF NOT public.has_min_role('editor') THEN
    RAISE EXCEPTION 'Only editors can link catalog translations.' USING ERRCODE = '42501';
  END IF;
  SELECT type INTO v_type FROM public.song_suggestions WHERE id = p_suggestion_id FOR UPDATE;
  IF v_type IS DISTINCT FROM 'addition' THEN RAISE EXCEPTION 'Select a new song submission.'; END IF;
  v_result := public.review_song_suggestion(p_suggestion_id, 'approve', NULL);
  PERFORM public.gc_save_song_translation(p_source_id, (v_result->>'song_id')::uuid, NULL);
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.gc_review_song_translation(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gc_review_song_translation(uuid, uuid) TO authenticated;

COMMIT;
