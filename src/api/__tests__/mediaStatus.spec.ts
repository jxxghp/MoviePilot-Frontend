import { getMediaStatus, getMediaStatusQueryKey, normalizeMediaStatusQuery } from '@/api/mediaStatus'
import { setNavigatingState } from '@/utils/requestOptimizer'
import { invalidateSharedData } from '@/utils/sharedDataCache'
import type { MediaInfo } from '@/api/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api', () => ({ default: { get: mocks.get, post: mocks.post } }))

/** 构造不同来源身份但同名的可见卡片，验证合并时不会把不同媒体串用。 */
function movie(id: number): MediaInfo {
  return {
    media_source: 'themoviedb',
    media_id: String(id),
    title: `电影 ${id}`,
    type: '电影',
    year: '2026',
  } as MediaInfo
}

describe('visible media status batches', () => {
  beforeEach(() => {
    invalidateSharedData()
    mocks.get.mockReset()
    mocks.post.mockReset()
    vi.useFakeTimers()
  })

  it('coalesces forty visible cards into one request and preserves each result and mode', async () => {
    mocks.post.mockImplementation(async (_path, items) =>
      items.map((item: { media_id: string }) => ({
        item_id: item.media_id,
        subscribed: true,
        seasons: { 2: 'best_version_full' },
      })),
    )
    const requests = Array.from({ length: 40 }, (_, id) => getMediaStatus(movie(id + 1)))
    const duplicate = getMediaStatus(movie(1))
    await vi.advanceTimersByTimeAsync(10)
    const results = await Promise.all(requests)
    expect(mocks.post).toHaveBeenCalledOnce()
    expect(mocks.post.mock.calls[0][2].timeout).toBe(7990)
    expect(mocks.post.mock.calls[0][1]).toHaveLength(40)
    expect(results.map(item => item.item_id)).toEqual(Array.from({ length: 40 }, (_, id) => String(id + 1)))
    expect((await duplicate).seasons).toEqual({ 2: 'best_version_full' })
    await getMediaStatus(movie(1))
    expect(mocks.post).toHaveBeenCalledOnce()
    expect(mocks.get).not.toHaveBeenCalled()
  })

  it('normalizes null and omitted seasons to one query identity', async () => {
    mocks.post.mockImplementation(async (_path, items) => items.map(() => ({ subscribed: false, seasons: {} })))
    const base = { ...movie(77), type: '电视剧', season: undefined }
    const withNull = { ...base, season: null }

    expect(normalizeMediaStatusQuery(base)).toEqual(normalizeMediaStatusQuery(withNull))
    expect(getMediaStatusQueryKey(normalizeMediaStatusQuery(base))).toBe(
      getMediaStatusQueryKey(normalizeMediaStatusQuery(withNull)),
    )

    const first = getMediaStatus(base)
    const second = getMediaStatus(withNull)
    await vi.advanceTimersByTimeAsync(10)
    await expect(Promise.all([first, second])).resolves.toHaveLength(2)
    expect(mocks.post).toHaveBeenCalledOnce()
    expect(mocks.post.mock.calls[0][1]).toHaveLength(1)
  })

  it('lets later visible cards finish while the first batch is blocked and limits concurrency', async () => {
    const releases: Array<() => void> = []
    mocks.post.mockImplementation(async (_path, items) => {
      await new Promise<void>(resolve => releases.push(resolve))
      return items.map((item: { media_id: string }) => ({ item_id: item.media_id, subscribed: true, seasons: {} }))
    })
    const first = getMediaStatus(movie(1))
    await vi.advanceTimersByTimeAsync(10)
    const later = Array.from({ length: 101 }, (_, id) => getMediaStatus(movie(id + 2)))
    const duplicate = getMediaStatus(movie(1))
    await vi.advanceTimersByTimeAsync(10)
    expect(mocks.post.mock.calls.map(([, items]) => items.length)).toEqual([1, 50])
    releases[1]()
    await vi.advanceTimersByTimeAsync(10)
    expect(mocks.post.mock.calls.map(([, items]) => items.length)).toEqual([1, 50, 50])
    releases[2]()
    await vi.advanceTimersByTimeAsync(10)
    releases[3]()
    expect((await Promise.all(later)).map(status => status.item_id)).toEqual(later.map((_, id) => String(id + 2)))
    releases[0]()
    expect((await Promise.all([first, duplicate])).map(status => status.item_id)).toEqual(['1', '1'])
    expect(mocks.post.mock.calls.map(([, items]) => items.length)).toEqual([1, 50, 50, 1])
  })

  it('releases slots after a malformed batch or rejection without poisoning other batches or retries', async () => {
    mocks.post
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('failed'))
      .mockImplementation(async (_path, items) => items.map(() => ({ subscribed: false, seasons: {} })))
    const results = Promise.allSettled(Array.from({ length: 101 }, (_, id) => getMediaStatus(movie(id + 1))))
    await vi.advanceTimersByTimeAsync(30)
    expect((await results).map(item => item.status)).toEqual([...Array(100).fill('rejected'), 'fulfilled'])
    const retry = getMediaStatus(movie(1))
    await vi.advanceTimersByTimeAsync(10)
    await expect(retry).resolves.toMatchObject({ subscribed: false })
  })

  it('keeps individual deadlines when a fresh card joins a nearly expired queued batch', async () => {
    const releases: Array<() => void> = []
    mocks.post.mockImplementation(async (_path, items) => {
      await new Promise<void>(resolve => releases.push(resolve))
      return items.map(() => ({ subscribed: true, seasons: {} }))
    })
    const early = Promise.allSettled(Array.from({ length: 101 }, (_, id) => getMediaStatus(movie(id + 1))))
    await vi.advanceTimersByTimeAsync(7900)
    const fresh = getMediaStatus(movie(102))
    releases[0]()
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.post.mock.calls[2][1]).toHaveLength(2)
    expect(mocks.post.mock.calls[2][2].timeout).toBeGreaterThan(7800)
    await vi.advanceTimersByTimeAsync(100)
    expect((await early).slice(50).every(item => item.status === 'rejected')).toBe(true)
    releases[1]()
    releases[2]()
    await expect(fresh).resolves.toMatchObject({ subscribed: true })
    await vi.advanceTimersByTimeAsync(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['session', 'navigation'])('does not send stale queued reads after %s changes', async change => {
    const stale = getMediaStatus(movie(1))
    const canceled = expect(stale).rejects.toMatchObject({ code: 'ERR_CANCELED' })
    if (change === 'session') invalidateSharedData()
    else {
      setNavigatingState(true)
      setNavigatingState(false)
    }
    mocks.post.mockResolvedValue([{ subscribed: false, seasons: {} }])
    const fresh = getMediaStatus(movie(1))
    await vi.advanceTimersByTimeAsync(10)
    await canceled
    await expect(fresh).resolves.toMatchObject({ subscribed: false })
    expect(mocks.post.mock.calls[0][1]).toEqual([expect.objectContaining({ media_id: '1' })])
  })

  it('keeps valid statuses from a batch with a malformed item and retries only that item', async () => {
    mocks.post.mockResolvedValueOnce([{ subscribed: true, seasons: {} }, {}])
    const valid = getMediaStatus(movie(1))
    const invalid = expect(getMediaStatus(movie(2))).rejects.toThrow('媒体状态响应格式错误')
    await vi.advanceTimersByTimeAsync(10)
    await invalid
    await expect(valid).resolves.toMatchObject({ subscribed: true })
    mocks.post.mockResolvedValueOnce([{ subscribed: false, seasons: {} }])
    const retry = Promise.all([getMediaStatus(movie(1)), getMediaStatus(movie(2))])
    await vi.advanceTimersByTimeAsync(10)
    expect((await retry).map(status => status.subscribed)).toEqual([true, false])
    expect(mocks.post.mock.calls[1][1]).toEqual([expect.objectContaining({ media_id: '2' })])
  })

  it('bounds legacy fan-out and spends the same time budget on queued and active reads', async () => {
    mocks.post.mockRejectedValue({ response: { status: 404 } })
    const releases: Array<() => void> = []
    mocks.get.mockImplementation(async () => {
      await new Promise<void>(resolve => releases.push(resolve))
      return {}
    })
    const results = Promise.allSettled(Array.from({ length: 9 }, (_, id) => getMediaStatus(movie(id + 1))))
    await vi.advanceTimersByTimeAsync(10)
    expect(releases).toHaveLength(6)
    await vi.advanceTimersByTimeAsync(8000)
    releases.forEach(release => release())
    await vi.advanceTimersByTimeAsync(10)
    expect(mocks.get).toHaveBeenCalledTimes(6)
    expect((await results).filter(item => item.status === 'rejected').length).toBeGreaterThanOrEqual(6)
  })

  it('falls back to bounded old endpoints only when the batch endpoint is absent', async () => {
    mocks.post.mockRejectedValue({ response: { status: 404 } })
    mocks.get.mockImplementation(async path =>
      path === 'mediaserver/exists' ? { item: { id: 'old-library', server: 'Emby-客厅' } } : { id: 7 },
    )
    const pending = getMediaStatus(movie(1))
    await vi.advanceTimersByTimeAsync(10)
    await expect(pending).resolves.toEqual({
      item_id: 'old-library',
      server: 'Emby-客厅',
      subscribed: true,
      seasons: {},
      legacy: true,
    })
    expect(mocks.get).toHaveBeenCalledTimes(2)
    invalidateSharedData()
    mocks.post.mockRejectedValueOnce({ response: { status: 503 } })
    const failure = getMediaStatus(movie(2))
    const assertion = expect(failure).rejects.toMatchObject({ response: { status: 503 } })
    await vi.advanceTimersByTimeAsync(10)
    await assertion
    expect(mocks.get).toHaveBeenCalledTimes(2)
  })
})
