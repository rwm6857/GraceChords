import { getLanguageChipLabel } from '@gracechords/core'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import Chip from '../Chip'
import { useTheme } from '../../theme/ThemeProvider'

export default function SongPickerLanguages({ languages, value, onChange }: {
  languages: string[]
  value: string
  onChange: (value: string) => void
}) {
  const t = useTheme()
  const { t: tx } = useTranslation('songLanguages')
  if (languages.length < 2) return null

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.xs, marginTop: t.spacing.sm }}>
      {['', ...languages].map(code => (
        <Chip key={code}
          label={code ? getLanguageChipLabel(code) : tx('allLanguages')}
          selected={code === value}
          onPress={() => onChange(code)}
        />
      ))}
    </View>
  )
}
