import { describe, expect, it } from 'vitest'
import { onRequestGet, onRequestHead } from '../../network/songRedirect'
import { songRouteIndex, withSongUrls } from '../songUrls'

const catalog = withSongUrls([
  { slug: 'abba', language: 'en', song_group_id: 'a' },
  { slug: 'abba_ko', language: 'ko', song_group_id: 'a' },
  { slug: 'bütün', language: 'tr', song_group_id: 'a' },
  { slug: 'standalone', language: 'tr' },
  { slug: 'another_song', language: 'en', song_group_id: 'b' },
  { slug: 'another_song_ko', language: 'ko', song_group_id: 'b' },
  { slug: '10000_reasons', language: 'en' },
  { slug: 'hail_to_the_brightness_of_zion_s_glad_morning', language: 'en' },
  { slug: 'refiner_s_fire', language: 'en' },
  { slug: 'what_a_beautiful_name_intercpver', language: 'en' },
])
const routes = [...songRouteIndex(catalog)]

function request(path, handler = onRequestGet) {
  return handler({
    request: new Request(`https://gracechords.com${path}`),
    env: { ASSETS: { fetch: async () => Response.json(routes) } },
    next: () => new Response('asset'),
  })
}

describe('public song URLs', () => {
  it.each([
    ['/song/abba', '/songs/abba/'],
    ['/en/songs/abba', '/songs/abba/'],
    ['/song/abba_ko?toKey=D', '/ko/songs/abba/?toKey=D'],
    ['/songs/abba_ko/', '/ko/songs/abba/'],
    ['/ko/songs/abba_ko/', '/ko/songs/abba/'],
    ['/song/b%C3%BCt%C3%BCn', '/tr/songs/abba/'],
    ['/songs/standalone', '/tr/songs/standalone/'],
    ['/songs/another-song/', '/songs/another_song/'],
    ['/songs/another_song_ko/', '/ko/songs/another_song/'],
    ['/songs/10-000-reasons', '/songs/10000_reasons/'],
    ['/songs/hail_to_the_brightness_of_zions_glad_morning/', '/songs/hail_to_the_brightness_of_zion_s_glad_morning/'],
    ['/songs/refiners_fire/', '/songs/refiner_s_fire/'],
    ['/songs/what-a-beautiful-name-intercp-int-l-ver', '/songs/what_a_beautiful_name_intercpver/'],
  ])('redirects %s directly to %s', async (from, to) => {
    const redirect = await request(from)
    expect(redirect.status).toBe(301)
    expect(redirect.headers.get('location')).toBe(`https://gracechords.com${to}`)
    expect((await request(to)).status).toBe(200)
  })

  it('handles HEAD and leaves private and unknown paths to Pages', async () => {
    expect((await request('/en/songs/abba/', onRequestHead)).status).toBe(301)
    expect((await request('/song/abba?p=draft')).status).toBe(200)
    expect((await request('/en/songs/standalone')).status).toBe(200)
    expect((await request('/songs/not-in-catalog')).status).toBe(200)
    expect((await request('/songs/hallelujah')).status).toBe(200)
    expect((await request('/ko/songs/refiners_fire')).status).toBe(200)
  })

  it('gives every linked language the same reciprocal alternates', () => {
    const expected = [
      { language: 'en', path: '/songs/abba/' },
      { language: 'ko', path: '/ko/songs/abba/' },
      { language: 'tr', path: '/tr/songs/abba/' },
    ]
    for (const song of catalog.slice(0, 3)) expect(song.alternates).toEqual(expected)
    expect(catalog[3].alternates).toBeUndefined()
  })
})
