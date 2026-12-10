import { getLanguageChipLabel } from '@gracechords/core'
import { useMemo, useState } from 'react'
import { FlatList, Modal, Pressable, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'
import ListRow from '../ListRow'
import SymbolIcon from '../SymbolIcon'
import { useTheme } from '../../theme/ThemeProvider'
import { useKeyboardHeight } from '../../lib/useKeyboardHeight'
import { songPickerGroups, songPickerLanguages } from '../../lib/songSearch'
import SongPickerLanguages from './SongPickerLanguages'
import { useAppDefaults } from '../../lib/defaults'
import type { Song } from '../../lib/useSongList'

// Full-screen "Add songs" picker (slides up over the builder): the Song
// Library's search-filter pattern in add-mode — each row's trailing + flips
// to a ✓ while the set count ticks up behind the sheet. The caller owns the
// song list (already fetched for the builder) and the toggle mutation.
export default function AddSongsModal({
  visible,
  onClose,
  songs,
  addedSongIds,
  onToggle,
}: {
  visible: boolean
  onClose: () => void
  songs: Song[]
  addedSongIds: Set<string>
  onToggle: (song: Song) => void
}) {
  const t = useTheme()
  const { t: tx, i18n } = useTranslation(['setlist', 'common', 'songLanguages'])
  const { songLanguage } = useAppDefaults()
  const [expanded, setExpanded] = useState<string | null>(null)
  const insets = useSafeAreaInsets()
  // Keyboard-aware bottom inset: while the keyboard is up the list gains
  // exactly its height of padding, so the rows behind it can scroll into
  // view; when it closes the padding collapses back to the safe area (no
  // dead gap). iOS's automaticallyAdjustKeyboardInsets can't be trusted
  // inside a Modal, hence the explicit hook.
  const keyboardHeight = useKeyboardHeight()
  const [query, setQuery] = useState('')

  const [languageFilter, setLanguageFilter] = useState('')
  const languages = useMemo(() => songPickerLanguages(songs), [songs])
  const language = languages.includes(languageFilter) ? languageFilter : ''
  const trimmed = query.trim()
  const preferred = trimmed ? i18n.resolvedLanguage : songLanguage || i18n.resolvedLanguage
  const results = useMemo(() => songPickerGroups(songs, trimmed, preferred, language), [songs, trimmed, preferred, language])

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: t.colors.bg, paddingTop: insets.top }}>
        {/* Header */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: t.spacing.lg,
            paddingVertical: t.spacing.sm,
          }}
        >
          <Text style={{ fontSize: 18, fontWeight: '700', letterSpacing: -0.3, color: t.colors.ink }}>
            {tx('addSongs.title')}
          </Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={tx('addSongs.doneAdding')} hitSlop={8}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: t.colors.textAccent }}>{tx('common:done')}</Text>
          </Pressable>
        </View>

        {/* Search field */}
        <View style={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.sm }}>
          <View
            style={{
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
              value={query}
              onChangeText={setQuery}
              placeholder={tx('addSongs.searchPlaceholder')}
              placeholderTextColor={t.colors.sec}
              returnKeyType="search"
              autoCorrect={false}
              accessibilityLabel={tx('addSongs.searchPlaceholder')}
              style={{ flex: 1, fontSize: 16, color: t.colors.ink, padding: 0 }}
            />
            {query ? (
              <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel={tx('addSongs.clearSearch')} hitSlop={8}>
                <SymbolIcon name="xmark.circle.fill" size={17} color={t.colors.sec} />
              </Pressable>
            ) : null}
          </View>
          <SongPickerLanguages languages={languages} value={language} onChange={setLanguageFilter} />
        </View>

        {/* Results */}
        <FlatList
          data={results}
          keyExtractor={(item) => item.chart.song_group_id || item.chart.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          ListEmptyComponent={
            <View style={{ alignItems: 'center', padding: t.spacing.xl }}>
              <Text style={{ fontSize: t.typography.body.fontSize, color: t.colors.sec }}>
                {trimmed ? tx('addSongs.noMatches', { query: query.trim() }) : tx('addSongs.emptyLibrary')}
              </Text>
            </View>
          }
          renderItem={({ item: { chart: item, charts } }) => {
            const added = addedSongIds.has(item.id)
            const group = item.song_group_id || item.id
            const hasChoices = charts.length > 1
            return (
              <View>
              <ListRow
                title={item.title}
                subtitle={[item.artist, getLanguageChipLabel(item.language)].filter(Boolean).join(' · ')}
                trailingTop={item.default_key}
                accessibilityLabel={hasChoices ? `${item.title}, ${tx('songLanguages:chartLanguage')}` : added ? tx('addSongs.remove', { title: item.title }) : tx('addSongs.add', { title: item.title })}
                onPress={() => hasChoices ? setExpanded(current => current === group ? null : group) : onToggle(item)}
                trailing={
                  <View
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: t.radii.pill,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: added ? t.colors.accent : t.colors.accentSoft,
                    }}
                  >
                    <SymbolIcon
                      name={hasChoices ? 'chevron.down' : added ? 'checkmark' : 'plus'}
                      size={15}
                      weight="semibold"
                      color={added ? t.colors.onAccent : t.colors.textAccent}
                    />
                  </View>
                }
              />
              {hasChoices && expanded === group ? charts.map(chart => (
                <ListRow key={chart.id} title={chart.title}
                  subtitle={getLanguageChipLabel(chart.language)}
                  trailingTop={chart.default_key}
                  onPress={() => onToggle(chart)}
                  trailing={<SymbolIcon name={addedSongIds.has(chart.id) ? 'checkmark' : 'plus'}
                    size={16} color={t.colors.textAccent} />} />
              )) : null}
              </View>
            )
          }}
          contentContainerStyle={{
            paddingBottom: Math.max(keyboardHeight, insets.bottom) + t.spacing.lg,
            flexGrow: 1,
          }}
        />
      </View>
    </Modal>
  )
}
