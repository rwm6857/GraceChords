import React from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { HelmetProvider } from 'react-helmet-async'
import App from './App'
import { AuthProvider } from './hooks/useAuth'
import { LocaleProvider } from './hooks/useLocale'
import { SettingsProvider } from './hooks/useSettings'
import { initTheme } from './utils/app/theme'
import { CHUNK_RECOVERY_PARAM, isChunkLoadError, reloadOnceForStaleChunk } from './utils/app/lazyRoute'
import { installGlobalErrorReporting } from './utils/app/errorReporter'
import { i18nReady } from './i18n'

function bootstrapRouteFromQuery(){
  if (typeof window === 'undefined') return
  const { search, pathname } = window.location
  if (!search) return
  const params = new URLSearchParams(search || '')
  const redirect = params.get('redirect') || params.get('r')
  if (redirect) {
    let target = redirect
    if (!params.has(CHUNK_RECOVERY_PARAM)) {
      try { target = decodeURIComponent(redirect) } catch {}
    }
    if (/^https?:\/\//i.test(target)) {
      try {
        const url = new URL(target)
        target = `${url.pathname}${url.search}${url.hash}`
      } catch {}
    }
    if (target && !target.startsWith('/')) target = `/${target}`
    if (target) window.history.replaceState(null, '', target)
    return
  }
  if (pathname && pathname !== '/' && pathname !== '/index.html') return
  const song = params.get('song')
  const resource = params.get('resource')
  const view = params.get('view') || params.get('page')
  let target = ''
  if (song) target = `/songs/${encodeURIComponent(song)}`
  // Legacy /resources slugs were kebab-case; the posts that replaced them use underscores.
  else if (resource) target = `/posts/${encodeURIComponent(resource.replace(/-/g, '_'))}`
  else if (view) {
    const v = view.toLowerCase()
    const allowed = new Set(['about','songs','setlist','songbook','posts','bundle'])
    if (allowed.has(v)) target = `/${v}`
  }
  if (target) {
    window.history.replaceState(null, '', target)
  }
}

function registerServiceWorker(){
  if (typeof window === 'undefined') return
  if (!import.meta.env.PROD) return
  if (!('serviceWorker' in navigator)) return
  const version = encodeURIComponent(String(__SW_VERSION__ || 'dev'))
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`/sw.js?v=${version}`, { type: 'module' })
      .catch(() => {})
  })
}

function resetServiceWorkerIfRequested(){
  if (typeof window === 'undefined') return
  if (!('serviceWorker' in navigator)) return
  const url = new URL(window.location.href)
  if (url.searchParams.get('reset_sw') !== '1') return

  ;(async () => {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations()
      await Promise.all(registrations.map((registration) => registration.unregister()))
      if ('caches' in window) {
        const keys = await caches.keys()
        await Promise.all(keys.filter((key) => key.startsWith('gracechords-')).map((key) => caches.delete(key)))
      }
    } catch {}

    url.searchParams.delete('reset_sw')
    url.searchParams.set('v', String(Date.now()))
    window.location.replace(url.href)
  })()
}

function recoverFromMissingStylesheets(){
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const url = new URL(window.location.href)
  const alreadyRetried = url.searchParams.get('css_retry') === '1'
  window.addEventListener('load', () => {
    const stylesheets = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
      .filter((node) => (node.getAttribute('href') || '').includes('/assets/'))
    if (!stylesheets.length) return
    const missingStylesheet = stylesheets.some((node) => node.sheet == null)
    const rootStyles = window.getComputedStyle(document.documentElement)
    const missingThemeTokens = !String(rootStyles.getPropertyValue('--gc-primary') || '').trim()
    const shouldRecover = missingStylesheet || missingThemeTokens
    if (shouldRecover && !alreadyRetried) {
      url.searchParams.set('css_retry', '1')
      url.searchParams.set('v', String(Date.now()))
      window.location.replace(url.href)
      return
    }
    if (alreadyRetried && !shouldRecover) {
      url.searchParams.delete('css_retry')
      url.searchParams.delete('v')
      const search = url.searchParams.toString()
      window.history.replaceState(null, '', `${url.pathname}${search ? `?${search}` : ''}${url.hash}`)
    }
  }, { once: true })
}

// Share the same recovery guard for Vite preload errors and failed lazy routes.
function recoverFromStaleChunks(){
  if (typeof window === 'undefined') return

  // Suppress the rejection only while recovery is in progress. If the
  // retry fails, let the original Vite error reach the route boundary.
  window.addEventListener('vite:preloadError', (event) => {
    if (isChunkLoadError(event.payload) && reloadOnceForStaleChunk()) event.preventDefault()
  })

  // Backstop for failures that surface as an unhandled promise rejection.
  window.addEventListener('unhandledrejection', (event) => {
    if (isChunkLoadError(event?.reason)) reloadOnceForStaleChunk()
  })
}

bootstrapRouteFromQuery()
initTheme()
resetServiceWorkerIfRequested()
registerServiceWorker()
recoverFromMissingStylesheets()
recoverFromStaleChunks()
installGlobalErrorReporting()

// Global styles
import './styles/index.css'

// A non-English visitor's locale chunk is fetched during i18n init; wait for it
// so the first render isn't raw translation keys. English resolves at once.
i18nReady.finally(() => createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <HelmetProvider>
      <BrowserRouter>
        <AuthProvider>
          <LocaleProvider>
            <SettingsProvider>
              <App />
            </SettingsProvider>
          </LocaleProvider>
        </AuthProvider>
      </BrowserRouter>
    </HelmetProvider>
  </React.StrictMode>
))
