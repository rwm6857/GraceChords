import React, { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Helmet } from 'react-helmet-async'
import SongTranslationControls, { newTranslationPath } from '../../components/editor/SongTranslationControls'
import { normalizeLanguageCode, translationSongForm, saveSongTranslation } from '@gracechords/core'
import { supabase } from '../../lib/supabase'
import { submitSongSuggestion, canDirectWrite, deriveUniqueSlug } from '@gracechords/core'
import { useAuth } from '../../hooks/useAuth'
import { refreshSongCatalog } from '../../hooks/useSongs'
import { useRole } from '../../hooks/useRole'
import { showToast } from '../../utils/app/toast'
import { ChevronLeftIcon } from '../../components/Icons'
import SegmentedControl from '../../components/ui/layout-kit/SegmentedControl'
import MobileActionSheet from '../../components/ui/mobile/MobileActionSheet'
import MobileInfoTab from '../../components/editor/mobile/MobileInfoTab'
import MobileLyricsTab from '../../components/editor/mobile/MobileLyricsTab'
import MobileDetailsTab from '../../components/editor/mobile/MobileDetailsTab'
import LivePreviewModal from '../../components/editor/LivePreviewModal'
import SongDuplicateDialog from '../../components/editor/SongDuplicateDialog'
import useSongDuplicateCheck from '../../components/editor/useSongDuplicateCheck'
import '../../styles/mobile-editor.css'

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
  stem_slug: '',
  gracetracks_url: '',
}

const TAB_OPTIONS = [
  { value: 'info',    label: 'Info' },
  { value: 'lyrics',  label: 'Lyrics' },
  { value: 'details', label: 'Details' },
]

export default function MobileEditorPage() {
  const { slug: slugParam } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { session } = useAuth()
  const { role, isAtLeast } = useRole()

  // Open to Lyrics when editing existing, Info for new
  const isNewSong = !slugParam || slugParam === '_new_'
  const [tab, setTab] = useState(isNewSong ? 'info' : 'lyrics')
  const { t: tLanguage } = useTranslation('songLanguages')
  const translationSlug = searchParams.get('translationOf')
  const [translationSource, setTranslationSource] = useState(null)
  const [translationLoading, setTranslationLoading] = useState(false)

  const [song, setSong] = useState(null)
  const [formValues, setFormValues] = useState(BLANK_FORM)
  const [savedFormValues, setSavedFormValues] = useState(BLANK_FORM)
  const [isDirty, setIsDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [notFound, setNotFound] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const [exitPath, setExitPath] = useState(null)
  const { confirmNewSong, duplicateWarning } = useSongDuplicateCheck(formValues, slugParam, translationSource?.slug)

  // ---- Load song ----
  useEffect(() => {
    setNotFound(false)
    setTranslationSource(null)
    setTranslationLoading(false)
    // '_new_' is the synthetic slug used by the mobile portal FAB for new-song creation
    if (isNewSong) {
      setSong(null)
      setFormValues(BLANK_FORM)
      setSavedFormValues(BLANK_FORM)
      setIsDirty(false)
      setSubmitted(false)
      setTab('info')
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
      if (error) { console.error('load song failed', error); showToast('Error loading song'); return }
      if (!data) { setNotFound(true); return }

      const loaded = {
        title: data.title || '',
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
        stem_slug: data.stem_slug || '',
        gracetracks_url: data.gracetracks_url || '',
      }
      setSong(data)
      setFormValues(loaded)
      setSavedFormValues(loaded)
      setIsDirty(false)
      setSubmitted(false)
    }

    load()
    return () => { cancelled = true }
  }, [slugParam, isNewSong, translationSlug, role])

  const handleFormChange = useCallback((newValues) => {
    setFormValues(newValues)
    setIsDirty(true)
  }, [])

  // ---- Validation ----
  const validationErrors = {}
  if (submitted) {
    if (!formValues.title?.trim()) validationErrors.title = 'Required'
    if (!formValues.default_key)   validationErrors.default_key = 'Required'
    if (!formValues.tags?.length)  validationErrors.tags = 'At least one tag required'
  }
  const hasErrors = Object.keys(validationErrors).length > 0

  // ---- Helpers ----
  async function writeAuditLog(action, songId, songSlug, songTitle, payload, note) {
    await supabase.from('editor_audit_log').insert({
      actor_id: session?.user?.id,
      action,
      song_id: songId || null,
      song_slug: songSlug || null,
      song_title: songTitle || null,
      payload_snapshot: payload || null,
      note: note || null,
    })
  }

  function handleAddTranslation() {
    if (!song) return handleSave({ addTranslation: true })
    const sourceSlug = (song.song_group_id && translationSlug) || song.slug
    navigateWithGuard(newTranslationPath(sourceSlug))
  }

  // ---- Save — returns true on success ----
  async function handleSave({ exitAfterSave = false, publication = null, addTranslation = false, linkSourceId = null } = {}) {
    if (saving || (!isNewSong && !song)) return false
    setSubmitted(true)
    const errors = {}
    if (!formValues.title?.trim()) errors.title = 'Required'
    if (!formValues.default_key)   errors.default_key = 'Required'
    if (!formValues.tags?.length)  errors.tags = 'At least one tag required'
    if (Object.keys(errors).length > 0) {
      setTab('info')
      return false
    }
    const isNew = isNewSong
    const sourceId = isNew ? linkSourceId || translationSource?.id : null
    if (isNew && (linkSourceId || translationSlug) && (!sourceId || translationLoading || !formValues.language)) {
      showToast(tLanguage('chooseLanguage'))
      return false
    }

    setSaving(true)
    const payload = { ...formValues }

    try {
      if (!canDirectWrite(role)) {
        try {
          await submitSongSuggestion(supabase, {
            type: isNew ? 'addition' : 'edit',
            payload,
            songId: song?.id || null,
            personalSongId: null,
          })
        } catch (err) {
          console.error('submit suggestion failed', err)
          showToast(/RATE_LIMITED/.test(err?.message || '') ? 'Too many submissions — please try again later' : 'Could not submit — please try again')
          return false
        }
        await writeAuditLog('suggestion_submitted', song?.id, song?.slug, formValues.title, payload, null)
        showToast('Suggestion submitted for review')
        setIsDirty(false)
        setSavedFormValues(formValues)
        return true

      } else {
        if (isNew && !await confirmNewSong()) return false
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
          stem_slug: payload.stem_slug || null,
          gracetracks_url: payload.gracetracks_url || null,
          is_deleted: false,
          updated_at: new Date().toISOString(),
        }
        if (publication && !isNew) upsertPayload.status = publication
        if (isNew) upsertPayload.created_at = new Date().toISOString()

        const songs = supabase.from('songs')
        const { data: savedSong, error } = sourceId
          ? { data: await saveSongTranslation(supabase, {
              sourceId, chart: { ...upsertPayload, status: publication || 'published' },
            }), error: null }
          : await (isNew ? songs.insert(upsertPayload) : songs.upsert(upsertPayload, { onConflict: 'slug' }))
              .select().single()

        if (error) {
          console.error('save song failed', error)
          showToast('Error saving — please try again')
          return false
        }

        await writeAuditLog('direct_save', savedSong.id, savedSong.slug, savedSong.title, upsertPayload, null)
        void refreshSongCatalog(savedSong.id)
        showToast('Song saved')
        setIsDirty(false)
        if (addTranslation && translationSource) {
          const form = { ...BLANK_FORM, ...translationSongForm(translationSource) }
          setFormValues(form)
          setSavedFormValues(form)
          setSubmitted(false)
          setTab('info')
          return true
        }

        setSong(savedSong)
        setSavedFormValues(formValues)
        if (isNew && savedSong.slug && !exitAfterSave) {
          const chartPath = `/portal/editor/${encodeURIComponent(savedSong.slug)}`
          const path = addTranslation ? newTranslationPath(savedSong.slug)
            : translationSource ? `${chartPath}?translationOf=${encodeURIComponent(translationSource.slug)}` : chartPath
          navigate(path, { replace: true })
        }
        return true
      }
    } catch (err) {
      console.error('editor save failed', err)
      showToast('Unexpected error — please try again')
      return false
    } finally {
      setSaving(false)
    }
  }

  function navigateWithGuard(path) {
    if (isDirty) setExitPath(path)
    else navigate(path)
  }

  async function handleSaveAndExit() {
    setExitPath(null)
    const ok = await handleSave({ exitAfterSave: true })
    if (ok) navigate(exitPath)
  }

  function handleDiscardAndExit() {
    setExitPath(null)
    setIsDirty(false)
    navigate(exitPath)
  }

  const saveLabel = saving ? 'Saving…' : (canDirectWrite(role) ? (song?.status === 'draft' || translationSource ? tLanguage('publish') : 'Save') : 'Submit')
  const headerTitle = formValues.title
    ? `${formValues.title}${formValues.default_key ? ` (${formValues.default_key})` : ''}`
    : (slugParam ? 'Loading…' : 'New Song')

  if (notFound) {
    return (
      <div className="gc-me-not-found">
        <p>Song not found.</p>
        <button type="button" className="gc-btn gc-btn--primary" onClick={() => navigate('/portal/editor')}>
          Back to Editor
        </button>
      </div>
    )
  }

  return (
    <div className="gc-me">
      <Helmet>
        <title>{song ? `Edit: ${song.title}` : 'New Song'} – GraceChords</title>
      </Helmet>

      {duplicateWarning && <SongDuplicateDialog {...duplicateWarning} />}
      {isNewSong && translationSlug && canDirectWrite(role) && (
        <p className="meta">{tLanguage('translationOf', { title: translationSource?.title || translationSlug })}</p>
      )}

      {/* Header */}
      <div className="gc-me-header">
        <button type="button" className="gc-me-header__back" onClick={() => navigateWithGuard('/portal/editor')} aria-label="Back" disabled={saving}>
          <ChevronLeftIcon size={20} />
        </button>
        <span className="gc-me-header__title">{headerTitle}</span>
        {canDirectWrite(role) && (translationSource || song?.status === 'draft') && (
          <button type="button" className="gc-btn gc-btn--secondary gc-btn--sm" disabled={saving}
            onClick={() => handleSave({ publication: 'draft' })}>
            {tLanguage('saveDraft')}
          </button>
        )}

        <button
          type="button"
          className={`gc-btn gc-btn--primary gc-btn--sm${hasErrors ? ' gc-btn--soft-disabled' : ''}`}
          onClick={() => handleSave({ publication: song?.status === 'draft' ? 'published' : null })}
          disabled={saving}
        >
          {saveLabel}
        </button>
      </div>

      {/* Tab bar */}
      <div className="gc-me-tabs">
        <SegmentedControl
          ariaLabel="Editor section"
          value={tab}
          onChange={setTab}
          options={TAB_OPTIONS}
        />
      </div>

      {/* Tab content */}
      <div className="gc-me-content">
        {tab === 'info' && (
          <>
            {canDirectWrite(role) && (song || isNewSong) && (
              <SongTranslationControls key={song?.id || translationSlug || '_new_'} song={song} setSong={setSong}
                disabled={saving || translationLoading}
                linkDisabled={isNewSong && Boolean(translationSlug)} onAdd={handleAddTranslation}
                onSaveLinked={linkSourceId => handleSave({ linkSourceId })} />
            )}
            <MobileInfoTab
              values={formValues}
              onChange={handleFormChange}
              errors={submitted ? validationErrors : {}}
            />
          </>
        )}
        {tab === 'lyrics' && (
          <MobileLyricsTab
            values={formValues}
            onChange={handleFormChange}
            onPreviewToggle={() => setShowPreview(true)}
          />
        )}
        {tab === 'details' && (
          <MobileDetailsTab
            values={formValues}
            onChange={handleFormChange}
          />
        )}
      </div>

      {/* Live preview modal */}
      {showPreview && (
        <LivePreviewModal
          content={formValues.chordpro_content}
          metadata={{ title: formValues.title, currentKey: formValues.default_key }}
          onClose={() => setShowPreview(false)}
        />
      )}

      {/* Back with unsaved changes */}
      <MobileActionSheet
        open={Boolean(exitPath)}
        onClose={() => setExitPath(null)}
        title="Unsaved Changes"
      >
        <div className="gc-me-sheet-actions">
          <button type="button" className="gc-btn gc-btn--primary" onClick={handleSaveAndExit}>
            Save &amp; Exit
          </button>
          <button type="button" className="gc-btn gc-btn--destructive" onClick={handleDiscardAndExit}>
            Discard &amp; Exit
          </button>
          <button type="button" className="gc-btn gc-btn--secondary" onClick={() => setExitPath(null)}>
            Cancel
          </button>
        </div>
      </MobileActionSheet>
    </div>
  )
}
