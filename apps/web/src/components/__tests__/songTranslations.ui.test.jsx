import React from 'react'
import { describe, it, beforeEach, afterEach, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { HelmetProvider } from 'react-helmet-async'

// Song data (including chordpro_content and the translation grouping fields)
// comes from Supabase via useSongs(), not the deprecated src/data/index.json
// + per-song fetch('/songs/*.chordpro'). Mock the hook with both language
// variants of the "send-us-lord" group plus an English-only song.
const songMock = vi.hoisted(() => ({
  songs: [
    {
      dbId: 't1', id: 'send-us-lord-en', songId: 'send-us-lord', language: 'en',
      title: 'Send Us Lord', originalKey: 'A', tags: ['Missions'], authors: ['Test Team'],
      incomplete: false,
      chordpro_content: '{title: Send Us Lord}\n{key: A}\n{sov Verse}\n[A]Send us [D]Lord\n{eov}\n',
    },
    {
      dbId: 't2', id: 'send-us-lord-tr', songId: 'send-us-lord', language: 'tr',
      title: 'Rab Bizi Gönder', originalKey: 'A', tags: ['Missions'], authors: ['Test Team'],
      incomplete: false,
      chordpro_content: '{title: Rab Bizi Gönder}\n{key: A}\n{sov Verse}\n[A]Rab bizi [D]gönder\n[A]ıüşiçöğ [D]IÜŞİÇÖĞ\n{eov}\n',
    },
    {
      dbId: 't3', id: 'only-en', songId: 'only-english', language: 'en',
      title: 'Only English', originalKey: 'C', tags: ['Test'], authors: ['Test Team'],
      incomplete: false,
      chordpro_content: '{title: Only English}\n{key: C}\n{sov Verse}\n[C]Only [F]English\n{eov}\n',
    },
    {
      dbId: 't4', id: 'grace-ko', language: 'ko', title: '은혜', originalKey: 'C', tags: ['Grace'],
    },
    {
      dbId: 't5', id: 'light-tr', language: 'tr', title: 'IŞIK', originalKey: 'C', tags: ['Advent'],
    },
    {
      dbId: 't6', id: 'arabic-draft', language: 'ar', title: 'Draft', incomplete: true,
    },
  ],
}))

vi.mock('../../hooks/useSongs', () => ({
  useSongContent: () => true,
  ensureSongContent: async () => {},
  songContent: (s) => s?.chordpro_content || '',
  prefetchSongContentBySlug: () => Promise.resolve(),
  useSongs: () => ({ songs: songMock.songs, loading: false }),
}))

import Songs from '../../pages/SongsPage'
import SongView from '../../pages/SongViewPage'
import Songbook from '../../pages/SongbookPage'
import LibraryRail from '../../features/setlist/LibraryRail'
import { buildSongCatalog } from '../../utils/songs/songCatalog'

// SongView still issues HEAD/asset fetches (e.g. pptx availability). Resolve
// them all to not-found so they don't interfere with the rendered content.
function mockFetch() {
  const originalFetch = global.fetch
  global.fetch = vi.fn(async () => ({ ok: false, text: async () => '' }))
  return () => {
    global.fetch = originalFetch
  }
}

describe('translation linking UI behavior', () => {
  let restoreFetch
  let restoreGetContext

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('pref:preferredSongLanguage', 'tr')
    restoreFetch = mockFetch()
    const originalGetContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      font: '',
      measureText: (txt) => ({ width: String(txt || '').length * 8 }),
      save: () => {},
      restore: () => {},
    }))
    restoreGetContext = () => {
      HTMLCanvasElement.prototype.getContext = originalGetContext
    }
  })

  afterEach(() => {
    restoreGetContext?.()
    restoreFetch?.()
    vi.restoreAllMocks()
  })

  it('shows only the selected library language and persists changes', async () => {
    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={['/songs']}>
          <Routes>
            <Route path="/songs" element={<Songs />} />
          </Routes>
        </MemoryRouter>
      </HelmetProvider>
    )

    expect(await screen.findByText('Rab Bizi Gönder')).toBeInTheDocument()
    expect(screen.queryByText('Only English')).not.toBeInTheDocument()

    const translatedLink = screen.getByText('Rab Bizi Gönder').closest('a')
    expect(translatedLink?.getAttribute('href')).toBe('/song/send-us-lord-tr')

    fireEvent.change(screen.getByDisplayValue('Türkçe'), { target: { value: 'en' } })
    expect(screen.getByText('Only English').closest('a')?.getAttribute('href')).toBe('/song/only-en')
    expect(screen.queryByText('Rab Bizi Gönder')).not.toBeInTheDocument()
    expect(localStorage.getItem('pref:preferredSongLanguage')).toBe('en')
  })

  it('searches every language when arriving from the home search and opens the matching chart', () => {
    localStorage.setItem('pref:preferredSongLanguage', 'en')
    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={['/songs?q=ışık&language=all']}>
          <Songs />
        </MemoryRouter>
      </HelmetProvider>
    )
    expect(screen.getByDisplayValue('All languages')).toBeInTheDocument()
    expect(screen.getByText('IŞIK').closest('a')).toHaveAttribute('href', '/song/light-tr')
    expect(screen.queryByRole('option', { name: 'العربية' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByDisplayValue('All languages'), { target: { value: 'en' } })
    expect(screen.getByRole('searchbox')).toHaveValue('ışık')
    expect(screen.queryByText('IŞIK')).not.toBeInTheDocument()
  })

  it('finds another language in the default library without changing the saved preference', () => {
    localStorage.removeItem('pref:preferredSongLanguage')
    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={['/songs']}>
          <Songs />
        </MemoryRouter>
      </HelmetProvider>
    )
    expect(screen.queryByText('은혜')).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '은혜' } })
    expect(screen.getByText('은혜')).toBeInTheDocument()
    expect(localStorage.getItem('pref:preferredSongLanguage')).toBeNull()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
    expect(screen.queryByText('은혜')).not.toBeInTheDocument()
  })

  it('keeps web setlist search and chart selection inside the active filter', () => {
    const onToggle = vi.fn()
    const catalog = buildSongCatalog(songMock.songs.filter(song => !song.incomplete))
    function Picker() {
      const [query, setQuery] = React.useState('')
      return <LibraryRail catalog={catalog} query={query} onQuery={setQuery}
        selectedIds={new Set()} onToggle={onToggle} />
    }
    render(<Picker />)
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: '  ışık  ' } })
    fireEvent.click(screen.getByRole('button', { name: /IŞIK/ }))
    expect(onToggle).toHaveBeenLastCalledWith(expect.objectContaining({ dbId: 't5' }))

    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(screen.queryByRole('button', { name: /IŞIK/ })).not.toBeInTheDocument()
    fireEvent.change(search, { target: { value: 'send us' } })
    expect(screen.getByRole('button', { name: /Send Us Lord/ })).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Rab Bizi/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Español' })).not.toBeInTheDocument()
  })

  it('offers standalone languages in the web songbook and adds only filtered charts', () => {
    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={['/songbook']}>
          <Songbook />
        </MemoryRouter>
      </HelmetProvider>
    )
    const results = within(screen.getByRole('region', { name: 'Song list' }))
    expect(screen.queryByRole('button', { name: 'العربية' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Español' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '한국어' }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' 은혜 '.normalize('NFD') } })
    expect(results.getByText('은혜')).toBeInTheDocument()
    expect(results.queryByText('IŞIK')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    fireEvent.click(screen.getByRole('button', { name: 'Türkçe' }))
    expect(results.queryByText('은혜')).not.toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Selected songs' })).getByText('은혜')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'send us' } })
    expect(results.queryByText('Rab Bizi Gönder')).not.toBeInTheDocument()
  })

  it('switches to linked translation id in SongView when chart language is selected', async () => {
    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={['/song/send-us-lord-en']}>
          <Routes>
            <Route path="/song/:id" element={<SongView />} />
          </Routes>
        </MemoryRouter>
      </HelmetProvider>
    )

    expect(await screen.findByText('Send Us Lord')).toBeInTheDocument()
    localStorage.setItem('pref:preferredSongLanguage', 'en')
    fireEvent.change(screen.getAllByRole('combobox').find(select => select.value === 'en'), { target: { value: 'tr' } })

    expect(await screen.findByText('Rab Bizi Gönder')).toBeInTheDocument()
    // The chord sheet renders chord-over-lyric, so each syllable lands in its
    // own cell — assert the Turkish lyrics (with their locale-specific glyphs)
    // are present in the rendered sheet rather than as one contiguous node.
    const sheet = document.querySelector('.songpage__sheet')
    expect(sheet).toBeTruthy()
    expect(sheet.textContent).toContain('ıüşiçöğ')
    expect(sheet.textContent).toContain('IÜŞİÇÖĞ')
    await waitFor(() => {
      expect(localStorage.getItem('pref:preferredSongLanguage')).toBe('en')
    })
  })
})
