import { describe, expect, it } from 'vitest'
import { chooseSongChart, songLibraryInitial, songLibrarySortText } from '@gracechords/core/songs/songCatalog'
import { TAG_MATCH, TITLE_MATCH, songChartMatchRank, songMatchRank, songMatchesQuery } from '../songSearch'
import type { Song } from '../useSongList'

function song(partial: Partial<Song>): Song {
  return {
    id: '1',
    slug: 'song',
    title: 'Untitled',
    artist: null,
    default_key: null,
    time_signature: null,
    tags: null,
    tempo: null,
    created_at: null,
    source: 'published',
    ...partial,
  } as Song
}

describe('songMatchRank', () => {
  it('ranks a title match highest (0)', () => {
    expect(songMatchRank(song({ title: 'Amazing Grace' }), 'grace')).toBe(TITLE_MATCH)
  })

  it('ranks a tag-only match below a title match (1)', () => {
    expect(songMatchRank(song({ title: 'Silent Night', tags: ['Christmas', 'Advent'] }), 'advent')).toBe(TAG_MATCH)
  })

  it('prefers the title when the query hits both title and a tag', () => {
    expect(songMatchRank(song({ title: 'Christmas Morning', tags: ['Christmas'] }), 'christmas')).toBe(TITLE_MATCH)
  })

  it('does NOT match on artist', () => {
    expect(songMatchRank(song({ title: 'Doxology', artist: 'Chris Tomlin' }), 'tomlin')).toBeNull()
  })

  it('returns null when the query is absent from title and tags', () => {
    expect(songMatchRank(song({ title: 'Silent Night', tags: ['Christmas'] }), 'easter')).toBeNull()
  })

  it('tolerates null tags', () => {
    expect(songMatchRank(song({ title: 'Solo', tags: null }), 'solo')).toBe(TITLE_MATCH)
    expect(songMatchRank(song({ title: 'Solo', tags: null }), 'zzz')).toBeNull()
  })
})

describe('songMatchesQuery', () => {
  it('is true for a title or tag match, false otherwise', () => {
    expect(songMatchesQuery(song({ title: 'Grace' }), 'grace')).toBe(true)
    expect(songMatchesQuery(song({ title: 'Grace', tags: ['Hymn'] }), 'hymn')).toBe(true)
    expect(songMatchesQuery(song({ title: 'Grace', artist: 'Tomlin' }), 'tomlin')).toBe(false)
  })
})

describe('library languages', () => {
  it('uses the preferred chart for browsing and the matching translation in search', () => {
    const english = song({ id: 'en', title: 'Amazing Grace', language: 'en' })
    const spanish = song({ id: 'es', title: 'Sublime Gracia', language: 'es' })
    const group = [english, spanish]
    const rank = (chart: Song) => songChartMatchRank(chart, 'sublime') ?? Infinity

    expect(chooseSongChart(group, { preferred: 'en' })).toBe(english)
    expect(chooseSongChart(group, { preferred: 'en', rank })).toBe(spanish)
    expect(chooseSongChart(group, { language: 'en', rank })).toBe(english)
    expect(songChartMatchRank(english, 'sublime')).toBeNull()
  })
})

describe('library section initials', () => {
  it.each([
    ['‘Tis So Sweet to Trust in Jesus', 'T', 'Tis So Sweet to Trust in Jesus'],
    ['“Are Ye Able”', 'A', 'Are Ye Able”'],
    ['10,000 Reasons', '#', '10,000 Reasons'],
    ['“10,000 Reasons”', '#', '10,000 Reasons”'],
    ['… Éternel', 'E', 'Éternel'],
    ['🎵 “꽃”', 'ㄱ', '꽃”'],
    ['…', '#', ''],
  ])('uses the first letter or number in %s', (title, section, sortText) => {
    expect(songLibraryInitial(title)).toBe(section)
    expect(songLibrarySortText(title)).toBe(sortText)
  })
})
