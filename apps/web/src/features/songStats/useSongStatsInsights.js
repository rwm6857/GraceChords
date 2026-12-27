import { useEffect, useMemo, useState } from 'react'
import { computeSongStats } from '@gracechords/core'
import { useAuth } from '../../hooks/useAuth'
import { songStatsData } from '../../lib/songStats'

/** Load and compute the signed-in user's Song Stats. */
export function useSongStatsInsights(range) {
  const { session } = useAuth()
  const userId = session?.user?.id ?? null
  const [result, setResult] = useState(null)
  const [token, setToken] = useState(0)

  useEffect(() => songStatsData.subscribe(() => setToken((n) => n + 1)), [])

  useEffect(() => {
    if (!userId) return undefined
    let alive = true
    songStatsData.loadPlays(userId)
      .then((data) => {
        if (alive) setResult({ userId, status: 'ready', data, now: Date.now() })
      })
      .catch(() => {
        if (alive) {
          setResult((previous) => previous?.userId === userId && previous.data
            ? previous
            : { userId, status: 'error', data: null })
        }
      })
    return () => {
      alive = false
    }
  }, [userId, token])

  const current = result?.userId === userId ? result : null
  const insights = useMemo(() => {
    if (!current?.data) return null
    return computeSongStats({
      plays: current.data.plays,
      titles: current.data.titles,
      window: range,
      now: current.now,
    })
  }, [current, range])

  return {
    status: current?.status ?? 'loading',
    insights,
    visible: insights?.gateMet === true,
    reload: songStatsData.invalidate,
  }
}
