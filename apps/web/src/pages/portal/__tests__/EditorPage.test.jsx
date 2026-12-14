import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { HelmetProvider } from 'react-helmet-async'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import PortalEditorPage from '../EditorPage'
import { refreshSongCatalog } from '../../../hooks/useSongs'

const catalog = vi.hoisted(() => ({
  current: {
    id: 'original', slug: 'original', title: 'Original Song', language: 'en',
    default_key: 'G', time_signature: '6/8', tags: ['Worship'],
    song_group_id: 'group', chordpro_content: '[G]Saved chart',
  },
  candidate: {
    id: 'translation', slug: 'translation', title: 'Spanish Chart', language: 'es',
    song_group_id: null, status: 'draft', artist: 'Grupo de Alabanza', search_titles: ['Cántico Nuevo'],
  },
  saved: new Map(),
  rpc: vi.fn(),
  insertSong: vi.fn(),
  updateSong: vi.fn(),
}))

vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ session: null }) }))
vi.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }))
vi.mock('../../../hooks/useRole', () => ({
  useRole: () => ({ role: 'editor', isAtLeast: () => true, can: () => false }),
}))
vi.mock('../../../hooks/useSongs', () => ({
  useSongs: () => ({
    songs: [{ ...catalog.candidate, dbId: catalog.candidate.id, authors: [] }],
  }),
  refreshSongCatalog: vi.fn(),
}))
vi.mock('../../../components/editor/useSongDuplicateCheck', () => ({
  default: () => ({ confirmNewSong: async () => true, duplicateWarning: null }),
}))
vi.mock('../../../components/editor/SuggestionReviewPanel', () => ({ default: () => null }))
vi.mock('../../../lib/supabase', () => ({
  supabase: {
    rpc: catalog.rpc,
    from: table => {
      let slug
      let payload
      const readChart = () => slug === catalog.current.slug ? catalog.current : catalog.saved.get(slug)
      const query = {
        select: () => query,
        eq: (key, value) => {
          if (key === 'slug') slug = value
          return query
        },
        maybeSingle: async () => ({ data: readChart() }),
        single: async () => ({ data: payload ? catalog.insertSong(payload) : readChart() }),
        upsert: row => ({ select: () => ({ single: async () => ({ data: catalog.updateSong(row) }) }) }),
        insert: row => {
          if (table === 'editor_audit_log') return Promise.resolve({})
          payload = row
          return query
        },
        order: () => query,
        range: async () => ({ data: [catalog.current, catalog.candidate] }),
        then: resolve => Promise.resolve({
          data: [catalog.current, catalog.candidate].filter(song => song.song_group_id === 'group'),
        }).then(resolve),
      }
      return query
    },
  },
}))

beforeEach(() => {
  catalog.current.song_group_id = 'group'
  catalog.candidate.song_group_id = null
  catalog.saved.clear()
  catalog.rpc.mockReset()
  refreshSongCatalog.mockClear()
  catalog.insertSong.mockReset()
  catalog.updateSong.mockReset()
  delete catalog.current.alternate_titles
})

function EditorWithLocation() {
  const { pathname, search } = useLocation()
  return (
    <>
      <output aria-label="Editor location">{pathname}{search}</output>
      <PortalEditorPage />
    </>
  )
}

function renderEditor(slug = '') {
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[`/portal/editor/${slug}`]}>
        <Routes><Route path="/portal/editor/:slug?" element={<EditorWithLocation />} /></Routes>
      </MemoryRouter>
    </HelmetProvider>
  )
}

it('saves alternate titles on an existing catalog chart without renaming it', async () => {
  catalog.current.alternate_titles = ['Existing Alias']
  catalog.updateSong.mockImplementation(row => ({ ...catalog.current, ...row }))
  renderEditor('original')
  const aliases = await screen.findByLabelText('Alternate titles')
  expect(aliases).toHaveValue('Existing Alias')
  fireEvent.change(aliases, { target: { value: ' Existing Alias \nNew Alias\nNew Alias\n' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }))
  await waitFor(() => expect(catalog.updateSong).toHaveBeenCalledWith(expect.objectContaining({
    slug: 'original', title: 'Original Song', alternate_titles: ['Existing Alias', 'New Alias'],
  })))
})

it.each([
  ['', '', ''],
  ['original', 'Original Song', '[G]Saved chart'],
])('discards a dropped chart on editor route %s', async (slug, savedTitle, savedChart) => {
  renderEditor(slug)
  const title = screen.getByPlaceholderText('Song title')
  if (savedTitle) await screen.findByDisplayValue(savedTitle)
  const chart = screen.getByPlaceholderText(/^Enter ChordPro content/)
  const file = new File(['{title: Imported Song}\n[C]Imported chart'], 'song.chordpro')
  fireEvent.drop(chart, { dataTransfer: { types: ['Files'], files: [file] } })
  await screen.findByDisplayValue('Imported Song')
  expect(chart).toHaveValue('[C]Imported chart')
  if (savedTitle) expect(screen.getByRole('region', { name: /translations/i })).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
  const confirm = screen.getByRole('alertdialog', { name: 'Discard changes' })
  fireEvent.click(within(confirm).getByRole('button', { name: 'Discard' }))

  expect(title).toHaveValue(savedTitle)
  expect(chart).toHaveValue(savedChart)
  expect(screen.getByRole('button', { name: 'Discard' })).toBeDisabled()
})

it.each([true, false])('links an existing chart with a grouped song open: %s', async grouped => {
  if (!grouped) catalog.current.song_group_id = null
  catalog.rpc.mockImplementation(async () => {
    catalog.current.song_group_id = 'group'
    catalog.candidate.song_group_id = 'group'
    return { data: grouped ? catalog.candidate : catalog.current }
  })
  renderEditor('original')
  const controls = within(await screen.findByRole('region', { name: /translations/i }))
  await chooseExistingTranslation(controls)

  expect(await controls.findByRole('link', { name: /Spanish Chart/ })).toHaveAttribute('href', '/portal/editor/translation')
  expect(catalog.rpc).toHaveBeenCalledWith('gc_save_song_translation', {
    p_source_id: grouped ? 'original' : 'translation',
    p_chart_id: grouped ? 'translation' : 'original',
    p_chart: null,
  })
})

const addTranslationLabel = /addTranslation|add translation/i
const linkExistingLabel = /linkExisting|link existing chart/i

function translationActions() {
  return within(screen.getByRole('region', { name: /translations/i }))
}

async function chooseExistingTranslation(controls, currentTitle = 'Original Song') {
  fireEvent.click(controls.getByRole('button', { name: linkExistingLabel }))
  const dialog = within(screen.getByRole('dialog', { name: linkExistingLabel }))
  const search = dialog.getByRole('searchbox')
  const link = dialog.getByRole('button', { name: linkExistingLabel })
  fireEvent.change(search, { target: { value: currentTitle } })
  await dialog.findByRole('status')
  expect(dialog.queryByRole('radio', { name: /Original Song/ })).not.toBeInTheDocument()
  expect(link).toBeDisabled()
  fireEvent.change(search, { target: { value: 'Ca\u0301ntico' } })
  const chart = await dialog.findByRole('radio', { name: /Spanish Chart/ })
  fireEvent.click(chart)
  expect(chart).toBeChecked()
  fireEvent.click(link)
}

async function importChart(title, directives) {
  const chart = screen.getByPlaceholderText(/^Enter ChordPro content/)
  const file = new File([`{title: ${title}}\n${directives}\n[C]New chart`], 'song.chordpro')
  fireEvent.drop(chart, { dataTransfer: { types: ['Files'], files: [file] } })
  await screen.findByDisplayValue(title)
}

function fillNewSong() {
  return importChart('New Song', '{key: C}\n{lang: en}\n{tags: Praise}')
}

it('opens a new translation for a saved chart without saving again', async () => {
  renderEditor('original')
  await screen.findByDisplayValue('Original Song')
  await act(async () => fireEvent.click(translationActions().getByRole('button', { name: addTranslationLabel })))
  expect(screen.getByLabelText('Editor location')).toHaveTextContent('/portal/editor/_new_?translationOf=original')
  expect(catalog.insertSong).not.toHaveBeenCalled()
})

it('validates the blank form, then saves a new chart before opening its translation', async () => {
  catalog.insertSong.mockImplementation(row => {
    const saved = { ...row, id: 'new-song' }
    catalog.saved.set(row.slug, saved)
    return saved
  })
  renderEditor()
  fireEvent.click(translationActions().getByRole('button', { name: addTranslationLabel }))
  expect(screen.getByText('Title is required')).toBeInTheDocument()
  expect(catalog.insertSong).not.toHaveBeenCalled()

  await fillNewSong()
  fireEvent.click(translationActions().getByRole('button', { name: addTranslationLabel }))
  await waitFor(() => expect(screen.getByLabelText('Editor location')).toHaveTextContent('/portal/editor/_new_?translationOf=new_song'))
  expect(catalog.insertSong).toHaveBeenCalledOnce()
})

it('saves and links a new chart in one request', async () => {
  catalog.rpc.mockResolvedValue({ data: { ...catalog.current, slug: 'new_song' } })
  renderEditor()
  await fillNewSong()
  await chooseExistingTranslation(translationActions(), 'Unmatched title')

  await waitFor(() => expect(screen.getByLabelText('Editor location')).toHaveTextContent('/portal/editor/new_song'))
  expect(catalog.rpc).toHaveBeenCalledWith('gc_save_song_translation', {
    p_source_id: 'translation',
    p_chart_id: null,
    p_chart: expect.objectContaining({ title: 'New Song', language: 'en', chordpro_content: '[C]New chart' }),
  })
  expect(catalog.insertSong).not.toHaveBeenCalled()
})

it('keeps the source defaults for omitted metadata and uses file metadata when present', async () => {
  renderEditor('_new_?translationOf=original')
  const key = screen.getByRole('combobox', { name: /^Key/ })
  const time = screen.getByRole('combobox', { name: 'Time Signature' })
  await screen.findByRole('button', { name: 'Remove tag Worship' })
  expect(key).toHaveValue('G')
  expect(time).toHaveValue('6/8')
  expect(translationActions().getByRole('button', { name: linkExistingLabel })).toBeDisabled()

  await importChart('First Translation', '{lang: es}')
  expect(key).toHaveValue('G')
  expect(time).toHaveValue('6/8')
  expect(screen.getByRole('button', { name: 'Remove tag Worship' })).toBeInTheDocument()

  await importChart('Updated Translation', '{key: C}\n{time: 3/4}\n{tags: Praise}')
  expect(key).toHaveValue('C')
  expect(time).toHaveValue('3/4')
  expect(screen.getByRole('button', { name: 'Remove tag Praise' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Remove tag Worship' })).not.toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Language' })).toHaveValue('es')
})

it('keeps the original source when saving and adding successive translations', async () => {
  catalog.rpc.mockImplementation(async (_name, { p_chart }) => {
    const slug = p_chart.title.toLowerCase()
    const saved = { ...p_chart, id: slug, slug, song_group_id: 'group' }
    catalog.saved.set(slug, saved)
    return { data: saved }
  })
  renderEditor('_new_?translationOf=original')
  await screen.findByRole('button', { name: 'Remove tag Worship' })
  await importChart('Spanish', '{lang: es}\n{key: C}\n{time: 3/4}\n{tags: Praise}')
  fireEvent.click(screen.getByRole('button', { name: /^publish$/i }))
  await waitFor(() => expect(screen.getByLabelText('Editor location')).toHaveTextContent('/portal/editor/spanish?translationOf=original'))
  await screen.findByDisplayValue('Spanish')

  await act(async () => fireEvent.click(translationActions().getByRole('button', { name: addTranslationLabel })))
  expect(screen.getByLabelText('Editor location')).toHaveTextContent('/portal/editor/_new_?translationOf=original')
  expect(screen.getByRole('combobox', { name: /^Key/ })).toHaveValue('G')

  await importChart('Korean', '{lang: ko}\n{key: D}')
  fireEvent.click(translationActions().getByRole('button', { name: addTranslationLabel }))
  await waitFor(() => expect(screen.getByPlaceholderText('Song title')).toHaveValue(''))
  expect(screen.getByLabelText('Editor location')).toHaveTextContent('/portal/editor/_new_?translationOf=original')
  expect(screen.getByRole('combobox', { name: /^Key/ })).toHaveValue('G')
  expect(screen.getByRole('combobox', { name: 'Time Signature' })).toHaveValue('6/8')
  expect(catalog.rpc.mock.calls.map(([, args]) => args.p_source_id)).toEqual(['original', 'original'])
})

it('soft-deletes the chart and refreshes the catalog after confirmation', async () => {
  catalog.rpc.mockResolvedValue({ error: null })
  renderEditor('original')
  await screen.findByDisplayValue('Original Song')
  fireEvent.click(screen.getByRole('button', { name: 'Delete Song' }))
  const confirm = screen.getByRole('alertdialog', { name: 'Delete song' })
  expect(catalog.rpc).not.toHaveBeenCalled()
  fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(screen.getByLabelText('Editor location')).toHaveTextContent(/^\/portal\/editor$/))
  expect(catalog.rpc).toHaveBeenCalledWith('gc_soft_delete_song', { p_song_id: 'original' })
  expect(refreshSongCatalog).toHaveBeenCalledWith('original')
})
