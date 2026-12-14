import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useIsMobile } from '../../hooks/useIsMobile'
import MobileEditorPage from './MobileEditorPage'
import MobilePortalPage from './MobilePortalPage'
import { useTranslation } from 'react-i18next'
import { Helmet } from 'react-helmet-async'
import SongTranslationControls, { newTranslationPath } from '../../components/editor/SongTranslationControls'
import { normalizeLanguageCode, translationSongForm, saveSongTranslation } from '@gracechords/core'
import { supabase } from '../../lib/supabase'
import { SearchIcon } from '../../components/Icons'
import {
  submitSongSuggestion,
  canDirectWrite,
  fetchPersonalSongById,
  updatePersonalSong,
  songRowToForm,
  formToSongRow,
  canonicalizeForm,
  deriveUniqueSlug,
  softDeleteSong,
} from '@gracechords/core'
import { useAuth } from '../../hooks/useAuth'
import { refreshSongCatalog, useSongs } from '../../hooks/useSongs'
import { useRole } from '../../hooks/useRole'
import { showToast } from '../../utils/app/toast'
import SongEditorForm from '../../components/editor/SongEditorForm'
import SongDuplicateDialog from '../../components/editor/SongDuplicateDialog'
import useSongDuplicateCheck from '../../components/editor/useSongDuplicateCheck'
import { songPath } from '../../utils/songs/songUrls'
import { pptxKeyStem } from '../../utils/songs/pptxKey'
import { isBodyDirective } from '../../utils/songs/chordproImport'
import ChordProEditor from '../../components/editor/ChordProEditor'
import LivePreviewModal from '../../components/editor/LivePreviewModal'
import ChordProGuideDrawer from '../../components/editor/ChordProGuideDrawer'
import SuggestionReviewPanel from '../../components/editor/SuggestionReviewPanel'
import '../../styles/admin-portal.css'
import '../../styles/editor.css'

const CHORDPRO_EXTENSIONS = ['.chordpro', '.pro', '.chord', '.cho', '.cpr']

const BLANK_FORM = {
  title: '',
  artist: '',
  default_key: '',
  tempo: '',
  time_signature: '',
  country: '',
  youtube_id: '',
  language: '',
  pptx_url: '',
  tags: [],
  chordpro_content: '',
}

function ConfirmDialog({ title, body, confirmLabel, confirmVariant = 'destructive', onConfirm, onCancel }) {
  return (
    <div className="gc-unsaved-dialog">
      <div className="gc-unsaved-dialog__box" role="alertdialog" aria-modal="true"
        aria-labelledby="gc-editor-confirm-title" aria-describedby="gc-editor-confirm-body">
        <h3 id="gc-editor-confirm-title" className="gc-unsaved-dialog__title">{title}</h3>
        <p id="gc-editor-confirm-body" className="gc-unsaved-dialog__body">{body}</p>
        <div className="gc-unsaved-dialog__actions">
          <button type="button" className="gc-btn gc-btn--secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={`gc-btn gc-btn--${confirmVariant}`} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

function DesktopEditorPage() {
  const { songs: publicSongs } = useSongs()
  const { slug: slugParam } = useParams()
  const [searchParams] = useSearchParams()
  const personalParam = searchParams.get('p')
  const isNewSong = !slugParam || slugParam === '_new_'
  const navigate = useNavigate()
  const { session } = useAuth()
  const { role, isAtLeast } = useRole()
  const editorRef = useRef(null)

  const { t: tLanguage } = useTranslation('songLanguages')
  const translationSlug = searchParams.get('translationOf')
  const [translationSource, setTranslationSource] = useState(null)
  const [translationLoading, setTranslationLoading] = useState(false)

  const [song, setSong] = useState(null)
  // When editing a personal draft (opened via ?p=<id> from the library viewer):
  // the id of the personal_songs row being edited, plus its fork provenance.
  const [personalId, setPersonalId] = useState(null)
  const [personalSource, setPersonalSource] = useState(null)
  const [formValues, setFormValues] = useState(BLANK_FORM)
  const [savedFormValues, setSavedFormValues] = useState(BLANK_FORM)
  const [isDirty, setIsDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notFound, setNotFound] = useState(false)
  const [loadingError, setLoadingError] = useState(null)
  const [submitted, setSubmitted] = useState(false)
  const { confirmNewSong, duplicateWarning } = useSongDuplicateCheck(formValues, personalParam || slugParam, translationSource?.slug)

  // Modals / overlays
  const [showPreview, setShowPreview] = useState(false)
  const [showGuide, setShowGuide] = useState(false)
  const [confirmDialog, setConfirmDialog] = useState(null) // { title, body, confirmLabel, onConfirm }

  // Search state
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const searchTimeout = useRef(null)
  const importFileRef = useRef(null)
  const importReader = useRef(null)
  const [showDropdown, setShowDropdown] = useState(false)

  // ---- Load personal draft (opened via ?p=<id>) ----
  useEffect(() => {
    if (!personalParam) { setPersonalId(null); return }
    let cancelled = false
    setNotFound(false)
    setLoadingError(null)
    ;(async () => {
      try {
        const row = await fetchPersonalSongById(supabase, personalParam)
        if (cancelled) return
        if (!row) { setNotFound(true); return }
        const loaded = songRowToForm(row)
        setSong(null)
        setPersonalId(row.id)
        setPersonalSource(row.source_song_id || null)
        setFormValues(loaded)
        setSavedFormValues(loaded)
        setIsDirty(false)
        setSubmitted(false)
      } catch (err) {
        if (!cancelled) { setLoadingError(err.message); showToast(`Error loading draft: ${err.message}`) }
      }
    })()
    return () => { cancelled = true }
  }, [personalParam])

  // ---- Load song ----
  useEffect(() => {
    if (personalParam) return // personal draft handled above
    setNotFound(false)
    setLoadingError(null)
    setTranslationSource(null)
    setTranslationLoading(false)

    if (isNewSong) {
      setSong(null)
      setPersonalId(null)
      setFormValues(BLANK_FORM)
      setSavedFormValues(BLANK_FORM)
      setIsDirty(false)
      setSubmitted(false)
      if (translationSlug && canDirectWrite(role)) {
        let active = true
        setTranslationLoading(true)
        supabase.from('songs').select('id, slug, title, artist, default_key, tempo, time_signature, country, tags')
          .eq('slug', translationSlug).eq('is_deleted', false).single()
          .then(({ data, error }) => {
            if (!active) return
            if (error) showToast(error.message)
            else {
              const form = { ...BLANK_FORM, ...translationSongForm(data) }
              setTranslationSource(data)
              setFormValues(form)
              setSavedFormValues(form)
            }
            setTranslationLoading(false)
          })
        return () => { active = false }
      }
      return
    }

    let cancelled = false
    async function load() {
      const { data, error } = await supabase
        .from('songs')
        .select('*')
        .eq('slug', slugParam)
        .eq('is_deleted', false)
        .maybeSingle()

      if (cancelled) return

      if (error) {
        setLoadingError(error.message)
        showToast(`Error loading song: ${error.message}`)
        return
      }

      if (!data) {
        setNotFound(true)
        return
      }

      const loaded = {
        title: data.title || '',
        alternateTitlesText: (data.alternate_titles || []).join('\n'),
        artist: data.artist || '',
        default_key: data.default_key || '',
        tempo: data.tempo || '',
        time_signature: data.time_signature || '',
        country: data.country || '',
        youtube_id: data.youtube_id || '',
        language: data.language ? normalizeLanguageCode(data.language) : '',
        pptx_url: data.pptx_url || '',
        tags: data.tags || [],
        chordpro_content: data.chordpro_content || '',
      }
      setSong(data)
      setFormValues(loaded)
      setSavedFormValues(loaded)
      setIsDirty(false)
      setSubmitted(false)
    }

    load()
    return () => { cancelled = true }
  }, [slugParam, personalParam, isNewSong, translationSlug, role])

  // ---- Debounced search ----
  useEffect(() => {
    const q = searchQuery.trim()
    if (!q) { setSearchResults([]); setShowDropdown(false); return }

    clearTimeout(searchTimeout.current)
    searchTimeout.current = setTimeout(async () => {
      const { data, error } = await supabase
        .from('songs')
        .select('id, slug, title, artist')
        .or(`title.ilike.%${q}%,artist.ilike.%${q}%`)
        .eq('is_deleted', false)
        .limit(10)

      if (!error) { setSearchResults(data || []); setShowDropdown(true) }
    }, 300)

    return () => clearTimeout(searchTimeout.current)
  }, [searchQuery])

  // ---- Validation ----
  const validationErrors = {}
  if (submitted) {
    if (!formValues.title?.trim()) validationErrors.title = 'Title is required'
    if (!formValues.default_key) validationErrors.default_key = 'Key is required'
    if (!Array.isArray(formValues.tags) || formValues.tags.length === 0) {
      validationErrors.tags = 'At least one tag is required'
    }
  }
  const hasErrors = Object.keys(validationErrors).length > 0

  useEffect(() => () => importReader.current?.abort(), [slugParam, personalParam, translationSlug])

  // ---- ChordPro file import ----
  function handleImportFile(e) {
    const file = e.target.files[0]
    // Reset input so the same file can be re-imported
    e.target.value = ''
    if (file) importChordProFile(file)
  }

  function handleFileDragOver(e) {
    if (e.dataTransfer.types.includes('Files')) e.preventDefault()
  }

  function handleFileDrop(e) {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()

    const { files } = e.dataTransfer
    if (files.length !== 1) return
    const file = files[0]
    const name = file.name.toLowerCase()
    if (CHORDPRO_EXTENSIONS.some(extension => name.endsWith(extension))) importChordProFile(file)
  }

  function importChordProFile(file) {
    if (saving || confirmDialog || translationLoading) return
    importReader.current?.abort()
    const reader = new FileReader()
    importReader.current = reader
    reader.onload = (ev) => {
      const text = ev.target.result
      if (typeof text !== 'string') {
        showToast('Could not read file')
        return
      }

      const METADATA_KEYS = new Set([
        'title',
        'artist', 'composer', 'author', 'authors',
        'key',
        'tempo',
        'time', 'time_sig', 'time_signature',
        'youtube', 'youtube_id',
        'tag', 'tags',
        'country',
        'lang', 'language',
      ])
      const IGNORE_SILENTLY = new Set([
        'album', 'year', 'ccli', 'subtitle', 'copyright',
        'sorttitle', 'duration', 'lyricist',
      ])
      const DIRECTIVE_RE = /^\{([^:}]+?)(?::\s*(.*?))?\s*\}$/

      function normalizeYT(raw) {
        if (!raw) return ''
        const s = raw.trim()
        if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s
        const m = s.match(/[?&]v=([a-zA-Z0-9_-]{11})/) ||
                  s.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/) ||
                  s.match(/shorts\/([a-zA-Z0-9_-]{11})/)
        return m ? m[1] : s
      }

      const meta = {}
      const bodyLines = []

      for (const line of text.split('\n')) {
        const trimmed = line.trim()

        // Strip comment lines
        if (trimmed.startsWith('#')) continue

        // Section markers, {c:} comments and {capo:} are body content
        if (isBodyDirective(trimmed)) {
          bodyLines.push(line)
          continue
        }

        const match = trimmed.match(DIRECTIVE_RE)
        if (match) {
          const key = match[1].toLowerCase().trim()
          const val = (match[2] || '').trim()
          if (!val) continue

          if (key === 'title') {
            meta.title = val
          } else if (['artist', 'composer', 'author', 'authors'].includes(key)) {
            meta.artist = val
          } else if (key === 'key') {
            meta.default_key = val
          } else if (key === 'tempo') {
            const t = parseInt(val, 10)
            if (!isNaN(t)) meta.tempo = t
          } else if (['time', 'time_sig', 'time_signature'].includes(key)) {
            meta.time_signature = val
          } else if (['youtube', 'youtube_id'].includes(key)) {
            meta.youtube_id = normalizeYT(val)
          } else if (['tag', 'tags'].includes(key)) {
            meta.tags = val.split(',').map(t => t.trim()).filter(Boolean)
          } else if (key === 'country') {
            meta.country = val
          } else if (['lang', 'language'].includes(key)) {
            meta.language = val
          } else if (IGNORE_SILENTLY.has(key) || METADATA_KEYS.has(key)) {
            // handled above or silently ignored
          } else {
            // Unknown directive: silently ignore
          }
        } else {
          bodyLines.push(line)
        }
      }

      // Trim leading/trailing blank lines from body
      let body = bodyLines.join('\n').replace(/^\n+/, '').replace(/\n+$/, '')

      if (!meta.title && !body) {
        showToast('File appears to be empty')
        return
      }

      setFormValues(current => ({ ...current, ...meta, chordpro_content: body }))
      setIsDirty(true)
      setSubmitted(false)

      const title = meta.title || formValues.title
      if (!title) {
        showToast('No title found — please add one before saving')
      } else {
        showToast(`Imported: ${title}`)
      }
    }
    reader.onerror = () => showToast('Could not read file')
    reader.readAsText(file)
  }

  const handleFormChange = useCallback((newValues) => {
    setFormValues(newValues)
    setIsDirty(true)
  }, [])

  // Stable callback for ChordProEditor — prevents QuickChordsBar's keydown
  // listener from re-registering on every keystroke (was causing memory leak).
  const handleChordProChange = useCallback((v) => {
    setFormValues(prev => ({ ...prev, chordpro_content: v }))
    setIsDirty(true)
  }, [])

  function navigateWithGuard(path) {
    if (isDirty) {
      setConfirmDialog({
        title: 'Unsaved changes',
        body: 'You have unsaved changes. Leave without saving?',
        confirmLabel: 'Leave',
        onConfirm: () => { setConfirmDialog(null); setIsDirty(false); navigate(path) },
      })
    } else {
      navigate(path)
    }
  }

  function selectSearchResult(result) {
    setShowDropdown(false)
    setSearchQuery('')
    navigateWithGuard(`/portal/editor/${result.slug}`)
  }

  async function writeAuditLog(action, songId, songSlug, songTitle, payload, note) {
    const { error } = await supabase.from('editor_audit_log').insert({
      actor_id: session?.user?.id,
      action,
      song_id: songId || null,
      song_slug: songSlug || null,
      song_title: songTitle || null,
      payload_snapshot: payload || null,
      note: note || null,
    })
    if (error) console.error('Audit log error:', error.message)
  }

  function handleAddTranslation() {
    if (!song) return handleSave({ addTranslation: true })
    const sourceSlug = (song.song_group_id && translationSlug) || song.slug
    navigateWithGuard(newTranslationPath(sourceSlug))
  }

  // ---- Save ----
  async function handleSave({ publication = null, addTranslation = false, linkSourceId = null } = {}) {
    if (saving || (personalParam ? personalId !== personalParam : !isNewSong && !song)) return
    setSubmitted(true)

    // Validate required fields
    const errors = {}
    if (!formValues.title?.trim()) errors.title = 'Title is required'
    if (!formValues.default_key) errors.default_key = 'Key is required'
    if (!Array.isArray(formValues.tags) || formValues.tags.length === 0) {
      errors.tags = 'At least one tag is required'
    }
    if (Object.keys(errors).length > 0) return

    const isNew = isNewSong && !personalParam
    const sourceId = isNew ? linkSourceId || translationSource?.id : null
    if (isNew && (linkSourceId || translationSlug) && (!sourceId || translationLoading || !formValues.language)) {
      showToast(tLanguage('chooseLanguage'))
      return false
    }

    setSaving(true)
    const payload = { ...formValues }

    try {
      // Personal draft (opened via ?p=): Save updates the personal_songs row.
      if (personalId) {
        try {
          await updatePersonalSong(supabase, personalId, formToSongRow(canonicalizeForm(payload)))
        } catch (err) {
          showToast(`Error saving draft: ${err.message}`); return
        }
        showToast('Draft saved')
        setIsDirty(false)
        setSavedFormValues(formValues)
        return
      }

      if (!canDirectWrite(role)) {
        try {
          await submitSongSuggestion(supabase, {
            type: isNew ? 'addition' : 'edit',
            payload,
            songId: song?.id || null,
            personalSongId: null,
          })
        } catch (err) {
          showToast(`Error submitting suggestion: ${err.message}`); return
        }
        await writeAuditLog('suggestion_submitted', song?.id, song?.slug, formValues.title, payload, null)
        showToast('Suggestion submitted for review')
        setIsDirty(false)
        setSavedFormValues(formValues)

      } else {
        if (isNew && !await confirmNewSong()) return
        const slug = song?.slug || await deriveUniqueSlug(supabase, payload.title)

        const upsertPayload = {
          title: payload.title,
          artist: payload.artist || null,
          default_key: payload.default_key || null,
          tempo: payload.tempo || null,
          time_signature: payload.time_signature || null,
          country: payload.country || null,
          youtube_id: payload.youtube_id || null,
          language: payload.language || null,
          pptx_url: payload.pptx_url || null,
          slug,
          tags: payload.tags || [],
          chordpro_content: payload.chordpro_content || '',
          is_deleted: false,
          updated_at: new Date().toISOString(),
        }
        if (publication && !isNew) upsertPayload.status = publication
        if (!isNew && Array.isArray(song?.alternate_titles)) {
          upsertPayload.alternate_titles = Array.from(new Set(
            (payload.alternateTitlesText || '').split('\n').map(title => title.trim()).filter(Boolean)
          ))
        }
        if (isNew) upsertPayload.created_at = new Date().toISOString()

        const songs = supabase.from('songs')
        const { data: savedSong, error } = sourceId
          ? { data: await saveSongTranslation(supabase, {
              sourceId, chart: { ...upsertPayload, status: publication || 'published' },
            }), error: null }
          : await (isNew ? songs.insert(upsertPayload) : songs.upsert(upsertPayload, { onConflict: 'slug' }))
              .select().single()

        if (error) { showToast(`Error saving song: ${error.message}`); return }

        await writeAuditLog('direct_save', savedSong.id, savedSong.slug, savedSong.title, upsertPayload, null)
        void refreshSongCatalog(savedSong.id)
        showToast('Song saved')
        setIsDirty(false)
        if (addTranslation && translationSource) {
          const form = { ...BLANK_FORM, ...translationSongForm(translationSource) }
          setFormValues(form)
          setSavedFormValues(form)
          setSubmitted(false)
          return true
        }

        setSong(savedSong)
        setSavedFormValues(formValues)

        if (isNew && savedSong.slug) {
          const chartPath = `/portal/editor/${encodeURIComponent(savedSong.slug)}`
          const path = addTranslation ? newTranslationPath(savedSong.slug)
            : translationSource ? `${chartPath}?translationOf=${encodeURIComponent(translationSource.slug)}` : chartPath
          navigate(path, { replace: true })
        }
      }

    } catch (err) {
      showToast(`Error saving song: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  // ---- Submit a personal draft for review ----
  async function handleSubmitForReview() {
    setSubmitted(true)
    const errors = {}
    if (!formValues.title?.trim()) errors.title = 'Title is required'
    if (!formValues.default_key) errors.default_key = 'Key is required'
    if (!Array.isArray(formValues.tags) || formValues.tags.length === 0) {
      errors.tags = 'At least one tag is required'
    }
    if (Object.keys(errors).length > 0 || !personalId) return
    if (saving) return
    setSaving(true)
    try {
      const row = formToSongRow(canonicalizeForm(formValues))
      await updatePersonalSong(supabase, personalId, row)
      await submitSongSuggestion(supabase, {
        type: personalSource ? 'edit' : 'addition',
        payload: row,
        songId: personalSource || null,
        personalSongId: personalId,
      })
      await updatePersonalSong(supabase, personalId, { status: 'submitted' })
      showToast('Submitted for review')
      setIsDirty(false)
      navigate('/songs')
    } catch (err) {
      showToast(`Error submitting: ${err.message}`)
    }
    setSaving(false)
  }

  // ---- PPTX auto-save (called immediately after upload/delete) ----
  async function handlePptxSaved(url) {
    if (!song?.id) return
    const { error } = await supabase
      .from('songs')
      .update({ pptx_url: url || null })
      .eq('id', song.id)
    if (error) {
      showToast(`Error saving PPTX URL: ${error.message}`)
      return
    }
    setSong(prev => prev ? { ...prev, pptx_url: url } : prev)
    setSavedFormValues(prev => ({ ...prev, pptx_url: url }))
  }

  // ---- Discard ----
  function handleDiscard() {
    if (!isDirty) return
    setConfirmDialog({
      title: 'Discard changes',
      body: 'Reset all changes back to the last saved state?',
      confirmLabel: 'Discard',
      onConfirm: () => {
        importReader.current?.abort()
        setConfirmDialog(null)
        setFormValues(savedFormValues)
        setIsDirty(false)
        setSubmitted(false)
      },
    })
  }

  // ---- Delete ----
  function handleDelete() {
    if (!song) return

    if (canDirectWrite(role) && !isAtLeast('admin')) {
      setConfirmDialog({
        title: 'Request deletion',
        body: `Submit a deletion request for "${song.title}"? An admin will need to approve it.`,
        confirmLabel: 'Submit Request',
        onConfirm: async () => {
          setConfirmDialog(null)
          try {
            await submitSongSuggestion(supabase, {
              type: 'deletion',
              payload: { slug: song.slug, title: song.title },
              songId: song.id,
              personalSongId: null,
            })
          } catch (err) {
            showToast(`Error submitting deletion request: ${err.message}`); return
          }
          await writeAuditLog('suggestion_submitted', song.id, song.slug, song.title, null, 'Deletion request')
          showToast('Deletion request submitted for Admin review')
        },
      })
    } else if (isAtLeast('admin')) {
      setConfirmDialog({
        title: 'Delete song',
        body: `Remove "${song.title}" from the song catalog?`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          setConfirmDialog(null)
          try {
            await softDeleteSong(supabase, song.id)
          } catch (error) {
            showToast(`Error deleting song: ${error.message}`)
            return
          }
          void refreshSongCatalog(song.id)
          showToast('Song deleted')
          navigate('/portal/editor', { replace: true })
        },
      })
    }
  }

  function handleTouchUp(suggestion) {
    const payload = suggestion.payload || {}
    setFormValues(prev => ({ ...prev, ...payload }))
    setIsDirty(true)
    showToast('Suggestion loaded into editor. Edit and save to apply.')
  }

  const saveLabel = personalId ? 'Save Draft' : (canDirectWrite(role) ? (song?.status === 'draft' || translationSource ? tLanguage('publish') : 'Save') : 'Submit for Review')
  const deleteLabel = isAtLeast('admin') ? 'Delete Song' : 'Request Deletion'

  return (
    <div
      className="gc-editor-page container"
      onDragOverCapture={handleFileDragOver}
      onDropCapture={handleFileDrop}
    >
      <Helmet>
        <title>
          {song ? `Edit: ${song.title} – GraceChords` : 'Song Editor – GraceChords'}
        </title>
      </Helmet>

      {duplicateWarning && <SongDuplicateDialog {...duplicateWarning} />}
      {isNewSong && translationSlug && canDirectWrite(role) && (
        <p className="meta">{tLanguage('translationOf', { title: translationSource?.title || translationSlug })}</p>
      )}

      {/* Confirm dialog (discard / delete / nav guard) */}
      {confirmDialog && (
        <ConfirmDialog
          title={confirmDialog.title}
          body={confirmDialog.body}
          confirmLabel={confirmDialog.confirmLabel}
          confirmVariant={confirmDialog.confirmVariant || 'destructive'}
          onConfirm={confirmDialog.onConfirm}
          onCancel={() => setConfirmDialog(null)}
        />
      )}

      {/* Live preview modal */}
      {showPreview && (
        <LivePreviewModal
          content={formValues.chordpro_content}
          metadata={{ title: formValues.title, currentKey: formValues.default_key }}
          onClose={() => setShowPreview(false)}
        />
      )}

      {/* ChordPro guide drawer */}
      <ChordProGuideDrawer open={showGuide} onClose={() => setShowGuide(false)} />

      {/* Page header */}
      <div className="gc-editor-page__header">
        <h1 className="gc-editor-page__title">
          {song ? 'Edit Song' : 'Song Editor'}
        </h1>

        {/* Search */}
        <div className="gc-editor-page__search-wrap">
          <span className="gc-editor-page__search-icon" aria-hidden>
            <SearchIcon size={16} />
          </span>
          <input
            className="gc-editor-page__search"
            type="search"
            placeholder="Search songs by title or artist…"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            onFocus={() => searchResults.length > 0 && setShowDropdown(true)}
            onBlur={() => setTimeout(() => setShowDropdown(false), 200)}
          />
          {showDropdown && searchResults.length > 0 && (
            <div className="gc-editor-page__search-results">
              {searchResults.map(r => (
                <div
                  key={r.id}
                  className="gc-editor-page__search-result"
                  onMouseDown={() => selectSearchResult(r)}
                  role="option"
                  tabIndex={-1}
                >
                  <span className="gc-editor-page__search-result-title">{r.title}</span>
                  {r.artist && <span className="gc-editor-page__search-result-artist">{r.artist}</span>}
                </div>
              ))}
            </div>
          )}
        </div>

        {song && (
          <button
            type="button"
            className="gc-btn gc-btn--secondary gc-btn--sm"
            onClick={() => navigateWithGuard('/portal/editor')}
          >
            New Song
          </button>
        )}

        <button
          type="button"
          className="gc-btn gc-btn--secondary gc-btn--sm"
          onClick={() => importFileRef.current?.click()}
          disabled={saving || translationLoading}
        >
          Import ChordPro
        </button>
        <input
          ref={importFileRef}
          type="file"
          accept={CHORDPRO_EXTENSIONS.join(',')}
          style={{ display: 'none' }}
          onChange={handleImportFile}
        />
      </div>

      {/* Song info bar */}
      {song && (
        <div className="gc-editor-song-bar">
          <div className="gc-editor-song-bar__info">
            <div className="gc-editor-song-bar__title">{song.title}</div>
            {song.artist && <div className="gc-editor-song-bar__artist">{song.artist}</div>}
          </div>
          {isDirty && <span className="gc-editor-page__dirty-badge">Unsaved changes</span>}
        </div>
      )}

      {/* Not found */}
      {notFound && (
        <div className="gc-editor-page__empty">
          <h2>Song not found</h2>
          <p>No song with slug <strong>{slugParam}</strong> exists, or it has been deleted.</p>
          <button type="button" className="gc-btn gc-btn--primary" onClick={() => navigate('/portal/editor')}>
            Back to Editor
          </button>
        </div>
      )}

      {loadingError && !notFound && (
        <p style={{ color: 'var(--gc-danger)' }}>Error: {loadingError}</p>
      )}

      {/* Editor layout */}
      {!notFound && (
        <>
          <div className="gc-editor-page__columns">
            {/* Left: metadata */}
            <div className="gc-editor-page__panel gc-editor-page__panel--meta">
              <div className="gc-editor-page__panel-title">Metadata</div>
              {canDirectWrite(role) && !personalParam && (song || isNewSong) && (
                <SongTranslationControls key={song?.id || translationSlug || '_new_'} song={song} setSong={setSong}
                  disabled={saving || translationLoading}
                  linkDisabled={isNewSong && Boolean(translationSlug)} onAdd={handleAddTranslation}
                  onSaveLinked={linkSourceId => handleSave({ linkSourceId })} />
              )}
              <SongEditorForm
                values={formValues}
                showAlternateTitles={canDirectWrite(role) && !personalParam && Array.isArray(song?.alternate_titles)}
                onChange={handleFormChange}
                disabled={saving}
                validationErrors={validationErrors}
                slug={pptxKeyStem(song)}
                onPptxSaved={handlePptxSaved}
              />
            </div>

            {/* Right: ChordPro editor */}
            <div className="gc-editor-page__panel gc-editor-page__panel--editor">
              <div className="gc-editor-page__panel-title">ChordPro Editor</div>
              <ChordProEditor
                ref={editorRef}
                value={formValues.chordpro_content}
                onChange={handleChordProChange}
                currentKey={formValues.default_key}
                readOnly={saving}
                onGuideOpen={() => setShowGuide(true)}
              />
            </div>
          </div>

          {/* Suggestion review panel (Editor+) */}
          {song && isAtLeast('editor') && (
            <SuggestionReviewPanel
              songId={song.id}
              currentSong={song}
              onApproved={() => {}}
              onRejected={() => {}}
              onTouchUp={handleTouchUp}
            />
          )}
        </>
      )}

      {!slugParam && !personalParam && isAtLeast('editor') && <SuggestionReviewPanel />}

      {/* Fixed action bar */}
      <div className="gc-editor-action-bar">
        <button
          type="button"
          className={`gc-btn gc-btn--primary${hasErrors ? ' gc-btn--soft-disabled' : ''}`}
          onClick={() => handleSave({ publication: song?.status === 'draft' ? 'published' : null })}
          disabled={saving}
        >
          {saving ? 'Saving…' : saveLabel}
        </button>

        {canDirectWrite(role) && (translationSource || song?.status === 'draft') && (
          <button type="button" className="gc-btn gc-btn--secondary gc-btn--sm" disabled={saving}
            onClick={() => handleSave({ publication: 'draft' })}>
            {tLanguage('saveDraft')}
          </button>
        )}

        {personalId && (
          <button
            type="button"
            className="gc-btn gc-btn--secondary"
            onClick={handleSubmitForReview}
            disabled={saving}
          >
            Submit for Review
          </button>
        )}

        <button
          type="button"
          className="gc-btn gc-btn--secondary"
          onClick={handleDiscard}
          disabled={!isDirty || saving}
        >
          Discard
        </button>

        {/* Delete — editors request, admins delete directly */}
        {song && isAtLeast('editor') && (
          <button
            type="button"
            className="gc-btn gc-btn--destructive"
            onClick={handleDelete}
            disabled={saving}
          >
            {deleteLabel}
          </button>
        )}

        <div className="gc-editor-action-bar__spacer" />

        {song && (
          <a
            href={songPath(publicSongs.find(entry => entry.id === song.slug) || song)}
            className="gc-btn gc-btn--secondary"
            target="_blank"
            rel="noopener noreferrer"
          >
            View ↗
          </a>
        )}

        <button
          type="button"
          className="gc-btn gc-btn--secondary"
          onClick={() => setShowPreview(true)}
        >
          Preview
        </button>
      </div>
    </div>
  )
}

// Screen-aware wrapper: renders mobile UI on devices ≤820px, desktop UI otherwise.
export default function PortalEditorPage() {
  const isMobile = useIsMobile()
  const { slug } = useParams()

  if (isMobile) {
    // '_new_' synthetic slug → blank editor; any real slug or no slug → respective mobile view
    if (!slug) return <MobilePortalPage />
    return <MobileEditorPage />
  }

  return <DesktopEditorPage />
}
