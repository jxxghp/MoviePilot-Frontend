import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  closeGlobalAudioPlayer,
  isCurrentGlobalAudioTrack,
  pauseGlobalAudioPlayer,
  playGlobalAudioTrack,
  registerGlobalAudioController,
  setGlobalAudioCurrentId,
  setGlobalAudioPlaying,
  useGlobalAudioPlayer,
} from '@/composables/useGlobalAudioPlayer'
import { LOCAL_SERVER } from '@/utils/localLibrary'

describe('useGlobalAudioPlayer', () => {
  beforeEach(() => {
    closeGlobalAudioPlayer()
  })

  it('activates queue playback, toggles same track via controller, and isolates tracks by server', () => {
    const togglePlay = vi.fn()
    const pause = vi.fn()
    const unregister = registerGlobalAudioController({ togglePlay, pause })
    const state = useGlobalAudioPlayer()

    playGlobalAudioTrack(
      { item_id: 't1', title: '第一首', poster: '/cover.jpg' },
      [
        { item_id: 't1', title: '第一首', poster: '/cover.jpg' },
        { item_id: 't2', title: '第二首' },
      ],
      { server: LOCAL_SERVER, fallbackCover: '/album.jpg' },
    )

    expect(state.isActive.value).toBe(true)
    expect(state.currentId.value).toBe('t1')
    expect(state.queue.value).toHaveLength(2)
    expect(isCurrentGlobalAudioTrack('t1', LOCAL_SERVER)).toBe(true)
    expect(isCurrentGlobalAudioTrack('t1', 'Emby 客厅')).toBe(false)

    // 重复点击同一服务器的同一曲目时应切换播放/暂停，而不是重置队列。
    playGlobalAudioTrack({ item_id: 't1', title: '第一首' }, undefined, { server: LOCAL_SERVER })
    expect(togglePlay).toHaveBeenCalledTimes(1)

    // 不同服务器的相同条目 ID 应作为新曲目替换播放，不误触发当前曲目暂停。
    playGlobalAudioTrack({ item_id: 't1', title: '远端曲目' }, undefined, { server: 'Emby 客厅' })
    expect(togglePlay).toHaveBeenCalledTimes(1)
    expect(state.server.value).toBe('Emby 客厅')
    expect(isCurrentGlobalAudioTrack('t1', 'Emby 客厅')).toBe(true)

    setGlobalAudioCurrentId('t2')
    setGlobalAudioPlaying(true)
    expect(state.currentId.value).toBe('t2')
    expect(state.playing.value).toBe(true)

    expect(state.viewMode.value).toBe('bar')
    state.shrink()
    expect(state.viewMode.value).toBe('compact')
    state.expand()
    expect(state.viewMode.value).toBe('fullscreen')
    state.restore()
    expect(state.viewMode.value).toBe('bar')

    pauseGlobalAudioPlayer()
    expect(pause).toHaveBeenCalledTimes(1)

    unregister()
    pauseGlobalAudioPlayer()
    expect(pause).toHaveBeenCalledTimes(1)

    closeGlobalAudioPlayer()
    expect(state.isActive.value).toBe(false)
    expect(state.queue.value).toEqual([])
    expect(state.playing.value).toBe(false)
    expect(state.viewMode.value).toBe('bar')
  })
})
