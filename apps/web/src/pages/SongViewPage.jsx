import { containsHangul } from '../utils/media/hangulFonts'
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useParams, Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
// Subpath, not the package barrel: the barrel drags the ~54 KiB Bible reading
// plan JSON into the entry chunk.
import { fetchPersonalSongById } from '@gracechords/core/songs/personalSongsRepo'
import { supabase } from '../lib/supabase'
import { useTranslation } from 'react-i18next'
import StarButton from '../components/song/StarButton'
import YouTubeFacade from '../components/song/YouTubeFacade'
import { Helmet } from 'react-helmet-async'
import { stepsBetween, transposeSymPrefer } from '../utils/chordpro'
import { formatChord, formatKeyDisplay } from '../utils/chordpro/solfege'
import { useChordStyle } from '../hooks/useSettings'
import { appendDisclaimerIfMissing } from '../utils/chordpro/disclaimer'
import KeySelector from '../components/KeySelector'
import { transposeInstrumental, formatInstrumental } from '../utils/songs/instrumental'
import { parseChordProOrLegacy } from '../utils/chordpro/parser'
import { normalizeSongInput } from '../utils/media/jpgPlanner'
// src/data/index.json is deprecated as a songs source; data now comes from Supabase via useSongs.
import { useSongs, useSongContent, prefetchSongContentBySlug } from '../hooks/useSongs'
import { DownloadIcon, MediaIcon, EyeIcon, OneColIcon, TwoColIcon } from '../components/Icons'
import PushToTelegramButton from '../components/PushToTelegramButton'
import { showToast } from '../utils/app/toast'
import { headOk, clearHeadCache } from '../utils/network/headCache'
import { smartPreviewAndShareJPG } from '../utils/media/smartPreviewAndShareJPG'
import Busy from '../components/Busy'
import { publicUrl } from '../utils/network/publicUrl'
import { Button, Card, Chip, IconButton, PageHeader, Toolbar } from '../components/ui/layout-kit'
import MobileActionSheet from '../components/ui/mobile/MobileActionSheet'
import MobileDock from '../components/ui/mobile/MobileDock'
import { buildChordRowsLayout } from '../utils/songs/chordLineLayout'
import {
  buildSongCatalog,
  getEntryById,
  getGroupByEntryId,
  getLanguageChipLabel,
  resolveGroupEntry,
} from '../utils/songs/songCatalog'
import { resolveSongRoute, SONG_SITE_URL, songPath, songSearchText } from '../utils/songs/songUrls'
import { filterDisplayTags } from '../utils/songs/tags'
import { countFeatureUse, useSongOpenStats } from '../lib/songStats'

// Lazy-loaded heavy modules
let pdfLibPromise
let imageLibPromise

const SITE_URL = SONG_SITE_URL
const OG_IMAGE_URL = `${SITE_URL}/favicon.ico`

function buildSongSeo(entry, parsed, id){
  const slugFromFile = entry?.filename ? entry.filename.replace(/\.chordpro$/, '') : ''
  const routeSlug = entry?.id || id || slugFromFile || 'song'
  const titleRaw = (parsed?.meta?.title || entry?.title || routeSlug || 'Song') || 'Song'
  const title = String(titleRaw).trim() || 'Song'
  const { pageTitle, description: descriptionBase } = songSearchText(title, entry?.language)
  const tags = Array.isArray(entry?.tags) ? entry.tags : []
  const isIcpSong = tags.some(t => (String(t || '')).toLowerCase() === 'icp')
  const description = isIcpSong && (!entry?.language || entry.language === 'en')
    ? `${descriptionBase} Frequently used in InterCP International (ICP) worship and missions contexts.`
    : descriptionBase
  const keywordParts = [
    `${title} chords`,
    `${title} lyrics`,
    'worship chord chart',
    'GraceChords'
  ]
  if (isIcpSong) {
    keywordParts.push(
      `${title} ICP`,
      `${title} InterCP`,
      `${title} Intercorp`,
      `${title} InterCP International`,
      'InterCP worship',
      'ICP worship song'
    )
  }
  const keywords = keywordParts.join(', ')
  const url = `${SITE_URL}${songPath(entry || { id: routeSlug })}`
  const authors = Array.isArray(entry?.authors) ? entry.authors.filter(Boolean) : []
  const names = authors.length ? authors.join(', ') : ''
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'MusicComposition',
    name: title,
    inLanguage: entry?.language || 'en',
    url,
    isFamilyFriendly: true,
    publisher: 'GraceChords'
  }
  if (names) {
    ld.lyricist = names
    ld.composer = names
  }
  if (isIcpSong) {
    ld.isPartOf = {
      '@type': 'Organization',
      name: 'InterCP International',
      alternateName: ['InterCP', 'Intercorp', 'ICP']
    }
  }
  return { pageTitle, description, keywords, url, ld, ogImage: OG_IMAGE_URL, isIcpSong }
}

export default function SongView(){
  const { t } = useTranslation(['song', 'songLanguages'])
  const { id: routeSlug, language } = useParams()
  const { pathname, search, hash } = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const requestedKey = searchParams.get('toKey')
  const explicitKey = useRef(requestedKey)
  const personalParam = searchParams.get('p')
  const { songs, loading: songsLoading } = useSongs()
  const chordStyle = useChordStyle()
  const SONG_CATALOG = useMemo(() => buildSongCatalog(songs), [songs])
  const routedSong = useMemo(() => resolveSongRoute(songs, pathname), [songs, pathname])
  const catalogEntry = getEntryById(SONG_CATALOG, routedSong?.id || (!language ? routeSlug : null))
  const id = catalogEntry?.id || routeSlug
  useEffect(() => {
    if (!catalogEntry?.publicPath || personalParam || pathname === catalogEntry.publicPath) return
    navigate(`${catalogEntry.publicPath}${search}${hash}`, { replace: true })
  }, [catalogEntry, hash, navigate, pathname, personalParam, search])
  // Lyrics aren't in the song list. Start fetching this song's by its URL slug
  // right away, in parallel with the list, then make sure by dbId once known.
  useEffect(() => {
    if (!language || catalogEntry) prefetchSongContentBySlug(id)
  }, [catalogEntry, id, language])
  useSongContent(catalogEntry ? [catalogEntry] : [])

  // Read-only personal draft mode: /song/...?p=<personal_songs.id>. Fetched
  // per-view (owner-scoped by RLS); synthesized into the same entry shape the
  // page renders from, but marked so public-only actions are hidden.
  const [personalRow, setPersonalRow] = useState(null)
  useEffect(() => {
    if (!personalParam) { setPersonalRow(null); return }
    let alive = true
    fetchPersonalSongById(supabase, personalParam)
      .then((row) => { if (alive) setPersonalRow(row || null) })
      .catch(() => { if (alive) setPersonalRow(null) })
    return () => { alive = false }
  }, [personalParam])

  const personalEntry = useMemo(() => {
    if (!personalRow) return null
    return {
      id: personalRow.slug || personalRow.id,
      dbId: null,
      title: personalRow.title,
      originalKey: personalRow.default_key || '',
      tags: Array.isArray(personalRow.tags) ? personalRow.tags : [],
      authors: personalRow.artist ? personalRow.artist.split(/,\s*/).filter(Boolean) : [],
      language: personalRow.language || 'en',
      chordpro_content: personalRow.chordpro_content || '',
      filename: '',
      isPersonal: true,
      reviewStatus: personalRow.status,
    }
  }, [personalRow])

  const entry = personalEntry || catalogEntry
  const isPersonal = !!personalEntry
  // Song Stats: a song kept on screen 15s+ counts as an open (invisible).
  useSongOpenStats(isPersonal ? personalRow?.id : entry?.dbId, isPersonal ? 'personal' : 'catalog')
  const translationGroup = useMemo(() => getGroupByEntryId(SONG_CATALOG, id), [SONG_CATALOG, id])
  const translationLanguages = translationGroup?.languages || []
  const [parsed, setParsed] = useState(null)
  const [toKey, setToKey] = useState('C')
  const [showChords, setShowChords] = useState(true)
  const [twoColsView, setTwoColsView] = useState(() => {
    try {
      const saved = localStorage.getItem('songView:twoCols')
      if (saved === null) return true
      return saved === '1'
    } catch {
      return true
    }
  })
  const [err, setErr] = useState('')
  const [hasPptx, setHasPptx] = useState(false)
  const [pptxUrl, setPptxUrl] = useState('')
  const [jpgDisabled, setJpgDisabled] = useState(false)
  const [imageLibPromiseState, setImageLibPromiseState] = useState(imageLibPromise)
  const jpgAlerted = useRef(false)
  const [busy, setBusy] = useState(false)
  const lastPlan = useRef(null)
  const [isNarrow, setIsNarrow] = useState(() => {
    try { return window.innerWidth < 600 } catch { return false }
  })
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false)
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false)
  const mobileDockRef = useRef(null)
  const [mobileDockHeight, setMobileDockHeight] = useState(96)
  const songSeo = buildSongSeo(entry, parsed, id)
  const songLdJson = JSON.stringify(songSeo.ld || {})
  const mediaYoutube = parsed?.meta?.youtube || parsed?.meta?.meta?.youtube || entry?.youtube || ''
  const baseKey = parsed?.meta?.key || parsed?.meta?.originalkey || entry?.originalKey || 'C'


  useEffect(() => {
    function onResize(){
      try { setIsNarrow(window.innerWidth < 600) } catch {}
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    if (!isNarrow && mobileActionsOpen) setMobileActionsOpen(false)
  }, [isNarrow, mobileActionsOpen])

  useEffect(() => {
    if (!isNarrow) return
    const el = mobileDockRef.current
    if (!el) return
    const update = () => {
      try { setMobileDockHeight(el.offsetHeight || 96) } catch {}
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [isNarrow])

  const loadPdfLib = () => {
    if (!pdfLibPromise) {
      pdfLibPromise = import('../utils/pdf_mvp')
    }
    return pdfLibPromise
  }
  const loadImageLib = () => {
    if (!imageLibPromise) {
      imageLibPromise = import('../utils/media/image')
      setImageLibPromiseState(imageLibPromise)
    }
    return imageLibPromise
  }

  // parse chordpro content from DB (no static-file fetch needed)
  useEffect(()=>{
    if(!entry?.chordpro_content) return
    setErr('')
    setParsed(null)
    try {
      const doc = parseChordProOrLegacy(entry.chordpro_content)
      const blocks = (doc.sections || []).map((sec) => ({
        section: sec.label,
        lines: (sec.lines || []).map((ln) => {
          if (ln.instrumental) {
            return {
              type: 'instrumental',
              text: '',
              chords: [],
              comment: false,
              instrumental: ln.instrumental,
            };
          }
          if (ln.comment) {
            return {
              type: 'comment',
              text: ln.comment,
              chords: [],
              comment: true,
            };
          }
          return {
            type: 'lyric',
            text: ln.lyrics || '',
            chords: ln.chords || [],
            comment: false,
          };
        }),
      }))
      const p = { meta: doc.meta, blocks }
      setParsed(p)
      const baseKey = p?.meta?.key || p?.meta?.originalkey || entry.originalKey || 'C'
      explicitKey.current = requestedKey
      setToKey(requestedKey && /^[A-G][#b]?m?$/.test(requestedKey) ? requestedKey : baseKey)
      const lineCount = blocks.reduce((s,b)=> s + (b.lines?.length || 0), 0)
      const needsCheck = blocks.length > 1 && lineCount > 40
      setJpgDisabled(needsCheck)
      if (needsCheck) loadImageLib()
    } catch(err){
      console.error(err)
      showToast(`Parse error in "${entry.title}". Check ChordPro syntax.`)
      setErr('Failed to parse song')
    }
  }, [entry?.chordpro_content, entry?.title, entry?.originalKey, requestedKey])

  // check for PPTX slides
  useEffect(() => {
    if (!entry) return
    setHasPptx(false)
    const slug = entry.filename.replace(/\.chordpro$/, '')
    const url = publicUrl(`pptx/${slug}.pptx`)
    setPptxUrl(url)
    let cancelled = false
    async function check(){
      const ok = await headOk(`${url}?exists`, entry.id)
      if (cancelled || !ok) return
      setHasPptx(true)
    }
    check()
    return () => { cancelled = true; clearHeadCache(entry.id) }
  }, [entry])

  // keyboard shortcuts: [ down, ] up
  useEffect(() => {
    function onKey(e){
      const tag = (e.target && e.target.tagName) || ''
      if (/INPUT|TEXTAREA|SELECT/.test(tag)) return
      if (e.key === '[') { e.preventDefault(); setToKey(k => transposeSymPrefer(k, -1, /b/.test(String(baseKey)))) }
      if (e.key === ']') { e.preventDefault(); setToKey(k => transposeSymPrefer(k, +1, /b/.test(String(baseKey)))) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [baseKey])


  // JPG single-page guard – only runs once layout/image libs are loaded
  useEffect(() => {
    if (!parsed) return
    if (!imageLibPromiseState) return
    let cancelled = false
    async function check() {
      const ok = await checkJpgSupport()
      if (cancelled) return
      setJpgDisabled(!ok)
    }
    check()
    return () => { cancelled = true }
    // checkJpgSupport closes over buildSong/loadImageLib which are recreated each render;
    // refire is gated by parsed/toKey/imageLibPromiseState only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsed, toKey, imageLibPromiseState])

  const helmet = (
    <Helmet>
      <title>{songSeo.pageTitle}</title>
      <meta name="description" content={songSeo.description} />
      {songSeo.keywords ? <meta name="keywords" content={songSeo.keywords} /> : null}
      <meta property="og:type" content="website" />
      <meta property="og:site_name" content="GraceChords" />
      <meta property="og:title" content={songSeo.pageTitle} />
      <meta property="og:description" content={songSeo.description} />
      <meta property="og:url" content={songSeo.url} />
      <meta property="og:image" content={songSeo.ogImage} />
      {catalogEntry && !personalParam && <link rel="canonical" href={songSeo.url} />}
      {!personalParam && catalogEntry?.alternates?.map(({ language, path }) => (
        <link key={language} rel="alternate" hrefLang={language} href={`${SITE_URL}${path}`} />
      ))}
      <script type="application/ld+json">{songLdJson}</script>
    </Helmet>
  )

  if(!entry){
    // Don't flash "not found" while the catalog or a personal draft is still
    // being fetched.
    if (songsLoading || (personalParam && !personalRow)) {
      return (
        <div className="container">
          {helmet}
          <Busy busy />
        </div>
      )
    }
    return (
      <div className="container">
        {helmet}
        <p>Song not found. <Link to="/">Back</Link></p>
      </div>
    )
  }
  if(err){
    return (
      <div className="container">
        {helmet}
        <p style={{color:'#b91c1c'}}>{t('errorPrefix', { message: err })}</p>
        <p>Check that <code>public/songs/{entry.filename}</code> exists and is copied to <code>docs/songs/</code> after build.</p>
      </div>
    )
  }
  if(!parsed){
    return (
      <div className="container">
        {helmet}
        <p>{t('loading')}</p>
      </div>
    )
  }

  const slug = entry.filename.replace(/\.chordpro$/, '')
  const title = parsed?.meta?.title || entry.title || slug
  const steps = stepsBetween(baseKey, toKey)
  const baseRootRaw = (String(baseKey).match(/^([A-G][#b]?)/) || [,''])[1]
  const preferFlat = !!(baseRootRaw && /b$/.test(baseRootRaw))

  const buildSong = () => normalizeSongInput({
    title,
    key: formatKeyDisplay(toKey, chordStyle),
    capo: parsed?.meta?.capo,
    lyricsBlocks: (parsed.blocks || []).map(b => ({
      section: b.section,
      lines: (b.lines || []).map(ln => {
        if (ln.instrumental) {
          return {
            instrumental: transposeInstrumental(ln.instrumental, steps, preferFlat, { style: chordStyle }),
          }
        }
        if (ln.comment) {
          return {
            plain: ln.text,
            chordPositions: [],
            comment: ln.text,
          }
        }
        return {
          plain: ln.text,
          chordPositions: (ln.chords || []).map(c => ({ sym: formatChord(transposeSymPrefer(c.sym, steps, preferFlat), { style: chordStyle }), index: c.index })),
        }
      })
    }))
  })

  async function checkJpgSupport(showAlert = false) {
    const song = buildSong()
    const { planSongForJpg, ensureCanvasFontsForSong } = await loadImageLib()
    const fonts = await ensureCanvasFontsForSong(containsHangul(song))
    const res = planSongForJpg(song, { fonts, lyricFamily: fonts.lyricFamily, chordFamily: fonts.chordFamily })
    lastPlan.current = res?.plan || null
    const pages = res?.summary?.pages ?? res?.plan?.layout?.pages?.length ?? 99
    const ok = res?.error !== 'MULTI_PAGE' && pages <= 1
    if (!ok && showAlert && !jpgAlerted.current) {
      alert('JPG export supports single-page songs only for now.')
      jpgAlerted.current = true
    }
    return ok
  }

  function prefetchPdf() { loadPdfLib() }
  function prefetchJpg() {
    loadImageLib().then(() => {
      if (parsed) checkJpgSupport(false).then(ok => setJpgDisabled(!ok))
    })
  }

  async function handleDownloadPdf(){
    setBusy(true)
    try {
      const { downloadSingleSongPdf } = await loadPdfLib()
      const res = await downloadSingleSongPdf(buildSong(), { lyricSizePt: 16 })
      countFeatureUse('pdf_export')
      lastPlan.current = res?.plan || null
    } finally {
      setBusy(false)
    }
  }

  async function handleDownloadJpg(){
    const ok = await checkJpgSupport(true)
    if (!ok) return
    const { downloadSingleSongJpg } = await loadImageLib()
    const slug = entry.filename.replace(/\.chordpro$/, '')
    try {
      const res = await downloadSingleSongJpg(buildSong(), { slug, plan: lastPlan.current })
      if (res?.plan) {
        lastPlan.current = res.plan
      }
      if (res?.error === 'MULTI_PAGE') {
        return
      }
      if (res?.blob) {
        await smartPreviewAndShareJPG(res.blob, res.filename || `${slug}.jpg`)
        countFeatureUse('image_export')
      }
    } catch (err) {
      console.error(err)
      showToast('Failed to prepare JPG export.')
    }
  }

  function handleDownloadChordPro() {
    const raw = entry?.chordpro_content || ''
    const content = appendDisclaimerIfMissing(raw)
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${slug}.pro`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  async function handleDownloadPptx() {
    if (!pptxUrl) return
    try {
      const res = await fetch(pptxUrl)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const objectUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = objectUrl
      a.download = `${slug}.pptx`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(objectUrl)
    } catch (err) {
      console.error('PPTX download failed', err)
      showToast('Failed to download PPTX')
    }
  }

  function handleLanguageSelect(language){
    if (!translationGroup) return
    const next = resolveGroupEntry(translationGroup, language)
    if (!next) return
    if (next.id !== entry?.id) {
      const keyQuery = explicitKey.current ? `?toKey=${encodeURIComponent(explicitKey.current)}` : ''
      navigate(`${songPath(next)}${keyQuery}`)
    }
  }

  function toggleColumns(){
    const next = !twoColsView
    setTwoColsView(next)
    try { localStorage.setItem('songView:twoCols', next ? '1' : '0') } catch {}
  }

  const editHref = personalParam ? `/portal/editor?p=${personalParam}` : null

  const visibleTags = filterDisplayTags(entry?.tags)
  const desktopToolbar = !isNarrow ? (
    <Toolbar className="gc-song-toolbar">
      <div className="gc-toolbar__group">
        <KeySelector
          baseKey={baseKey}
          valueKey={toKey}
          onChange={(full) => { explicitKey.current = full; setToKey(full) }}
          aria-label={t('pages:setlist.keyFor', { title })}
        />
        <IconButton
          variant={twoColsView ? 'primary' : 'secondary'}
          aria-label={twoColsView ? t('useOneColumn') : t('useTwoColumns')}
          title={twoColsView ? t('useOneColumn') : t('useTwoColumns')}
          onClick={toggleColumns}
        >
          {twoColsView ? <OneColIcon /> : <TwoColIcon />}
        </IconButton>
        <IconButton
          variant={showChords ? 'primary' : 'secondary'}
          aria-label={t('toggleChords')}
          title={t('toggleChords')}
          aria-pressed={showChords}
          onClick={() => setShowChords(v => !v)}
        >
          <EyeIcon />
        </IconButton>
      </div>
      <div className="gc-toolbar__actions">
        {isPersonal ? (
          <Button variant="primary" as={Link} to={editHref} leftIcon={<EyeIcon />} title="Edit song">
            Edit
          </Button>
        ) : (<>
        <div className="gc-download-menu">
          <Button
            variant="primary"
            leftIcon={<DownloadIcon />}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setDownloadMenuOpen(v => !v) }}
            onMouseEnter={prefetchPdf}
            onFocus={prefetchPdf}
            loading={busy}
            title="Download"
            aria-haspopup="true"
            aria-expanded={downloadMenuOpen}
          >
            Download
          </Button>
          {downloadMenuOpen && (
            <>
              <button
                type="button"
                className="gc-download-menu__backdrop"
                aria-hidden="true"
                tabIndex={-1}
                onClick={() => setDownloadMenuOpen(false)}
              />
              <div className="gc-download-menu__panel" role="menu" aria-label="Download options">
                <button
                  type="button"
                  role="menuitem"
                  className="gc-download-menu__item"
                  onClick={(e) => { e.preventDefault(); handleDownloadPdf(); setDownloadMenuOpen(false) }}
                  onMouseEnter={prefetchPdf}
                >
                  <DownloadIcon /> PDF
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="gc-download-menu__item"
                  disabled={jpgDisabled}
                  title={jpgDisabled ? 'JPG only supports single-page songs' : undefined}
                  onClick={(e) => { e.preventDefault(); handleDownloadJpg(); setDownloadMenuOpen(false) }}
                  onMouseEnter={prefetchJpg}
                >
                  <DownloadIcon /> JPG
                </button>
                {hasPptx && (
                  <button
                    type="button"
                    role="menuitem"
                    className="gc-download-menu__item"
                    onClick={(e) => { e.preventDefault(); handleDownloadPptx(); setDownloadMenuOpen(false) }}
                  >
                    <DownloadIcon /> PPTX
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="gc-download-menu__item"
                  onClick={(e) => { e.preventDefault(); handleDownloadChordPro(); setDownloadMenuOpen(false) }}
                >
                  <DownloadIcon /> ChordPro
                </button>
              </div>
            </>
          )}
        </div>
        <Button
          variant="primary"
          as={Link}
          to={`/worship/${entry.id}?toKey=${encodeURIComponent(toKey)}`}
          leftIcon={<MediaIcon />}
          title={t('worshipMode')}
        >
          {t('worshipMode')}
        </Button>
        </>)}
        {entry?.dbId ? (
          <PushToTelegramButton
            items={[{ song_id: entry.dbId, key: toKey }]}
            context="song"
            className="gc-btn--telegram"
          />
        ) : null}
        {/^https:\/\//i.test(entry?.gracetracks_url || '') && (
          <a
            href={entry.gracetracks_url}
            target="_blank"
            rel="noopener noreferrer"
            className="gc-btn gc-btn--ghost"
          >
            🎚 Practice on GraceTracks
          </a>
        )}
      </div>
    </Toolbar>
  ) : null

  return (
    <div className="container" style={isNarrow ? { paddingBottom: `calc(${mobileDockHeight}px + var(--space-2))` } : undefined}>
      {helmet}
      <Busy busy={busy} />
      <PageHeader
        title={
          <div className="gc-song-title-row">
            <span>{title}</span>
            {translationLanguages.length > 1 ? (
              <select
                className="gc-locale-picker__select"
                aria-label={t('songLanguages:chartLanguage')}
                value={entry.language}
                onChange={event => handleLanguageSelect(event.target.value)}
              >
                {translationGroup.variants.map(chart => (
                  <option key={chart.id} value={chart.language}>
                    {getLanguageChipLabel(chart.language)} · {chart.title}
                  </option>
                ))}
              </select>
            ) : entry?.language ? (
              <span className="gc-tag gc-tag--gray">{getLanguageChipLabel(entry.language)}</span>
            ) : null}
            {isPersonal ? (
              <span className="gc-tag gc-tag--gray">
                {entry.reviewStatus === 'submitted' ? 'Pending review' : 'Personal draft'}
              </span>
            ) : (
              <StarButton songId={entry?.dbId} />
            )}
          </div>
        }
        subtitle={
          <span className="gc-song-meta">
            <span>{`Key: ${baseKey}${parsed?.meta?.capo ? ` • Capo: ${parsed.meta.capo}` : ''}`}</span>
            {visibleTags.map(tag => (
              <Chip key={tag} variant="tag">{tag}</Chip>
            ))}
          </span>
        }
      >
        {desktopToolbar}
      </PageHeader>

      <Card
        lang={entry.language}
        className={`songpage__sheet ${(!isNarrow && twoColsView) ? 'songpage__sheet--two' : ''}`.trim()}
      >
        {(parsed.blocks || []).map((block, bi)=> (
          <div key={bi} className="songpage__block">
            <div className="section">{block.section ? `[${block.section}]` : ''}</div>
                        {(block.lines || []).map((ln, li) => {
                                const key = `${bi}-${li}`
                                if (ln.instrumental) {
                                        if (!showChords) return null
                                        return (
                                                <InstrumentalLine
                                                        key={key}
                                                        spec={ln.instrumental}
                                                        steps={steps}
                                                        preferFlat={preferFlat}
                                                        split={!isNarrow && twoColsView}
                                                />
                                        )
                                }
                                const plain = ln.text || ''
                                if (ln.comment) {
                                        return <div key={key} className="comment">{plain}</div>
                                }
                                const hasChords = !!(ln.chords && ln.chords.length)
                                if (!hasChords && isSectionLabel(plain)) {
                                        return <div key={key} className="section">[{plain.toUpperCase()}]</div>
                                }
                                return (
                                        <MeasuredLine
                                                key={key}
                                                plain={plain}
                                                chords={ln.chords || []}
                                                steps={steps}
                                                showChords={showChords}
                                                preferFlat={preferFlat}
                                                chordStyle={chordStyle}
                                        />
                                )
                        })}
          </div>
        ))}
      </Card>

      {(() => {
        const ytId = mediaYoutube ? extractYouTubeId(mediaYoutube) : null
        if (!ytId) return null
        return (
          <div className="gc-ref-video">
            <div className="media__label">Reference Video</div>
            <div className="media__frame">
              <YouTubeFacade videoId={ytId} title="Reference Video" />
            </div>
          </div>
        )
      })()}
      {/* Mobile action bar */}
      {isNarrow && (
        <MobileDock ref={mobileDockRef} role="group" aria-label="Song actions">
          <KeySelector
            baseKey={baseKey}
            valueKey={toKey}
            onChange={(full) => { explicitKey.current = full; setToKey(full) }}
            title="Key"
            aria-label={t('pages:setlist.keyFor', { title })}
            style={{ minWidth: 76, padding:'6px 8px', borderRadius:6 }}
          />
          <IconButton label={t('toggleChords')} onClick={()=> setShowChords(v=>!v)} title={t('toggleChords')}><EyeIcon /></IconButton>
          {!isPersonal && (<>
            <Button variant="primary" iconOnly leftIcon={<DownloadIcon />} onClick={() => setMobileActionsOpen(true)} title="Download" aria-label="Download">Download</Button>
            <Button variant="primary" iconOnly as={Link} to={`/worship/${entry.id}?toKey=${encodeURIComponent(toKey)}`} leftIcon={<MediaIcon />} title="Worship Mode" aria-label="Worship Mode">Worship</Button>
          </>)}
          {entry?.dbId ? (
            <PushToTelegramButton
              items={[{ song_id: entry.dbId, key: toKey }]}
              context="song"
              iconOnly
              title="Send to Telegram"
              className="gc-btn--telegram"
            />
          ) : null}
        </MobileDock>
      )}
      <MobileActionSheet
        open={mobileActionsOpen}
        onClose={() => setMobileActionsOpen(false)}
        title="Download"
      >
        <div className="gc-mobile-actions">
          <Button
            variant="primary"
            leftIcon={<DownloadIcon />}
            onClick={(e)=>{ e.preventDefault(); handleDownloadPdf(); setMobileActionsOpen(false) }}
            title="Download PDF"
          >
            PDF
          </Button>
          <Button
            leftIcon={<DownloadIcon />}
            disabled={jpgDisabled}
            onClick={(e)=>{ e.preventDefault(); handleDownloadJpg(); setMobileActionsOpen(false) }}
            title={jpgDisabled ? 'JPG only supports single-page songs' : 'Download JPG'}
          >
            JPG
          </Button>
          {hasPptx ? (
            <Button
              onClick={(e) => { e.preventDefault(); handleDownloadPptx(); setMobileActionsOpen(false) }}
              leftIcon={<DownloadIcon />}
              aria-label="Download PPTX"
              title="Download PPTX"
            >
              PPTX
            </Button>
          ) : null}
          <Button
            leftIcon={<DownloadIcon />}
            onClick={(e) => { e.preventDefault(); handleDownloadChordPro(); setMobileActionsOpen(false) }}
            title="Download ChordPro"
          >
            ChordPro
          </Button>
        </div>
      </MobileActionSheet>
    </div>
  )
}

/* ---------- Helpers ---------- */

// Extract a canonical 11-char YouTube video ID from common URL forms.
// Accepts:
//  - youtu.be/<id>
//  - (subdomain.)youtube.com/watch?v=<id>
//  - (subdomain.)youtube.com/{embed|shorts|live}/<id>
// Rejects lookalike hosts (e.g., notyoutube.com) and overlong inputs.
function extractYouTubeId(input = '') {
  const raw = String(input)
  if (raw.length > 200) return null
  const s = raw.trim()
  const ID = /^[a-zA-Z0-9_-]{11}$/
  if (ID.test(s)) return s

  try {
    const u = new URL(s)
    const host = u.hostname.toLowerCase()
    const h = host.replace(/^www\./, '')
    const isYouTube = (h === 'youtube.com') || h.endsWith('.youtube.com')
    const isYoutuBe = (h === 'youtu.be')
    // youtu.be/<id>
    if (isYoutuBe) {
      const id = u.pathname.split('/').filter(Boolean)[0]
      if (ID.test(id)) return id
    }
    // youtube.com (and subdomains)
    if (isYouTube) {
      // /watch?v=<id>
      const v = u.searchParams.get('v')
      if (ID.test(v)) return v
      // /embed/<id>  /shorts/<id>  /live/<id>
      const parts = u.pathname.split('/').filter(Boolean)
      const ix = parts.findIndex(p => ['embed', 'shorts', 'live'].includes(p))
      if (ix >= 0 && ID.test(parts[ix + 1])) return parts[ix + 1]
    }
  } catch { /* not a URL */ }

  return null
}


function isSectionLabel(text = '') {
  const s = String(text).trim()
  return /^(?:verse(?:\s*\d+)?|chorus|bridge|tag|pre[-\s]?chorus|intro|outro|ending|refrain)\s*\d*$/i.test(s)
}


function InstrumentalLine({ spec, steps, split, preferFlat }) {
  const inst = transposeInstrumental(spec, steps, preferFlat)
  const rows = formatInstrumental(inst, { split })
  if (!rows.length) return null
  return (
    <div style={{ marginBottom: 10 }}>
      {rows.map((line, idx) => (
        <div
          key={idx}
          style={{
            whiteSpace: 'pre',
            fontFamily: 'var(--gc-font-chords)',
            fontWeight: 700,
            fontSize: 'inherit',
            lineHeight: 1.35,
          }}
        >
          {line}
        </div>
      ))}
    </div>
  )
}


function MeasuredLine({ plain, chords, steps, showChords, preferFlat, chordStyle = 'letters' }){
  const hostRef = useRef(null)
  const canvasRef = useRef(null)
  const [state, setState] = useState({ rows: [{ text: '', offsets: [] }], padTop: 0 })
  const [measureKey, setMeasureKey] = useState(0)

  // Layout effect, not a passive one: until this runs the line renders as one
  // row without chord padding. A passive effect can let that frame paint, then
  // every line grows and pushes the blocks below it (CLS ~0.12 on song pages).
  useLayoutEffect(()=>{
    if(!hostRef.current) return

    // Ensure canvas
    if(!canvasRef.current){
      const cv = document.createElement('canvas')
      cv.width = 1; cv.height = 1
      canvasRef.current = cv
    }
    const ctx = canvasRef.current.getContext('2d')

    // Grab computed styles from the visible lyrics node
    const lyr = hostRef.current.querySelector('.lyrics')
    if (!ctx || !lyr) {
      setState({ rows: [{ text: plain || '', offsets: [] }], padTop: 0 })
      return
    }
    const cs = window.getComputedStyle(lyr)

    // Lyrics font for width measurement
    const lyricFont = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    const hostW = hostRef.current.getBoundingClientRect().width || 0

    // Measure pixel offsets for each chord and resolve collisions
    const chordFamilyRaw = window.getComputedStyle(hostRef.current).getPropertyValue('--gc-font-chords')
    const chordFontFamily = chordFamilyRaw?.trim() || `'Fira Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
    const chordFontSize = cs.fontSize // match lyric size
    const chordFont = `${cs.fontStyle} 700 ${chordFontSize} ${chordFontFamily}`
    const measureLyric = (text = '') => {
      ctx.font = lyricFont
      return ctx.measureText(text).width
    }
    const measureChord = (text = '') => {
      ctx.font = chordFont
      return ctx.measureText(text).width
    }
    const rows = buildChordRowsLayout({
      plain,
      chords: showChords ? chords : [],
      width: hostW,
      measureLyric,
      measureChord,
      transposeSym: (sym) => formatChord(transposeSymPrefer(sym, steps, preferFlat), { style: chordStyle }),
      spaceWidth: measureLyric(' ') || 0,
    })

    // Estimate chord ascent to reserve vertical space
    ctx.font = chordFont
    const chordM = ctx.measureText('Mg')
    const chordAscent = chordM.actualBoundingBoxAscent || parseFloat(cs.fontSize) * 0.8

    const gap = 4
    const padTop = Math.ceil(chordAscent + gap) // reserve space above lyrics
    setState({ rows, padTop })
  }, [plain, chords, steps, showChords, preferFlat, chordStyle, measureKey])

  // Recalculate on container resize (orientation/viewport changes)
  useEffect(() => {
    const el = hostRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setMeasureKey(k => k + 1))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Fallback: window resize
  useEffect(() => {
    function onResize(){ setMeasureKey(k => k + 1) }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  return (
    <div ref={hostRef} style={{ marginBottom: 10 }}>
      {(state.rows || []).map((row, rowIndex) => (
        <div
          key={`${rowIndex}-${row.text}`}
          style={{ position:'relative', paddingTop: (showChords && row.offsets.length > 0) ? state.padTop : 0 }}
        >
          {showChords && row.offsets.length > 0 && (
            <div aria-hidden className="chord-layer" style={{position:'absolute', left:0, right:0, top:0}}>
              {row.offsets.map((c, i)=>(
                <span key={i} style={{
                  position:'absolute',
                  left: `${c.left}px`,
                  fontFamily: 'var(--gc-font-chords)',
                  fontWeight: 700
                }}>{c.sym}</span>
              ))}
            </div>
          )}
          <div className="lyrics" style={{ whiteSpace: 'pre' }}>{row.text || '\u00a0'}</div>
        </div>
      ))}
    </div>
  )
}

/* TitleStrip was used only for SongView; removed per request. */
