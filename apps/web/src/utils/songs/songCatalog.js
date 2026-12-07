import { DEFAULT_SONG_LANGUAGE, normalizeLanguageCode } from '@gracechords/core/songs/songCatalog'
export {
  chooseSongChart, getLanguageChipLabel, normalizeLanguageCode, resolveLibrarySongLanguage,
} from '@gracechords/core/songs/songCatalog'
export * from '@gracechords/core/songs/legacySongCatalog'

export const SONG_LANGUAGE_STORAGE_KEY = 'pref:preferredSongLanguage'

export function detectUiLanguage(fallback = DEFAULT_SONG_LANGUAGE){
  try {
    const docLang = typeof document !== 'undefined' ? document.documentElement?.lang : ''
    const nav = typeof navigator !== 'undefined' ? navigator : null
    const candidates = [
      docLang,
      ...(Array.isArray(nav?.languages) ? nav.languages : []),
      nav?.language,
      typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().locale : '',
    ].filter(Boolean)
    for (const value of candidates) {
      if (typeof value === 'string' && value.trim()) return normalizeLanguageCode(value, fallback)
    }
  } catch {}
  return normalizeLanguageCode(fallback)
}

export function readSongLanguagePreference(fallback = ''){
  try {
    const raw = localStorage.getItem(SONG_LANGUAGE_STORAGE_KEY)
    if (!raw) return normalizeLanguageCode(fallback || detectUiLanguage())
    return normalizeLanguageCode(raw)
  } catch {
    return normalizeLanguageCode(fallback || detectUiLanguage())
  }
}

export function writeSongLanguagePreference(code){
  try {
    if (code) localStorage.setItem(SONG_LANGUAGE_STORAGE_KEY, normalizeLanguageCode(code))
    else localStorage.removeItem(SONG_LANGUAGE_STORAGE_KEY)
  } catch {}
}

export function resolveInitialSongLanguage(availableLanguages = [], fallback = detectUiLanguage()){
  const available = Array.isArray(availableLanguages)
    ? availableLanguages.map((c) => normalizeLanguageCode(c)).filter(Boolean)
    : []
  const saved = readSongLanguagePreference(fallback)
  if (!available.length) return saved
  if (available.includes(saved)) return saved
  const detected = detectUiLanguage(fallback)
  if (available.includes(detected)) return detected
  if (available.includes(DEFAULT_SONG_LANGUAGE)) return DEFAULT_SONG_LANGUAGE
  return available[0]
}
