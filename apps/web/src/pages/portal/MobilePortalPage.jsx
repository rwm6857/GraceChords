import React, { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Helmet } from 'react-helmet-async'
import { useTranslation } from 'react-i18next'
import { fetchSongList, getLanguageChipLabel, songSearchIncludes, songSearchLanguagePriority } from '@gracechords/core'
import { supabase } from '../../lib/supabase'
import { useRole } from '../../hooks/useRole'
import SuggestionReviewPanel from '../../components/editor/SuggestionReviewPanel'
import { useSongs } from '../../hooks/useSongs'
import { ChevronRightIcon } from '../../components/Icons'
import '../../styles/mobile-editor.css'

export default function MobilePortalPage() {
  const { i18n } = useTranslation()
  const { songs: publishedSongs } = useSongs()
  const { isAtLeast } = useRole()
  const editor = isAtLeast('editor')
  const [editorSongs, setEditorSongs] = useState(null)
  const songs = editor && editorSongs ? editorSongs : publishedSongs
  useEffect(() => {
    if (!editor) return
    let active = true
    fetchSongList(supabase, { columns: 'id, slug, title, artist, default_key, language, status' })
      .then(rows => {
        if (active) setEditorSongs(rows.map(row => ({
          ...row,
          id: row.slug,
          authors: row.artist ? [row.artist] : [],
          originalKey: row.default_key,
        })))
      }).catch(() => { if (active) setEditorSongs(null) })
    return () => { active = false }
  }, [editor])
  const [search, setSearch] = useState('')

  const filtered = useMemo(() => {
    if (!songs) return []
    const q = search.trim()
    const languageRank = songSearchLanguagePriority(q, i18n.resolvedLanguage)
    const list = q
      ? songs.filter(s =>
          songSearchIncludes(s.title || '', q, s.language) ||
          songSearchIncludes((s.authors || []).join(' '), q, s.language)
        ).sort((a, b) => languageRank(a.language) - languageRank(b.language))
      : songs
    return list.slice(0, 150)
  }, [songs, search, i18n.resolvedLanguage])

  return (
    <div className="gc-me-portal">
      <Helmet>
        <title>Song Editor – GraceChords</title>
      </Helmet>

      <div className="gc-me-portal__header">
        <h1 className="gc-me-portal__title">Song Editor</h1>
      </div>

      <div className="gc-me-portal__search-wrap">
        <input
          className="gc-me-portal__search"
          type="search"
          placeholder="Search songs…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          autoComplete="off"
        />
      </div>

      <div className="gc-me-portal__list">
        {filtered.length === 0 && search && (
          <p className="gc-me-portal__empty">No songs found for "{search}"</p>
        )}
        {filtered.length === 0 && !search && songs && (
          <p className="gc-me-portal__empty">No songs yet. Tap + to add one.</p>
        )}
        {filtered.map(s => (
          <Link
            key={s.id}
            to={`/portal/editor/${s.id}`}
            className="gc-me-portal__row"
          >
            <span className="gc-me-portal__row-title">{s.title}</span>
            <span className="gc-me-portal__row-meta">
              {s.status === 'draft' ? <span className="gc-tag gc-tag--gray">Draft</span> : null}
              {s.language && s.language !== 'en' ? <span>{getLanguageChipLabel(s.language)}</span> : null}
              {s.originalKey && (
                <span className="gc-me-portal__row-key">{s.originalKey}</span>
              )}
            </span>
            <ChevronRightIcon className="gc-me-portal__row-arrow" size={14} />
          </Link>
        ))}
      </div>

      {editor && <SuggestionReviewPanel />}

      <Link to="/portal/editor/_new_" className="gc-me-portal__fab" aria-label="New Song">
        +
      </Link>
    </div>
  )
}
