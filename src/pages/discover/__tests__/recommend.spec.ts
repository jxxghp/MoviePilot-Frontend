import RecommendPage from '@/pages/discover/recommend.vue'
import type { RecommendSource } from '@/api/types'
import { DEFAULT_PERMISSIONS } from '@/utils/permission'
import { useGlobalSettingsStore } from '@/stores'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import {
  recommendApiUrls,
  recommendConfigHandler,
  recommendSourcesHandler,
  saveRecommendConfigHandler,
} from '@tests/support/msw/handlers/recommend'
import { server } from '@tests/support/msw/server'
import { mediaSourcesHandler, moduleCatalogHandler } from '@tests/support/msw/handlers/catalog'
import { http } from 'msw'
import { apiJson } from '@tests/support/msw/response'
import { defineComponent, h, nextTick, ref, type Ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  closeDialog: vi.fn(),
  openSharedDialog: vi.fn(),
  registerHeaderTab: vi.fn(),
  useDynamicButton: vi.fn(),
}))

vi.mock('@/composables/useDynamicHeaderTab', () => ({
  useDynamicHeaderTab: () => ({ registerHeaderTab: mocks.registerHeaderTab }),
}))

vi.mock('@/composables/useDynamicButton', () => ({
  useDynamicButton: (options: unknown) => mocks.useDynamicButton(options),
}))

vi.mock('@/composables/usePWA', async () => {
  const { ref } = await import('vue')
  return {
    usePWA: () => ({ appMode: ref(false) }),
  }
})

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: (...args: unknown[]) => mocks.openSharedDialog(...args),
}))

const MediaCardSlideViewStub = defineComponent({
  name: 'MediaCardSlideView',
  props: {
    apipath: { type: String, required: true },
    ready: { type: Boolean, required: true },
    title: { type: String, required: true },
  },
  template: '<section data-testid="recommend-view" :data-api-path="apipath" :data-ready="ready">{{ title }}</section>',
})

interface SharedDialogEvents {
  close: () => void
  save: (payload?: { enabled?: Record<string, boolean> }) => Promise<void>
  'update:modelValue': (value: boolean) => void
}

/** 在已初始化实例策略的宿主中验证推荐页，与主应用加载顺序一致。 */
async function renderRecommend(options: { superUser?: boolean; discovery?: boolean; music?: boolean } = {}) {
  const host = defineComponent({
    setup() {
      useGlobalSettingsStore()
      return () => h(RecommendPage)
    },
  })
  return renderWithProviders(host, {
    initialRoute: '/recommend',
    initialState: {
      globalSettings: { data: { MUSIC_ENABLE: options.music ?? true } },
      user: {
        permissions: { ...DEFAULT_PERMISSIONS, discovery: options.discovery ?? true },
        superUser: options.superUser ?? false,
      },
    },
    global: {
      stubs: {
        MediaCardSlideView: MediaCardSlideViewStub,
        VScrollToTopBtn: true,
      },
    },
  })
}

function keepAliveHarness() {
  return defineComponent({
    components: { RecommendPage },
    setup() {
      const active = ref(true)
      return { active }
    },
    template: `
      <button type="button" @click="active = false">停用推荐页</button>
      <button type="button" @click="active = true">启用推荐页</button>
      <KeepAlive><RecommendPage v-if="active" /></KeepAlive>
    `,
  })
}

async function renderKeptAliveRecommend() {
  return renderWithProviders(keepAliveHarness(), {
    initialRoute: '/recommend',
    initialState: {
      user: {
        permissions: { ...DEFAULT_PERMISSIONS, discovery: true },
        superUser: false,
      },
    },
    global: {
      stubs: {
        MediaCardSlideView: MediaCardSlideViewStub,
        VScrollToTopBtn: true,
      },
    },
  })
}

function dynamicRecommendSources(getSources: () => RecommendSource[], onRequest = vi.fn()) {
  return http.get(recommendApiUrls.sources, () => {
    onRequest()
    return apiJson(getSources())
  })
}

describe('recommend page', () => {
  beforeEach(() => {
    server.use(mediaSourcesHandler(), moduleCatalogHandler())
    mocks.openSharedDialog.mockReturnValue({
      close: mocks.closeDialog,
      id: 1,
      updateProps: vi.fn(),
    })
  })

  it('hides music tabs, built-in and plugin rails while preserving video and saved choices', async () => {
    const saved = { 流行趋势: true, 本周热门音乐: true, 插件音乐: true, 插件影视: true }
    localStorage.setItem('MP_RECOMMEND', JSON.stringify(saved))
    server.use(
      recommendSourcesHandler([
        { api_path: 'plugin/music', name: '插件音乐', type: '音乐' },
        { api_path: 'plugin/video', name: '插件影视', type: '电影' },
      ]),
    )
    await renderRecommend({ music: false })

    expect(await screen.findByText('插件影视')).toBeInTheDocument()
    expect(screen.queryByText('插件音乐')).not.toBeInTheDocument()
    expect(screen.queryByText('本周热门音乐')).not.toBeInTheDocument()
    expect(screen.queryByText('豆瓣音乐推荐')).not.toBeInTheDocument()
    const header = mocks.registerHeaderTab.mock.calls[0][0] as { items: Ref<{ title: string }[]> }
    expect(header.items.value.map(item => item.title)).not.toContain('音乐')
    expect(JSON.parse(localStorage.getItem('MP_RECOMMEND')!)).toMatchObject(saved)
  })

  it('uses local configuration and merges extra sources without duplicates', async () => {
    let remoteConfigRequests = 0
    localStorage.setItem('MP_RECOMMEND', JSON.stringify({ '流行趋势': true, '自定义来源': true }))
    server.use(
      recommendConfigHandler({}, 200, () => {
        remoteConfigRequests += 1
      }),
      recommendSourcesHandler([
        { api_path: 'recommend/tmdb_trending', name: '重复来源', type: '榜单' },
        { api_path: 'recommend/custom', name: '自定义来源', type: '扩展' },
      ]),
    )
    await renderRecommend()

    expect(await screen.findByText('自定义来源')).toBeInTheDocument()
    expect(screen.getAllByTestId('recommend-view')).toHaveLength(6)
    expect(screen.getByText('AniList 当前趋势')).toBeInTheDocument()
    expect(screen.getByText('AniList 本季热门')).toBeInTheDocument()
    expect(screen.getByText('本周热门音乐')).toBeInTheDocument()
    expect(screen.queryByText('TheAudioDB 热门专辑')).not.toBeInTheDocument()
    expect(screen.queryByText('TheAudioDB 热门单曲')).not.toBeInTheDocument()
    expect(screen.getByText('豆瓣音乐推荐')).toBeInTheDocument()
    expect(screen.queryByText('重复来源')).not.toBeInTheDocument()
    expect(remoteConfigRequests).toBe(0)
  })

  it('filters by the registered category and waits until ready before showing its empty state', async () => {
    const setTimeout = vi.spyOn(window, 'setTimeout')
    const sourcesRequested = vi.fn()
    localStorage.setItem('MP_RECOMMEND', JSON.stringify({ '流行趋势': true }))
    server.use(recommendSourcesHandler([], 200, sourcesRequested))

    await renderRecommend()
    await waitFor(() => expect(sourcesRequested).toHaveBeenCalledOnce())
    const headerTab = mocks.registerHeaderTab.mock.calls[0][0] as { modelValue: Ref<string> }
    headerTab.modelValue.value = '电视剧'
    await nextTick()

    expect(screen.queryByText('当前分类下没有可显示的内容')).not.toBeInTheDocument()
    const readyTimer = setTimeout.mock.calls.find(([, delay]) => delay === 400)?.[0]
    expect(typeof readyTimer).toBe('function')
    ;(readyTimer as () => void)()
    await nextTick()

    expect(screen.getByText('当前分类下没有可显示的内容')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '设置显示内容' })).toBeInTheDocument()
  })

  it('loads extra sources only once during the initial KeepAlive activation', async () => {
    const requested = vi.fn()
    let releaseResponse = () => {}
    const responseGate = new Promise<void>(resolve => {
      releaseResponse = resolve
    })
    localStorage.setItem('MP_RECOMMEND', JSON.stringify({ '流行趋势': true, '请求完成来源': true }))
    server.use(
      http.get(recommendApiUrls.sources, async () => {
        requested()
        await responseGate
        return apiJson([{ api_path: 'recommend/completed', name: '请求完成来源', type: '扩展' }])
      }),
    )

    await renderKeptAliveRecommend()
    await waitFor(() => expect(requested).toHaveBeenCalled())
    await new Promise(resolve => window.setTimeout(resolve, 25))

    try {
      expect(requested).toHaveBeenCalledOnce()
    } finally {
      releaseResponse()
    }
    expect(await screen.findByText('请求完成来源')).toBeInTheDocument()
  })

  it('removes an extra source withdrawn while the kept-alive page is inactive', async () => {
    let sources: RecommendSource[] = [{ api_path: 'recommend/custom', name: '已撤销来源', type: '扩展' }]
    const requested = vi.fn()
    localStorage.setItem('MP_RECOMMEND', JSON.stringify({ '流行趋势': true, '已撤销来源': true }))
    server.use(dynamicRecommendSources(() => sources, requested))

    await renderKeptAliveRecommend()
    expect(await screen.findByText('已撤销来源')).toBeInTheDocument()
    const requestsBeforeReactivation = requested.mock.calls.length
    sources = []

    await fireEvent.click(screen.getByRole('button', { name: '停用推荐页' }))
    await fireEvent.click(screen.getByRole('button', { name: '启用推荐页' }))

    await waitFor(() => expect(requested).toHaveBeenCalledTimes(requestsBeforeReactivation + 1))
    await waitFor(() => expect(screen.queryByText('已撤销来源')).not.toBeInTheDocument())
  })

  it('loads remote configuration when local configuration is absent', async () => {
    const remoteConfig = { '流行趋势': false, '正在热映': true }
    const configRequested = vi.fn()
    const sourcesRequested = vi.fn()
    server.use(
      recommendConfigHandler(remoteConfig, 200, configRequested),
      recommendSourcesHandler([], 200, sourcesRequested),
    )

    await renderRecommend()

    await waitFor(() => expect(configRequested).toHaveBeenCalledOnce())
    await waitFor(() => expect(sourcesRequested).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.queryByText('流行趋势')).not.toBeInTheDocument())
    expect(screen.getByText('正在热映')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('MP_RECOMMEND') || '{}')).toEqual(remoteConfig)
  })

  it.each([
    ['damaged JSON', '{damaged'],
    ['null', 'null'],
    ['an array', '[]'],
    ['a non-boolean field', JSON.stringify({ '流行趋势': 'enabled' })],
  ])('clears %s local configuration and falls back to the server', async (_case, storedConfig) => {
    const configRequested = vi.fn()
    const sourcesRequested = vi.fn()
    localStorage.setItem('MP_RECOMMEND', storedConfig)
    server.use(
      recommendConfigHandler({ '流行趋势': true }, 200, configRequested),
      recommendSourcesHandler([], 200, sourcesRequested),
    )

    await renderRecommend()

    await waitFor(() => expect(configRequested).toHaveBeenCalledOnce())
    await waitFor(() => expect(sourcesRequested).toHaveBeenCalledOnce())
    await waitFor(() => expect(localStorage.getItem('MP_RECOMMEND')).toBe(JSON.stringify({ '流行趋势': true })))
    expect(screen.getByText('流行趋势')).toBeInTheDocument()
  })

  it('keeps defaults and does not persist an invalid remote configuration', async () => {
    const configRequested = vi.fn()
    const sourcesRequested = vi.fn()
    server.use(
      recommendConfigHandler({ '流行趋势': 'enabled' }, 200, configRequested),
      recommendSourcesHandler([], 200, sourcesRequested),
    )

    await renderRecommend()

    await waitFor(() => expect(configRequested).toHaveBeenCalledOnce())
    await waitFor(() => expect(sourcesRequested).toHaveBeenCalledOnce())
    expect(screen.getByText('流行趋势')).toBeInTheDocument()
    expect(localStorage.getItem('MP_RECOMMEND')).toBeNull()
  })

  it('saves settings through the shared dialog boundary', async () => {
    const savedConfig = vi.fn()
    const sourcesRequested = vi.fn()
    const user = userEvent.setup()
    localStorage.setItem('MP_RECOMMEND', JSON.stringify({ '流行趋势': true }))
    server.use(recommendSourcesHandler([], 200, sourcesRequested), saveRecommendConfigHandler(savedConfig))
    await renderRecommend()
    await waitFor(() => expect(sourcesRequested).toHaveBeenCalledOnce())
    await waitFor(() => expect(document.querySelector('.compact-fab')).not.toBeNull())
    const settingsButton = document.querySelector<HTMLButtonElement>('.compact-fab')

    expect(settingsButton).not.toBeNull()
    await user.click(settingsButton as HTMLButtonElement)
    expect(mocks.openSharedDialog).toHaveBeenCalledOnce()
    const dialogEvents = mocks.openSharedDialog.mock.calls[0][2] as SharedDialogEvents
    const nextConfig = { '流行趋势': false, '正在热映': true }

    await dialogEvents.save({ enabled: nextConfig })

    expect(savedConfig).toHaveBeenCalledWith(nextConfig)
    expect(localStorage.getItem('MP_RECOMMEND')).toBe(JSON.stringify(nextConfig))
    expect(mocks.closeDialog).toHaveBeenCalledOnce()
  })

  it('releases the shared settings controller through both close contracts', async () => {
    const sourcesRequested = vi.fn()
    const user = userEvent.setup()
    localStorage.setItem('MP_RECOMMEND', JSON.stringify({ '流行趋势': true }))
    server.use(recommendSourcesHandler([], 200, sourcesRequested))
    await renderRecommend()
    await waitFor(() => expect(sourcesRequested).toHaveBeenCalledOnce())
    await waitFor(() => expect(document.querySelector('.compact-fab')).not.toBeNull())
    const settingsButton = document.querySelector<HTMLButtonElement>('.compact-fab') as HTMLButtonElement

    await user.click(settingsButton)
    const dialogProps = mocks.openSharedDialog.mock.calls[0][1] as {
      valueGetter: (item: { title: string }) => string
    }
    const firstDialogEvents = mocks.openSharedDialog.mock.calls[0][2] as SharedDialogEvents
    expect(dialogProps.valueGetter({ title: '流行趋势' })).toBe('流行趋势')

    firstDialogEvents.close()
    await user.click(settingsButton)
    expect(mocks.closeDialog).not.toHaveBeenCalled()

    const secondDialogEvents = mocks.openSharedDialog.mock.calls[1][2] as SharedDialogEvents
    secondDialogEvents['update:modelValue'](true)
    await user.click(settingsButton)
    expect(mocks.closeDialog).toHaveBeenCalledOnce()

    const thirdDialogEvents = mocks.openSharedDialog.mock.calls[2][2] as SharedDialogEvents
    thirdDialogEvents['update:modelValue'](false)
    await user.click(settingsButton)
    expect(mocks.closeDialog).toHaveBeenCalledOnce()
  })

  it.each([
    { discovery: false, superUser: false, visible: false },
    { discovery: false, superUser: true, visible: true },
  ])('applies discovery permission to the desktop settings entry', async ({ discovery, superUser, visible }) => {
    const sourcesRequested = vi.fn()
    localStorage.setItem('MP_RECOMMEND', JSON.stringify({ '流行趋势': true }))
    server.use(recommendSourcesHandler([], 200, sourcesRequested))

    await renderRecommend({ discovery, superUser })
    await waitFor(() => expect(sourcesRequested).toHaveBeenCalledOnce())

    expect(Boolean(document.querySelector('.compact-fab'))).toBe(visible)
  })

  it('keeps built-in content when remote requests fail', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
    server.use(recommendConfigHandler({}, 500), recommendSourcesHandler([], 500))

    await renderRecommend()

    await waitFor(() => expect(consoleError).toHaveBeenCalled())
    await waitFor(() => expect(consoleLog).toHaveBeenCalled())
    expect(screen.getByText('流行趋势')).toBeInTheDocument()
  })

  it('clears its delayed-render timer when unmounted', async () => {
    const setTimeout = vi.spyOn(window, 'setTimeout')
    const clearTimeout = vi.spyOn(window, 'clearTimeout')
    const sourcesRequested = vi.fn()
    localStorage.setItem('MP_RECOMMEND', JSON.stringify({ '流行趋势': true }))
    server.use(recommendSourcesHandler([], 200, sourcesRequested))
    const { unmount } = await renderRecommend()

    await waitFor(() => expect(sourcesRequested).toHaveBeenCalledOnce())
    await fireEvent.click(screen.getByText('流行趋势'))
    const componentTimerIndexes = setTimeout.mock.calls
      .map(([, delay], index) => ({ delay, index }))
      .filter(({ delay }) => delay === 400)
    expect(componentTimerIndexes).toHaveLength(1)
    const componentTimer = setTimeout.mock.results[componentTimerIndexes[0].index].value
    unmount()

    expect(clearTimeout).toHaveBeenCalledWith(componentTimer)
  })
})
