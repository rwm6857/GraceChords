import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  computeSongStats,
  type SongStatsPlayData,
  type SongStatsWindow,
} from '@gracechords/core'
import { useCurrentUser } from './currentUser'
import { songStatsData } from './songStats'

type Status = 'loading' | 'ready' | 'error'

/** Load and compute the signed-in user's Song Stats from their play log. */
export function useSongStatsInsights(window: SongStatsWindow) {
  const userId = useCurrentUser()?.id ?? null

  const [plays, setPlays] = useState<{ status: Status; data: SongStatsPlayData | null }>({
    status: 'loading',
    data: null,
  })
  const [now, setNow] = useState(() => Date.now())
  const [token, setToken] = useState(0)

  // A set queued or uploaded, or history cleared: reload from the new cache.
  useEffect(() => songStatsData.subscribe(() => setToken((n) => n + 1)), [])

  useEffect(() => {
    let alive = true
    const at = Date.now()
    setNow(at)
    if (!userId) {
      setPlays({ status: 'ready', data: { plays: [], titles: {} } })
      return
    }
    setPlays((p) => ({ status: p.data ? p.status : 'loading', data: p.data }))
    songStatsData
      .loadPlays(userId)
      .then((data) => alive && setPlays({ status: 'ready', data }))
      .catch(() => alive && setPlays((p) => ({ status: p.data ? 'ready' : 'error', data: p.data })))
    return () => {
      alive = false
    }
  }, [userId, token])

  const insights = useMemo(() => {
    if (!plays.data) return null
    return computeSongStats({
      plays: plays.data.plays,
      titles: plays.data.titles,
      window,
      now,
    })
  }, [plays.data, window, now])

  /** Pull-to-refresh: bypass the day-long cache. Resolves when done; never throws. */
  const reload = useCallback(async () => {
    setNow(Date.now())
    if (!userId) return
    const data = await songStatsData.loadPlays(userId, { force: true }).catch(() => null)
    if (data) setPlays({ status: 'ready', data })
  }, [userId])

  return {
    status: plays.status,
    insights,
    visible: insights?.gateMet === true,
    reload,
  }
}
