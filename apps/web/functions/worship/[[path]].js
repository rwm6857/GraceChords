export async function onRequestGet({ request, env, next }) {
  const url = new URL(request.url)
  // Only existing React Router worship routes, not arbitrary missing paths.
  if (!/^\/worship(?:\/(?:[^/]+|set\/[^/]+))?\/?$/.test(url.pathname)) return next()
  const asset = await env.ASSETS.fetch(new Request(new URL('/worship', url), { method: request.method }))
  if (!asset.ok) return next()
  const headers = new Headers(asset.headers)
  headers.set('X-Robots-Tag', 'noindex, follow')
  return new Response(asset.body, { status: asset.status, headers })
}

export const onRequestHead = onRequestGet
