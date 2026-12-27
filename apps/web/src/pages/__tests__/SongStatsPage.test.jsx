import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { HelmetProvider } from 'react-helmet-async'

// Exercise the page through the real AuthProvider with a fake Supabase.

let rows = []
let titles = []
let role = 'user'
const playFilter = vi.fn()

function builder(table) {
  const b = {}
  for (const m of ['select', 'order', 'in', 'range', 'single']) b[m] = () => b
  b.eq = (column, value) => {
    if (table === 'song_plays') playFilter(column, value)
    return b
  }
  b.then = (res, rej) => {
    let data = []
    if (table === 'song_plays') data = rows
    if (table === 'songs') data = titles
    if (table === 'users') data = { role, preferences: {} }
    return Promise.resolve({ data, error: null }).then(res, rej)
  }
  return b
}

const supabase = {
  from: (table) => builder(table),
  auth: {
    onAuthStateChange(callback) {
      callback('INITIAL_SESSION', { user: { id: 'user-1' } })
      return { data: { subscription: { unsubscribe() {} } } }
    },
  },
}

vi.mock('../../lib/supabase', () => ({ supabase }))

const DAY = 86_400_000

function setsOf(n, songIds) {
  const out = []
  for (let i = 0; i < n; i++) {
    songIds.forEach((id, entry) =>
      out.push({
        performer_session_id: `set-${i}`,
        entry_index: entry,
        song_id: id,
        song_source: 'catalog',
        song_title: `Snapshot ${id}`,
        played_at: new Date(Date.now() - (i * 7 + 1) * DAY).toISOString(),
        utc_offset_minutes: 0,
      }),
    )
  }
  return out
}

async function renderPage() {
  const { AuthProvider } = await import('../../hooks/useAuth')
  const { default: SongStatsPage } = await import('../SongStatsPage')
  return render(
    <HelmetProvider>
      <MemoryRouter>
        <AuthProvider>
          <SongStatsPage />
        </AuthProvider>
      </MemoryRouter>
    </HelmetProvider>,
  )
}

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  playFilter.mockClear()
  role = 'user'
  rows = []
  titles = []
})

describe('SongStatsPage', () => {
  it('shows the empty state below 10 sets', async () => {
    rows = setsOf(9, ['a'])
    await renderPage()
    expect(await screen.findByRole('heading', { name: 'Setlist Stats appears after 10 sets' })).toBeTruthy()
    expect(screen.getByText(/You’ve run 9 so far/)).toBeTruthy()
    expect(screen.queryByText('SONGS YOU SANG THE MOST')).toBeNull()
  })

  it('shows the stats at 10 sets, with current titles and the snapshot for a deleted song', async () => {
    rows = setsOf(10, ['live', 'gone'])
    titles = [{ id: 'live', title: 'Current Title' }]
    await renderPage()
    expect(await screen.findByText('SONGS YOU SANG THE MOST')).toBeTruthy()
    expect(playFilter).toHaveBeenCalledWith('user_id', 'user-1')
    // Both songs are in all of the last 8 sets, so they appear under heavy rotation too.
    const mostSung = screen.getByRole('heading', { name: 'SONGS YOU SANG THE MOST' }).closest('section')
    expect(within(mostSung).getByText('Current Title')).toBeTruthy()
    expect(within(mostSung).getByText('Snapshot gone')).toBeTruthy()
    expect(within(mostSung).getAllByText('10 times')).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'About Setlist Stats' })).toBeTruthy()
  })

  it('applies the same gate to admins even with previously saved preview settings', async () => {
    role = 'admin'
    rows = setsOf(3, ['a'])
    localStorage.setItem('gc.songStats.preview.v1', JSON.stringify({ bypassGate: true, sample: true }))
    await renderPage()
    expect(await screen.findByText(/You’ve run 3 so far/)).toBeInTheDocument()
    expect(screen.queryByText('SONGS YOU SANG THE MOST')).not.toBeInTheDocument()
    expect(screen.queryByText('PREVIEW')).not.toBeInTheDocument()
  })
})
