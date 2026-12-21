export const SONG_SITE_URL = 'https://gracechords.com'
export const SONG_ROUTES_ASSET = '/song-routes.json'

const LEGACY_SLUGS = new Map([
  ['10_000_reasons', '10000_reasons'],
  ['hail_to_the_brightness_of_zions_glad_morning', 'hail_to_the_brightness_of_zion_s_glad_morning'],
  ['refiners_fire', 'refiner_s_fire'],
  ['what_a_beautiful_name_intercp_int_l_ver', 'what_a_beautiful_name_intercpver'],
])

export function songPath(song) {
  if (song?.publicPath) return song.publicPath
  const slug = song?.slug || song?.id
  if (!slug) return '/songs'
  const prefix = song.language === 'ko' || song.language === 'tr' ? `/${song.language}` : ''
  return `${prefix}/songs/${encodeURIComponent(slug)}/`
}

export function withSongUrls(songs) {
  const groups = new Map()
  const occupied = new Set()
  const entries = songs.filter(song => song.slug || song.id).map(song => {
    const slug = song.slug || song.id
    const path = songPath(song)
    occupied.add(path)
    const entry = { ...song, publicPath: path }
    const group = song.song_group_id
    if (group) {
      if (!groups.has(group)) groups.set(group, [])
      groups.get(group).push({ entry, slug })
    }
    return entry
  })

  for (const group of groups.values()) {
    const byLanguage = new Map()
    for (const variant of group) {
      const language = variant.entry.language || 'en'
      if (!byLanguage.has(language)) byLanguage.set(language, [])
      byLanguage.get(language).push(variant)
    }
    const english = byLanguage.get('en')
    if (english?.length === 1) {
      for (const locale of ['ko', 'tr']) {
        const variants = byLanguage.get(locale)
        if (variants?.length !== 1) continue
        const [{ entry }] = variants
        const path = songPath({ slug: english[0].slug, language: locale })
        // A chart keeps first claim on the path made from its own stored slug.
        if (!occupied.has(path)) {
          entry.publicPath = path
          occupied.add(path)
        }
      }
    }
    const alternates = [...byLanguage].flatMap(([language, variants]) =>
      variants.length === 1 ? [{ language, path: variants[0].entry.publicPath }] : []
    )
    if (alternates.length > 1) {
      for (const variants of byLanguage.values()) {
        if (variants.length === 1) variants[0].entry.alternates = alternates
      }
    }
  }
  return entries
}

export function songRouteIndex(songs) {
  const routes = new Map()
  for (const song of songs) {
    const slug = encodeURIComponent(song.slug || song.id)
    const language = song.language || 'en'
    routes.set(`/song/${slug}/`, song.publicPath)
    routes.set(`/songs/${slug}/`, song.publicPath)
    if (language === 'en') routes.set(`/en/songs/${slug}/`, song.publicPath)
    if (language === 'ko' || language === 'tr') {
      routes.set(`/${language}/songs/${slug}/`, song.publicPath)
    }
    routes.set(song.publicPath, song.publicPath)
  }
  return routes
}

export function findSongRoute(routes, pathname) {
  const match = pathname.match(/^(\/(?:[a-z]+\/)?songs?\/)([^/]+)\/?$/)
  if (!match) return undefined
  try {
    const slug = encodeURIComponent(decodeURIComponent(match[2]))
    const normalized = slug.replace(/-/g, '_')
    const legacy = LEGACY_SLUGS.get(normalized)
    return routes.get(`${match[1]}${slug}/`)
      ?? routes.get(`${match[1]}${normalized}/`)
      ?? (legacy && routes.get(`${match[1]}${legacy}/`))
  } catch {
    return undefined
  }
}

export function resolveSongRoute(songs, pathname) {
  const target = findSongRoute(songRouteIndex(songs), pathname)
  return target && songs.find(song => song.publicPath === target)
}

export function songSearchText(title, language) {
  switch (language) {
    case 'ko':
      return {
        pageTitle: `${title} – 코드 악보 및 가사 | GraceChords`,
        description: `${title}의 예배용 코드 악보와 가사를 확인하세요. 조옮김과 인쇄를 지원합니다.`,
      }
    case 'tr':
      return {
        pageTitle: `${title} – Akorlar ve Şarkı Sözleri | GraceChords`,
        description: `${title} için ilahi akorları ve şarkı sözleri. Tonu değiştirebilir ve akorları yazdırabilirsiniz.`,
      }
    default:
      return {
        pageTitle: `${title} – Chord Sheet & Lyrics | GraceChords`,
        description: `Free worship chord sheet and lyrics for "${title}". Transposable, printable, and formatted for worship teams at GraceChords.`,
      }
  }
}
