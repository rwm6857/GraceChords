import { parseChordProOrLegacy } from '../chordpro/parser'

type SongText = {
  title: string
  chordpro_content?: string | null
}

export type SongDuplicateCandidate = SongText & {
  slug: string
  artist?: string | null
  status?: 'draft' | 'published'
}

const MIN_LYRIC_WORDS = 12

function words(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
}

function lyricWords(chordpro: string): string[] {
  const { sections } = parseChordProOrLegacy(chordpro)
  return words(sections.flatMap(section => section.lines.map(line => line.lyrics)).join('\n'))
}

function lyricSimilarity(a: string[], b: string[]): number {
  const length = Math.max(a.length, b.length)
  const maxEdits = Math.floor(length / 10)
  if (Math.min(a.length, b.length) < MIN_LYRIC_WORDS || Math.abs(a.length - b.length) > maxEdits) return 0

  // Word-level Levenshtein distance. Only compute cells within the 10% edit budget.
  const outsideBand = maxEdits + 1
  let previous = new Uint32Array(b.length + 1).fill(outsideBand)
  let current = new Uint32Array(b.length + 1)
  for (let j = 0; j <= maxEdits; j++) previous[j] = j

  for (let i = 1; i <= a.length; i++) {
    const start = Math.max(1, i - maxEdits)
    const end = Math.min(b.length, i + maxEdits)
    current[start - 1] = start === 1 ? i : outsideBand
    for (let j = start; j <= end; j++) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      current[j] = Math.min(substitution, previous[j] + 1, current[j - 1] + 1)
    }
    if (end < b.length) current[end + 1] = outsideBand
    const completed = current
    current = previous
    previous = completed
  }

  const edits = previous[b.length]
  return edits <= maxEdits ? 1 - edits / length : 0
}

/** Exact normalized titles or at least 90% ordered lyric similarity, strongest matches first. */
export function findSongDuplicates(song: SongText, candidates: SongDuplicateCandidate[]) {
  const title = words(song.title).join(' ')
  const lyrics = lyricWords(song.chordpro_content ?? '')
  const matches = []

  for (const candidate of candidates) {
    const titleMatch = title !== '' && title === words(candidate.title).join(' ')
    const lyricsSimilarity = lyrics.length >= MIN_LYRIC_WORDS
      ? lyricSimilarity(lyrics, lyricWords(candidate.chordpro_content ?? ''))
      : 0
    if (titleMatch || lyricsSimilarity) {
      const { slug, title, artist, status } = candidate
      matches.push({ slug, title, artist, status, titleMatch, lyricsSimilarity })
    }
  }

  return matches.sort((a, b) => b.lyricsSimilarity - a.lyricsSimilarity || Number(b.titleMatch) - Number(a.titleMatch))
}
