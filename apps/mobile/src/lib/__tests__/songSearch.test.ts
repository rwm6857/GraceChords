import { describe, expect, it } from 'vitest'
import { TAG_MATCH, TITLE_MATCH, songMatchRank, songMatchesQuery, songPickerGroups, songPickerLanguages } from '../songSearch'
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

describe('song picker languages', () => {
  const charts = [
    song({ id: 'en', title: 'Light', language: 'en', song_group_id: 'light', tags: ['Advent'] }),
    song({ id: 'tr', title: 'IŞIK', language: 'tr-TR', song_group_id: 'light' }),
    song({ id: 'ko', title: '은혜', language: 'ko' }),
    song({ id: 'legacy', title: 'Glory', language: null }),
  ]

  it('offers only available languages and includes legacy English charts', () => {
    expect(songPickerLanguages(charts)).toEqual(['en', 'ko', 'tr'])
    expect(songPickerLanguages([])).toEqual([])
    expect(songPickerGroups(charts, '', 'tr', 'en').map(({ chart }) => chart.id)).toEqual(['legacy', 'en'])
  })

  it('filters the selectable charts and searches only inside the selected language', () => {
    expect(songPickerGroups(charts, 'advent', 'tr', 'tr')).toEqual([])
    const [result] = songPickerGroups(charts, '  ışık  ', 'en', 'tr')
    expect(result.chart.id).toBe('tr')
    expect(result.charts.map(chart => chart.id)).toEqual(['tr'])
    expect(songPickerGroups(charts, '', 'en', 'ko').map(({ chart }) => chart.id)).toEqual(['ko'])
  })

  it('ranks the query language first when signaled and the app language first otherwise', () => {
    const sameTitle = [
      song({ id: 'en-1', title: 'Grace', language: 'en' }),
      song({ id: 'ko-1', title: 'Grace', language: 'ko' }),
      song({ id: 'en-2', title: '은혜', language: 'en' }),
      song({ id: 'ko-2', title: '은혜', language: 'ko' }),
      song({ id: 'tr-1', title: 'ışık', language: 'tr' }),
      song({ id: 'en-3', title: 'ışık', language: 'en' }),
    ]
    expect(songPickerGroups(sameTitle, 'grace', 'en').map(({ chart }) => chart.id)).toEqual(['en-1', 'ko-1'])
    expect(songPickerGroups(sameTitle, 'grace', 'ko').map(({ chart }) => chart.id)).toEqual(['ko-1', 'en-1'])
    expect(songPickerGroups(sameTitle, '은혜', 'en').map(({ chart }) => chart.id)).toEqual(['ko-2', 'en-2'])
    expect(songPickerGroups(sameTitle, 'ışık', 'en').map(({ chart }) => chart.id)).toEqual(['tr-1', 'en-3'])
    expect(songPickerGroups(sameTitle, 'ışık', 'tr', 'en').map(({ chart }) => chart.id)).toEqual(['en-3'])
  })

  it('finds the best matching translation and normalizes decomposed Hangul', () => {
    expect(songPickerGroups(charts, 'ışık', 'en').map(({ chart }) => chart.id)).toEqual(['tr'])
    expect(songPickerGroups(charts, '은혜'.normalize('NFD'), 'en').map(({ chart }) => chart.id)).toEqual(['ko'])
  })
})
