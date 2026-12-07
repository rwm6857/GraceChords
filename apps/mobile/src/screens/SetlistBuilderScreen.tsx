import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Animated,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import * as Clipboard from 'expo-clipboard'
import * as Sharing from 'expo-sharing'
import {
  createSetlist,
  getLanguageChipLabel,
  effectiveKey,
  formatSetSummary,
  summarizeSet,
  timeAgo,
} from '@gracechords/core'
import Screen from '../components/Screen'
import Card from '../components/Card'
import Button from '../components/Button'
import SymbolIcon from '../components/SymbolIcon'
import HeaderIconButton from '../components/HeaderIconButton'
import SetlistTimeline, { type TimelineCallbacks } from '../components/setlist/SetlistTimeline'
import LibraryPane from '../components/setlist/LibraryPane'
import KeyPickerSheet from '../components/setlist/KeyPickerSheet'
import SetOptionsSheet from '../components/setlist/SetOptionsSheet'
import ShareSetSheet from '../components/setlist/ShareSetSheet'
import { sameSource } from '../lib/liveSession'
import { showLiveSessionMenu, useLiveSession } from '../lib/useLiveSession'
import OptionSheet from '../components/OptionSheet'
import AddSongsModal from '../components/setlist/AddSongsModal'
import AddVerseModal from '../components/setlist/AddVerseModal'
import { useTheme } from '../theme/ThemeProvider'
import { useIsTabletWidth } from '../lib/useIsTabletWidth'
import { useSetlistBuilder } from '../lib/useSetlistBuilder'
import { supabase } from '../lib/supabase'
import { buildSetlistShareUrl } from '../lib/setlistShare'
import { exportSetlist } from '../lib/exportSong'
import { pushSetToTelegram, TELEGRAM_BOT_URL } from '../lib/telegramPush'
import { uuidv4 } from '../lib/uuid'
import { actionFailureMessage } from '../lib/errors'
import { defaultSetlistName } from '../lib/setlistName'

const TOAST_MS = 1900

// The Setlist Builder (build mode): hero set card with inline rename, the
// numbered drag-to-reorder timeline, summary footer, Add + Start set bar,
// and the share / options / key / row sheets. All edits autosave through
// useSetlistBuilder; opening a song pushes the Viewer seeded at the entry's
// setlist key via the existing initialKey param.
export default function SetlistBuilderScreen({ setlistId }: { setlistId: string }) {
  const t = useTheme()
  const { t: tx, i18n } = useTranslation(['setlist', 'common', 'export', 'errors', 'songLanguages'])
  const router = useRouter()
  const liveState = useLiveSession()
  const setIsLive = sameSource(liveState.active?.source, { kind: 'set', setlistId })
  const isTablet = useIsTabletWidth()
  const {
    name,
    loadFailed,
    retryLoad,
    items,
    songs,
    songsLoading,
    loading,
    notFound,
    error,
    setName,
    toggleSong,
    addVerse,
    removeEntry,
    moveEntry,
    setKeyFor,
    changeChart,
    deleteSet,
    updatedAt,
  } = useSetlistBuilder(setlistId)

  // Inline rename (in the hero card, no modal): select-all on focus, × clears
  // and refocuses, Done/return commits, an empty draft reverts.
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null)

  const [chartEntryKey, setChartEntryKey] = useState<string | null>(null)
  const [keyIndex, setKeyIndex] = useState<number | null>(null)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  // "Have everyone follow along" goes live in the Performer. The push has to wait
  // until the share sheet's own close (router.back() in useFormSheet's effect)
  // has run — pushing from inside the sheet's tap lands on top of the sheet
  // route and is then popped by that back(). Child effects run before this one.
  const [pendingLive, setPendingLive] = useState(false)
  useEffect(() => {
    if (!pendingLive || shareOpen) return
    setPendingLive(false)
    router.push(`/perform/${setlistId}?live=1`)
  }, [pendingLive, shareOpen, router, setlistId])
  const [addOpen, setAddOpen] = useState(false)
  const [addVerseOpen, setAddVerseOpen] = useState(false)

  // Toast pill (bottom-center, auto-dismiss).
  const [toast, setToast] = useState<string | null>(null)
  const toastOpacity = useRef(new Animated.Value(0)).current
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showToast = useCallback(
    (message: string) => {
      if (toastTimer.current) clearTimeout(toastTimer.current)
      setToast(message)
      Animated.timing(toastOpacity, { toValue: 1, duration: 160, useNativeDriver: true }).start()
      toastTimer.current = setTimeout(() => {
        Animated.timing(toastOpacity, { toValue: 0, duration: 220, useNativeDriver: true }).start(
          ({ finished }) => {
            if (finished) setToast(null)
          },
        )
      }, TOAST_MS)
    },
    [toastOpacity],
  )
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current)
    },
    [],
  )

  const effectiveKeys = useMemo(
    () => items.map((item) => effectiveKey(item, item.song)),
    [items],
  )
  const summary = useMemo(
    () =>
      summarizeSet(
        items.map((item) => ({
          toKey: item.toKey,
          default_key: item.song.default_key,
          tempo: item.song.tempo,
        })),
      ),
    [items],
  )
  const addedSongIds = useMemo(() => new Set(items.map((item) => item.songId)), [items])

  function startRename() {
    setDraft(name)
    setEditing(true)
  }

  function commitRename() {
    const next = draft.trim()
    if (next && next !== name) setName(next)
    setEditing(false)
  }

  const openSong = useCallback(
    (index: number) => {
      const item = items[index]
      if (!item) return
      const key = effectiveKeys[index]
      router.push({
        pathname: '/viewer/[slug]',
        params: {
          slug: item.song.slug,
          title: item.song.title,
          songKey: item.song.default_key ?? '',
          ...(key ? { initialKey: key } : {}),
        },
      })
    },
    [items, effectiveKeys, router],
  )

  function confirmDelete() {
    Alert.alert(tx('alerts.deleteSetTitle'), tx('alerts.deleteSetMessage', { name }), [
      { text: tx('common:cancel'), style: 'cancel' },
      {
        text: tx('common:delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteSet()
            router.back()
          } catch (err: unknown) {
            Alert.alert(tx('alerts.couldNotDelete'), actionFailureMessage('SetlistBuilder.delete', err, tx))
          }
        },
      },
    ])
  }

  async function newSet() {
    // Optimistic: open the new (empty) set immediately; insert in the
    // background (the builder retries its initial fetch to cover the race).
    const id = uuidv4()
    // No existing-names list on this screen, so the date name is used as-is; a
    // second set made from here on the same day is not de-duplicated. The
    // Setlists tab, which does hold the list, numbers them.
    const name = defaultSetlistName((key, opts) => tx(key, opts), i18n.language)
    router.replace(`/setlist/${id}`)
    createSetlist(supabase, { id, name }).catch((err: unknown) => {
      Alert.alert(tx('alerts.couldNotCreate'), actionFailureMessage('SetlistBuilder.create', err, tx))
    })
  }

  async function copyLink() {
    if (items.length === 0) {
      showToast(tx('toasts.addSongsFirst'))
      return
    }
    try {
      await Clipboard.setStringAsync(buildSetlistShareUrl(items))
      showToast(tx('toasts.setLinkCopied'))
    } catch (err: unknown) {
      Alert.alert(tx('alerts.couldNotCopyLink'), actionFailureMessage('SetlistBuilder.copyLink', err, tx))
    }
  }

  async function exportSet() {
    if (items.length === 0) {
      showToast(tx('toasts.addSongsFirst'))
      return
    }
    try {
      // Combined-set PDF via the same /api/export/setlist endpoint the Performer
      // uses; keys resolve to each entry's effective key (override or default).
      const uri = await exportSetlist(
        items.map((item, i) => ({ songId: item.songId, key: effectiveKeys[i] })),
      )
      await Sharing.shareAsync(uri)
    } catch (err: unknown) {
      Alert.alert(tx('export:alerts.exportFailedTitle'), actionFailureMessage('SetlistBuilder.export', err, tx))
    }
  }

  async function sendTelegram() {
    if (items.length === 0) {
      showToast(tx('toasts.addSongsFirst'))
      return
    }
    try {
      const result = await pushSetToTelegram(
        items.map((item, i) => ({ songId: item.songId, key: effectiveKeys[i] })),
      )
      if (result === 'not_linked') {
        Alert.alert(tx('alerts.telegramNotLinkedTitle'), tx('alerts.telegramNotLinkedMessage', { url: TELEGRAM_BOT_URL }))
        return
      }
      showToast(tx('toasts.sentToTelegram'))
    } catch (err: unknown) {
      Alert.alert(tx('alerts.couldNotSendSet'), actionFailureMessage('SetlistBuilder.sendTelegram', err, tx))
    }
  }

  const chartsBySong = useMemo(() => {
    const groups = new Map<string, typeof songs>()
    for (const song of songs) {
      if (!song.song_group_id) continue
      const list = groups.get(song.song_group_id) || []
      list.push(song)
      groups.set(song.song_group_id, list)
    }
    const result = new Map<string, typeof songs>()
    for (const group of groups.values()) {
      if (group.length > 1) for (const song of group) result.set(song.id, group)
    }
    return result
  }, [songs])
  const chartEntry = items.find(item => item.entryKey === chartEntryKey)
  const chartOptions = chartEntry ? chartsBySong.get(chartEntry.songId) || [] : []

  // Stable identity so the memoized timeline rows don't re-render (and
  // rebuild their gesture chains) on unrelated screen state changes. Actions
  // resolve the rendered index to the entry's stable key before mutating —
  // entries the catalog can't resolve stay in state but aren't rendered, so
  // rendered indexes are not entry indexes.
  const callbacks: TimelineCallbacks = useMemo(
    () => ({
      onPressRow: openSong,
      onKeyTap: setKeyIndex,
      onLanguageTap: index => setChartEntryKey(items[index]?.entryKey ?? null),
      hasLanguageChoices: index => chartsBySong.has(items[index]?.songId),

      onMove: (from, to) => {
        const fromKey = items[from]?.entryKey
        const toKey = items[to]?.entryKey
        if (fromKey && toKey) moveEntry(fromKey, toKey)
      },
      onRemove: (index) => {
        const entryKey = items[index]?.entryKey
        if (!entryKey) return
        removeEntry(entryKey)
        showToast(tx('toasts.removedFromSet'))
      },
    }),
    [openSong, items, moveEntry, removeEntry, showToast, chartsBySong],
  )

  const metaLine = formatSetSummary(summary)
  const edited = timeAgo(updatedAt, (k, o) => tx(`common:${k}`, o), i18n.language)

  if (notFound) {
    return (
      <Screen edges={['top', 'left', 'right', 'bottom']}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: t.spacing.xl }}>
          <Text style={{ fontSize: t.typography.body.fontSize, color: t.colors.sec }}>
            {tx('builder.notFound')}
          </Text>
        </View>
      </Screen>
    )
  }

  // A load that FAILED is NOT an empty setlist, and must not be presented as
  // one. It used to be: the builder rendered its normal editable card over
  // initial state, so the set appeared to have no name and no songs. Renaming
  // that card edited a setlist the app had never actually read — the rename went
  // nowhere and the set stayed "New Setlist" (QA report Nº 6994, M-01). Offer
  // the retry instead; the real setlist is intact on the server.
  if (loadFailed) {
    return (
      <Screen edges={['top', 'left', 'right', 'bottom']}>
        <View
          style={{
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            padding: t.spacing.xl,
            gap: t.spacing.lg,
          }}
        >
          <Text
            style={{
              fontSize: t.typography.body.fontSize,
              color: t.colors.sec,
              textAlign: 'center',
            }}
          >
            {tx('builder.loadFailed')}
          </Text>
          <Button title={tx('common:retry')} onPress={retryLoad} fullWidth={false} />
          <Pressable onPress={() => router.back()} accessibilityRole="button" hitSlop={8}>
            <Text style={{ fontSize: 15, fontWeight: '600', color: t.colors.textAccent }}>
              {tx('builder.backToSets')}
            </Text>
          </Pressable>
        </View>
      </Screen>
    )
  }

  // The full builder column (header → timeline → action bar → toast). Phones
  // render it directly — the tree is unchanged from the single-column screen.
  // Tablets place it as the right pane beside the library pane.
  const builderPane = (
    <>
      {/* Header: back + more + share. Plain bar on the page background — same
          chrome as the Viewer/Performer headers. (Glass here drew a visible
          material edge around the bar because it sits inside the safe area.) */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: t.spacing.lg,
          paddingVertical: t.spacing.sm,
        }}
      >
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel={tx('builder.backToSetlists')}
          hitSlop={8}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}
        >
          <SymbolIcon name="chevron.left" size={17} color={t.colors.textAccent} weight="semibold" />
          <Text style={{ fontSize: 16, color: t.colors.textAccent }}>{tx('builder.back')}</Text>
        </Pressable>
        <View style={{ flexDirection: 'row', gap: t.spacing.sm }}>
          <HeaderIconButton icon="ellipsis" label={tx('builder.setlistOptions')} onPress={() => setOptionsOpen(true)} />
          <HeaderIconButton
            icon="square.and.arrow.up"
            iconSize={22}
            label={tx('export:exportAndShare')}
            onPress={() => setShareOpen(true)}
          />
        </View>
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={t.colors.accent} />
        </View>
      ) : (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.xl }}
        >
          {/* Hero set card */}
          <Card style={{ padding: t.spacing.lg, marginBottom: t.spacing.lg }}>
            {editing ? (
              <View style={{ gap: t.spacing.sm }}>
                <Text
                  style={{
                    fontSize: t.typography.overline.fontSize,
                    fontWeight: t.typography.overline.fontWeight,
                    letterSpacing: t.typography.overline.letterSpacing,
                    textTransform: 'uppercase',
                    color: t.colors.sec,
                  }}
                >
                  {tx('builder.setName')}
                </Text>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    borderWidth: 1.5,
                    borderColor: t.colors.accent,
                    borderRadius: t.radii.md,
                    paddingHorizontal: 12,
                    height: 46,
                  }}
                >
                  <TextInput
                    ref={nameInput}
                    value={draft}
                    onChangeText={setDraft}
                    autoFocus
                    selectTextOnFocus
                    returnKeyType="done"
                    onSubmitEditing={commitRename}
                    accessibilityLabel={tx('builder.setName')}
                    style={{ flex: 1, fontSize: 17, fontWeight: '600', color: t.colors.ink, padding: 0 }}
                  />
                  <Pressable
                    onPress={() => {
                      setDraft('')
                      nameInput.current?.focus()
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={tx('builder.clearSetName')}
                    hitSlop={8}
                  >
                    <SymbolIcon name="xmark.circle.fill" size={18} color={t.colors.sec} />
                  </Pressable>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={{ fontSize: t.typography.rowMeta.fontSize, color: t.colors.sec }}>
                    {metaLine}
                  </Text>
                  <Button title={tx('common:done')} onPress={commitRename} fullWidth={false} style={{ height: 40 }} />
                </View>
              </View>
            ) : (
              <Pressable onPress={startRename} accessibilityRole="button" accessibilityLabel={tx('builder.renameSet')}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm }}>
                  <Text
                    numberOfLines={1}
                    style={{ flexShrink: 1, fontSize: 22, fontWeight: '700', letterSpacing: -0.4, color: t.colors.ink }}
                  >
                    {name}
                  </Text>
                  <SymbolIcon name="pencil" size={15} color={t.colors.sec} />
                </View>
                <Text style={{ marginTop: 6, fontSize: t.typography.rowMeta.fontSize, color: t.colors.sec }}>
                  {metaLine}
                </Text>
                {edited ? (
                  <Text style={{ marginTop: 2, fontSize: t.typography.rowMeta.fontSize, color: t.colors.sec }}>
                    {tx('builder.lastEdited', { time: edited })}
                  </Text>
                ) : null}
              </Pressable>
            )}
          </Card>

          {/* Timeline */}
          {error ? (
            <Text
              style={{
                marginBottom: t.spacing.sm,
                fontSize: t.typography.rowMeta.fontSize,
                color: t.colors.danger,
              }}
            >
              {/* An i18n key from useSetlistBuilder — a save failure and a load
                  failure say different things — never raw error text. */}
              {tx(error)}
            </Text>
          ) : null}
          {items.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: t.spacing.xxl, gap: 4 }}>
              <Text style={{ fontSize: t.typography.body.fontSize, fontWeight: '600', color: t.colors.ink }}>
                {tx('builder.noSongs')}
              </Text>
              <Text style={{ fontSize: t.typography.rowSubtitle.fontSize, color: t.colors.sec }}>
                {isTablet ? tx('builder.addHintTablet') : tx('builder.addHintPhone')}
              </Text>
            </View>
          ) : (
            <SetlistTimeline items={items} effectiveKeys={effectiveKeys} callbacks={callbacks} />
          )}
        </ScrollView>
      )}

      {/* Bottom action bar — borderless, on the page background. */}
      <View
        style={{
          flexDirection: 'row',
          gap: t.spacing.sm,
          paddingHorizontal: t.spacing.lg,
          paddingTop: t.spacing.sm,
        }}
      >
        {/* The Add modal is phone-only — on tablets the library pane IS the
            add flow, so the button (and its search sheet) would be redundant. */}
        {!isTablet ? (
          <Pressable
            onPress={() => setAddOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={tx('builder.addSongs')}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              height: 48,
              paddingHorizontal: t.spacing.lg,
              borderRadius: t.radii.md,
              backgroundColor: t.colors.surfaceAlt,
            }}
          >
            <SymbolIcon name="plus" size={16} color={t.colors.ink} weight="semibold" />
            <Text style={{ fontSize: 16, fontWeight: '600', letterSpacing: -0.2, color: t.colors.ink }}>
              {tx('builder.add')}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => setAddVerseOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={tx('verse.add')}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            height: 48,
            paddingHorizontal: t.spacing.lg,
            borderRadius: t.radii.md,
            backgroundColor: t.colors.surfaceAlt,
          }}
        >
          <SymbolIcon name="book.closed" size={16} color={t.colors.ink} weight="semibold" />
          <Text style={{ fontSize: 16, fontWeight: '600', letterSpacing: -0.2, color: t.colors.ink }}>
            {tx('verse.add')}
          </Text>
        </Pressable>
        <Button
          title={tx('builder.startSet')}
          onPress={() => router.push(`/perform/${setlistId}`)}
          disabled={items.length === 0}
          style={{ flex: 1 }}
          fullWidth={false}
        />
      </View>

      {/* Toast */}
      {toast ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            bottom: 84,
            alignSelf: 'center',
            opacity: toastOpacity,
            backgroundColor: t.colors.ink,
            borderRadius: t.radii.pill,
            paddingHorizontal: t.spacing.lg,
            paddingVertical: 10,
          }}
        >
          <Text style={{ fontSize: 13.5, fontWeight: '600', color: t.colors.bg }}>{toast}</Text>
        </Animated.View>
      ) : null}
    </>
  )

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']}>
      {isTablet ? (
        // Tablet list-detail split: searchable library pane (~1/3) with
        // tap-to-add, the existing builder (~2/3) on the right. Ratio from
        // tokens layout.split.
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <View
            style={{
              flex: t.layout.split.list,
              borderRightWidth: 1,
              borderRightColor: t.colors.border,
            }}
          >
            <LibraryPane
              songs={songs}
              addedSongIds={addedSongIds}
              onToggle={toggleSong}
              loading={songsLoading}
            />
          </View>
          <View style={{ flex: t.layout.split.detail }}>{builderPane}</View>
        </View>
      ) : (
        builderPane
      )}

      {/* Sheets */}
      <KeyPickerSheet
        visible={keyIndex != null}
        onClose={() => setKeyIndex(null)}
        songTitle={keyIndex != null ? items[keyIndex]?.song.title ?? null : null}
        currentKey={keyIndex != null ? effectiveKeys[keyIndex] ?? null : null}
        nativeKey={keyIndex != null ? items[keyIndex]?.song.default_key ?? null : null}
        hasOverride={keyIndex != null ? items[keyIndex]?.toKey != null : false}
        onPick={(key) => {
          const entryKey = keyIndex != null ? items[keyIndex]?.entryKey : undefined
          if (entryKey) setKeyFor(entryKey, key)
        }}
      />
      <SetOptionsSheet
        visible={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        onRename={startRename}
        onSavedSets={() => router.navigate('/setlists')}
        onNewSet={newSet}
        onDeleteSet={confirmDelete}
      />
      <ShareSetSheet
        visible={shareOpen}
        onClose={() => setShareOpen(false)}
        songCount={items.length}
        onExport={exportSet}
        onCopyLink={copyLink}
        onTelegram={sendTelegram}
        live={setIsLive}
        onLive={() => {
          setShareOpen(false)
          // The Performer is what broadcasts a set, so going live happens there.
          if (setIsLive) showLiveSessionMenu(tx)
          else setPendingLive(true)
        }}
      />
      <OptionSheet
        visible={chartEntryKey !== null}
        title={tx('songLanguages:changeLanguage')}
        value={chartEntry?.songId || ''}
        options={chartOptions.map(chart => ({
          value: chart.id, label: `${getLanguageChipLabel(chart.language)} · ${chart.title}`,
        }))}
        onSelect={id => {
          const chart = chartOptions.find(option => option.id === id)
          if (chartEntry && chart) changeChart(chartEntry.entryKey, chart)
        }}
        onClose={() => setChartEntryKey(null)}
      />
      <AddSongsModal
        visible={addOpen}
        onClose={() => setAddOpen(false)}
        songs={songs}
        addedSongIds={addedSongIds}
        onToggle={toggleSong}
      />
      <AddVerseModal
        visible={addVerseOpen}
        onClose={() => setAddVerseOpen(false)}
        onAdd={addVerse}
      />
    </Screen>
  )
}
