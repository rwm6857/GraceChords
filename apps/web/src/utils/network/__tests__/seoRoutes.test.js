import { describe, expect, it, vi } from 'vitest'
import { onRequestGet as rootGet, onRequestHead as rootHead } from '../../../../functions/index'
import { onRequestGet as worshipGet, onRequestHead as worshipHead } from '../../../../functions/worship/[[path]]'

const sitemap = [
  ['/songs/beautiful_savior/', '/songs/beautiful_savior/'],
  ['/songs/tr_song/', '/tr/songs/translated/'],
  ['/songs/10000_reasons/', '/songs/10000_reasons/'],
]

function context(path, method = 'GET') {
  return {
    request: new Request(`https://gracechords.com${path}`, { method }),
    next: vi.fn(() => new Response('fallback', { status: 404 })),
    env: { ASSETS: { fetch: vi.fn(async input => {
      const url = new URL(input.url || input)
      if (url.pathname === '/song-routes.json') return Response.json(sitemap)
      return new Response(input.method === 'HEAD' ? null : 'worship app', {
        headers: { 'Content-Type': 'text/html' },
      })
    }) } },
  }
}

describe('legacy homepage query URLs', () => {
  it.each([
    ['/?song=beautiful-savior', '/songs/beautiful_savior/'],
    ['/?song=tr_song&toKey=G', '/tr/songs/translated/?toKey=G'],
    ['/?song=10-000-reasons', '/songs/10000_reasons/'],
    ['/?view=about', '/about'],
    ['/?page=bundle', '/bundle'],
  ])('redirects %s to %s', async (from, target) => {
    const response = await rootGet(context(from))
    expect(response.status).toBe(301)
    expect(response.headers.get('location')).toBe(`https://gracechords.com${target}`)
  })

  it.each(['/', '/?song=unknown', '/?redirect=%2Fsongs%2Funknown&song=beautiful-savior', '/?song=beautiful-savior&p=1', '/?view=https://example.org', '/?resource=post&view=about'])('preserves %s', async path => {
    const ctx = context(path)
    await rootGet(ctx)
    expect(ctx.next).toHaveBeenCalledOnce()
  })

  it('supports HEAD', async () => {
    expect((await rootHead(context('/?song=beautiful-savior', 'HEAD'))).status).toBe(301)
  })
})

describe('worship mode responses', () => {
  it.each(['/worship', '/worship/beautiful_savior?toKey=G', '/worship/a,b', '/worship/set/ABC123'])('serves %s without indexing it', async path => {
    const ctx = context(path)
    const response = await worshipGet(ctx)
    expect(response.status).toBe(200)
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, follow')
    expect(await response.text()).toBe('worship app')
    expect(ctx.env.ASSETS.fetch.mock.calls[0][0].url).toBe('https://gracechords.com/worship')
  })

  it('preserves genuine 404s and HEAD semantics', async () => {
    expect((await worshipGet(context('/worship/random/nested/path'))).status).toBe(404)
    const response = await worshipHead(context('/worship/beautiful_savior', 'HEAD'))
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('')
  })
})
