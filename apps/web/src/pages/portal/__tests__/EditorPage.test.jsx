import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { HelmetProvider } from 'react-helmet-async'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import PortalEditorPage from '../EditorPage'

const catalog = vi.hoisted(() => ({
  current: {
    id: 'original', slug: 'original', title: 'Original Song', language: 'en',
    song_group_id: 'group', chordpro_content: '[G]Saved chart',
  },
  candidate: {
    id: 'translation', slug: 'translation', title: 'Spanish Chart', language: 'es',
    song_group_id: null,
  },
  rpc: vi.fn(),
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
vi.mock('../../../components/editor/SuggestionReviewPanel', () => ({ default: () => null }))
vi.mock('../../../lib/supabase', () => ({
  supabase: {
    rpc: catalog.rpc,
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: catalog.current }),
        order: async () => ({
          data: [catalog.current, catalog.candidate].filter(song => song.song_group_id === 'group'),
        }),
      }
      return query
    },
  },
}))

beforeEach(() => {
  catalog.current.song_group_id = 'group'
  catalog.candidate.song_group_id = null
  catalog.rpc.mockReset()
})

function renderEditor(slug = '') {
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[`/portal/editor/${slug}`]}>
        <Routes><Route path="/portal/editor/:slug?" element={<PortalEditorPage />} /></Routes>
      </MemoryRouter>
    </HelmetProvider>
  )
}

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
  fireEvent.change(controls.getByRole('searchbox'), { target: { value: 'Spanish' } })
  fireEvent.change(controls.getByRole('combobox'), { target: { value: 'translation' } })
  fireEvent.click(controls.getByRole('button', { name: /linkExisting|link existing chart/i }))

  expect(await controls.findByRole('link', { name: /Spanish Chart/ })).toHaveAttribute('href', '/portal/editor/translation')
  expect(catalog.rpc).toHaveBeenCalledWith('gc_save_song_translation', {
    p_source_id: grouped ? 'original' : 'translation',
    p_chart_id: grouped ? 'translation' : 'original',
    p_chart: null,
  })
})
