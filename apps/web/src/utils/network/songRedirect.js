import { findSongRoute, SONG_ROUTES_ASSET } from '../songs/songUrls.js'

export async function onRequestGet({ request, env, next }) {
  const url = new URL(request.url)
  if (url.searchParams.has('p')) return next()

  const manifest = await env.ASSETS.fetch(new URL(SONG_ROUTES_ASSET, url))
  if (!manifest.ok) return next()
  const routes = new Map(await manifest.json())
  const path = findSongRoute(routes, url.pathname)
  if (!path || path === url.pathname) return next()

  url.pathname = path
  return Response.redirect(url, 301)
}

export const onRequestHead = onRequestGet
