import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { fetchSongTranslations, getLanguageChipLabel, saveSongTranslation, songSearchIncludes, songSearchLanguagePriority } from '@gracechords/core'
import { Button, Input } from '../ui/layout-kit'
import { refreshSongCatalog, useSongs } from '../../hooks/useSongs'
import { supabase } from '../../lib/supabase'
import { showToast } from '../../utils/app/toast'

export function TranslationSourcePicker({ value, onChange, excludedId }) {
  const { t, i18n } = useTranslation('songLanguages')
  const { songs } = useSongs()
  const [query, setQuery] = useState('')
  const search = query.trim()
  const languageRank = songSearchLanguagePriority(search, i18n.resolvedLanguage)
  const options = songs.filter(song => song.dbId !== excludedId &&
    (song.dbId === value || (search && [song.title, ...song.authors].some(
      text => songSearchIncludes(text, search, song.language),
    )))).sort((a, b) => languageRank(a.language) - languageRank(b.language))
  const selected = options.find(song => song.dbId === value)
  const results = (selected ? [selected, ...options.filter(song => song !== selected)] : options).slice(0, 30)
  return (
    <div className="gc-toolbar">
      <Input type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label={t('linkExisting')}
        placeholder={t('linkExisting')} />
      <select className="gc-locale-picker__select" aria-label={t('translations')} value={value}
        onChange={event => onChange(event.target.value)}>
        <option value="">—</option>
        {results.map(song => (
          <option key={song.dbId} value={song.dbId}>{song.title} · {getLanguageChipLabel(song.language)}</option>
        ))}
      </select>
    </div>
  )
}

export default function SongTranslationControls({ song, onChange }) {
  const { t } = useTranslation('songLanguages')
  const [sourceId, setSourceId] = useState('')
  const [charts, setCharts] = useState([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    fetchSongTranslations(supabase, song.song_group_id, { includeDrafts: true })
      .then(rows => { if (active) setCharts(rows) })
      .catch(error => { if (active) showToast(error.message) })
    return () => { active = false }
  }, [song.song_group_id])

  async function link(id) {
    setBusy(true)
    try {
      const updated = await saveSongTranslation(supabase, { sourceId: id, chartId: song.id })
      onChange(updated)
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
      <div className="gc-toolbar">
        <Button as={Link} to={`/portal/editor/_new_?translationOf=${encodeURIComponent(song.slug)}`}>
          {t('addTranslation')}
        </Button>
        {song.song_group_id && <Button disabled={busy} onClick={() => link(null)}>{t('unlink')}</Button>}
      </div>
      {charts.filter(chart => chart.id !== song.id).map(chart => (
        <p key={chart.id}>
          <Link to={`/portal/editor/${encodeURIComponent(chart.slug)}`}>
            {getLanguageChipLabel(chart.language)} · {chart.title}
          </Link>
        </p>
      ))}
      {!song.song_group_id && (
        <>
          <TranslationSourcePicker value={sourceId} onChange={setSourceId} excludedId={song.id} />
          <Button disabled={busy || !sourceId} onClick={() => link(sourceId)}>{t('linkExisting')}</Button>
        </>
      )}
    </section>
  )
}
