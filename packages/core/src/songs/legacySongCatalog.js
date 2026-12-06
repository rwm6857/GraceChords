import { compareSongsByTitle } from './sort'
import { DEFAULT_SONG_LANGUAGE, getLanguageChipLabel, normalizeLanguageCode } from './songCatalog'

function slugify(value = ''){
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
}

function compareLanguageCodes(a, b){
  const aa = normalizeLanguageCode(a)
  const bb = normalizeLanguageCode(b)
  if (aa === bb) return 0
  if (aa === DEFAULT_SONG_LANGUAGE) return -1
  if (bb === DEFAULT_SONG_LANGUAGE) return 1
  return getLanguageChipLabel(aa).localeCompare(getLanguageChipLabel(bb), undefined, { sensitivity: 'base' })
}

function coerceStringList(value){
  if (Array.isArray(value)) return value.filter(Boolean).map((x) => String(x))
  if (value == null) return []
  return [String(value)]
}

export function normalizeSongEntry(entry){
  if (!entry || !entry.id) return null
  const language = normalizeLanguageCode(
    entry.language || entry.lang || entry.locale || DEFAULT_SONG_LANGUAGE
  )
  const songId = slugify(
    entry.song_group_id || entry.songId || entry.song_id || entry.translationGroup || entry.translation_group || entry.id
  ) || slugify(entry.id)
  return {
    ...entry,
    filename: entry.filename || `${entry.id}.chordpro`,
    language,
    songId,
    tags: coerceStringList(entry.tags),
    authors: coerceStringList(entry.authors),
  }
}

export function resolveGroupEntry(group, language){
  if (!group) return null
  const lang = normalizeLanguageCode(language)
  return group.byLanguage.get(lang) || group.defaultEntry || group.variants[0] || null
}

export function hasGroupLanguage(group, language){
  if (!group) return false
  const lang = normalizeLanguageCode(language)
  return group.byLanguage.has(lang)
}

export function buildSongCatalog(rawItems = []){
  const byId = new Map()
  // Keyed by the Supabase uuid (useSongs maps it to `dbId`, and `id` to the
  // slug). Setlist entries are stored by uuid, so the builder needs this to go
  // from a saved entry back to the catalog song.
  const byDbId = new Map()
  const groupBySongId = new Map()
  const groupByEntryId = new Map()

  for (const raw of rawItems || []) {
    const item = normalizeSongEntry(raw)
    if (!item) continue
    if (byId.has(item.id)) continue
    byId.set(item.id, item)
    if (item.dbId) byDbId.set(item.dbId, item)

    const key = item.songId || slugify(item.id)
    if (!groupBySongId.has(key)) {
      groupBySongId.set(key, {
        songId: key,
        variants: [],
        byLanguage: new Map(),
        languages: [],
        defaultEntry: null,
      })
    }
    const group = groupBySongId.get(key)
    group.variants.push(item)
    groupByEntryId.set(item.id, group)
  }

  const groups = Array.from(groupBySongId.values())
  const translationLanguageCounts = {}

  for (const group of groups) {
    group.variants.sort((a, b) => compareSongsByTitle(a, b) || a.id.localeCompare(b.id))
    for (const entry of group.variants) {
      if (!group.byLanguage.has(entry.language)) group.byLanguage.set(entry.language, entry)
    }
    group.languages = Array.from(group.byLanguage.keys()).sort(compareLanguageCodes)
    group.defaultEntry =
      group.byLanguage.get(DEFAULT_SONG_LANGUAGE) ||
      group.variants.find((v) => !v.incomplete) ||
      group.variants[0] ||
      null
    if (group.variants.length > 1) {
      for (const code of group.languages) {
        translationLanguageCounts[code] = (translationLanguageCounts[code] || 0) + 1
      }
    }
  }

  groups.sort((a, b) => compareSongsByTitle(a.defaultEntry, b.defaultEntry))

  const allLanguages = Array.from(
    groups.reduce((set, group) => {
      for (const code of group.languages) set.add(code)
      return set
    }, new Set())
  ).sort(compareLanguageCodes)

  const translationLanguages = Object.keys(translationLanguageCounts).sort(compareLanguageCodes)

  return {
    items: Array.from(byId.values()),
    byId,
    byDbId,
    groups,
    groupBySongId,
    groupByEntryId,
    allLanguages,
    translationLanguages,
    translationLanguageCounts,
  }
}

export function getGroupByEntryId(catalog, entryId){
  if (!catalog || !catalog.groupByEntryId) return null
  return catalog.groupByEntryId.get(String(entryId)) || null
}

export function getEntryById(catalog, entryId){
  if (!catalog || !catalog.byId) return null
  return catalog.byId.get(String(entryId)) || null
}

export function resolveCatalogEntry(catalog, entryId, language){
  const group = getGroupByEntryId(catalog, entryId)
  if (group) return resolveGroupEntry(group, language)
  return getEntryById(catalog, entryId)
}

export function buildGroupSearchText(group){
  if (!group) return ''
  const chunks = []
  for (const entry of group.variants || []) {
    chunks.push(entry.title || '')
    chunks.push((entry.tags || []).join(' '))
    chunks.push((entry.authors || []).join(' '))
  }
  return chunks.join(' ').trim()
}

// Group raw catalog rows without changing the shape consumers use for routing.
