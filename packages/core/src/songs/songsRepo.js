// Platform-agnostic song queries.
import { findSongDuplicates } from './songDuplicates'
//
// The web app currently issues its songs query inline in
// apps/web/src/hooks/useSongs.jsx (with a web-specific stale-while-revalidate
// cache and a heavier row→view normalisation). Core deliberately did not export
// a song query layer; the mobile slice needs one, so this is an ADDITIVE export
// — it does not change any web behaviour. Callers inject the Supabase client
// created via createGcSupabase(), keeping core free of env/storage concerns.

/**
 * Fetch the catalog of non-deleted songs, ordered by title.
 * Returns the raw Supabase rows (a thin, shared shape). Platform-specific
 * normalisation (e.g. slug→id, artist→authors) stays in the consuming app.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} client
 * @param {{ columns?: string, publishedOnly?: boolean }} [opts] - override the selected columns.
 * @returns {Promise<Array<{ id: string, slug: string, title: string, artist: string|null, default_key: string|null, language?: string|null }>>}
 */
export async function fetchSongList(client, opts = {}) {
  const columns = opts.columns || 'id, slug, title, artist, default_key'
  const songs = []
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    let query = client.from('songs').select(columns).eq('is_deleted', false)
    if (opts.publishedOnly) query = query.eq('status', 'published')
    const { data, error } = await query.order('title').order('id').range(offset, offset + pageSize - 1)
    if (error) throw error
    songs.push(...(data || []))
    if (!data || data.length < pageSize) return songs
  }
}

/** Check the visible catalog, including any drafts the caller can read. */
export async function fetchSongDuplicates(client, song, signal) {
  const pageSize = 200
  const candidates = []
  for (let offset = 0; ; offset += pageSize) {
    let query = client.from('songs')
      .select('slug, title, artist, status, chordpro_content')
      .eq('is_deleted', false)
      .order('id')
      .range(offset, offset + pageSize - 1)
    if (signal) query = query.abortSignal(signal)
    const { data, error } = await query
    if (error) throw error
    candidates.push(...data)
    if (data.length < pageSize) return findSongDuplicates(song, candidates)
  }
}

/**
 * Fetch a single non-deleted song by slug, including its renderable
 * ChordPro body. Returns the raw Supabase row, or null when not found.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} client
 * @param {string} slug
 * @param {{ columns?: string, publishedOnly?: boolean }} [opts] - override the selected columns.
 * @returns {Promise<{ id: string, slug: string, title: string, artist: string|null, default_key: string|null, time_signature: string|null, tempo: number|null, chordpro_content: string|null }|null>}
 */
export async function fetchSongBySlug(client, slug, opts = {}) {
  const columns =
    opts.columns ||
    'id, slug, title, artist, default_key, time_signature, tempo, chordpro_content'
  const { data, error } = await client
    .from('songs')
    .select(columns)
    .eq('slug', slug)
    .eq('is_deleted', false)
    .maybeSingle()
  if (error) throw error
  return data
}

/** @param {any} client
 * @param {{sourceId?: string|null, chartId?: string|null, chart?: Record<string, any>|null}} change
 */
export async function saveSongTranslation(client, { sourceId = null, chartId = null, chart = null }) {
  const { data, error } = await client.rpc('gc_save_song_translation', {
    p_source_id: sourceId, p_chart_id: chartId, p_chart: chart,
  })
  if (error) throw error
  return data
}

export async function fetchSongTranslations(client, groupId, { includeDrafts = false } = {}) {
  if (!groupId) return []
  let query = client.from('songs').select('id, slug, title, language, song_group_id, status')
    .eq('song_group_id', groupId).eq('is_deleted', false)
  if (!includeDrafts) query = query.eq('status', 'published')
  const { data, error } = await query.order('language')
  if (error) throw error
  return data || []
}
