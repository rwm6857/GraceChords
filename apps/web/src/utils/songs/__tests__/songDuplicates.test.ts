import { describe, expect, it } from 'vitest'
import { findSongDuplicates } from '@gracechords/core/songs/songDuplicates'

const lyrics = 'Let morning light awaken every heart and carry hope across the hills\nWe lift our voices as the daylight breaks'

describe('findSongDuplicates', () => {
  it('finds the same lyrics under a different title and ignores ChordPro formatting', () => {
    const chart = [
      '{title: Another title}', '# Chord chart notes', '{sov: Verse 2}', '[C]Let morning [Am]light awaken every heart,',
      'and carry [F]hope across the hills!', '{comment: Sing softly}', '{instrumental: G C}',
      'We lift our voi[G]ces as the daylight breaks.', '{eov}',
    ].join('\n')
    const [match] = findSongDuplicates({ title: 'Daylight', chordpro_content: lyrics }, [
      { slug: 'morning', title: 'Morning', chordpro_content: chart },
    ])
    expect(match).toMatchObject({ slug: 'morning', titleMatch: false, lyricsSimilarity: 1 })
  })

  it('includes 90% ordered word matches and rejects both larger edits and shuffled words', () => {
    const original = lyrics.split(/\s+/)
    expect(original).toHaveLength(20)
    const candidates = [
      { slug: 'near', title: 'Near', chordpro_content: original.with(2, 'sun').with(19, 'shines').join(' ') },
      { slug: 'below', title: 'Below', chordpro_content: original.slice(3).join(' ') },
      { slug: 'reordered', title: 'Reordered', chordpro_content: original.toReversed().join(' ') },
      { slug: 'omission', title: 'Omission', chordpro_content: original.toSpliced(4, 1).join(' ') },
    ]
    const results = findSongDuplicates({ title: 'Daylight', chordpro_content: lyrics }, candidates)
    expect(results.map(({ slug, lyricsSimilarity }) => [slug, lyricsSimilarity])).toEqual([
      ['omission', 0.95], ['near', 0.9],
    ])
  })

  it('warns on an exact normalized title even when the lyrics are different', () => {
    expect(findSongDuplicates({ title: '  Daylight’s   Song ', chordpro_content: 'A short phrase' }, [
      { slug: 'daylights_song', title: "Daylight's Song!", chordpro_content: 'Different lyrics' },
      { slug: 'daylight', title: 'Daylight', chordpro_content: 'A short phrase' },
    ])).toEqual([expect.objectContaining({ slug: 'daylights_song', titleMatch: true, lyricsSimilarity: 0 })])
  })

  it('does not treat chord-only charts as matching lyrics', () => {
    expect(findSongDuplicates({ title: 'Intro', chordpro_content: '[A] [D] [G]' }, [
      { slug: 'outro', title: 'Outro', chordpro_content: '[A] [D] [G]' },
    ])).toEqual([])
  })
})
