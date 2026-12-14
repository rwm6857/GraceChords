import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { fetchSongTranslations, getLanguageChipLabel, saveSongTranslation } from '@gracechords/core'
import { Button, Input } from '../ui/layout-kit'
import { refreshSongCatalog, useSongs } from '../../hooks/useSongs'
import { supabase } from '../../lib/supabase'
import { showToast } from '../../utils/app/toast'

export function TranslationSourcePicker({ value, onChange, excludedId, ungroupedOnly = false, disabled }) {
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

export default function SongTranslationControls({ song, setSong }) {
  const { t } = useTranslation('songLanguages')
  const [sourceId, setSourceId] = useState('')
  const [charts, setCharts] = useState([])
  const [busy, setBusy] = useState(false)
  const [groupRevision, setGroupRevision] = useState(0)
  useEffect(() => {
    let active = true
    fetchSongTranslations(supabase, song.song_group_id, { includeDrafts: true })
      .then(rows => { if (active) setCharts(rows) })
      .catch(error => { if (active) showToast(error.message) })
    return () => { active = false }
  }, [song.song_group_id, groupRevision])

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
      setSourceId('')
      void refreshSongCatalog()
    } catch (error) {
      showToast(error.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="gc-card" aria-label={t('translations')}>
      <h2 className="gc-song-editor-form__section-title">{t('translations')}</h2>
      <div className="gc-toolbar">
        <Button as={Link} to={`/portal/editor/_new_?translationOf=${encodeURIComponent(song.slug)}`}>
          {t('addTranslation')}
        </Button>
        {song.song_group_id && <Button disabled={busy} onClick={() => link(null)}>{t('unlink')}</Button>}
      </div>
      {song.song_group_id && charts.filter(chart => chart.id !== song.id && chart.song_group_id === song.song_group_id).map(chart => (
        <p key={chart.id}>
          <Link to={`/portal/editor/${encodeURIComponent(chart.slug)}`}>
            {getLanguageChipLabel(chart.language)} · {chart.title}
          </Link>
        </p>
      ))}
      <TranslationSourcePicker value={sourceId} onChange={setSourceId} excludedId={song.id}
        ungroupedOnly={Boolean(song.song_group_id)} disabled={busy} />
      <Button disabled={busy || !sourceId} onClick={() => link(sourceId)}>{t('linkExisting')}</Button>
    </section>
  )
}
