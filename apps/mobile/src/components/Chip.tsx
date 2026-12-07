import { Platform, Pressable, Text } from 'react-native'
import { useTheme } from '../theme/ThemeProvider'
import { useAccessibilityFlags } from '../lib/accessibilityFlags'
import SymbolIcon from './SymbolIcon'

// A pill-shaped, toggleable chip — used for the tag filters in the Filter & sort
// sheet. Selected chips fill with the accent; unselected chips are a bordered
// surface. When iOS "Differentiate Without Color" is on, a selected chip also
// shows a checkmark so selection is not conveyed by fill color alone; default
// settings render exactly as before (no icon).

export default function Chip({
  label,
  selected = false,
  onPress,
  accessibilityLabel,
  dropdown = false,
}: {
  label: string
  selected?: boolean
  onPress?: () => void
  accessibilityLabel?: string
  dropdown?: boolean
}) {
  const t = useTheme()
  const { differentiateWithoutColor } = useAccessibilityFlags()
  const showCue = selected && differentiateWithoutColor
  const androidDropdown = dropdown && Platform.OS === 'android'
  const foreground = selected ? t.colors.onAccent : dropdown ? t.colors.textAccent : t.colors.ink
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={dropdown ? undefined : { selected }}
      android_ripple={androidDropdown ? { foreground: true } : undefined}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: dropdown ? (androidDropdown ? 48 : 44) : undefined,
        minWidth: dropdown ? (androidDropdown ? 48 : 44) : undefined,
        gap: showCue || dropdown ? t.spacing.xs : 0,
        paddingVertical: t.spacing.sm,
        paddingHorizontal: t.spacing.lg,
        borderRadius: t.radii.pill,
        backgroundColor: selected ? t.colors.accent : t.colors.surfaceAlt,
        borderWidth: 1,
        borderColor: selected ? t.colors.accent : t.colors.border,
        opacity: pressed && !androidDropdown ? 0.75 : 1,
        overflow: androidDropdown ? 'hidden' : 'visible',
      })}
    >
      {showCue ? (
        <SymbolIcon name="checkmark" size={13} color={t.colors.onAccent} />
      ) : null}
      <Text
        style={{
          fontSize: 14,
          fontWeight: '600',
          letterSpacing: -0.2,
          color: foreground,
        }}
      >
        {label}
      </Text>
      {dropdown ? <SymbolIcon name="chevron.down" size={12} color={foreground} /> : null}
    </Pressable>
  )
}
