import { withSongUrls } from '../src/utils/songs/songUrls.js'

export async function fetchSongPages(supabase) {
  const rows = []
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('songs')
      .select('id, title, artist, slug, language, song_group_id, default_key, tempo, time_signature')
      .eq('is_deleted', false)
      .eq('status', 'published')
      .order('title')
      .order('id')
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    rows.push(...data)
    if (data.length < pageSize) return withSongUrls(rows.filter(song => song.slug))
  }
}
