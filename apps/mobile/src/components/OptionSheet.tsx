import { songSearchIncludes, songSearchLanguagePriority } from '@gracechords/core'
import { useRef, useState } from 'react'
import { ScrollView, TextInput } from 'react-native'
import { useTranslation } from 'react-i18next'
import FormSheetShell from './FormSheetShell'
import ListRow from './ListRow'
import SymbolIcon from './SymbolIcon'
import { useFormSheet } from '../lib/formSheetHost'
import { useTheme } from '../theme/ThemeProvider'

type OptionSheetProps<T extends string> = {
  visible: boolean
  title: string
  options: { value: T; label: string; subtitle?: string; language?: string | null }[]
  value: T
  onSelect: (v: T) => void
  onClose: () => void
  selectAfterDismiss?: boolean
  searchPlaceholder?: string
}

export default function OptionSheet<T extends string>(props: OptionSheetProps<T>) {
  const selection = useRef<T | null>(null)
  useFormSheet(props.visible, () => <OptionSheetContent {...props} onSelect={value => {
    if (props.selectAfterDismiss) selection.current = value
    else props.onSelect(value)
  }} />, props.onClose, () => {
    const value = selection.current
    selection.current = null
    if (value !== null) props.onSelect(value)
  })
  return null
}

function OptionSheetContent<T extends string>({
  title,
  options,
  value,
  onSelect,
  onClose,
  searchPlaceholder,
}: OptionSheetProps<T>) {
  const t = useTheme()
  const { i18n } = useTranslation()
  const [search, setSearch] = useState('')
  const query = search.trim()
  const languageRank = songSearchLanguagePriority(query, i18n.resolvedLanguage)
  const visibleOptions = searchPlaceholder
    ? options.filter(option => query && songSearchIncludes(`${option.label} ${option.subtitle ?? ''}`, query, option.language))
      .sort((a, b) => languageRank(a.language) - languageRank(b.language)).slice(0, 35)
    : options
  return (
    <FormSheetShell title={title} onAction={onClose}>
      {searchPlaceholder ? (
        <TextInput
          value={search} onChangeText={setSearch}
          accessibilityLabel={searchPlaceholder} placeholder={searchPlaceholder}
          placeholderTextColor={t.colors.sec}
          autoCorrect={false}
          style={{
            margin: t.spacing.lg, padding: t.spacing.sm,
            borderRadius: t.radii.sm, color: t.colors.ink, backgroundColor: t.colors.surfaceAlt,
          }}
        />
      ) : null}
      <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 440 }}
        contentContainerStyle={{ paddingBottom: t.spacing.lg }}>
        {visibleOptions.map((o, i) => (
          <ListRow
            key={o.value}
            title={o.label}
            subtitle={o.subtitle}
            selected={o.value === value}
            isLast={i === visibleOptions.length - 1}
            accessibilityLabel={[o.label, o.subtitle].filter(Boolean).join(', ')}
            onPress={() => {
              onSelect(o.value)
              onClose()
            }}
            trailing={
              o.value === value ? (
                <SymbolIcon name="checkmark" size={16} color={t.colors.accent} />
              ) : null
            }
          />
        ))}
      </ScrollView>
    </FormSheetShell>
  )
}
