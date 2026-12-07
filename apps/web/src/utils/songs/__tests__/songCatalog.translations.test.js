import { describe, it, expect } from 'vitest'
import {
  buildSongCatalog,
  chooseSongChart,
  hasGroupLanguage,
  normalizeSongEntry,
  resolveGroupEntry,
} from '../songCatalog'
import { resolveLibrarySongLanguage, songLibraryInitial } from '@gracechords/core/songs/songCatalog'

describe('songCatalog translation linking', () => {
  it('groups songs by songId and resolves variants by selected language', () => {
    const catalog = buildSongCatalog([
      {
        id: 'grace-en',
        songId: 'grace-on-grace',
        language: 'en',
        title: 'Grace on Grace',
        filename: 'translation_demo_grace_on_grace_en.chordpro',
      },
      {
        id: 'grace-tr',
        songId: 'grace-on-grace',
        language: 'tr',
        title: 'Lutuf Ustune Lutuf',
        filename: 'translation_demo_grace_on_grace_tr.chordpro',
      },
      {
        id: 'only-en',
        title: 'Only English',
        filename: 'only_english.chordpro',
      },
    ])

    expect(catalog.groups).toHaveLength(2)
    expect(catalog.translationLanguages).toEqual(['en', 'tr'])

    const graceGroup = catalog.groupBySongId.get('grace-on-grace')
    expect(graceGroup).toBeTruthy()
    expect(graceGroup.languages).toEqual(['en', 'tr'])

    expect(resolveGroupEntry(graceGroup, 'tr')?.id).toBe('grace-tr')
    expect(resolveGroupEntry(graceGroup, 'es')?.id).toBe('grace-en')
    expect(hasGroupLanguage(graceGroup, 'tr')).toBe(true)
    expect(hasGroupLanguage(graceGroup, 'es')).toBe(false)
  })

  it('uses the database group UUID, with strict filtering and space for six chart languages', () => {
    const group = '62d55359-dead-4c0b-8d1a-940a00396482'
    const catalog = buildSongCatalog([
      ...['en', 'es', 'ko', 'tr', 'de', 'pt'].map(language => ({
        id: `chart-${language}`, song_group_id: group, songId: `legacy-${language}`, language, title: language,
      })),
      { id: 'one-off-ko', language: 'Korean', title: '찬송' },
    ])

    expect(catalog.groups).toHaveLength(2)
    expect(catalog.groupBySongId.get(group).variants).toHaveLength(6)
    const charts = catalog.groupBySongId.get(group).variants
    expect(chooseSongChart(charts, { preferred: 'es-MX' }).id).toBe('chart-es')
    expect(chooseSongChart(charts, { language: 'ko', preferred: 'es' }).id).toBe('chart-ko')
    expect(chooseSongChart(charts, { language: 'fr' })).toBeNull()
    expect(catalog.byId.get('one-off-ko').language).toBe('ko')
  })

  it('follows the locale until a library language is selected', () => {
    expect(resolveLibrarySongLanguage(['en', 'ko'], '', 'ko-KR')).toBe('ko')
    expect(resolveLibrarySongLanguage(['en', 'ko'], 'en', 'ko-KR')).toBe('en')
    expect(resolveLibrarySongLanguage(['en', 'ko'], 'es', 'ko-KR')).toBe('ko')
    expect(resolveLibrarySongLanguage(['en', 'ko'], '', 'fr-CA')).toBe('en')
    expect(resolveLibrarySongLanguage(['ko'], '', 'fr-CA')).toBe('ko')
  })

  it('indexes Hangul titles by leading consonant and folds Latin accents', () => {
    expect(songLibraryInitial('길 위의 빛')).toBe('ㄱ')
    expect(songLibraryInitial('아침의 은혜'.normalize('NFD'))).toBe('ㅇ')
    expect(songLibraryInitial('꽃')).toBe('ㄱ')
    expect(songLibraryInitial('Éternel')).toBe('E')
    expect(songLibraryInitial('10,000 Reasons')).toBe('#')
  })

  it('defaults language to english when untagged', () => {
    const normalized = normalizeSongEntry({
      id: 'untagged-song',
      title: 'Untagged Song',
      filename: 'untagged_song.chordpro',
    })
    expect(normalized?.language).toBe('en')
  })
})
