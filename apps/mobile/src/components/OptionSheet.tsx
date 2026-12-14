import { type ReactNode, useRef, useState } from 'react'
import { ScrollView, TextInput } from 'react-native'
import FormSheetShell from './FormSheetShell'
import ListRow from './ListRow'
import SymbolIcon from './SymbolIcon'
import { useFormSheet } from '../lib/formSheetHost'
import { useTheme } from '../theme/ThemeProvider'

type OptionSheetProps<T extends string> = {
  visible: boolean
  title: string
  options: { value: T; label: string; subtitle?: string; leading?: ReactNode }[]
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
  const [search, setSearch] = useState('')
  const query = search.trim().normalize('NFC').toLowerCase()
  const visibleOptions = searchPlaceholder
    ? options.filter(option => query && (`${option.label} ${option.subtitle ?? ''}`).normalize('NFC').toLowerCase().includes(query)).slice(0, 35)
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
            leading={o.leading}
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
