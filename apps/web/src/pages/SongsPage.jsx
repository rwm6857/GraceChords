import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigationType, useSearchParams } from 'react-router-dom'
import { Helmet } from 'react-helmet-async'
import { useTranslation } from 'react-i18next'
import { compareSongsByTitle } from '../utils/songs/sort'
import { searchSongs } from '../utils/songs/search'
import { songSearchIncludes, songSearchLanguagePriority } from '@gracechords/core/songs/songCatalog'
// src/data/index.json is deprecated as a songs source; data now comes from Supabase via useSongs.
import { useSongs, ensureSongContent, songContent } from '../hooks/useSongs'
import { usePersonalSongs } from '../hooks/usePersonalSongs'
import { Button, Chip, Input, SongCard } from '../components/ui/layout-kit'
import { isIncompleteSong } from '../utils/songs/songStatus'
import { buildTagMap, canonicalizeTags, filterDisplayTags, isHiddenTag, normalizeTagKey, tagLabelFromKey } from '../utils/songs/tags'
import {
  buildSongCatalog,
  getLanguageChipLabel,
  chooseSongChart,
  normalizeLanguageCode,
  resolveLibrarySongLanguage,
  SONG_LANGUAGE_STORAGE_KEY,
  writeSongLanguagePreference,
} from '../utils/songs/songCatalog'

const SITE_URL = 'https://gracechords.com'
const OG_IMAGE_URL = `${SITE_URL}/favicon.ico`
const SONGS_TITLE = 'Browse Songs — Free Worship Chord Sheets & Lyrics | GraceChords'
const SONGS_DESCRIPTION = 'Browse free worship chord sheets and lyrics for churches, worship teams, and believers. Build setlists and access transposable charts at GraceChords.'

// Personal/Pending pill shown on a library card for the user's own drafts.
function personalBadge(s) {
  if (!s?.isPersonal) return null
  return (
    <span className="gc-tag gc-tag--gray">
      {s.reviewStatus === 'submitted' ? 'Pending' : 'Personal'}
    </span>
  )
}

export default function Songs(){
  const { t, i18n } = useTranslation(['pages', 'songLanguages'])
  const { songs: itemsRaw, loading: songsLoading, error: songsError, retry: retrySongs } = useSongs()
  const { personalSongs } = usePersonalSongs()
  const catalog = useMemo(() => buildSongCatalog(itemsRaw), [itemsRaw])
  const languageChipCodes = useMemo(() => [...new Set([
    ...catalog.items.filter(song => !isIncompleteSong(song)).map(song => song.language),
    ...personalSongs.filter(row => !row.published_song_id).map(row => normalizeLanguageCode(row.language)),
  ])].sort(), [catalog.items, personalSongs])
  const [searchParams, setSearchParams] = useSearchParams()
  const [q, setQ] = useState(searchParams.get('q') || '')
  const [languagePreference, setLanguagePreference] = useState(() => {
    try { return localStorage.getItem(SONG_LANGUAGE_STORAGE_KEY) || '' } catch { return '' }
  })
  const allLanguages = searchParams.get('language') === 'all'
  const preferredLanguage = resolveLibrarySongLanguage(languageChipCodes, languagePreference, i18n.resolvedLanguage)
  const strictLanguage = languageChipCodes.includes(languagePreference) ? languagePreference : ''
  const selectedLanguage = allLanguages || (q.trim() && !strictLanguage) ? '' : preferredLanguage

  function setLibraryLanguage(language) {
    if (language !== 'all') {
      setLanguagePreference(language)
      writeSongLanguagePreference(language)
    }
    if (allLanguages !== (language === 'all')) {
      const next = new URLSearchParams(searchParams)
      if (q.trim()) next.set('q', q.trim())
      else next.delete('q')
      if (language === 'all') next.set('language', 'all')
      else next.delete('language')
      setSearchParams(next, { replace: true })
    }
  }

  const tagMap = useMemo(() => buildTagMap(catalog.items), [catalog.items])
  const COMMUNITY_KEY = useMemo(() => normalizeTagKey('Community'), [])

  const items = useMemo(() => {
    const out = []
    for (const group of catalog.groups || []) {
      const variants = group.variants.filter(variant => !isIncompleteSong(variant))
      const display = selectedLanguage && chooseSongChart(variants, {
        language: selectedLanguage,
        rank: variant => q.trim() ? searchSongs([variant], q)[0]?.score ?? Infinity : 0,
      })
      for (const chart of selectedLanguage ? (display ? [display] : []) : variants) {
        const { keys, labels } = canonicalizeTags(chart.tags || [], tagMap)
        out.push({ ...chart, tags: labels, tagKeys: keys, languageCount: group.languages.length })
      }
    }

    // The signed-in user's personal drafts, baked into the same list (sorted +
    // searchable with everything else). A draft that's already been published
    // (published_song_id set) is hidden — its catalog twin already appears.
    for (const p of personalSongs) {
      const language = normalizeLanguageCode(p.language)
      if (p.published_song_id || (selectedLanguage && language !== selectedLanguage)) continue
      const { keys, labels } = canonicalizeTags(p.tags || [], tagMap)
      const authors = p.artist ? p.artist.split(/,\s*/).filter(Boolean) : []
      out.push({
        id: `p_${p.id}`,
        personalId: p.id,
        // Route through the viewer's read-only personal mode (?p=<id>).
        to: `/song/${p.slug || p.id}?p=${p.id}`,
        isPersonal: true,
        reviewStatus: p.status,
        title: p.title,
        originalKey: p.default_key || '',
        tags: labels,
        tagKeys: keys,
        authors,
        language,
        searchTags: p.tags || [],
        searchAuthors: authors,
        searchText: `${p.title} ${(p.tags || []).join(' ')} ${p.artist || ''}`.toLowerCase(),
        searchTitles: [p.title].filter(Boolean),
      })
    }
    return out
  }, [catalog.groups, selectedLanguage, tagMap, personalSongs, q])

  const navigationType = useNavigationType()
  const navigationTypeRef = useRef(navigationType)
  const pendingScrollRef = useRef(null)
  const scrollTopRef = useRef(0)

  const searchRef = useRef(null)
  const resultsRef = useRef(null)
  const trimmedQuery = q.trim()
  const allTags = useMemo(() => {
    const seen = new Set()
    const options = []
    for (const s of items) {
      for (const key of s.tagKeys || []) {
        if (!key || seen.has(key) || isHiddenTag(key)) continue
        seen.add(key)
        options.push({ key, label: tagMap.get(key) || tagLabelFromKey(key) })
      }
    }
    return options.sort((a, b) =>
      a.label.localeCompare(b.label, undefined, { sensitivity: 'base' })
    )
  }, [items, tagMap])

  const [selectedTags, setSelectedTags] = useState([])
  const [lyricsOn, setLyricsOn] = useState(false)
  const [communityOnly, setCommunityOnly] = useState(() => {
    try { return localStorage.getItem('pref:communityOnly') === '1' } catch { return false }
  })
  useEffect(() => {
    try { localStorage.setItem('pref:communityOnly', communityOnly ? '1' : '0') } catch {}
  }, [communityOnly])

  const [lyricsCache, setLyricsCache] = useState({})


  const selectedTagsKey = selectedTags.join('|')
  const tagPass = useCallback((s) => {
    if (!selectedTags.length) return true
    const tags = s.tagKeys || []
    return selectedTags.some((t) => tags.includes(t))
  }, [selectedTags])
  const communityPass = useCallback((s) => {
    if (!communityOnly) return true
    const tags = s.tagKeys || []
    return tags.includes(COMMUNITY_KEY)
  }, [communityOnly, COMMUNITY_KEY])

  // Lyrics aren't part of the song list; load them (one request) the first
  // time a lyrics search runs.
  useEffect(() => {
    if (!lyricsOn || trimmedQuery.length === 0) return
    const pending = items
      .filter(tagPass)
      .filter(communityPass)
      .filter((s) => !(s.id in lyricsCache))
    if (!pending.length) return

    let cancelled = false
    ensureSongContent(pending).then(() => {
      if (cancelled) return
      const next = {}
      // Drop inline chords so a phrase matches across them ("[G]Whatever may [D]pass").
      for (const s of pending) {
        next[s.id] = songContent(s).replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').normalize('NFC')
      }
      setLyricsCache((prev) => ({ ...prev, ...next }))
    })
    return () => { cancelled = true }
  // lyricsCache is intentionally omitted: this effect updates it, including it would loop.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lyricsOn, trimmedQuery, items, selectedTagsKey, communityOnly, tagPass, communityPass])

  const results = useMemo(() => {
    const scoreMap = new Map()
    let list

    if (trimmedQuery.length) {
      const rs = searchSongs(items, trimmedQuery)
      list = rs.map((r) => {
        scoreMap.set(r.item.id, r.score)
        return r.item
      })
    } else {
      list = items.slice()
    }

    list = list.filter(tagPass).filter(communityPass)

    if (lyricsOn && trimmedQuery.length) {
      const extra = items
        .filter(tagPass)
        .filter(communityPass)
        .filter((s) => {
          const txt = lyricsCache[s.id]
          return typeof txt === 'string' && songSearchIncludes(txt, trimmedQuery, s.language)
        })
      const byId = new Set(list.map((i) => i.id))
      for (const s of extra) {
        if (!byId.has(s.id)) list.push(s)
      }
    }

    const languageRank = songSearchLanguagePriority(trimmedQuery, trimmedQuery ? i18n.resolvedLanguage : preferredLanguage)
    if (!selectedLanguage) {
      const groups = new Map()
      for (const song of list) {
        const id = song.isPersonal ? song.id : catalog.groupByEntryId.get(song.id)
        const group = groups.get(id)
        if (group) group.push(song)
        else groups.set(id, [song])
      }
      list = Array.from(groups.values(), charts => chooseSongChart(charts, {
        preferred: preferredLanguage,
        rank: chart => (scoreMap.get(chart.id) ?? 5) * 10 + languageRank(chart.language),
      }))
    }

    list.sort((a, b) => {
      const as = scoreMap.has(a.id) ? scoreMap.get(a.id) : Number.POSITIVE_INFINITY
      const bs = scoreMap.has(b.id) ? scoreMap.get(b.id) : Number.POSITIVE_INFINITY
      if (as !== bs) return as - bs

      if (trimmedQuery && !selectedLanguage) {
        const byLanguage = languageRank(a.language) - languageRank(b.language)
        if (byLanguage) return byLanguage
      }
      return compareSongsByTitle(a, b)
    })

    return list
  }, [items, trimmedQuery, lyricsOn, lyricsCache, tagPass, communityPass, selectedLanguage, catalog.groupByEntryId, preferredLanguage, i18n.resolvedLanguage])
  const [activeIndex, setActiveIndex] = useState(-1)
  const optionRefs = useRef([])
  const resetRef = useRef(false)

  function onSearchKeyDown(e){
    if(e.key === 'Enter'){
      e.preventDefault()
      const c = resultsRef.current
      if(!c) return
      const containerRect = c.getBoundingClientRect()
      const links = c.querySelectorAll('a')
      for(const link of links){
        const rect = link.getBoundingClientRect()
        if(rect.bottom > containerRect.top && rect.top < containerRect.bottom){
          link.click()
          break
        }
      }
    } else if(e.key === 'Escape') {
      e.preventDefault()
      setQ('')
      searchRef.current?.focus()
    } else if(e.key === 'ArrowDown') {
      e.preventDefault()
      if(results.length === 0) return
      if (activeIndex === 0) {
        optionRefs.current[0]?.focus()
      } else {
        setActiveIndex(0)
      }
    } else if(e.key === 'ArrowUp') {
      e.preventDefault()
      if(results.length === 0) return
      const last = results.length - 1
      setActiveIndex(last)
    }
  }

  function onResultsKeyDown(e){
    if(e.key === 'ArrowDown'){
      e.preventDefault()
      setActiveIndex((i) => Math.min(i + 1, results.length - 1))
    } else if(e.key === 'ArrowUp'){
      e.preventDefault()
      setActiveIndex((i) => {
        if(i <= 0){
          searchRef.current?.focus()
          return -1
        }
        return i - 1
      })
    }
  }

  useEffect(() => {
    if (activeIndex >= 0) {
      if (resetRef.current) {
        resetRef.current = false
      } else {
        optionRefs.current[activeIndex]?.focus()
      }
    }
  }, [activeIndex])

  useEffect(() => {
    if (results.length > 0) {
      setActiveIndex(0)
      resetRef.current = true
    } else {
      setActiveIndex(-1)
    }
  }, [results])

  useEffect(() => {
    const nextQ = searchParams.get('q') || ''
    setQ(nextQ)
  }, [searchParams])

  useEffect(() => {
    function onKeyDown(e){
      if(e.key === '/' && document.activeElement !== searchRef.current){
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    try {
      const isDesktop = window.matchMedia && window.matchMedia('(min-width: 821px)').matches
      if (isDesktop) searchRef.current?.focus()
    } catch {}
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Keep scrollTopRef current so the cleanup below never reads a nulled-out DOM ref.
  useEffect(() => {
    const el = resultsRef.current
    if (!el) return
    const onScroll = () => { scrollTopRef.current = el.scrollTop }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (navigationTypeRef.current === 'POP') {
      const saved = sessionStorage.getItem('songs:scrollTop')
      if (saved) pendingScrollRef.current = Number(saved)
    }
    return () => {
      sessionStorage.setItem('songs:scrollTop', String(scrollTopRef.current))
    }
  }, [])

  // Double-RAF so grid layout is complete before we set scrollTop.
  useEffect(() => {
    if (pendingScrollRef.current !== null && items.length > 0) {
      const y = pendingScrollRef.current
      pendingScrollRef.current = null
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (resultsRef.current) resultsRef.current.scrollTop = y
      }))
    }
  }, [items])

  function toggleTag(key){
    setSelectedTags((prev) => prev.includes(key) ? prev.filter((x) => x!==key) : [...prev, key])
  }
  function clearTags(){ setSelectedTags([]) }

  optionRefs.current = []

  return (
    <div className="HomePage">
      <Helmet>
        <title>{SONGS_TITLE}</title>
        <meta name="description" content={SONGS_DESCRIPTION} />
        <meta name="keywords" content="worship chord sheets, worship lyrics, transposable charts, GraceChords" />
        <meta property="og:type" content="website" />
        <meta property="og:title" content={SONGS_TITLE} />
        <meta property="og:description" content={SONGS_DESCRIPTION} />
        <meta property="og:url" content={`${SITE_URL}/songs`} />
        <meta property="og:site_name" content="GraceChords" />
        <meta property="og:image" content={OG_IMAGE_URL} />
        <link rel="canonical" href={`${SITE_URL}/songs`} />
      </Helmet>
      <div className="HomeHeader">
        <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', gap:12, flexWrap:'wrap'}}>
          <h1 title={t('songs.titleTooltip')} style={{ marginBottom: 0 }}>{t('songs.title')}</h1>
          {languageChipCodes.length > 1 ? (
            <label className="gc-locale-picker">
              {t('songLanguages:libraryLanguage')}
              <select className="gc-locale-picker__select"
                value={allLanguages ? 'all' : languageChipCodes.includes(languagePreference) ? languagePreference : ''}
                onChange={event => setLibraryLanguage(event.target.value)}>
                <option value="">{t('songLanguages:followApp')} · {getLanguageChipLabel(resolveLibrarySongLanguage(languageChipCodes, '', i18n.resolvedLanguage))}</option>
                <option value="all">{t('songLanguages:allLanguages')}</option>
                {languageChipCodes.map(code => <option key={code} value={code}>{getLanguageChipLabel(code)}</option>)}
              </select>
            </label>
          ) : null}
        </div>

        <div className="gc-card" style={{display:'grid', gap:10}}>
          <Input
            id="search"
            type="search"
            ref={searchRef}
            value={q}
            onChange={(e)=> setQ(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder={t('songs.searchPlaceholder')}
            aria-label={t('songs.searchAria')}
          />
          <div className="row" style={{gap:8, alignItems:'center'}}>
            <label className="row" style={{gap:8, alignItems:'center'}}>
              <input
                type="checkbox"
                checked={lyricsOn}
                onChange={(e)=> setLyricsOn(e.target.checked)}
              />
              <span className="meta" title={t('songs.lyricsContainTooltip')}>{t('songs.lyricsContain')}</span>
            </label>
            <label className="row" style={{gap:8, alignItems:'center'}}>
              <input
                type="checkbox"
                checked={communityOnly}
                onChange={(e)=> setCommunityOnly(e.target.checked)}
              />
              <span className="meta" title={t('songs.communitySetlistTooltip')}>{t('songs.communitySetlist')}</span>
            </label>
          </div>

          <div className="row">
            <div className="tagbar">
              <Chip variant="filter" selected={selectedTags.length===0} onClick={clearTags}>{t('songs.all')}</Chip>
              {allTags.map((tag) => (
                <Chip
                  key={tag.key}
                  variant="filter"
                  selected={selectedTags.includes(tag.key)}
                  onClick={() => toggleTag(tag.key)}
                >{tag.label}</Chip>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div
        className="HomeResults"
        role="region"
        ref={resultsRef}
        onKeyDown={onResultsKeyDown}
      >
        {songsError && items.length === 0 ? (
          <div className="home-empty-note" role="alert" style={{ marginTop: 'var(--space-4)' }}>
            <p>{t('songs.loadError')}</p>
            <Button onClick={retrySongs}>{t('songs.retry')}</Button>
          </div>
        ) : null}
        <div className="HomeGrid" role="listbox" aria-label={t('songs.resultsAria')} aria-busy={songsLoading}>
          {songsLoading && items.length === 0 ? Array.from({ length: 9 }, (_, i) => (
            <div key={i} className="gc-card gc-song-card home-skeleton" aria-hidden="true">
              <div className="gc-card__body">
                <div className="skeleton-line skeleton-line--title" />
                <div className="skeleton-line skeleton-line--meta" />
              </div>
            </div>
          )) : null}
          {results.map((s, i) => (
            <SongCard
              as={Link}
              key={s.id}
              to={s.to || `/song/${s.id}`}
              role="option"
              ref={(el) => (optionRefs.current[i] = el)}
              tabIndex={i === activeIndex ? 0 : -1}
              aria-selected={i === activeIndex}
              className={i === activeIndex ? 'active' : ''}
              title={s.title}
              rightSlot={personalBadge(s) || (languageChipCodes.length > 1 ? (
                <span className="gc-tag gc-tag--gray">
                  {getLanguageChipLabel(s.language)}
                  {s.languageCount > 1 ? ` · ${t('songLanguages:languages', { count: s.languageCount })}` : ''}
                </span>
              ) : null)}
              subtitle={(() => {
                const visible = filterDisplayTags(s.tags)
                return `${s.originalKey || '—'}${visible.length ? ` • ${visible.join(', ')}` : ''}`
              })()}
            />
          ))}


        </div>
      </div>
    </div>
  )
}
