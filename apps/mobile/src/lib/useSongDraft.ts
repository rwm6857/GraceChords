import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BLANK_SONG_FORM,
  canonicalizeForm,
  formToSongRow,
  validateSongForm,
  hasFormErrors,
  canDirectWrite,
  createPersonalSong,
  updatePersonalSong,
  submitSongSuggestion,
  upsertSong,
  writeAuditLog,
  saveSongTranslation,
} from '@gracechords/core'
import type { SongForm, SongFormErrors } from '@gracechords/core'
import { invalidateSongCatalog } from './useSong'
import { supabase } from './supabase'
import { getDraft, upsertDraft, removeDraft, flushDrafts } from './drafts/draftsStore'

// The song-editor engine: owns the working form, autosaves it to the local
// drafts store (debounced there), and performs the three write actions —
// Save (to personal_songs), Submit for review (personal_songs + a
// song_suggestion), and Publish (editor+ direct write to the public catalog).
export function useSongDraft(draftId: string, role: string) {
  const initial = getDraft(draftId)
  const [form, setForm] = useState<SongForm>(initial?.form ?? { ...BLANK_SONG_FORM })
  const personalSongId = useRef<string | null>(initial?.personalSongId ?? null)
  const sourceSongId = useRef<string | null>(initial?.sourceSongId ?? null)
  const translationSourceSongId = initial?.translationSourceSongId ?? null
  const translationSourceSlug = initial?.translationSourceSlug ?? null
  const translationSourceTitle = initial?.translationSourceTitle ?? null
  const publishedSongId = useRef<string | null>(initial?.publishedSongId ?? null)
  const publishedSongSlug = initial?.publishedSongSlug ?? null
  const [songGroupId, setSongGroupId] = useState(initial?.songGroupId ?? null)
  const [busy, setBusy] = useState(false)

  const errors: SongFormErrors = validateSongForm(form)
  const hasErrors = hasFormErrors(errors)

  // Autosave every field change to the local draft (the store debounces disk).
  const persistDraft = useCallback(
    (next: SongForm) => {
      upsertDraft({
        id: draftId,
        personalSongId: personalSongId.current,
        sourceSongId: sourceSongId.current,
        translationSourceSongId,
        translationSourceTitle,
        translationSourceSlug,
        publishedSongId: publishedSongId.current,
        publishedSongSlug,
        songGroupId,
        form: next,
        status: 'draft',
        updatedAt: '',
      })
    },
    [draftId, translationSourceSongId, translationSourceTitle, translationSourceSlug, publishedSongSlug, songGroupId],
  )

  const setField = useCallback(
    <K extends keyof SongForm>(field: K, value: SongForm[K]) => {
      setForm((prev) => {
        const next = { ...prev, [field]: value }
        persistDraft(next)
        return next
      })
    },
    [persistDraft],
  )

  // Flush any pending debounced draft write when leaving the editor.
  useEffect(() => () => flushDrafts(), [])

  // Ensure a personal_songs row exists for this draft; returns its id.
  const ensurePersonalSong = useCallback(async (): Promise<string> => {
    const row = formToSongRow(canonicalizeForm(form))
    if (personalSongId.current) {
      await updatePersonalSong(supabase, personalSongId.current, row)
      return personalSongId.current
    }
    const created = (await createPersonalSong(supabase, {
      ...row,
      status: 'draft',
      source_song_id: sourceSongId.current,
      translation_source_song_id: translationSourceSongId,
    })) as unknown as { id: string }
    personalSongId.current = created.id
    persistDraft(form)
    return created.id
  }, [form, persistDraft, translationSourceSongId])

  const saveDraft = useCallback(async () => {
    setBusy(true)
    try {
      await ensurePersonalSong()
    } finally {
      setBusy(false)
    }
  }, [ensurePersonalSong])

  const submitForReview = useCallback(async () => {
    if (translationSourceSongId && !form.language) throw new Error('Choose a language for the translation.')
    if (hasErrors) throw new Error('Fix the required fields first.')
    setBusy(true)
    try {
      const pid = await ensurePersonalSong()
      const isEdit = !!(sourceSongId.current || publishedSongId.current)
      await submitSongSuggestion(supabase, {
        type: isEdit ? 'edit' : 'addition',
        payload: {
        ...formToSongRow(canonicalizeForm(form)),
        ...(translationSourceSongId ? { translationSourceId: translationSourceSongId } : {}),
      },
        songId: sourceSongId.current ?? publishedSongId.current ?? null,
        personalSongId: pid,
      })
      await updatePersonalSong(supabase, pid, { status: 'submitted' })
      removeDraft(draftId)
    } finally {
      setBusy(false)
    }
  }, [draftId, ensurePersonalSong, form, hasErrors, translationSourceSongId])

  const publish = useCallback(async () => {
    if (!canDirectWrite(role)) throw new Error('Only editors can publish directly.')
    if (translationSourceSongId && !form.language) throw new Error('Choose a language for the translation.')
    if (hasErrors) throw new Error('Fix the required fields first.')
    setBusy(true)
    try {
      const { data: userData } = await supabase.auth.getUser()
      const actorId = userData?.user?.id
      const existing = publishedSongId.current
        ? { id: publishedSongId.current, slug: publishedSongSlug ?? undefined } : {}
      const saved = translationSourceSongId && !publishedSongId.current
      ? await saveSongTranslation(supabase, {
          sourceId: translationSourceSongId,
          chart: { ...formToSongRow(canonicalizeForm(form)), status: 'published' },
        })
      : await upsertSong(supabase, canonicalizeForm(form), existing)
      try {
        await writeAuditLog(supabase, {
          actorId,
          action: 'direct_save',
          songId: saved.id,
          songSlug: saved.slug,
          songTitle: saved.title,
        })
      } catch {
        // audit is best-effort
      }
      if (personalSongId.current) {
        await updatePersonalSong(supabase, personalSongId.current, {
          status: 'published',
          published_song_id: saved.id,
        })
      }
      removeDraft(draftId)
      invalidateSongCatalog()
      return saved
    } finally {
      setBusy(false)
    }
  }, [draftId, form, hasErrors, role, translationSourceSongId, publishedSongSlug])

  async function linkTranslation(sourceId: string | null) {
    if (!canDirectWrite(role) || !publishedSongId.current) return
    const saved = await saveSongTranslation(supabase, { sourceId, chartId: publishedSongId.current })
    setSongGroupId(saved.song_group_id)
    const local = getDraft(draftId)
    if (local) upsertDraft({ ...local, songGroupId: saved.song_group_id })
    invalidateSongCatalog()
  }

  return {
    form,
    setField,
    errors,
    hasErrors,
    busy,
    canPublish: canDirectWrite(role),
    translationSourceSongId,
    translationSourceTitle,
    translationSourceSlug,
    publishedSongId: publishedSongId.current,
    publishedSongSlug,
    songGroupId,
    linkTranslation,
    saveDraft,
    submitForReview,
    publish,
  }
}
