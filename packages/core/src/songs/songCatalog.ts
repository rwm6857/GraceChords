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

export function songSearchText(value: string, language?: string | null) {
  const text = value.normalize('NFC')
  return (language === 'tr' ? text.toLocaleLowerCase('tr') : text.toLowerCase()).normalize('NFC')
}

export function songSearchIncludes(value: string, query: string, language?: string | null) {
  return songSearchText(value).includes(songSearchText(query))
    || (language === 'tr' && songSearchText(value, 'tr').includes(songSearchText(query, 'tr')))
}

export function songSearchLanguagePriority(query: string, preferred: string | null | undefined) {
  const text = query.normalize('NFC')
  const local = normalizeLanguageCode(preferred)
  const inferred = /\p{Script=Hangul}/u.test(text) ? 'ko'
    : /\p{Script=Arabic}/u.test(text) ? 'ar'
    : /[ĞğİıŞş]/u.test(text) ? 'tr'
    : /[Ññ¿¡]/u.test(text) ? 'es'
    : local
  return (language: string | null | undefined) => {
    const code = normalizeLanguageCode(language)
    return code === inferred ? 0 : code === local ? 1 : 2
  }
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

export function resolveLibrarySongLanguage(languages: string[], preference: string | null | undefined, locale: string | undefined) {
  const override = preference ? normalizeLanguageCode(preference) : ''
  if (languages.includes(override)) return override
  const preferred = normalizeLanguageCode(locale)
  return languages.includes(preferred) ? preferred
    : languages.includes(DEFAULT_SONG_LANGUAGE) ? DEFAULT_SONG_LANGUAGE
    : languages[0] || DEFAULT_SONG_LANGUAGE
}

export const HANGUL_LIBRARY_INITIALS = [...'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ']
const HANGUL_INITIAL_GROUPS = [...'ㄱㄱㄴㄷㄷㄹㅁㅂㅂㅅㅅㅇㅈㅈㅊㅋㅌㅍㅎ']

export function songLibraryInitial(title: string | null | undefined) {
  const first = (title || '').trim().normalize('NFC')[0] || ''
  const hangul = first.charCodeAt(0) - 0xAC00
  if (hangul >= 0 && hangul < 11172) return HANGUL_INITIAL_GROUPS[Math.floor(hangul / 588)]
  const latin = first.normalize('NFD')[0]?.toUpperCase() || ''
  return /^[A-Z]$/.test(latin) ? latin : '#'
}
