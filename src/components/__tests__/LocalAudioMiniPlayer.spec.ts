import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cwd } from 'node:process'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { fireEvent, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '@tests/support/render'
import LocalAudioMiniPlayer, { type MiniAudioTrack } from '@/components/LocalAudioMiniPlayer.vue'
import { LOCAL_SERVER } from '@/utils/localLibrary'

const apiMocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api', () => ({ default: apiMocks }))

const sampleQueue: MiniAudioTrack[] = [
  {
    item_id: 'track-1',
    title: '夜曲',
    artist: '周杰伦',
    album: '十一月的萧邦',
    poster: '/api/v1/mediaserver/chapter-image?server=MoviePilot+Local&itemid=track-1&index=-1',
    duration_ms: 226000,
    server: LOCAL_SERVER,
  },
  {
    item_id: 'track-2',
    title: '发如雪',
    artist: '周杰伦',
    album: '十一月的萧邦',
    duration_ms: 299000,
    server: LOCAL_SERVER,
  },
]

describe('LocalAudioMiniPlayer', () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    apiMocks.get.mockReset()
    apiMocks.post.mockReset().mockResolvedValue({ reported: true })
  })

  it('switches seamlessly across bar, compact pill, and fullscreen poster/lyrics without remounting audio', async () => {
    apiMocks.get.mockImplementation((url: string) => {
      if (url === 'mediaserver/stream-info') {
        return Promise.resolve({
          content_url: '/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=track-1',
          media_source_id: 'src-1',
          play_session_id: 'ps-1',
          file_name: '01-nocturne.flac',
          duration_ms: 226000,
          lyrics_url: '/api/v1/mediaserver/stream-lyrics?server=MoviePilot+Local&itemid=track-1',
        })
      }
      if (url.startsWith('mediaserver/stream-lyrics')) {
        return Promise.resolve({
          text: async () => '[00:02.00]一群嗜血的蚂蚁\n[00:18.50]被腐肉所吸引\n',
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    const { unmount } = await renderWithProviders(LocalAudioMiniPlayer, {
      props: {
        queue: sampleQueue,
        currentId: 'track-1',
        server: LOCAL_SERVER,
      },
    })

    await waitFor(() => expect(apiMocks.get).toHaveBeenCalledWith('mediaserver/stream-info', expect.any(Object)))
    const audioEl = document.body.querySelector('audio') as HTMLAudioElement | null
    expect(audioEl).not.toBeNull()
    expect(document.body.querySelector('[data-testid="mini-audio-bar"]')).not.toBeNull()

    // 1. 缩小为轻量悬浮胶囊，底层 <audio> 保持同一 DOM 实例不中断播放。
    await fireEvent.click(document.body.querySelector('[data-testid="mini-audio-shrink-btn"]')!)
    await waitFor(() => expect(document.body.querySelector('[data-testid="compact-audio-pill"]')).not.toBeNull())
    expect(document.body.querySelector('[data-testid="mini-audio-bar"]')).toBeNull()
    expect(document.body.querySelector('audio')).toBe(audioEl)

    // 2. 从缩小胶囊直接放大至全屏沉浸播放器，展示高清海报、格式标签与同步歌词，点击歌词跳转进度。
    await fireEvent.click(document.body.querySelector('[data-testid="compact-audio-expand-btn"]')!)
    await waitFor(() => expect(document.body.querySelector('[data-testid="fullscreen-audio-player"]')).not.toBeNull())
    expect(document.body.querySelector('audio')).toBe(audioEl)
    expect(document.body.textContent).toContain('FLAC')
    expect(document.body.textContent).toContain('被腐肉所吸引')

    const lyricLine = Array.from(document.body.querySelectorAll('.ll-fs-audio__lyric-line')).find(el =>
      el.textContent?.includes('被腐肉所吸引'),
    ) as HTMLButtonElement | undefined
    expect(lyricLine).toBeTruthy()
    await fireEvent.click(lyricLine!)
    expect(audioEl!.currentTime).toBeCloseTo(18.5, 1)

    // 3. 按 Esc 从全屏收起回底部迷你播放条。
    await fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(document.body.querySelector('[data-testid="mini-audio-bar"]')).not.toBeNull())
    expect(document.body.querySelector('[data-testid="fullscreen-audio-player"]')).toBeNull()
    expect(document.body.querySelector('audio')).toBe(audioEl)

    unmount()
  })

  it('scopes mobile overlay hiding strictly to mini audio docks instead of truncating to bare html root', () => {
    const source = readFileSync(resolve(cwd(), 'src/components/LocalAudioMiniPlayer.vue'), 'utf8')
    const { descriptor } = parse(source, { filename: 'LocalAudioMiniPlayer.vue' })
    const compiledCss = descriptor.styles
      .map(
        block =>
          compileStyle({
            source: block.content,
            filename: 'LocalAudioMiniPlayer.vue',
            id: 'data-v-mini-audio',
            scoped: Boolean(block.scoped),
          }).code,
      )
      .join('\n')

    expect(compiledCss).toContain("html[data-theme-customizer-open='true'] .ll-mini-audio-dock")
    expect(compiledCss).toContain("html[data-agent-assistant-open='true'] .ll-mini-audio-dock")
    expect(compiledCss).toContain("html[data-theme-customizer-open='true'] .ll-mini-audio-compact-dock")
    expect(compiledCss).toContain("html[data-agent-assistant-open='true'] .ll-mini-audio-compact-dock")
    expect(compiledCss).not.toMatch(/html\[data-theme-customizer-open=['"]true['"]\]\s*[,{]/u)
    expect(compiledCss).not.toMatch(/html\[data-agent-assistant-open=['"]true['"]\]\s*[,{]/u)
  })
})
