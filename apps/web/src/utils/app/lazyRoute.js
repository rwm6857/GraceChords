import React from 'react'

const RELOAD_KEY = 'gc:chunkReloadAt'
export const CHUNK_RECOVERY_PARAM = 'gc_chunk_retry'
const RELOAD_COOLDOWN_MS = 15000
const bootRecoveryAt = typeof window === 'undefined' ? 0 :
  Number(new URLSearchParams(window.location.search).get(CHUNK_RECOVERY_PARAM)) || 0

// A reload we started in this page's lifetime. Later callers must be told the
// recovery is already under way rather than being sent down the cooldown path,
// which would surface an error screen while the page is navigating away.
let reloadInFlight = false

const CHUNK_MISSING_MESSAGE = 'Route chunk failed to load — the connection dropped or a newer deploy replaced it.'
const CHUNK_ERROR_RE = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload (?:CSS|module)|Route chunk failed to load/i

// True for any failure to fetch a route chunk. On a weak connection this is
// far more often a dropped request than a stale deploy, so callers shouldn't
// assume which one it was.
export function isChunkLoadError(error){
  const message = error?.message ?? error ?? ''
  return CHUNK_ERROR_RE.test(String(message))
}

/**
 * Reload once to pick up the current deploy's chunk hashes.
 *
 * Returns true when a reload is under way (just started, or started earlier in
 * this page's lifetime) and false when the cooldown says the previous reload
 * already failed to fix things — callers should surface the error instead of
 * looping. The sessionStorage stamp is what carries the cooldown across the
 * reload, so a chunk that is still broken on the second try reports honestly.
 */
export function reloadOnceForStaleChunk(){
  if (typeof window === 'undefined') return false
  if (reloadInFlight) return true
  let last = bootRecoveryAt
  try { last = Math.max(last, Number(window.sessionStorage.getItem(RELOAD_KEY)) || 0) } catch {}
  if (Date.now() - last < RELOAD_COOLDOWN_MS) return false
  return retryChunkLoad()
}

// Deep links can be served by the host's 404 redirect. Fetch the root app
// shell directly with a fresh cache key and restore the route during bootstrap.
export function retryChunkLoad(){
  if (typeof window === 'undefined') return false
  if (reloadInFlight) return true
  const startedAt = Date.now()
  const { href, pathname, search, hash } = window.location
  const url = new URL('/', href)
  url.searchParams.set('redirect', pathname + search + hash)
  url.searchParams.set(CHUNK_RECOVERY_PARAM, String(startedAt))
  try { window.sessionStorage.setItem(RELOAD_KEY, String(startedAt)) } catch {}
  reloadInFlight = true
  purgeAssetCaches().then(() => window.location.replace(url.href))
  return true
}

// sw.js serves /assets/* cache-first from a per-deploy cache, so a chunk it
// stored in a broken state keeps failing after a plain reload until the next
// deploy. Drop those caches first so the reload refetches from the network.
// Bounded so a stuck Cache API can never block the recovery reload.
function purgeAssetCaches(){
  if (!('caches' in window)) return Promise.resolve()
  const purge = window.caches.keys()
    .then((keys) => Promise.all(
      keys.filter((key) => key.startsWith('gracechords-')).map((key) => window.caches.delete(key)),
    ))
    .catch(() => {})
  const timeout = new Promise((resolve) => setTimeout(resolve, 2000))
  return Promise.race([purge, timeout])
}

// Stands in for the route only while the recovery reload is in flight, so a
// stale chunk shows the usual loading state instead of flashing ErrorBoundary.
function ReloadingRoute(){
  return React.createElement(
    'div',
    { className: 'container' },
    React.createElement('h3', null, 'Loading...'),
  )
}

function recoverOrRethrow(error){
  if (reloadOnceForStaleChunk()) return { default: ReloadingRoute }
  throw error
}

/**
 * React.lazy for route chunks, hardened against stale-deploy loads.
 *
 * Vite's __vitePreload reports a failed chunk through a cancelable
 * `vite:preloadError` event, and when a listener calls preventDefault() — ours
 * does, in main.jsx, so it can reload instead — it swallows the rejection and
 * the import RESOLVES WITH `undefined`. React.lazy stores that as its result
 * and then dies inside its own initializer reading `_result.default`
 * ("undefined is not an object"), an error that names nothing the reader can
 * act on. So treat a module that arrived without a default export exactly like
 * a rejected import: recover if a reload can still help, otherwise fail with an
 * error that says what actually happened.
 */
export default function lazyRoute(load){
  return React.lazy(() => Promise.resolve().then(load).then(
    (mod) => (mod && mod.default
      ? mod
      : recoverOrRethrow(new Error(CHUNK_MISSING_MESSAGE))),
    (error) => {
      if (isChunkLoadError(error)) return recoverOrRethrow(error)
      throw error
    },
  ))
}
