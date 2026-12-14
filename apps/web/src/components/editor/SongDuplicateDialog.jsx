import React, { useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import Button from '../ui/layout-kit/Button'
import './song-editor-dialog.css'

export default function SongDuplicateDialog({ matches, translationSourceSlug, onCancel, onContinue }) {
  const { t } = useTranslation('songLanguages')
  const dialog = useRef(null)
  const titleId = useId()
  const bodyId = useId()

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  return (
    <dialog
      ref={dialog}
      className="gc-song-editor-dialog gc-song-duplicate-dialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={event => { event.preventDefault(); onCancel() }}
    >
      <h2 id={titleId}>Possible duplicate song</h2>
      <p id={bodyId}>Review the matching songs in a new tab or continue saving this song.</p>
      <ul>
        {matches.map(({ slug, title, artist, status, titleMatch, lyricsSimilarity }) => {
          const path = status === 'draft' ? '/portal/editor' : '/songs'
          const reason = slug === translationSourceSlug && titleMatch && !lyricsSimilarity
            ? t('duplicateTitle') : titleMatch && lyricsSimilarity ? 'Matching title and lyrics'
            : titleMatch ? 'Matching title' : 'Matching lyrics'
          return (
            <li key={slug}>
              <a href={`${path}/${encodeURIComponent(slug)}`} target="_blank" rel="noopener noreferrer">{title}</a>
              <span>{[artist, status === 'draft' && 'Draft', reason].filter(Boolean).join(' · ')}</span>
            </li>
          )
        })}
      </ul>
      <div className="gc-song-editor-dialog__actions">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" onClick={onContinue}>Continue Saving</Button>
      </div>
    </dialog>
  )
}
