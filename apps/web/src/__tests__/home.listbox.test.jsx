import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HashRouter } from 'react-router-dom'
import { HelmetProvider } from 'react-helmet-async'
import { beforeEach, describe, expect, test, vi } from 'vitest'

// Song data comes from Supabase via useSongs(), not the deprecated
// src/data/index.json. Mock the hook to supply the search corpus.
const songMock = vi.hoisted(() => ({
  songs: [
    { dbId: 's2', id: 'alabaster', songId: 'alabaster', title: 'Alabaster Praise', addedAt: '2026-11-01T00:00:00Z', language: 'en', originalKey: 'C', tags: [], authors: [], chordpro_content: 'title: Alabaster Praise\n' },
    { dbId: 's1', id: 'alpha', songId: 'alpha', title: 'Alpha Song', addedAt: '2026-12-01T00:00:00Z', language: 'en', originalKey: 'C', tags: [], authors: [], chordpro_content: 'title: Alpha Song\n' },
  ],
}))

vi.mock('../hooks/useSongs', () => ({
  useSongContent: () => true,
  ensureSongContent: async () => {},
  songContent: (s) => s?.chordpro_content || '',
  prefetchSongContentBySlug: () => Promise.resolve(),
  useSongs: () => ({ songs: songMock.songs, loading: false }),
}))

import HomeDashboard from '../pages/HomeDashboardPage.jsx'

describe('Home search accessibility', () => {
  beforeEach(() => {
    window.requestIdleCallback = (cb) => { cb(); return 0 }
    window.cancelIdleCallback = () => {}
  })

  test('results listbox navigable with arrows', async () => {
    render(
      <HelmetProvider>
        <HashRouter>
          <HomeDashboard />
        </HashRouter>
      </HelmetProvider>
    )

    const user = userEvent.setup()
    const search = await screen.findByRole('combobox', { name: /search worship songs/i })
    expect(search).toHaveAttribute('aria-expanded', 'false')
    await user.click(search)
    await user.type(search, 'Al')
    const listbox = await screen.findByRole('listbox')
    expect(listbox).toBeInTheDocument()
    expect(search).toHaveAttribute('aria-expanded', 'true')

    await user.keyboard('{ArrowDown}')
    let options = screen.getAllByRole('option')
    expect(search).toHaveAttribute('aria-activedescendant', 'home-sugg-0')
    expect(options[0]).toHaveAttribute('aria-selected', 'true')

    await user.keyboard('{ArrowDown}')
    options = screen.getAllByRole('option')
    expect(search).toHaveAttribute('aria-activedescendant', 'home-sugg-1')
    expect(options[1]).toHaveAttribute('aria-selected', 'true')

    await user.keyboard('{ArrowUp}')
    options = screen.getAllByRole('option')
    expect(search).toHaveAttribute('aria-activedescendant', 'home-sugg-0')
    expect(options[0]).toHaveAttribute('aria-selected', 'true')
  })
})

test('Latest Songs lists the newest additions first', async () => {
  render(
    <HelmetProvider>
      <HashRouter>
        <HomeDashboard />
      </HashRouter>
    </HelmetProvider>
  )

  const heading = await screen.findByRole('heading', { name: 'Latest Songs' })
  const list = within(heading.closest('.home-latest__col'))
  const songs = await list.findAllByRole('link')
  expect(songs).toHaveLength(2)
  expect(songs[0]).toHaveTextContent('Alpha Song')
  expect(songs[1]).toHaveTextContent('Alabaster Praise')
})
