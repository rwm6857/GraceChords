import { chooseSongChart, groupSongRows, normalizeLanguageCode, songSearchIncludes, songSearchLanguagePriority, songSearchText } from '@gracechords/core'
import type { Song } from './useSongList'

// Shared free-text matcher for the song pickers (Setlist builder, Songbook
// builder, tablet LibraryPane, Song Library). A song matches when the query is
// a substring of its title or any of its tags — so typing a theme like
// "advent" or "communion" surfaces songs even when the word never appears in
// the title. Artist is intentionally NOT searched.
//

// Ordering rank: title matches outrank tag-only matches so an exact title stays
// at the top even when the same word also appears as a tag on other songs.
export const TITLE_MATCH = 0
export const TAG_MATCH = 1

/**
 * Match rank for ordering results, or `null` when the song does not match.
 * Lower is higher priority: title (0) before tag-only (1).
 */
export function songMatchRank(song: Song, query: string): number | null {
  const language = normalizeLanguageCode(song.language)
  const matches = (value: string) => songSearchIncludes(value, query, language)
  if (matches(song.title)) return TITLE_MATCH
  if (song.tags?.some(matches)) return TAG_MATCH
  return null
}

/** Whether a song matches the query at all (title or tag). */
export function songMatchesQuery(song: Song, query: string): boolean {
  return songMatchRank(song, query) !== null
}

export function songChartMatchRank(song: Song, query: string): number | null {
  const language = normalizeLanguageCode(song.language)
  return songSearchText(song.title, language) === songSearchText(query, language)
    || songSearchText(song.title) === songSearchText(query)
    ? -1 : songMatchRank(song, query)
}

export function songPickerLanguages(songs: Song[]) {
  return [...new Set(songs.map(song => normalizeLanguageCode(song.language)))].sort()
}

export function songPickerGroups(songs: Song[], query: string, preferred: string | undefined, language = '') {
  const trimmed = query.trim()
  const languageRank = songSearchLanguagePriority(trimmed, preferred)
  const scope = language ? songs.filter(song => normalizeLanguageCode(song.language) === language) : songs
  return groupSongRows(scope).flatMap(group => {
    const ranks = new Map(group.map(song => [song.id, trimmed ? songChartMatchRank(song, trimmed) : 0]))
    const charts = group.filter(song => ranks.get(song.id) !== null)
    const rank = (song: Song) => ranks.get(song.id) ?? Infinity
    const chart = chooseSongChart(charts, { preferred, rank: song => rank(song) * 10 + languageRank(song.language) })
    return chart ? [{ chart, charts, rank: rank(chart) }] : []
  }).sort((a, b) => a.rank - b.rank
    || (trimmed ? languageRank(a.chart.language) - languageRank(b.chart.language) : 0)
    || a.chart.title.localeCompare(b.chart.title))
}
