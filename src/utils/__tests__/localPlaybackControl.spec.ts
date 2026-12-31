import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { guardPlayback, playbackClock } from '../localPlaybackControl'

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api', () => ({ default: api }))

describe('本地媒体租约', () => {
  const lease = { state: 'ready', remaining_ms: 3000, reason: '时段已结束' } as const
  const manifest = { play_session_id: 's', playback_lease: lease }
  let el: HTMLVideoElement
  const stop = vi.fn()
  beforeEach(() => {
    vi.useFakeTimers()
    vi.resetAllMocks()
    api.get.mockReturnValue(new Promise(() => {}))
    api.post.mockResolvedValue({ state: 'playing', remaining_ms: 5000 })
    el = document.createElement('video')
    el.pause = vi.fn()
    el.play = vi.fn().mockResolvedValue(undefined)
  })
  afterEach(() => vi.useRealTimers())
  it('不受控成员不发送控制请求', () => {
    expect(guardPlayback(el, { play_session_id: 'old' }, playbackClock(), stop)).toBeUndefined()
    expect(api.get).not.toHaveBeenCalled()
    expect(api.post).not.toHaveBeenCalled()
  })
  it('断网时从请求开始计时，超时和迟到续期不能继续解码', async () => {
    const sent = playbackClock()
    await vi.advanceTimersByTimeAsync(1100)
    api.post.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(lease), 2500)))
    guardPlayback(el, manifest, sent, stop)
    el.dispatchEvent(new Event('playing'))
    await vi.advanceTimersByTimeAsync(1899)
    expect(stop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(el.pause).toHaveBeenCalledOnce()
    expect(stop).toHaveBeenCalledWith(lease.reason)
    await vi.advanceTimersByTimeAsync(3000)
    expect(stop).toHaveBeenCalledOnce()
  })
  it('长轮询收到撤销立即停止，旧会话的迟到消息不影响新媒体', async () => {
    api.get.mockResolvedValue({ state: 'stopped', remaining_ms: 0, reason: '管理员已停止' })
    const previous = guardPlayback(el, manifest, playbackClock(), stop)
    previous?.()
    guardPlayback(el, manifest, playbackClock(), stop)
    await vi.advanceTimersByTimeAsync(0)
    expect(stop).toHaveBeenCalledOnce()
    expect(stop).toHaveBeenCalledWith('管理员已停止')
  })
  it('暂停后不再续期，系统恢复须先获批', async () => {
    api.post.mockImplementation(async (_, cmd) => ({
      state: cmd.action === 'pause' ? 'paused' : 'playing',
      remaining_ms: 3000,
    }))
    const close = guardPlayback(el, manifest, playbackClock(), stop)
    el.dispatchEvent(new Event('playing'))
    el.dispatchEvent(new Event('pause'))
    await vi.advanceTimersByTimeAsync(6000)
    expect(api.post.mock.calls.map(call => call[1].action)).toEqual(['renew', 'pause'])
    el.dispatchEvent(new Event('play'))
    expect(el.play).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.post.mock.calls.at(-1)?.[1]).toMatchObject({ action: 'resume', sequence: 3 })
    expect(el.play).toHaveBeenCalledOnce()
    close?.()
  })
})
