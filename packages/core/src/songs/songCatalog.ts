import { compareSongsByTitle } from './sort'

export const DEFAULT_SONG_LANGUAGE = 'en'
export const SONG_LANGUAGE_LABELS = {
  en: 'English',
  es: 'Español',
  ko: '한국어',
  tr: 'Türkçe',
  ar: 'العربية',
}

const LANGUAGE_ALIASES: Record<string, string> = {
  english: 'en', eng: 'en',
  spanish: 'es', español: 'es', spa: 'es', sp: 'es',
  korean: 'ko', 한국어: 'ko', kor: 'ko',
  turkish: 'tr', türkçe: 'tr', tur: 'tr',
  arabic: 'ar', العربية: 'ar', ara: 'ar',
}

function toLangKey(value: unknown = '') {
  const raw = String(value || '').trim().toLowerCase()
  if (LANGUAGE_ALIASES[raw]) return LANGUAGE_ALIASES[raw]
  const base = raw.split(/[-_]/)[0]
  return /^[a-z]{2,3}$/.test(base) ? base : ''
}

export function normalizeLanguageCode(value: unknown, fallback = DEFAULT_SONG_LANGUAGE) {
  const key = toLangKey(value)
  return key || toLangKey(fallback) || DEFAULT_SONG_LANGUAGE
}

export function getLanguageChipLabel(code: unknown) {
  const key = normalizeLanguageCode(code)
  return SONG_LANGUAGE_LABELS[key as keyof typeof SONG_LANGUAGE_LABELS] || key.toUpperCase()
}

type ChartIdentity = {
  id: string
  title?: string
  language?: string | null
  song_group_id?: string | null
}

export function groupSongRows<T extends ChartIdentity>(rows: T[]): T[][] {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const key = row.song_group_id ? `group:${row.song_group_id}` : `chart:${row.id}`
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return Array.from(groups.values())
}

// The strict filter is applied before ranking. A title match can choose a
// different chart within the group while its language preference breaks ties.
export function chooseSongChart<T extends ChartIdentity>(
  rows: T[],
  { preferred = 'en', language = '', rank = () => 0 }: {
    preferred?: string
    language?: string
    rank?: (row: T) => number
  } = {},
): T | null {
  const requested = language ? normalizeLanguageCode(language) : ''
  const preference = normalizeLanguageCode(preferred)
  const scoreLanguage = (row: T) => {
    const code = normalizeLanguageCode(row.language)
    return code === preference ? 0 : code === 'en' ? 1 : 2
  }
  return rows
    .filter(row => !requested || normalizeLanguageCode(row.language) === requested)
    .map(row => ({ row, rank: rank(row) }))
    .sort((a, b) => (a.rank - b.rank || scoreLanguage(a.row) - scoreLanguage(b.row) ||
      compareSongsByTitle(a.row, b.row) || String(a.row.id).localeCompare(String(b.row.id))))[0]?.row ?? null
}
