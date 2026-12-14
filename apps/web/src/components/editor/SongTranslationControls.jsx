import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { fetchSongList, fetchSongTranslations, getLanguageChipLabel, normalizeLanguageCode, saveSongTranslation } from '@gracechords/core'
import { Button, Input } from '../ui/layout-kit'
import { refreshSongCatalog, useSongs } from '../../hooks/useSongs'
import { supabase } from '../../lib/supabase'
import { showToast } from '../../utils/app/toast'
import { searchSongs } from '../../utils/songs/search'
import './song-editor-dialog.css'

export function newTranslationPath(slug) {
  return `/portal/editor/_new_?translationOf=${encodeURIComponent(slug)}`
}

export function TranslationSourcePicker({ value, onChange, disabled }) {
  const { t } = useTranslation('songLanguages')
  const { t: tCommon } = useTranslation('common')
  const { songs } = useSongs()
  const [query, setQuery] = useState('')
  const search = query.trim().normalize('NFC').toLowerCase()
  const selected = songs.find(song => song.dbId === value)
  const matches = search ? songs.filter(song => song.dbId !== value && [song.title, ...song.authors].some(
    text => text.normalize('NFC').toLowerCase().includes(search),
  )).slice(0, 30) : []
  const options = selected ? [selected, ...matches] : matches

  return (
    <div className="gc-toolbar">
      <Input type="search" value={query} onChange={event => setQuery(event.target.value)}
        aria-label={tCommon('search')} placeholder={tCommon('search')} disabled={disabled} />
      <select className="gc-locale-picker__select" aria-label={t('translations')} value={value}
        onChange={event => onChange(event.target.value)} disabled={disabled}>
        <option value="">—</option>
        {options.map(song => (
          <option key={song.dbId} value={song.dbId}>{song.title} · {getLanguageChipLabel(song.language)}</option>
        ))}
      </select>
    </div>
  )
}

function LinkTranslationDialog({ song, onLink, onClose }) {
  const { t } = useTranslation('songLanguages')
  const { t: tCommon } = useTranslation('common')
  const titleId = useId()
  const dialogRef = useRef(null)
  const searchRef = useRef(null)
  const [charts, setCharts] = useState(null)
  const [query, setQuery] = useState('')
  const [loadError, setLoadError] = useState('')
  const [sourceId, setSourceId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const dialog = dialogRef.current
    dialog.showModal()
    searchRef.current.focus()
    return () => dialog.close()
  }, [])

  useEffect(() => {
    let active = true
    fetchSongList(supabase, { columns: 'id, title, artist, language, song_group_id, search_titles' })
      .then(rows => {
        if (!active) return
        setCharts(rows.map(chart => ({
          ...chart,
          authors: chart.artist ? [chart.artist] : [],
          searchTitles: chart.search_titles,
        })))
      })
      .catch(err => { if (active) setLoadError(err.message) })
    return () => { active = false }
  }, [])

  const eligible = (charts || []).filter(chart => chart.id !== song?.id && (
    !song?.song_group_id || !chart.song_group_id
  ))
  const matches = (query.trim() ? searchSongs(eligible, query).map(({ item }) => item) : eligible).slice(0, 30)

  async function submit(event) {
    event.preventDefault()
    if (!sourceId || submitting) return
    setSubmitting(true)
    setError('')
    try {
      await onLink(sourceId)
      onClose()
    } catch (err) {
      setError(err.message)
      setSubmitting(false)
    }
  }

  return (
    <dialog ref={dialogRef} className="gc-song-editor-dialog" aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); if (!submitting) onClose() }}>
      <h2 id={titleId}>{t('linkExisting')}</h2>
      <form onSubmit={submit}>
        <div className="gc-song-editor-dialog__picker">
          <Input ref={searchRef} type="search" value={query} disabled={submitting}
            aria-label={tCommon('search')} placeholder={tCommon('search')}
            onChange={event => { setQuery(event.target.value); setSourceId('') }} />
          {loadError && <p role="alert">{loadError}</p>}
          {!charts && !loadError && <p role="status">{tCommon('loading')}</p>}
          {charts && !matches.length && <p role="status">{query.trim() ? t('pages:setlist.noSongsMatch', { query }) : t('pages:songbook.noSongsFound')}</p>}
          {matches.length > 0 && (
            <div className="gc-song-editor-dialog__results" role="group" aria-label={t('translations')}>
              {matches.map(chart => (
                <label key={chart.id}>
                  <input type="radio" name="translation-chart" value={chart.id} checked={chart.id === sourceId}
                    disabled={submitting} onChange={() => setSourceId(chart.id)} />
                  <span>{chart.title} · {getLanguageChipLabel(normalizeLanguageCode(chart.language))}{chart.artist ? ` · ${chart.artist}` : ''}</span>
                </label>
              ))}
            </div>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="gc-song-editor-dialog__actions">
          <Button disabled={submitting} onClick={onClose}>{tCommon('cancel')}</Button>
          <Button type="submit" variant="primary" loading={submitting} disabled={!sourceId}>{t('linkExisting')}</Button>
        </div>
      </form>
    </dialog>
  )
}

export default function SongTranslationControls({ song, setSong, onAdd, onSaveLinked, disabled, linkDisabled }) {
  const { t } = useTranslation('songLanguages')
  const [showPicker, setShowPicker] = useState(false)
  const [charts, setCharts] = useState([])
  const [busy, setBusy] = useState(false)
  const [groupRevision, setGroupRevision] = useState(0)
  const groupId = song?.song_group_id
  useEffect(() => {
    let active = true
    fetchSongTranslations(supabase, groupId, { includeDrafts: true })
      .then(rows => { if (active) setCharts(rows) })
      .catch(error => { if (active) showToast(error.message) })
    return () => { active = false }
  }, [groupId, groupRevision])

  async function link(id) {
    setBusy(true)
    try {
      if (id && song.song_group_id) {
        await saveSongTranslation(supabase, { sourceId: song.id, chartId: id })
        setGroupRevision(revision => revision + 1)
      } else {
        const updated = await saveSongTranslation(supabase, { sourceId: id, chartId: song.id })
        setSong(current => current?.id === song.id ? { ...current, song_group_id: updated.song_group_id } : current)
      }
      void refreshSongCatalog()
    } finally {
      setBusy(false)
    }
  }

  function linkExisting(id) {
    if (song) return link(id)
    setShowPicker(false)
    return onSaveLinked(id)
  }

  return (
    <section className="gc-editor-translation-actions" aria-label={t('translations')}>
      <div className="gc-editor-translation-actions__buttons">
        <Button size="sm" disabled={disabled || busy} onClick={onAdd}>{t('addTranslation')}</Button>
        <Button size="sm" disabled={disabled || busy || linkDisabled} onClick={() => setShowPicker(true)}>{t('linkExisting')}</Button>
        {groupId && (
          <Button size="sm" disabled={disabled || busy} onClick={() => link(null).catch(error => showToast(error.message))}>
            {t('unlink')}
          </Button>
        )}
      </div>
      {groupId && charts.filter(chart => chart.id !== song.id && chart.song_group_id === groupId).map(chart => (
        <Link key={chart.id} to={`/portal/editor/${encodeURIComponent(chart.slug)}`}>
          {getLanguageChipLabel(chart.language)} · {chart.title}
        </Link>
      ))}
      {showPicker && <LinkTranslationDialog song={song} onLink={linkExisting} onClose={() => setShowPicker(false)} />}
    </section>
  )
}
