import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Animated, Linking, Pressable, ScrollView, Text, View } from 'react-native'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import * as Crypto from 'expo-crypto'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { runOnJS } from 'react-native-reanimated'
import * as Haptics from 'expo-haptics'
import * as Sharing from 'expo-sharing'
import type { SongDoc } from '@gracechords/core'
import {
  formatKeyDisplay,
  parseChordProOrLegacy,
  stepsBetween,
  transposeSymPrefer,
  songRowToForm,
  getLanguageChipLabel,
  canDirectWrite,
  translationSongForm,
  fetchSongList,
  saveSongTranslation,
  fetchPersonalSongById,
} from '@gracechords/core'
import {
  CHART_FONT_SIZE,
  CHART_LINE_HEIGHT,
  CHART_LYRIC_FONT,
  type ChordStyle,
} from '../../src/components/ChordChart'
// CHART_LINE_HEIGHT / CHART_FONT_SIZE / CHART_LYRIC_FONT drive the raw-text fallback.
import OptionSheet from '../../src/components/OptionSheet'
import { useUserRole } from '../../src/lib/useUserRole'
import ExportSheet from '../../src/components/ExportSheet'
import HeaderIconButton from '../../src/components/HeaderIconButton'
import KeyPickerSheet from '../../src/components/setlist/KeyPickerSheet'
import Screen from '../../src/components/Screen'
import StarButton from '../../src/components/StarButton'
import SymbolIcon from '../../src/components/SymbolIcon'
import TransposeBar from '../../src/components/TransposeBar'
import AutoFitChart from '../../src/components/AutoFitChart'
import ViewOptionsSheet, {
  type Accidental,
  defaultAccidental,
  resolvePreferFlat,
} from '../../src/components/ViewOptionsSheet'
import { capoChipValues } from '../../src/lib/capo'
import { exportSong } from '../../src/lib/exportSong'
import { pushSongToTelegram, TELEGRAM_BOT_URL } from '../../src/lib/telegramPush'
import { invalidateSongCatalog, useSong, usePersonalSong, useSongTranslations } from '../../src/lib/useSong'
import { supabase } from '../../src/lib/supabase'
import { upsertDraft } from '../../src/lib/drafts/draftsStore'
import { actionFailureMessage } from '../../src/lib/errors'
import { PersonalChip } from '../../src/components/PersonalChip'
import { recordSongOpened, updateRecentKey } from '../../src/lib/recents'
import { useSongOpenStats } from '../../src/lib/songStats'
import { useAutoHideChrome, useAutoHidePref } from '../../src/lib/autoHideChrome'
import { getDefaultsSnapshot, setDefaultKeepAwake, useAppDefaults } from '../../src/lib/defaults'
import { useKeepAwakeWhileFocused } from '../../src/lib/keepAwake'
import { useChartAutoFit } from '../../src/lib/useChartAutoFit'
import { useTheme } from '../../src/theme/ThemeProvider'
import { startOrManageLiveSession, useLiveSessionSource } from '../../src/lib/useLiveSession'

// Song Viewer. Pass 1 built the static monospaced chart; pass 2 adds the live
// view controls (floating transpose bar, View-options sheet) and the Export &
// share sheet (server-rendered PDF/JPG via the web app's /api/export/song
// Pages Function, system share, Telegram push). View state here is
// session-ephemeral useState — discarded on unmount, never persisted — except
// the tablet-only column mode, which persists per song (src/lib/viewerPrefs).
// The optional `initialKey` param seeds the transpose so a setlist can open
// the Viewer at its own key with no refactor.

// Extra scroll room so the last lines clear the floating transpose bar.
const TRANSPOSE_BAR_CLEARANCE = 96

export default function ViewerScreen() {
  const t = useTheme()
  const { t: tx } = useTranslation(['song', 'export', 'errors', 'common', 'songLanguages'])
  const router = useRouter()
  const { slug, title, songKey, initialKey, source, personalId, chartDisplay } = useLocalSearchParams<{
    slug: string
    title?: string
    songKey?: string
    initialKey?: string
    source?: string
    personalId?: string
    chartDisplay?: string
  }>()

  // A personal draft is read from personal_songs (owner-scoped); a catalog song
  // from the shared cache. Both hooks are always called (undefined arg = no-op)
  // so hook order stays stable.
  const isPersonal = source === 'personal'
  const catalog = useSong(isPersonal ? undefined : slug)
  const personal = usePersonalSong(isPersonal ? personalId : undefined)
  const { song, loading, error } = isPersonal ? personal : catalog
  const [chartLink, setChartLink] = useState<{ id: string; groupId: string | null } | null>(null)
  const currentGroupId = chartLink?.id === song?.id ? chartLink?.groupId : song?.song_group_id
  const charts = useSongTranslations(isPersonal ? null : currentGroupId)
  const [linkChoices, setLinkChoices] = useState<{ id: string; title: string; artist: string | null; language?: string | null }[]>([])
  const { role } = useUserRole()
  const canTranslate = !isPersonal && canDirectWrite(role)

  // Record the open for Home's "Continue where you left off" card once the song
  // (with its real title/artist/key) has loaded. Device-local history only.
  useEffect(() => {
    if (!song || isPersonal) return
    recordSongOpened({
      id: song.id,
      slug: song.slug,
      title: song.title,
      artist: song.artist,
      default_key: song.default_key,
      time_signature: song.time_signature,
      tempo: song.tempo,
    })
  }, [song])

  // Song Stats: a song kept on screen 15s+ counts as an open (invisible).
  useSongOpenStats(
    song ? { songId: isPersonal ? personalId || song.id : song.id, source: isPersonal ? 'personal' : 'catalog' } : null,
  )

  const { doc, parseError } = useMemo<{ doc: SongDoc | null; parseError: boolean }>(() => {
    if (!song?.chordpro_content) return { doc: null, parseError: false }
    try {
      return { doc: parseChordProOrLegacy(song.chordpro_content), parseError: false }
    } catch {
      return { doc: null, parseError: true }
    }
  }, [song])

  // Transpose: `delta` is the user's ±1 taps; the initialKey seed is a pure
  // per-render derivation so it needs no effect and survives the doc-load
  // race (stepsBetween degrades to 0 while keys are unknown). Ephemeral —
  // discarded on unmount, never persisted.
  const [delta, setDelta] = useState(0)
  // View options — all session-ephemeral.
  const [showChords, setShowChords] = useState(chartDisplay?.[0] !== '0')
  const [showSections, setShowSections] = useState(chartDisplay?.[1] !== '0')
  // Chord style initializes from the app-wide default (read-on-open); in-viewer
  // changes stay session-local — no write-back to the global default.
  const [chordStyle, setChordStyle] = useState<ChordStyle>(() => {
    const style = chartDisplay?.split(':')[1]
    return style === 'letters' || style === 'solfege' ? style : getDefaultsSnapshot().chordStyle
  })
  const [accidental, setAccidental] = useState<Accidental>(chartDisplay?.endsWith(':flat') ? 'flat' : 'sharp')
  // Seed the accidental from the key until the user flips it themselves.
  const accidentalTouched = useRef(Boolean(chartDisplay))
  const setAccidentalManual = (v: Accidental) => {
    accidentalTouched.current = true
    setAccidental(v)
  }
  const [sheet, setSheet] = useState<null | 'options' | 'export' | 'key' | 'language' | 'linkTranslation'>(null)
  // Header is a floating overlay so the chart runs edge-to-edge; its measured
  // height seeds the chart's top inset, so the first line starts where the
  // header sits and the user can scroll up into that space.
  const [headerH, setHeaderH] = useState(0)
  const [chartAreaH, setChartAreaH] = useState(0)

  const nativeKey = doc?.meta?.key || song?.default_key || songKey || ''
  const seedSteps = initialKey ? stepsBetween(nativeKey, initialKey) : 0
  const steps = (((seedSteps + delta) % 12) + 12) % 12
  const preferFlat = resolvePreferFlat(accidental)
  const effectiveKey = steps ? transposeSymPrefer(nativeKey, steps, preferFlat) : nativeKey

  async function linkChart(sourceId: string | null) {
    if (!song || !canTranslate) return
    try {
      const saved = await saveSongTranslation(supabase, { sourceId, chartId: song.id })
      setChartLink({ id: song.id, groupId: saved.song_group_id })
      invalidateSongCatalog()
    } catch (error) {
      Alert.alert(tx('songLanguages:translations'),
        error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error))
    }
  }

  function selectChart(value: string) {
    if (!song) return
    if (value === 'add-translation') {
      const draftId = Crypto.randomUUID()
      upsertDraft({
        id: draftId, form: translationSongForm(song), status: 'draft', updatedAt: '',
        translationSourceSongId: song.id, translationSourceTitle: song.title, translationSourceSlug: song.slug,
      })
      router.push({ pathname: '/editor/[draftId]', params: { draftId } })
      return
    }
    if (value === 'unlink-translation') {
      void linkChart(null)
      return
    }
    if (value === 'link-existing') {
      fetchSongList(supabase, {
        columns: 'id, title, artist, language, song_group_id', publishedOnly: true,
      }).then(rows => {
        setLinkChoices(rows.filter(chart => chart.id !== song.id))
        setSheet('linkTranslation')
      }).catch(error => Alert.alert(tx('songLanguages:translations'), String(error.message || error)))
      return
    }
    if (value !== slug) {
      router.replace({
        pathname: '/viewer/[slug]',
        params: {
          slug: value,
          ...(delta || initialKey ? { initialKey: effectiveKey } : {}),
          chartDisplay: `${Number(showChords)}${Number(showSections)}:${chordStyle}:${accidental}`,
        },
      })
    }
  }

  // Mirror the displayed key into the recent-songs entry (data only — the
  // Home Recent-songs card reopens the song in this key via initialKey).
  // Runs after the recordSongOpened effect above, so the entry always exists.
  useEffect(() => {
    if (song && !isPersonal && effectiveKey) updateRecentKey(song.slug, effectiveKey)
  }, [song, effectiveKey])

  useEffect(() => {
    if (!accidentalTouched.current) setAccidental(defaultAccidental(nativeKey))
  }, [nativeKey])

  // Single-song live session: a session whose snapshot holds just this song
  // (uid i0). Catalog songs only — a personal song would reach followers as an
  // "unavailable" placeholder.
  const live = useLiveSessionSource(!isPersonal && slug ? { kind: 'song', slug } : null)
  // Resuming: restore the transpose the session last broadcast (once the chart
  // has loaded, so seedSteps reflects the real native key) before sending.
  const [restoredToken, setRestoredToken] = useState(0)
  useEffect(() => {
    if (live.restoreToken === restoredToken) return
    const r = live.restore
    if (r && !song && !error) return
    if (r) setDelta(r.transpose - seedSteps)
    live.release()
    setRestoredToken(live.restoreToken)
  }, [live, restoredToken, song, error, seedSteps])
  const { live: isLive, broadcast, restoreToken } = live
  useEffect(() => {
    if (!isLive || restoreToken !== restoredToken) return
    broadcast({ itemUid: 'i0', transpose: steps, currentKey: effectiveKey || null })
  }, [isLive, broadcast, restoreToken, restoredToken, steps, effectiveKey])

  const onLiveButton = () => {
    if (!song || isPersonal) return
    startOrManageLiveSession(
      tx,
      { kind: 'song', slug: song.slug },
      [{ songId: song.id, toKey: null, song: { slug: song.slug, title: song.title, default_key: song.default_key } }],
      song.title || null,
    )
  }

  // Chrome auto-hide (persisted preference). Pinned visible while a sheet is
  // open so it can't hide behind one. Tap the chart to bring it back.
  const [autoHide, setAutoHide] = useAutoHidePref()
  // Keep-awake: shared persisted preference (defaults store), engaged only while
  // this screen is focused so it never holds the lock in the background.
  const { keepAwake } = useAppDefaults()
  useKeepAwakeWhileFocused(keepAwake)
  // Only arm auto-hide when there's a chart to tap (tap-to-reveal lives on the
  // chart); otherwise the header could hide with no way to bring it back.
  const { visible: chromeVisible, opacity: chromeOpacity, reveal } = useAutoHideChrome(
    autoHide && sheet === null && !!doc,
  )
  const tapReveal = useMemo(
    () => Gesture.Tap().onEnd(() => runOnJS(reveal)()),
    [reveal],
  )

  // Column ceiling + auto-fit font, shared with the Setlist Performer.
  const autoFit = useChartAutoFit({
    chartAreaH,
    headerH,
    horizontalPadding: t.spacing.lg,
    columnGap: t.spacing.lg,
    topGap: t.spacing.sm,
    chromeVisible,
  })

  const transposeBy = (dir: 1 | -1) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {})
    reveal()
    setDelta((d) => d + dir)
  }

  // Long-press key selector: jump straight to a chosen key by deriving the
  // relative delta the transpose model already uses (null = back to the song's
  // own key). Uses the same transpose/accidental state as the ± taps.
  const pickKey = (key: string | null) => {
    Haptics.selectionAsync().catch(() => {})
    if (key === null) {
      setDelta(-seedSteps)
      accidentalTouched.current = false
      setAccidental(defaultAccidental(nativeKey))
    } else {
      setDelta(stepsBetween(nativeKey, key) - seedSteps)
      setAccidentalManual(key.includes('b') ? 'flat' : 'sharp')
    }
  }

  const displayTitle = song?.title || title || slug
  const keyLabel = effectiveKey ? formatKeyDisplay(effectiveKey, chordStyle) : ''
  // Capo chip: only a net DOWNWARD ± transpose (delta < 0) has a capo
  // equivalent — the played shapes sit below the sounding key, which stays the
  // seeded/native key the taps started from. Zero/upward → null → no chip.
  const capoValues = effectiveKey ? capoChipValues(delta, effectiveKey, preferFlat, chordStyle) : null
  const capoText = capoValues ? tx('song:viewer.capo', capoValues) : null

  // Open the editor on this personal draft: re-fetch the full row (the viewer
  // detail omits tags/country/etc.), seed a local draft, and push the editor.
  const handleEditPersonal = async () => {
    if (!personalId) return
    try {
      const row = (await fetchPersonalSongById(supabase, personalId)) as
        | (Record<string, any> & { id: string; source_song_id?: string | null; published_song_id?: string | null })
        | null
      if (!row) return
      const draftId = Crypto.randomUUID()
      const translationSource = row.translation_source_song_id
        ? await supabase.from('songs').select('title, slug').eq('id', row.translation_source_song_id).maybeSingle()
        : null
      upsertDraft({
        id: draftId,
        personalSongId: row.id,
        sourceSongId: row.source_song_id ?? null,
        translationSourceSongId: row.translation_source_song_id ?? null,
        translationSourceTitle: translationSource?.data?.title ?? null,
        translationSourceSlug: translationSource?.data?.slug ?? null,
        publishedSongId: row.published_song_id ?? null,
        form: songRowToForm(row),
        status: 'draft',
        updatedAt: '',
      })
      router.push({ pathname: '/editor/[draftId]', params: { draftId } })
    } catch (err) {
      // Was Alert.alert('Error', err.message): an untranslated title and the
      // raw provider text straight to the user — exactly what errors.ts warns
      // about, and how `column … does not exist` reached a user before.
      // actionFailureMessage logs the detail and returns localized copy.
      Alert.alert(
        tx('song:viewer.couldNotOpenEditorTitle'),
        actionFailureMessage('Viewer.editPersonal', err, tx),
      )
    }
  }

  // --- Export handlers (screen owns errors; the sheet owns busy state) -----
  const exportKey = steps ? effectiveKey : ''

  const shareFile = async (format: 'pdf' | 'jpg') => {
    if (!song) return
    const uri = await exportSong({ songId: song.id, key: exportKey, format })
    await Sharing.shareAsync(uri)
  }

  const handleExport = async (format: 'pdf' | 'jpg') => {
    try {
      await shareFile(format)
      setSheet(null)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg === 'image_unavailable') {
        Alert.alert(tx('export:alerts.imageUnavailableTitle'), tx('export:alerts.imageUnavailableSong'))
      } else if (msg === 'not_signed_in') {
        Alert.alert(tx('export:alerts.signInRequiredTitle'), tx('export:alerts.signInToExportSongs'))
      } else {
        // `msg` above is only for matching the two sentinel strings the export
        // path throws; it must not become the body. Anything else is a real
        // failure and gets localized copy, not the provider's wording.
        Alert.alert(
          tx('export:alerts.exportFailedTitle'),
          actionFailureMessage('Viewer.export', err, tx),
        )
      }
    }
  }

  const handleTelegram = async () => {
    if (!song) return
    try {
      const result = await pushSongToTelegram({ songId: song.id, key: exportKey })
      if (result === 'not_linked') {
        Alert.alert(
          tx('export:alerts.linkTelegramTitle'),
          tx('export:alerts.linkTelegramMessage'),
          [
            { text: tx('export:alerts.openTelegram'), onPress: () => Linking.openURL(TELEGRAM_BOT_URL) },
            { text: tx('export:alerts.notNow'), style: 'cancel' },
          ],
        )
        return
      }
      setSheet(null)
      Alert.alert(tx('export:alerts.sentTitle'), tx('export:alerts.sentSongMessage'))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      Alert.alert(
        msg === 'not_signed_in' ? tx('export:alerts.signInRequiredTitle') : tx('export:alerts.telegramFailedTitle'),
        msg === 'not_signed_in' ? tx('export:alerts.signInToSendTelegram') : msg,
      )
    }
  }

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />
      <Animated.View
        onLayout={(e) => setHeaderH(e.nativeEvent.layout.height)}
        pointerEvents={chromeVisible ? 'auto' : 'none'}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          zIndex: 10,
          opacity: chromeOpacity,
          backgroundColor: t.colors.bg,
          paddingHorizontal: t.spacing.lg,
          paddingTop: t.spacing.sm,
          paddingBottom: t.spacing.sm,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Pressable
            onPress={() => router.back()}
            accessibilityRole="button"
            hitSlop={8}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}
          >
            <SymbolIcon name="chevron.left" size={22} color={t.colors.accent} />
            <Text style={{ fontSize: 16, fontWeight: '500', color: t.colors.accent }}>{tx('nav:songs')}</Text>
          </Pressable>
          <View style={{ flexDirection: 'row', gap: t.spacing.sm }}>
            {isPersonal ? (
              <HeaderIconButton icon="square.and.pencil" label={tx('song:viewer.editSong')} onPress={handleEditPersonal} />
            ) : null}
            {!isPersonal ? (
              <Pressable
                onPress={onLiveButton}
                disabled={live.busy || !song}
                accessibilityRole="button"
                accessibilityState={{ selected: live.live }}
                accessibilityLabel={live.live ? tx('setlist:session.manageTitle') : tx('setlist:session.start')}
                hitSlop={8}
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: t.radii.pill,
                  backgroundColor: live.live ? t.colors.accent : t.colors.surfaceAlt,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: live.busy || !song ? 0.5 : 1,
                }}
              >
                <SymbolIcon
                  name="antenna.radiowaves.left.and.right"
                  size={18}
                  color={live.live ? t.colors.onAccent : t.colors.ink}
                />
              </Pressable>
            ) : null}
            <HeaderIconButton icon="ellipsis" label={tx('song:viewer.viewOptions')} onPress={() => setSheet('options')} />
            <HeaderIconButton
              icon="square.and.arrow.up"
              iconSize={22}
              label={tx('export:exportAndShare')}
              onPress={() => setSheet('export')}
            />
          </View>
        </View>

        <View style={{ marginTop: t.spacing.md, flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm }}>
          <Text
            numberOfLines={2}
            style={{
              flexShrink: 1,
              fontSize: t.typography.largeTitle.fontSize,
              fontWeight: t.typography.largeTitle.fontWeight,
              letterSpacing: t.typography.largeTitle.letterSpacing,
              color: t.colors.ink,
            }}
          >
            {displayTitle}
          </Text>
          {isPersonal ? <PersonalChip /> : <StarButton songId={song?.id} />}
        </View>
        {/* Subtitle row: Key pill (+ time sig / BPM). The author/artist is
            deliberately absent — on stage the key has to be readable at a
            glance, and a long credit line crowded the pill off the row. */}
        <View
          style={{
            marginTop: 6,
            flexDirection: 'row',
            alignItems: 'center',
            gap: t.spacing.sm,
          }}
        >
          {keyLabel ? (
            <View
              style={{
                backgroundColor: t.colors.accentSoft,
                borderRadius: t.radii.pill,
                paddingHorizontal: 10,
                paddingVertical: 4,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '700', color: t.colors.textAccent }}>
                {tx('common:keyOf', { key: keyLabel })}
              </Text>
            </View>
          ) : null}
          {song && (charts.length > 1 || canTranslate) ? (
            <Pressable accessibilityRole="button" accessibilityLabel={tx('songLanguages:chartLanguage')}
              onPress={() => setSheet('language')}>
              <Text style={{ color: t.colors.textAccent }}>{getLanguageChipLabel(song.language)} ▾</Text>
            </Pressable>
          ) : song ? <Text style={{ color: t.colors.muted }}>{getLanguageChipLabel(song.language)}</Text> : null}
          {song?.time_signature ? (
            <Text style={{ fontSize: 12.5, color: t.colors.muted }}>{song.time_signature}</Text>
          ) : null}
          {song?.tempo ? (
            <Text style={{ fontSize: 12.5, color: t.colors.muted }}>{tx('common:bpm', { tempo: song.tempo })}</Text>
          ) : null}
        </View>
      </Animated.View>

      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={t.colors.accent} />
        </View>
      ) : error || !song ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: t.spacing.xl }}>
          <Text style={{ fontSize: t.typography.body.fontSize, fontWeight: '600', color: t.colors.ink }}>
            {tx('errors:couldntLoadSong')}
          </Text>
          <Text style={{ marginTop: t.spacing.sm, fontSize: 13.5, color: t.colors.muted, textAlign: 'center' }}>
            {/* `error` is an i18n key from useSong, never raw error text. A
                missing row is not an error (useSong resolves it to song === null),
                so the no-error branch is the not-found case. */}
            {error ? tx(error) : tx('errors:songNotFound')}
          </Text>
        </View>
      ) : doc ? (
        <View style={{ flex: 1 }} onLayout={(e) => setChartAreaH(e.nativeEvent.layout.height)}>
          <GestureDetector gesture={tapReveal}>
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{
                paddingHorizontal: t.spacing.lg,
                paddingTop: autoFit.paddingTop,
                paddingBottom: t.spacing.xxl * 2 + TRANSPOSE_BAR_CLEARANCE,
              }}
            >
              <AutoFitChart
                doc={doc}
                steps={steps}
                preferFlat={preferFlat}
                showChords={showChords}
                showSections={showSections}
                fontScale={autoFit.fontScale}
                chordStyle={chordStyle}
                maxColumns={autoFit.columns}
                viewportHeight={autoFit.viewportHeight}
                viewportHeightChromeHidden={autoFit.viewportHeightChromeHidden}
                onPlan={autoFit.onPlan}
                // Published bodies are immutable within a session, so their
                // measured heights are safe to reuse across mounts. Personal
                // drafts change under a fixed id — no cacheId, no reuse.
                cacheId={isPersonal ? undefined : slug}
              />
            </ScrollView>
          </GestureDetector>
          {keyLabel ? (
            <Animated.View
              pointerEvents={chromeVisible ? 'box-none' : 'none'}
              style={{
                opacity: chromeOpacity,
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 26,
                alignItems: 'center',
              }}
            >
              {capoText ? (
                <View
                  style={{
                    marginBottom: t.spacing.sm,
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                    borderRadius: t.radii.pill,
                    backgroundColor: t.colors.accentSoft,
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '700', color: t.colors.textAccent }}>
                    {capoText}
                  </Text>
                </View>
              ) : null}
              <TransposeBar
                keyLabel={keyLabel}
                onDown={() => transposeBy(-1)}
                onUp={() => transposeBy(1)}
                onLongPress={() => setSheet('key')}
              />
            </Animated.View>
          ) : null}
        </View>
      ) : (
        <RawFallback content={song.chordpro_content || ''} parseError={parseError} />
      )}

      <OptionSheet
        visible={sheet === 'language'}
        selectAfterDismiss
        title={tx('songLanguages:chartLanguage')}
        value={slug}
        options={[
          ...(charts.length ? charts : song ? [song] : []).map(chart => ({
            value: chart.slug, label: `${getLanguageChipLabel(chart.language)} · ${chart.title}`,
          })),
          ...(canTranslate ? [
            { value: 'add-translation', label: tx('songLanguages:addTranslation') },
            currentGroupId
              ? { value: 'unlink-translation', label: tx('songLanguages:unlink') }
              : { value: 'link-existing', label: tx('songLanguages:linkExisting') },
          ] : []),
        ]}
        onSelect={selectChart}
        onClose={() => setSheet(null)}
      />
      <OptionSheet
        visible={sheet === 'linkTranslation'}
        title={tx('songLanguages:linkExisting')}
        searchPlaceholder={tx('songLanguages:linkExisting')}
        value=""
        options={linkChoices.map(chart => ({
          value: chart.id,
          label: [chart.title, chart.artist, getLanguageChipLabel(chart.language)].filter(Boolean).join(' · '),
        }))}
        onSelect={value => { void linkChart(value) }}
        onClose={() => setSheet(null)}
      />
      <ViewOptionsSheet
        visible={sheet === 'options'}
        onClose={() => setSheet(null)}
        showChords={showChords}
        onShowChords={setShowChords}
        showSections={showSections}
        onShowSections={setShowSections}
        fontScale={autoFit.effectiveFontScale}
        fontAuto={autoFit.fontAuto}
        onFontScale={autoFit.onFontScale}
        chordStyle={chordStyle}
        onChordStyle={setChordStyle}
        accidental={accidental}
        onAccidental={setAccidentalManual}
        columns={autoFit.maxColumns > 1 ? autoFit.columns : undefined}
        onColumns={autoFit.maxColumns > 1 ? autoFit.setColumns : undefined}
        maxColumns={autoFit.maxColumns}
        autoHide={autoHide}
        onAutoHide={setAutoHide}
        keepAwake={keepAwake}
        onKeepAwake={setDefaultKeepAwake}
      />
      <KeyPickerSheet
        visible={sheet === 'key'}
        onClose={() => setSheet(null)}
        songTitle={displayTitle}
        currentKey={effectiveKey || null}
        nativeKey={nativeKey || null}
        hasOverride={steps !== 0}
        onPick={pickKey}
      />
      <ExportSheet
        visible={sheet === 'export'}
        onClose={() => setSheet(null)}
        onExport={handleExport}
        onTelegram={handleTelegram}
        live={
          isPersonal
            ? undefined
            : {
                active: live.live,
                busy: live.busy,
                onPress: () => {
                  setSheet(null)
                  onLiveButton()
                },
              }
        }
      />
    </Screen>
  )
}

// Parse failed (or the body is empty): still show the lyrics if we can by
// stripping [Chord] tokens and {directive} lines from the raw ChordPro text.
function RawFallback({ content, parseError }: { content: string; parseError: boolean }) {
  const t = useTheme()
  const { t: tx } = useTranslation('song')
  const lines = useMemo(
    () =>
      content
        .replace(/\r\n/g, '\n')
        .split('\n')
        .filter((ln) => !/^\s*\{[^}]*\}\s*$/.test(ln) && !/^\s*#/.test(ln))
        .map((ln) => ln.replace(/\[[^\]]*\]/g, '')),
    [content]
  )

  if (!lines.some((ln) => ln.trim())) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: t.spacing.xl }}>
        <Text style={{ fontSize: t.typography.body.fontSize, fontWeight: '600', color: t.colors.ink }}>
          {tx('viewer.noChart')}
        </Text>
        <Text style={{ marginTop: t.spacing.sm, fontSize: 13.5, color: t.colors.muted }}>
          {tx('viewer.noChartBody')}
        </Text>
      </View>
    )
  }

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ padding: t.spacing.lg, paddingBottom: t.spacing.xxl * 2 }}
    >
      {parseError ? (
        <Text style={{ marginBottom: t.spacing.md, fontSize: 13, color: t.colors.muted }}>
          {tx('viewer.rawFallback')}
        </Text>
      ) : null}
      {lines.map((ln, i) => (
        <Text
          key={i}
          style={{
            fontFamily: CHART_LYRIC_FONT,
            fontSize: CHART_FONT_SIZE,
            lineHeight: CHART_LINE_HEIGHT,
            color: t.colors.ink,
          }}
        >
          {ln || ' '}
        </Text>
      ))}
    </ScrollView>
  )
}
