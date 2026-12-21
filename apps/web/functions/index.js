import { findSongRoute, SONG_ROUTES_ASSET } from '../src/utils/songs/songUrls.js'

const VIEW_ROUTES = new Set(['about', 'songs', 'setlist', 'songbook', 'posts', 'bundle'])

export async function onRequestGet({ request, env, next }) {
  const url = new URL(request.url)
  const params = url.searchParams
  // Preserve app recovery/deep-link handling and private-song URLs.
  if (url.pathname !== '/' || params.has('redirect') || params.has('r') || params.has('p') || params.has('reset_sw')) return next()

  const song = params.get('song')
  if (song) {
    const manifest = await env.ASSETS.fetch(new URL(SONG_ROUTES_ASSET, url))
    if (!manifest.ok) return next()
    const path = findSongRoute(new Map(await manifest.json()), `/songs/${encodeURIComponent(song)}/`)
    if (!path) return next()
    url.pathname = path
    params.delete('song')
  } else {
    // The client also accepts legacy resource links; let it retain precedence.
    if (params.has('resource')) return next()
    const view = (params.get('view') || params.get('page') || '').toLowerCase()
    if (!VIEW_ROUTES.has(view)) return next()
    url.pathname = `/${view}`
    params.delete('view')
    params.delete('page')
  }
  return Response.redirect(url, 301)
}

export const onRequestHead = onRequestGet
