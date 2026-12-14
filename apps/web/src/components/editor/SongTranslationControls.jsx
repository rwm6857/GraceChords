import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { fetchSongTranslations, getLanguageChipLabel, saveSongTranslation } from '@gracechords/core'
import { Button, Input } from '../ui/layout-kit'
import { refreshSongCatalog, useSongs } from '../../hooks/useSongs'
import { supabase } from '../../lib/supabase'
import { showToast } from '../../utils/app/toast'
import './song-editor-dialog.css'

export function newTranslationPath(slug) {
  return `/portal/editor/_new_?translationOf=${encodeURIComponent(slug)}`
}

export function TranslationSourcePicker({ value, onChange, excludedId, ungroupedOnly = false, disabled, inDialog = false }) {
  const { t } = useTranslation('songLanguages')
  const { t: tCommon } = useTranslation('common')
  const { songs } = useSongs()
  const [query, setQuery] = useState('')
  const search = query.trim().normalize('NFC').toLowerCase()
  const eligible = songs.filter(song => song.dbId !== excludedId && (!ungroupedOnly || !song.song_group_id))
  const selected = eligible.find(song => song.dbId === value)
  const matches = search ? eligible.filter(song => song.dbId !== value && [song.title, ...song.authors].some(
    text => text.normalize('NFC').toLowerCase().includes(search),
  )).slice(0, 30) : []
  const options = selected ? [selected, ...matches] : matches

  return (
    <div className={inDialog ? 'gc-song-editor-dialog__picker' : 'gc-toolbar'}>
      <Input type="search" value={query} onChange={event => setQuery(event.target.value)}
        aria-label={tCommon('search')} placeholder={tCommon('search')} disabled={disabled} autoFocus={inDialog} />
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
  const [sourceId, setSourceId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const dialog = dialogRef.current
    dialog.showModal()
    return () => dialog.close()
  }, [])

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
        <TranslationSourcePicker value={sourceId} onChange={setSourceId} excludedId={song?.id}
          ungroupedOnly={Boolean(song?.song_group_id)} disabled={submitting} inDialog />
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
