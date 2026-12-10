import { chooseSongChart, songSearchLanguagePriority, songSearchText } from '@gracechords/core/songs/songCatalog'

/**
 * Word-prefix song search.
 *
 * A result is included only when the query (or each of its space-separated
 * tokens) matches the START of at least one word in a relevant field — never
 * an arbitrary mid-word position.  This prevents "q" matching "Psalm" or
 * "tr" matching "Stronger".
 *
 * Scoring (lower = better match):
 *  -1   – exact normalized title
 *   0   – normalized title starts with the full query
 *   0.5 – a variant title starts with the full query
 *   1   – all query tokens are word-prefixes in the title
 *   1.5 – all query tokens are word-prefixes in a variant title
 *   2   – any query token is a word-prefix in the title
 *   2.5 – any query token is a word-prefix in a variant title
 *   3   – any query token is a prefix of any tag name
 *   4   – any query token is a word-prefix in any author name
 *
 * Returns Array<{item, score}> sorted by score ascending.
 * Returns [] when query is blank (caller should show all items).
 */

function norm(str, language) {
  return songSearchText(str || '', language)
    .replace(/['‘’ʼ]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
}

function wordList(normalized) {
  return normalized.split(' ').filter(Boolean)
}

function anyWordStartsWith(words, token) {
  for (let i = 0; i < words.length; i++) {
    if (words[i].startsWith(token)) return true
  }
  return false
}

function scoreItem(item, q, tokens, language) {
  const titleNorm = norm(item.title, language)
  const titleWords = wordList(titleNorm)

  if (titleNorm === q) return -1
  if (titleNorm.startsWith(q)) return 0

  if (tokens.every(t => anyWordStartsWith(titleWords, t))) return 1

  if (tokens.some(t => anyWordStartsWith(titleWords, t))) return 2

  const variantTitles = item.searchTitles || []
  for (let i = 0; i < variantTitles.length; i++) {
    const vt = variantTitles[i]
    const vtNorm = norm(vt, language)
    const vtWords = wordList(vtNorm)
    if (vtNorm.startsWith(q)) return 0.5
    if (tokens.every(t => anyWordStartsWith(vtWords, t))) return 1.5
    if (tokens.some(t => anyWordStartsWith(vtWords, t))) return 2.5
  }

  const allTags = (item.tags || []).concat(item.searchTags || [])
  for (let i = 0; i < allTags.length; i++) {
    const tagNorm = norm(allTags[i], language)
    if (tokens.some(t => tagNorm.startsWith(t))) return 3
  }

  const allAuthors = (item.authors || []).concat(item.searchAuthors || [])
  for (let i = 0; i < allAuthors.length; i++) {
    const authorWords = wordList(norm(allAuthors[i], language))
    if (tokens.some(t => anyWordStartsWith(authorWords, t))) return 4
  }

  return Infinity
}

export function searchSongs(items, query) {
  const q = norm(query)
  if (!q) return []
  const tokens = wordList(q)
  const turkishQuery = norm(query, 'tr')
  const turkishTokens = wordList(turkishQuery)

  const scored = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const ordinary = scoreItem(item, q, tokens)
    const score = item.language === 'tr'
      ? Math.min(ordinary, scoreItem(item, turkishQuery, turkishTokens, 'tr'))
      : ordinary
    if (score < Infinity) scored.push({ item, score })
  }

  scored.sort((a, b) => a.score - b.score)
  return scored
}

// Scope the candidates before matching, so only a chart in the active filters
// can make a group appear or be chosen from that result.
export function searchSongGroups(groups, query, { language = '', preferred, include = () => true } = {}) {
  const candidates = groups.map(group => ({
    group,
    charts: group.variants.filter(chart => (!language || chart.language === language) && include(chart)),
  }))
  const scores = query.trim() ? new Map(
    searchSongs(candidates.flatMap(({ charts }) => charts), query).map(({ item, score }) => [item.id, score])
  ) : null
  const languageRank = songSearchLanguagePriority(query, preferred)
  return candidates.flatMap(({ group, charts }) => {
    const matches = scores ? charts.filter(chart => scores.has(chart.id)) : charts
    const chart = chooseSongChart(matches, {
      preferred,
      rank: row => (scores?.get(row.id) ?? 0) * 10 + languageRank(row.language),
    })
    return chart ? [{ group, chart, charts: matches, score: scores?.get(chart.id) ?? 0 }] : []
  }).sort((a, b) => a.score - b.score || (scores ? languageRank(a.chart.language) - languageRank(b.chart.language) : 0))
}
