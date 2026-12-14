import { type ComponentRef, useCallback, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  SectionList,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import { useTranslation } from 'react-i18next'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Crypto from 'expo-crypto'
import {
  BLANK_SONG_FORM,
  chooseSongChart,
  getLanguageChipLabel,
  groupSongRows,
  HANGUL_LIBRARY_INITIALS,
  normalizeLanguageCode,
  resolveLibrarySongLanguage,
  songLibraryInitial,
  songLibrarySortText,
} from '@gracechords/core'
import Screen from '../components/Screen'
import ListRow from '../components/ListRow'
import SectionHeader from '../components/SectionHeader'
import SymbolIcon from '../components/SymbolIcon'
import EmptyState from '../components/EmptyState'
import OptionSheet from '../components/OptionSheet'
import Chip from '../components/Chip'
import { languageOptionLabel } from '../i18n/config'
import AlphaScrubber, { ALPHABET } from '../components/AlphaScrubber'
import FilterSortSheet, { type SortDir, type SortKey } from '../components/FilterSortSheet'
import { songBadge } from '../components/PersonalChip'
import { useTheme } from '../theme/ThemeProvider'
import { useIsTabletWidth } from '../lib/useIsTabletWidth'
import { chunkRows } from '../lib/gridRows'
import { useSongList, type Song } from '../lib/useSongList'
import { songChartMatchRank } from '../lib/songSearch'
import {
  buildSectionListLayout,
  cellLayoutAt,
  listRowHeight,
  sectionHeaderHeight,
} from '../lib/listRowMetrics'
import { setPreferredSongLanguage, setShowAllLibraryLanguages, useAppDefaults } from '../lib/defaults'
import { upsertDraft } from '../lib/drafts/draftsStore'

// A list entry is one song (phone, single-column) or a grid row of songs
// (tablet — sections are chunked N per row, so letter headers stay full-width
// and sections never interleave across columns).
type LibraryRow = Song | Song[]
type Section = { key: string; title: string; letter: string | null; data: LibraryRow[] }
const ALL_LANGUAGES = '@all'
const LANGUAGE_FLAGS: Partial<Record<string, string>> = {
  en: '🇺🇸',
  es: '🇪🇸',
  ko: '🇰🇷',
  tr: '🇹🇷',
}

function compareLibraryText(a: string | null | undefined, b: string | null | undefined) {
  return songLibrarySortText(a).localeCompare(songLibrarySortText(b), undefined, {
    numeric: true,
    sensitivity: 'base',
  })
}

function byTitle(a: Song, b: Song) {
  return compareLibraryText(a.title, b.title)
}

// Group + sort the filtered songs into SectionList sections according to the
// active sort. Title/Artist bucket by first letter (with the A–Z scrubber);
// Key regroups into "Key of X"; Recently added / Tempo are a single flat,
// header-less section. sortDir flips the order.
type Translator = (key: string, options?: Record<string, unknown>) => string

function buildSections(songs: Song[], sortKey: SortKey, sortDir: SortDir, tx: Translator): Section[] {
  const desc = sortDir === 'desc'

  if (sortKey === 'title' || sortKey === 'artist') {
    const pick = (s: Song) => (sortKey === 'artist' ? s.artist : s.title)
    const groups = new Map<string, Song[]>()
    for (const s of songs) {
      const letter = songLibraryInitial(pick(s))
      const arr = groups.get(letter)
      if (arr) arr.push(s)
      else groups.set(letter, [s])
    }
    const letters = [...groups.keys()].sort()
    if (desc) letters.reverse()
    return letters.map((letter) => {
      const data = groups.get(letter)!.slice().sort((a, b) => {
        const primary =
          sortKey === 'artist' ? compareLibraryText(a.artist, b.artist) : 0
        return primary !== 0 ? primary : byTitle(a, b)
      })
      if (desc) data.reverse()
      return { key: letter, title: letter, letter, data }
    })
  }

  if (sortKey === 'key') {
    const groups = new Map<string, Song[]>()
    for (const s of songs) {
      const k = s.default_key ?? ''
      const arr = groups.get(k)
      if (arr) arr.push(s)
      else groups.set(k, [s])
    }
    const keys = [...groups.keys()].sort()
    if (desc) keys.reverse()
    return keys.map((k) => ({
      key: k || '__nokey',
      title: k ? tx('common:keyOf', { key: k }) : tx('library.noKey'),
      letter: null,
      data: groups.get(k)!.slice().sort(byTitle),
    }))
  }

  // recent / tempo — one flat, header-less section.
  const data = songs.slice()
  if (sortKey === 'recent') {
    // Default (asc) shows the most recently added first.
    data.sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
  } else {
    // tempo — numeric, nulls last.
    data.sort((a, b) => (a.tempo ?? Number.POSITIVE_INFINITY) - (b.tempo ?? Number.POSITIVE_INFINITY))
  }
  if (desc) data.reverse()
  return data.length ? [{ key: '__flat', title: '', letter: null, data }] : []
}

export default function SongLibraryScreen() {
  const t = useTheme()
  const { t: tx, i18n } = useTranslation(['song', 'common', 'errors', 'songLanguages'])
  const { songLanguage, showAllLibraryLanguages } = useAppDefaults()
  const router = useRouter()
  const { songs, loading, error, reload } = useSongList()
  const insets = useSafeAreaInsets()
  const isTablet = useIsTabletWidth()
  const { width, height, fontScale } = useWindowDimensions()
  // Grid columns: tablet-only (tokens layout.libraryColumns), 1 on phones —
  // the single-column path renders exactly as before (no chunking at all).
  const columns = isTablet
    ? width - insets.left - insets.right > height
      ? t.layout.libraryColumns.landscape
      : t.layout.libraryColumns.portrait
    : 1

  const [query, setQuery] = useState('')
  const [searchActive, setSearchActive] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [sortKey, setSortKey] = useState<SortKey>('title')
  const [sortDir, setSortDir] = useState<SortDir>('asc')
  const [languagePickerOpen, setLanguagePickerOpen] = useState(false)
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set())

  const inputRef = useRef<ComponentRef<typeof TextInput>>(null)
  const listRef = useRef<SectionList<LibraryRow, Section>>(null)

  const availableTags = useMemo(() => {
    const set = new Set<string>()
    for (const s of songs) for (const tag of s.tags ?? []) set.add(tag)
    return [...set].sort()
  }, [songs])

  const languages = useMemo(() => [...new Set(songs.map(song => normalizeLanguageCode(song.language)))].sort(), [songs])
  const preferredLanguage = resolveLibrarySongLanguage(languages, songLanguage, i18n.resolvedLanguage)
  const language = showAllLibraryLanguages ? '' : preferredLanguage
  const languageLabel = showAllLibraryLanguages
    ? tx('songLanguages:allLanguages')
    : getLanguageChipLabel(language)
  const chartCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const group of groupSongRows(songs)) {
      if (group[0]?.song_group_id) counts.set(group[0].song_group_id, group.length)
    }
    return counts
  }, [songs])
  const tagFiltered = useMemo(() => {
    const filtered = selectedTags.size
      ? songs.filter(s => (s.tags ?? []).some(tag => selectedTags.has(tag)))
      : songs
    return groupSongRows(filtered)
  }, [songs, selectedTags])
  const libraryRows = useMemo(() => tagFiltered.flatMap(group => {
    const chart = chooseSongChart(group, { language, preferred: preferredLanguage })
    return chart ? [chart] : []
  }), [tagFiltered, language, preferredLanguage])

  const sections = useMemo(
    () => buildSections(libraryRows, sortKey, sortDir, tx),
    [libraryRows, sortKey, sortDir, tx],
  )

  // Presentation-only chunking for the tablet grid: each section's songs
  // become rows of N cells. Section count and order are untouched, so the
  // scrubber's section-index jumps (and sticky full-width headers) work
  // exactly as in the single-column list.
  const displaySections = useMemo(
    () =>
      columns === 1
        ? sections
        : sections.map((s) => ({ ...s, data: chunkRows(s.data as Song[], columns) })),
    [sections, columns],
  )

  // Exact flat-cell geometry for the grouped list. Feeding this to
  // `getItemLayout` is what lets the A–Z scrubber jump to a section that has
  // never been rendered: without it `scrollToLocation` bails out through
  // `onScrollToIndexFailed`, whose `averageItemLength` is 0 until cells have
  // been measured, so the list scrolls to y=0 and the scrub lands at the top.
  const cellLayout = useMemo(() => {
    const headerHeight = sectionHeaderHeight(fontScale)
    const rowHeight = (item: unknown) => {
      const row = item as LibraryRow
      // A grid row is as tall as its tallest cell; every grid cell renders a
      // subtitle (blank when the song has no artist), so the slots are the
      // union across the row.
      const songs = Array.isArray(row) ? row : [row]
      return listRowHeight(
        {
          subtitle: Array.isArray(row) || songs.some((s) => Boolean(rowSubtitle(s))),
          key: songs.some((s) => Boolean(s.default_key)),
          meta: songs.some((s) => Boolean(s.time_signature)),
        },
        fontScale,
      )
    }
    return buildSectionListLayout(displaySections, {
      // Header-less sections (Recently added / Tempo) render nothing.
      header: (section) => (section.title ? headerHeight : 0),
      item: rowHeight,
    })
  }, [displaySections, fontScale, chartCounts, tx])

  const getItemLayout = useCallback(
    (_data: unknown, index: number) => cellLayoutAt(cellLayout, index),
    [cellLayout],
  )

  const trimmedQuery = query.trim().toLowerCase()
  const results = useMemo(() => {
    if (!trimmedQuery) return []
    // Rank title matches above tag-only matches, then alphabetically within each.
    return tagFiltered.flatMap(group => {
      const chart = chooseSongChart(group, {
        language,
        preferred: preferredLanguage,
        rank: item => songChartMatchRank(item, trimmedQuery) ?? Infinity,
      })
      const rank = chart && songChartMatchRank(chart, trimmedQuery)
      return chart && rank !== null ? [{ chart, rank }] : []
    }).sort((a, b) => a.rank! - b.rank! || byTitle(a.chart, b.chart)).map(item => item.chart)
  }, [tagFiltered, trimmedQuery, language, preferredLanguage])

  const resultRows: LibraryRow[] = useMemo(
    () => (columns === 1 ? results : chunkRows(results, columns)),
    [results, columns],
  )

  const showScrubber = !searchActive && sections.length > 1 && (sortKey === 'title' || sortKey === 'artist')
  const presentLetters = useMemo(() => {
    const set = new Set<string>()
    if (showScrubber) for (const s of sections) if (s.letter) set.add(s.letter)
    return set
  }, [sections, showScrubber])

  const alphabet = language === 'ko'
    ? ['#', ...ALPHABET.slice(1).filter(letter => presentLetters.has(letter)), ...HANGUL_LIBRARY_INITIALS]
    : [...ALPHABET, ...HANGUL_LIBRARY_INITIALS.filter(letter => presentLetters.has(letter))]
  const filterActive = sortKey !== 'title' || sortDir !== 'asc' || selectedTags.size > 0

  function openSong(song: Song) {
    router.push({
      pathname: '/viewer/[slug]',
      params: {
        // Personal drafts may have no slug yet — use the personal id as the
        // route segment and flag the source so the viewer reads personal_songs.
        slug: song.source === 'personal' ? song.personalId! : song.slug,
        title: song.title,
        songKey: song.default_key ?? '',
        ...(song.source === 'personal'
          ? { source: 'personal', personalId: song.personalId! }
          : {}),
      },
    })
  }

  function handleAddSong() {
    const draftId = Crypto.randomUUID()
    upsertDraft({ id: draftId, form: { ...BLANK_SONG_FORM }, status: 'draft', updatedAt: '' })
    router.push({ pathname: '/editor/[draftId]', params: { draftId } })
  }

  function cancelSearch() {
    setQuery('')
    setSearchActive(false)
    inputRef.current?.blur()
  }

  function toggleSort(key: SortKey) {
    if (key === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(key)
      setSortDir('asc')
    }
  }

  function toggleTag(tag: string) {
    setSelectedTags((prev) => {
      const next = new Set(prev)
      if (next.has(tag)) next.delete(tag)
      else next.add(tag)
      return next
    })
  }

  function resetFilters() {
    setSortKey('title')
    setSortDir('asc')
    setSelectedTags(new Set())
  }

  function scrollToLetter(letter: string) {
    const index = displaySections.findIndex((s) => s.letter === letter)
    if (index < 0) return
    // itemIndex 0 targets the section header cell. Non-animated so continuous
    // scrubbing tracks the finger without lag — `getItemLayout` makes this
    // exact even for sections far outside the render window.
    listRef.current?.scrollToLocation({
      sectionIndex: index,
      itemIndex: 0,
      animated: false,
      viewPosition: 0,
    })
  }

  const rowMeta = (song: Song) => ({
    trailingTop: song.default_key ?? undefined,
    trailingBottom: song.time_signature ?? undefined,
  })

  const keyForRow = (item: LibraryRow) => (Array.isArray(item) ? item[0].id : item.id)

  // One renderer for both lists: a single song renders the row exactly as the
  // phone list always has; a chunk renders a full-width grid row of flex-equal
  // cells, the last row padded with empty cells so columns stay aligned.
  function rowSubtitle(song: Song) {
    const count = song.song_group_id ? chartCounts.get(song.song_group_id) || 1 : 1
    return [song.artist, count > 1 ? tx('songLanguages:languages', { count }) : ''].filter(Boolean).join(' · ')
  }

  function renderRow({ item }: { item: LibraryRow }) {
    if (Array.isArray(item)) {
      return (
        <View style={{ flexDirection: 'row' }}>
          {item.map((song) => (
            <View key={song.id} style={{ flex: 1 }}>
              <ListRow
                title={song.title}
                // Artist-less songs keep a blank subtitle line so every cell in
                // a grid row is the same height and the hairlines align.
                subtitle={rowSubtitle(song) || ' '}
                badge={songBadge(song.source, song.reviewStatus)}
                {...rowMeta(song)}
                onPress={() => openSong(song)}
              />
            </View>
          ))}
          {Array.from({ length: columns - item.length }, (_, i) => (
            <View key={`pad-${i}`} style={{ flex: 1 }} />
          ))}
        </View>
      )
    }
    return (
      <ListRow
        title={item.title}
        subtitle={rowSubtitle(item)}
        badge={songBadge(item.source, item.reviewStatus)}
        {...rowMeta(item)}
        onPress={() => openSong(item)}
      />
    )
  }

  function renderHeader() {
    return (
      <View
        style={{
          paddingHorizontal: searchActive ? 14 : t.spacing.lg,
          paddingTop: t.spacing.sm,
          paddingBottom: t.spacing.sm,
        }}
      >
        {!searchActive ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: t.spacing.sm,
              marginBottom: 14,
            }}
          >
            <Text
              accessibilityRole="header"
              style={{
                flex: 1,
                fontSize: t.typography.largeTitle.fontSize,
                fontWeight: t.typography.largeTitle.fontWeight,
                letterSpacing: t.typography.largeTitle.letterSpacing,
                color: t.colors.ink,
              }}
            >
              {tx('library.title')}
            </Text>
            {languages.length > 1 ? (
              <Chip
                dropdown
                label={showAllLibraryLanguages ? tx('songLanguages:all') : languageLabel}
                accessibilityLabel={`${tx('songLanguages:libraryLanguage')}, ${languageLabel}`}
                onPress={() => setLanguagePickerOpen(true)}
              />
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tx('library.addSong')}
              hitSlop={8}
              onPress={handleAddSong}
              style={{
                width: 38,
                height: 38,
                borderRadius: t.radii.pill,
                backgroundColor: t.colors.accent,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <SymbolIcon name="plus" size={20} color={t.colors.onAccent} weight="semibold" />
            </Pressable>
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              backgroundColor: t.colors.surfaceAlt,
              borderRadius: t.radii.sm,
              paddingHorizontal: 12,
              height: 44,
            }}
          >
            <SymbolIcon name="magnifyingglass" size={18} color={t.colors.sec} />
            <TextInput
              ref={inputRef}
              value={query}
              onChangeText={setQuery}
              onFocus={() => setSearchActive(true)}
              placeholder={tx('library.searchPlaceholder')}
              placeholderTextColor={t.colors.sec}
              returnKeyType="search"
              autoCorrect={false}
              style={{ flex: 1, fontSize: 16, color: t.colors.ink, padding: 0 }}
            />
          </View>

          {searchActive ? (
            <Pressable onPress={cancelSearch} accessibilityRole="button" hitSlop={8}>
              <Text style={{ fontSize: 16, color: t.colors.textAccent }}>{tx('common:cancel')}</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => setSheetOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={tx('library.filterAndSort')}
              style={{
                width: 44,
                height: 44,
                borderRadius: t.radii.sm,
                backgroundColor: t.colors.surfaceAlt,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <SymbolIcon name="line.3.horizontal.decrease" size={22} color={t.colors.accent} />
              {filterActive ? (
                <View
                  style={{
                    position: 'absolute',
                    top: 8,
                    right: 8,
                    width: 9,
                    height: 9,
                    borderRadius: t.radii.pill,
                    backgroundColor: t.colors.accent,
                    borderWidth: 2,
                    borderColor: t.colors.surfaceAlt,
                  }}
                />
              ) : null}
            </Pressable>
          )}
        </View>
      </View>
    )
  }

  function centeredMessage(message: string) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: t.spacing.xl }}>
        <Text style={{ fontSize: t.typography.body.fontSize, color: t.colors.sec, textAlign: 'center' }}>
          {message}
        </Text>
      </View>
    )
  }

  function renderBody() {
    if (loading) {
      return (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={t.colors.accent} />
        </View>
      )
    }
    // `error` is an i18n key, not raw error text — the hook picks it and logs the
    // real failure (see useSongList / errors.ts). `reload` already existed here
    // and had no caller; the Retry is what it was written for.
    if (error) {
      return (
        <EmptyState
          icon="wifi.slash"
          title={tx(error)}
          subtitle={tx('errors:load.hint')}
          actionLabel={tx('common:retry')}
          onAction={reload}
        />
      )
    }
    if (songs.length === 0) return centeredMessage(tx('library.empty'))

    if (searchActive) {
      if (!trimmedQuery) return <View style={{ flex: 1 }} />
      if (results.length === 0) return centeredMessage(tx('library.noMatchesForQuery', { query: query.trim() }))
      return (
        <SectionList
          sections={[{ key: '__results', title: '', letter: null, data: resultRows }]}
          keyExtractor={keyForRow}
          keyboardShouldPersistTaps="handled"
          // Clear the floating native tab bar (insets.bottom includes its
          // height under native tabs) so the last row scrolls fully above it.
          contentContainerStyle={{ paddingBottom: insets.bottom + t.spacing.xl }}
          renderSectionHeader={() => (
            <View style={{ backgroundColor: t.colors.bg, paddingHorizontal: t.spacing.xl, paddingVertical: 6 }}>
              <Text
                style={{
                  fontSize: t.typography.overline.fontSize,
                  fontWeight: t.typography.overline.fontWeight,
                  letterSpacing: t.typography.overline.letterSpacing,
                  textTransform: 'uppercase',
                  color: t.colors.sec,
                }}
              >
                {tx('library.results', { count: results.length })}
              </Text>
            </View>
          )}
          renderItem={renderRow}
        />
      )
    }

    if (sections.length === 0) return centeredMessage(tx('library.noMatchesFilters'))

    return (
      <View style={{ flex: 1 }}>
        <SectionList
          key={language}
          ref={listRef}
          sections={displaySections}
          keyExtractor={keyForRow}
          stickySectionHeadersEnabled
          renderSectionHeader={({ section }) =>
            section.title ? <SectionHeader label={section.title} /> : null
          }
          renderItem={renderRow}
          getItemLayout={getItemLayout}
          // Clear the floating native tab bar (insets.bottom includes its
          // height under native tabs) so the last row scrolls fully above it.
          contentContainerStyle={{ paddingBottom: insets.bottom + t.spacing.xl }}
        />
        {showScrubber ? (
          <AlphaScrubber alphabet={alphabet} present={presentLetters} onSelect={scrollToLetter} />
        ) : null}
      </View>
    )
  }

  return (
    <Screen edges={['top', 'left', 'right']}>
      {renderHeader()}
      {renderBody()}
      <OptionSheet
        visible={languagePickerOpen}
        title={tx('songLanguages:libraryLanguage')}
        value={showAllLibraryLanguages ? ALL_LANGUAGES : songLanguage && languages.includes(songLanguage) ? songLanguage : ''}
        options={[
          { value: '', label: tx('songLanguages:automatic') },
          { value: ALL_LANGUAGES, label: tx('songLanguages:all') },
          ...languages.map(value => ({
            value,
            label: languageOptionLabel(value, tx),
            leading: (
              <Text aria-hidden style={{ fontSize: t.typography.rowTitle.fontSize }}>
                {LANGUAGE_FLAGS[value] ?? '🌐'}
              </Text>
            ),
          })),
        ]}
        onSelect={value => {
          if (value !== ALL_LANGUAGES) setPreferredSongLanguage(value || null)
          setShowAllLibraryLanguages(value === ALL_LANGUAGES)
        }}
        onClose={() => setLanguagePickerOpen(false)}
      />
      <FilterSortSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        sortKey={sortKey}
        sortDir={sortDir}
        onToggleSort={toggleSort}
        availableTags={availableTags}
        selectedTags={selectedTags}
        onToggleTag={toggleTag}
        onReset={resetFilters}
        resultCount={libraryRows.length}
      />
    </Screen>
  )
}
