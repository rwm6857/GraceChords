import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Animated as RNAnimated,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  type ViewProps,
} from 'react-native'
import { useIsFocused } from '@react-navigation/native'
import { requireNativeView, requireOptionalNativeModule } from 'expo'
import { useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import * as Haptics from 'expo-haptics'
import * as Clipboard from 'expo-clipboard'
import * as Sharing from 'expo-sharing'
import type { SongDoc } from '@gracechords/core'
import {
  effectiveKey as computeEffectiveKey,
  formatKeyDisplay,
  isVerseId,
  parseChordProOrLegacy,
  stepsBetween,
  transposeSymPrefer,
} from '@gracechords/core'
import { type ChordStyle } from '../components/ChordChart'
import AutoFitChart from '../components/AutoFitChart'
import VerseChart from '../components/VerseChart'
import HeaderIconButton from '../components/HeaderIconButton'
import Screen from '../components/Screen'
import StarButton from '../components/StarButton'
import SymbolIcon from '../components/SymbolIcon'
import TransposeBar from '../components/TransposeBar'
import ViewOptionsSheet, {
  type Accidental,
  defaultAccidental,
  resolvePreferFlat,
} from '../components/ViewOptionsSheet'
import PerformerShareSheet, {
  type PerformerShareHandlers,
} from '../components/setlist/PerformerShareSheet'
import { useTheme } from '../theme/ThemeProvider'
import { useSetlistBuilder } from '../lib/useSetlistBuilder'
import { prefetchSong, useSong, usePersonalSong } from '../lib/useSong'
import { useAutoHideChrome, useAutoHidePref } from '../lib/autoHideChrome'
import { getDefaultsSnapshot, setDefaultKeepAwake, useAppDefaults } from '../lib/defaults'
import { useKeepAwakeWhileFocused } from '../lib/keepAwake'
import { useChartAutoFit } from '../lib/useChartAutoFit'
import { exportSetlist, exportSong } from '../lib/exportSong'
import { buildSetlistShareUrl } from '../lib/setlistShare'
import { parseItemIndex } from '../lib/liveSession'
import { startOrManageLiveSession, useLiveSessionSource } from '../lib/useLiveSession'
import { usePerformerStats } from '../lib/songStats'
import {
  pushSetToTelegram,
  pushSongToTelegram,
  TELEGRAM_BOT_URL,
} from '../lib/telegramPush'

const TRANSPOSE_BAR_CLEARANCE = 120
const SWIPE_THRESHOLD = 50
const PerformerKeyboard =
  Platform.OS === 'ios' && requireOptionalNativeModule('PerformerKeyboard')
    ? requireNativeView<ViewProps & {
        onNavigate: (event: { nativeEvent: { direction: 'previous' | 'next' } }) => void
      }>('PerformerKeyboard')
    : null

// Setlist Viewer / Performer Mode: runs the set one song at a time. Reuses the
// Song Viewer's chart + transpose + view-options pieces (transpose is
// session-ephemeral here too — it seeds from each entry's setlist key but is
// never written back). Navigation is Prev/Next, horizontal swipe, and a
// tappable progress rail, all sliding between songs.
export default function PerformerScreen({ setlistId, autoLive = false }: { setlistId: string; autoLive?: boolean }) {
  const t = useTheme()
  const { t: tx } = useTranslation(['setlist', 'song', 'export', 'errors', 'common'])
  const router = useRouter()
  const isFocused = useIsFocused()

  // Read-only reuse of the builder hook for the ordered entries + song
  // metadata. We never mutate here, so its autosave stays idle.
  const { name, items, loading: setLoading, notFound, error: setError } = useSetlistBuilder(setlistId)

  // Leader-side live session (app-level store, src/lib/liveSession.ts). This
  // screen is attached while the live session's source is this setlist;
  // leaving it tells followers the leader has nothing open.
  const live = useLiveSessionSource(setlistId ? { kind: 'set', setlistId } : null)

  const [index, setIndex] = useState(0)
  const entry = items[index]
  // Personal-song entries (id `personal:<uuid>`) resolve from personal_songs;
  // catalog entries from the shared cache. Both hooks always run (undefined arg
  // = no-op) to keep hook order stable.
  const isVerseEntry = typeof entry?.songId === 'string' && isVerseId(entry.songId)
  const isPersonalEntry = typeof entry?.songId === 'string' && entry.songId.startsWith('personal:')
  const personalEntryId = isPersonalEntry ? entry!.songId.slice('personal:'.length) : undefined
  const catalogSong = useSong(isVerseEntry || isPersonalEntry ? undefined : entry?.song.slug)
  const personalSong = usePersonalSong(personalEntryId)
  const { song, loading: songLoading, error: songError } = isPersonalEntry ? personalSong : catalogSong

  // useSong keeps the previous song while the next loads, so guard every render
  // on the loaded song actually being this entry's song. Until it matches,
  // treat the chart as still loading (no stale flash / mistranspose).
  const songReady = !!(
    song &&
    entry &&
    (isPersonalEntry ? song.id === personalEntryId : song.slug === entry.song.slug)
  )

  const { doc, parseError } = useMemo<{ doc: SongDoc | null; parseError: boolean }>(() => {
    if (!songReady || !song?.chordpro_content) return { doc: null, parseError: false }
    try {
      return { doc: parseChordProOrLegacy(song.chordpro_content), parseError: false }
    } catch {
      return { doc: null, parseError: true }
    }
  }, [songReady, song])

  // Each entry's setlist key (override ?? native). Used to seed transpose and
  // to key the whole-set export/share payloads.
  const entryKeys = useMemo(
    () => items.map((it) => computeEffectiveKey(it, it.song)),
    [items],
  )

  // Prefetch every song's chart body in the background so Prev/Next/rail jumps
  // render instantly (the current song is fetched on demand by useSong below).
  useEffect(() => {
    for (const it of items) prefetchSong(it.song.slug)
  }, [items])

  // Transpose — ephemeral, reset on song change. nativeKey comes from the
  // entry's own catalog metadata (always current, unlike the loading `song`).
  const [delta, setDelta] = useState(0)
  // View options — session-ephemeral.
  const [showChords, setShowChords] = useState(true)
  const [showSections, setShowSections] = useState(true)
  // Chord style initializes from the app-wide default (read-on-open); in-session
  // changes stay local — no write-back to the global default.
  const [chordStyle, setChordStyle] = useState<ChordStyle>(() => getDefaultsSnapshot().chordStyle)
  const [accidental, setAccidental] = useState<Accidental>('sharp')
  // Seed from each song's key until the user flips it.
  const accidentalTouched = useRef(false)
  const setAccidentalManual = (v: Accidental) => {
    accidentalTouched.current = true
    setAccidental(v)
  }
  const [sheet, setSheet] = useState<null | 'options' | 'share'>(null)
  // Floating-overlay header height → chart top inset (edge-to-edge).
  const [headerH, setHeaderH] = useState(0)
  const [chartAreaH, setChartAreaH] = useState(0)

  const nativeKey = doc?.meta?.key || entry?.song.default_key || ''
  const targetKey = entryKeys[index] || nativeKey
  const seedSteps = targetKey ? stepsBetween(nativeKey, targetKey) : 0
  const steps = (((seedSteps + delta) % 12) + 12) % 12
  const preferFlat = resolvePreferFlat(accidental)
  const effectiveKey = steps ? transposeSymPrefer(nativeKey, steps, preferFlat) : nativeKey

  useEffect(() => {
    if (!accidentalTouched.current) setAccidental(defaultAccidental(nativeKey))
  }, [nativeKey])

  // Resuming a running session: move to the item + transpose the session last
  // broadcast before sending anything, so followers aren't pulled back to the
  // first song. The index lands first; the transpose waits for that song's
  // chart so `seedSteps` is computed from its real native key.
  const [restoredToken, setRestoredToken] = useState(0)
  useEffect(() => {
    if (live.restoreToken === restoredToken) return
    const r = live.restore
    const finish = () => {
      live.release()
      setRestoredToken(live.restoreToken)
    }
    if (!r) return finish()
    if (!items.length) return
    const target = Math.min(Math.max(parseItemIndex(r.itemUid) ?? 0, 0), items.length - 1)
    if (index !== target) {
      setIndex(target)
      setDelta(0)
      return
    }
    if (!songReady && !isVerseEntry && !songError && !parseError) return
    setDelta(r.transpose - seedSteps)
    finish()
  }, [live, restoredToken, items.length, index, songReady, isVerseEntry, songError, parseError, seedSteps])

  // Broadcast the leader's current item + transpose whenever they change. The
  // snapshot the session was created from preserves item order, so the current
  // item's stable uid is `i${index}`. `steps` is the net semitone offset from
  // native, which the follower re-applies to the same song. The store
  // de-dupes + debounces, so calling this on every relevant change is safe.
  const { live: isLive, broadcast, restoreToken } = live
  useEffect(() => {
    if (!isLive || restoreToken !== restoredToken) return
    broadcast({
      itemUid: `i${index}`,
      transpose: steps,
      currentKey: effectiveKey || null,
    })
  }, [isLive, broadcast, restoreToken, restoredToken, index, steps, effectiveKey])

  // Song Stats — invisible instrumentation, no UI. Which entry is on screen,
  // for how long, and in what key; written to device storage as it changes.
  usePerformerStats({
    setlistId,
    index,
    isVerse: isVerseEntry,
    meta:
      songReady && song && !isVerseEntry
        ? {
            songId: isPersonalEntry ? personalEntryId! : song.id,
            source: isPersonalEntry ? 'personal' : 'catalog',
            title: song.title,
            tags: song.tags ?? [],
          }
        : null,
    songKey: songReady ? effectiveKey || null : null,
    // Only while this set is the one leading the live session.
    liveSessionId: live.live ? live.active?.id ?? null : null,
  })

  // Chrome auto-hide (persisted). Pinned visible while a sheet is open; tap the
  // chart, change songs, or use the transpose bar to bring it back.
  const [autoHide, setAutoHide] = useAutoHidePref()
  // Keep-awake: shared persisted preference (defaults store), engaged only while
  // this screen is focused so it never holds the lock in the background.
  const { keepAwake } = useAppDefaults()
  useKeepAwakeWhileFocused(keepAwake)
  // Arm only when a chart is on screen (tap-to-reveal lives on the chart) and
  // no sheet is open, so chrome can't hide behind a spinner or a sheet.
  const { visible: chromeVisible, opacity: chromeOpacity, reveal } = useAutoHideChrome(
    autoHide && sheet === null && songReady,
  )

  // Column ceiling + auto-fit font, shared with the Song Viewer. Both are
  // session-wide here, not per song: the whole point is that a set plays
  // through without the layout changing under the performer.
  const autoFit = useChartAutoFit({
    chartAreaH,
    headerH,
    horizontalPadding: t.spacing.lg,
    columnGap: t.spacing.lg,
    topGap: t.spacing.sm,
    chromeVisible,
  })

  // Slide transition between songs (reanimated).
  const slideX = useSharedValue(0)
  const slideOpacity = useSharedValue(1)
  const chartAnim = useAnimatedStyle(() => ({
    transform: [{ translateX: slideX.value }],
    opacity: slideOpacity.value,
  }))

  const count = items.length

  const goTo = useCallback(
    (next: number, dir: 'next' | 'prev') => {
      if (next < 0 || next >= count || next === index) return
      setSheet(null)
      setDelta(0)
      reveal()
      slideX.value = dir === 'next' ? 26 : -26
      slideOpacity.value = 0.15
      setIndex(next)
      slideX.value = withTiming(0, { duration: 260 })
      slideOpacity.value = withTiming(1, { duration: 240 })
      Haptics.selectionAsync().catch(() => {})
    },
    [count, index, reveal, slideX, slideOpacity],
  )

  const goNext = useCallback(() => goTo(index + 1, 'next'), [goTo, index])
  const goPrev = useCallback(() => goTo(index - 1, 'prev'), [goTo, index])

  const transposeBy = (dir: 1 | -1) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {})
    reveal()
    setDelta((d) => d + dir)
  }

  // Horizontal swipe to change songs. activeOffsetX/failOffsetY keep it from
  // fighting vertical scroll; the ~50px threshold + horizontal-dominance check
  // mirror the reference. Memoized because a fresh Gesture config reconfigures
  // the native handler on every render, and AutoFitChart's layout search
  // re-renders this screen many times per song.
  const chartGesture = useMemo(() => {
    const swipe = Gesture.Pan()
      .activeOffsetX([-30, 30])
      .failOffsetY([-24, 24])
      .onEnd((e) => {
        const dx = e.translationX
        const dy = e.translationY
        if (Math.abs(dx) > SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy) + 8) {
          if (dx < 0) runOnJS(goNext)()
          else runOnJS(goPrev)()
        }
      })

    // A quick tap on the chart reveals hidden chrome (and resets the idle
    // timer); it races the swipe so a drag still changes songs.
    const tapReveal = Gesture.Tap().onEnd(() => runOnJS(reveal)())
    return Gesture.Race(swipe, tapReveal)
  }, [goNext, goPrev, reveal])

  // Use the entry's catalog metadata for the header so it tracks the current
  // song immediately, not the still-loading `song`.
  const displayTitle = entry?.song.title || ''
  const keyLabel = effectiveKey ? formatKeyDisplay(effectiveKey, chordStyle) : ''
  // The song-scope export key is whatever the performer is currently viewing:
  // '' (native) when not transposed away from native, else the displayed key.
  // This matches the on-screen chart even after transposing back to native.
  const exportKey = effectiveKey && effectiveKey !== nativeKey ? effectiveKey : ''

  // --- Export / share handlers (screen owns errors) ------------------------
  function reportError(title: string, err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    if (msg === 'not_signed_in') Alert.alert(tx('export:alerts.signInRequiredTitle'), tx('export:alerts.signInToExport'))
    else if (msg === 'image_unavailable') {
      Alert.alert(tx('export:alerts.imageUnavailableTitle'), tx('export:alerts.imageUnavailableGeneric'))
    } else Alert.alert(title, msg)
  }

  // Start / manage the live session (header button, share-sheet row, or the
  // builder's "?live=1" hand-off). Starting builds the frozen snapshot from the
  // current entries; both starting and managing surface the session menu, from
  // which the leader shares a link or ends the session.
  function onSessionButton() {
    if (!live.live && !count) {
      Alert.alert(tx('setlist:performer.noSongs'))
      return
    }
    startOrManageLiveSession(
      tx,
      { kind: 'set', setlistId },
      items.map((it) => ({ songId: it.songId, toKey: it.toKey, song: it.song })),
      name || null,
    )
  }

  // Arrived from the builder's "Have everyone follow along" row: go live once the
  // entries are in (and only if this set isn't live already).
  const autoLiveDone = useRef(false)
  useEffect(() => {
    if (!autoLive || autoLiveDone.current || setLoading || !count) return
    autoLiveDone.current = true
    if (!live.live) onSessionButton()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLive, setLoading, count, live.live])

  const shareSongFile = async (format: 'pdf' | 'jpg') => {
    if (!entry) return
    const uri = await exportSong({ songId: entry.songId, key: exportKey, format })
    await Sharing.shareAsync(uri)
  }

  async function notLinkedAlert() {
    Alert.alert(
      tx('export:alerts.linkTelegramTitle'),
      tx('export:alerts.linkTelegramMessage'),
      [
        { text: tx('export:alerts.openTelegram'), onPress: () => Linking.openURL(TELEGRAM_BOT_URL) },
        { text: tx('export:alerts.notNow'), style: 'cancel' },
      ],
    )
  }

  const shareHandlers: PerformerShareHandlers = {
    onExportSong: async (format) => {
      try {
        await shareSongFile(format)
        setSheet(null)
      } catch (err) {
        reportError(tx('export:alerts.exportFailedTitle'), err)
      }
    },
    onTelegramSong: async () => {
      if (!entry) return
      try {
        const result = await pushSongToTelegram({ songId: entry.songId, key: exportKey })
        if (result === 'not_linked') return notLinkedAlert()
        setSheet(null)
        Alert.alert(tx('export:alerts.sentTitle'), tx('export:alerts.sentSongMessage'))
      } catch (err) {
        reportError(tx('export:alerts.telegramFailedTitle'), err)
      }
    },
    onExportSet: async () => {
      try {
        const uri = await exportSetlist(
          items.map((it, i) => ({ songId: it.songId, key: entryKeys[i] })),
        )
        await Sharing.shareAsync(uri)
        setSheet(null)
      } catch (err) {
        reportError(tx('export:alerts.exportFailedTitle'), err)
      }
    },
    onCopyLink: async () => {
      try {
        await Clipboard.setStringAsync(buildSetlistShareUrl(items))
        setSheet(null)
        Alert.alert(tx('export:alerts.copiedTitle'), tx('export:alerts.setLinkCopied'))
      } catch (err) {
        reportError(tx('export:alerts.couldNotCopyLinkTitle'), err)
      }
    },
    onTelegramSet: async () => {
      try {
        const result = await pushSetToTelegram(
          items.map((it, i) => ({ songId: it.songId, key: entryKeys[i] })),
        )
        if (result === 'not_linked') return notLinkedAlert()
        setSheet(null)
        Alert.alert(tx('export:alerts.sentTitle'), tx('export:alerts.sentSetMessage'))
      } catch (err) {
        reportError(tx('export:alerts.telegramFailedTitle'), err)
      }
    },
  }

  const navButtonStyle = (disabled: boolean) => ({
    width: 50,
    height: 50,
    borderRadius: t.radii.pill,
    backgroundColor: t.colors.surface,
    borderWidth: 1,
    borderColor: t.colors.border,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    opacity: disabled ? 0.4 : 1,
  })

  if (notFound) {
    return (
      <Screen edges={['top', 'left', 'right', 'bottom']}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: t.spacing.xl }}>
          <Text style={{ fontSize: t.typography.body.fontSize, color: t.colors.muted }}>
            {tx('setlist:performer.notFound')}
          </Text>
        </View>
      </Screen>
    )
  }

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']}>
      {PerformerKeyboard && isFocused && sheet === null && !setLoading && count > 1 ? (
        <PerformerKeyboard
          pointerEvents="none"
          accessible={false}
          style={{ position: 'absolute', width: 0, height: 0 }}
          onNavigate={({ nativeEvent }) => {
            if (nativeEvent.direction === 'previous') goPrev()
            else goNext()
          }}
        />
      ) : null}
      {/* Header — floating overlay so the chart runs edge-to-edge; auto-hides
          with the rest of the chrome. */}
      <RNAnimated.View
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
            accessibilityLabel={tx('setlist:performer.backToSetlist')}
            hitSlop={8}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}
          >
            <SymbolIcon name="chevron.left" size={22} color={t.colors.accent} />
            <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '500', color: t.colors.accent, maxWidth: 160 }}>
              {name || tx('setlist:performer.back')}
            </Text>
          </Pressable>
          <View style={{ flexDirection: 'row', gap: t.spacing.sm }}>
            <Pressable
              onPress={onSessionButton}
              disabled={live.busy}
              accessibilityRole="button"
              accessibilityState={{ selected: live.live }}
              accessibilityLabel={
                live.live ? tx('setlist:session.manageTitle') : tx('setlist:session.start')
              }
              hitSlop={8}
              style={{
                width: 40,
                height: 40,
                borderRadius: t.radii.pill,
                backgroundColor: live.live ? t.colors.accent : t.colors.surfaceAlt,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: live.busy ? 0.5 : 1,
              }}
            >
              <SymbolIcon
                name="antenna.radiowaves.left.and.right"
                size={18}
                color={live.live ? t.colors.onAccent : t.colors.ink}
              />
            </Pressable>
            <HeaderIconButton icon="ellipsis" label={tx('setlist:performer.viewOptions')} onPress={() => setSheet('options')} />
            <HeaderIconButton
              icon="square.and.arrow.up"
              iconSize={22}
              label={tx('export:exportAndShare')}
              onPress={() => setSheet('share')}
            />
          </View>
        </View>

        {/* Progress rail (multi-song only) */}
        {count > 1 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: t.spacing.md }}>
            {items.map((it, i) => {
              const isCurrent = i === index
              const isPast = i < index
              return (
                <Pressable
                  key={it.entryKey}
                  onPress={() => goTo(i, i > index ? 'next' : 'prev')}
                  accessibilityRole="button"
                  accessibilityLabel={tx('setlist:performer.goToSong', { number: i + 1 })}
                  hitSlop={{ top: 10, bottom: 10 }}
                  style={{ flex: isCurrent ? 1.6 : 1 }}
                >
                  <View
                    style={{
                      height: 4,
                      borderRadius: 2,
                      // Done = faded accent, current = lit accent, upcoming = empty.
                      backgroundColor: isCurrent
                        ? t.colors.accent
                        : isPast
                          ? t.colors.accentSoft
                          : t.colors.surfaceAlt,
                    }}
                  />
                </Pressable>
              )
            })}
          </View>
        ) : null}

        {/* Title (+ favorite) + key. No author/artist line: mid-set the key is
            the only metadata worth header space, and a long credit line pushed
            the key pill out of the row. */}
        <View style={{ marginTop: t.spacing.md, flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm }}>
          <Text
            numberOfLines={1}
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
          <StarButton songId={entry?.song.id} />
        </View>
        {keyLabel ? (
          <View style={{ marginTop: 6, flexDirection: 'row', alignItems: 'center' }}>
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
          </View>
        ) : null}
      </RNAnimated.View>

      {/* Chart area */}
      {isVerseEntry && entry ? (
        <GestureDetector gesture={chartGesture}>
          <Animated.View style={[{ flex: 1 }, chartAnim]}>
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{
                paddingHorizontal: t.spacing.lg,
                paddingTop: autoFit.paddingTop,
                paddingBottom: t.spacing.xxl * 2 + TRANSPOSE_BAR_CLEARANCE,
              }}
            >
              <VerseChart verseRef={entry.songId} />
            </ScrollView>
          </Animated.View>
        </GestureDetector>
      ) : setLoading || songLoading || (entry && !songReady && !songError) ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={t.colors.accent} />
        </View>
      ) : setError || songError || !entry ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: t.spacing.xl }}>
          <Text style={{ fontSize: t.typography.body.fontSize, fontWeight: '600', color: t.colors.ink }}>
            {!entry ? tx('setlist:performer.noSongs') : tx('errors:couldntLoadSong')}
          </Text>
          {setError || songError ? (
            <Text style={{ marginTop: t.spacing.sm, fontSize: 13.5, color: t.colors.muted, textAlign: 'center' }}>
              {setError || songError}
            </Text>
          ) : null}
        </View>
      ) : (
        <GestureDetector gesture={chartGesture}>
          <Animated.View
            style={[{ flex: 1 }, chartAnim]}
            onLayout={(e) => setChartAreaH(e.nativeEvent.layout.height)}
          >
            {doc ? (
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
                  // Prev/Next remounts this; a slug keeps the previous song's
                  // measured heights so stepping back is instant. Personal
                  // entries opt out — their bodies can change under a fixed id.
                  cacheId={isPersonalEntry ? undefined : entry?.song.slug}
                />
              </ScrollView>
            ) : (
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: t.spacing.xl, paddingTop: headerH }}>
                <Text style={{ fontSize: t.typography.body.fontSize, fontWeight: '600', color: t.colors.ink }}>
                  {parseError ? tx('song:viewer.chordsUnavailable') : tx('song:viewer.noChart')}
                </Text>
                <Text style={{ marginTop: t.spacing.sm, fontSize: 13.5, color: t.colors.muted }}>
                  {tx('song:viewer.noChartBody')}
                </Text>
              </View>
            )}
          </Animated.View>
        </GestureDetector>
      )}

      {/* Bottom controls: equal gutters hold Prev/Next so the transpose island
          stays dead-center regardless of nav presence (auto-hides too). */}
      <RNAnimated.View
        pointerEvents={chromeVisible ? 'box-none' : 'none'}
        style={{
          opacity: chromeOpacity,
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 26,
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: t.spacing.lg,
        }}
      >
        <View style={{ width: 50, alignItems: 'flex-start' }}>
          {count > 1 ? (
            <Pressable
              onPress={goPrev}
              disabled={index === 0}
              accessibilityRole="button"
              accessibilityLabel={tx('setlist:performer.previousSong')}
              style={navButtonStyle(index === 0)}
            >
              <SymbolIcon name="chevron.left" size={22} color={t.colors.accent} weight="semibold" />
            </Pressable>
          ) : null}
        </View>

        <View style={{ flex: 1, alignItems: 'center' }}>
          {keyLabel ? (
            <TransposeBar keyLabel={keyLabel} onDown={() => transposeBy(-1)} onUp={() => transposeBy(1)} />
          ) : null}
        </View>

        <View style={{ width: 50, alignItems: 'flex-end' }}>
          {count > 1 ? (
            <Pressable
              onPress={goNext}
              disabled={index === count - 1}
              accessibilityRole="button"
              accessibilityLabel={tx('setlist:performer.nextSong')}
              style={navButtonStyle(index === count - 1)}
            >
              <SymbolIcon name="chevron.right" size={22} color={t.colors.accent} weight="semibold" />
            </Pressable>
          ) : null}
        </View>
      </RNAnimated.View>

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
      <PerformerShareSheet
        visible={sheet === 'share'}
        onClose={() => setSheet(null)}
        songCount={count}
        initialScope={count > 1 ? 'set' : 'song'}
        handlers={shareHandlers}
        live={live.live}
        liveBusy={live.busy}
        onLive={() => {
          setSheet(null)
          onSessionButton()
        }}
      />
    </Screen>
  )
}
