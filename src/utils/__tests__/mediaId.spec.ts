import { createPinia, setActivePinia } from 'pinia'
import { useGlobalSettingsStore } from '@/stores/global'
import { getMediaSourceCatalog } from '@/utils/mediaId'
import {
  isMusicMediaSource,
  isValidMediaSourceId,
  parseMediaDataSources,
  setMediaSourceCatalog,
  supportsMediaSourceType,
} from '@/utils/mediaId'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const defaultMediaSources = [
  { name: 'MusicBrainz', media_source: 'musicbrainz', media_types: ['音乐'] },
  { name: 'TheAudioDB', media_source: 'theaudiodb', media_types: ['音乐'] },
  { name: '豆瓣音乐', media_source: 'doubanmusic', media_types: ['音乐'] },
]

describe('media source identity utils', () => {
  beforeEach(() => {
    setMediaSourceCatalog(defaultMediaSources)
  })

  afterEach(() => {
    setMediaSourceCatalog([])
  })

  it.each(['musicbrainz', 'theaudiodb', 'doubanmusic'] as const)('recognizes %s as a music source', source => {
    expect(isMusicMediaSource(source)).toBe(true)
  })

  it('recognizes a plugin-registered music source', () => {
    setMediaSourceCatalog([
      {
        name: 'Acme Music',
        media_source: 'acme.music',
        media_types: ['音乐'],
      },
    ])
    expect(isMusicMediaSource('acme.music')).toBe(true)
    setMediaSourceCatalog([])
  })

  it('keeps a source with mixed video and music capabilities in both lists', () => {
    const source = {
      media_types: ['电影', '电视剧', '音乐'],
    }
    expect(supportsMediaSourceType(source, 'media')).toBe(true)
    expect(supportsMediaSourceType(source, 'music')).toBe(true)
  })

  it('accepts API-style media type keys for plugin sources', () => {
    expect(supportsMediaSourceType({ media_types: ['movie', 'music'] }, 'media')).toBe(true)
    expect(supportsMediaSourceType({ media_types: ['movie', 'music'] }, 'music')).toBe(true)
  })

  it.each([
    ['themoviedb', ['themoviedb']],
    [' musicbrainz, theaudiodb,unknown,musicbrainz ', ['musicbrainz', 'theaudiodb', 'unknown']],
    [' Acme.Video,invalid:source,acme.video ', ['acme.video']],
    [
      ['douban', 'anilist,bangumi', null, 'douban'],
      ['douban', 'anilist', 'bangumi'],
    ],
    [undefined, []],
  ])('normalizes route media sources from %j', (value, expected) => {
    expect(parseMediaDataSources(value)).toEqual(expected)
  })

  it('validates source-specific IDs without assuming every provider uses numeric IDs', () => {
    expect(isValidMediaSourceId('', 'themoviedb')).toBe(true)
    expect(isValidMediaSourceId('   ', 'douban')).toBe(true)
    expect(isValidMediaSourceId(0, 'themoviedb')).toBe(false)
    expect(isValidMediaSourceId('0', 'bilibili')).toBe(false)
    expect(isValidMediaSourceId('977e6978-139d-425c-bb98-6b0c62d1e45e', 'musicbrainz')).toBe(true)
    expect(isValidMediaSourceId('not-a-uuid', 'musicbrainz')).toBe(false)
    expect(isValidMediaSourceId('32793500', 'theaudiodb')).toBe(true)
    expect(isValidMediaSourceId('1401853', 'doubanmusic')).toBe(true)
    expect(isValidMediaSourceId('1401853:3', 'doubanmusic')).toBe(true)
    expect(isValidMediaSourceId('1401853:track', 'doubanmusic')).toBe(false)
    expect(isValidMediaSourceId('album-32793500', 'theaudiodb')).toBe(true)
    expect(isValidMediaSourceId('tt0111161', 'imdb')).toBe(true)
    expect(isValidMediaSourceId('0111161', 'imdb')).toBe(false)
    expect(isValidMediaSourceId('BV1xx411c7mD', 'bilibili')).toBe(true)
  })

  it('filters cached music providers immediately and restores them without changing saved identities', () => {
    setActivePinia(createPinia())
    const store = useGlobalSettingsStore()
    const mixed = { name: 'Mixed', media_source: 'mixed', media_types: ['电影', '音乐'] }
    setMediaSourceCatalog([...defaultMediaSources, mixed])
    const catalog = getMediaSourceCatalog()
    store.setData({ MUSIC_ENABLE: false })
    expect(catalog.value).toEqual([{ ...mixed, media_types: ['电影'] }])
    expect(isMusicMediaSource('musicbrainz')).toBe(true)
    store.setData({ MUSIC_ENABLE: true })
    expect(catalog.value).toEqual([...defaultMediaSources, mixed])
    setActivePinia(undefined)
  })
})
