import PluginAppPage from '@/pages/plugin/app.vue'
import { usePluginSidebarNavStore } from '@/stores/pluginSidebarNav'
import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { defineComponent, h, inject, nextTick, reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { agentHost } from '@/utils/agentHost'
import type { AgentHostEvent, MoviePilotAgentHost } from '@/types/agentHost'
import { isPluginHostSDK } from '@/sdk/plugin'

const mocks = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn() },
  loadRemoteAppPageComponent: vi.fn(),
  openSharedDialog: vi.fn(),
  nativeSubscribe: vi.fn(),
  createConfirm: vi.fn(),
  route: undefined as unknown as { params: { navKey?: string; pluginId?: string } },
  toast: { error: vi.fn(), success: vi.fn() },
}))

vi.mock('@/api', () => ({
  createPluginInstanceApi: () => mocks.api,
  default: mocks.api,
  pluginApi: mocks.api,
}))

vi.mock('@/utils/federationLoader', () => ({
  getRemoteModuleInfo: vi.fn().mockResolvedValue(null),
  loadRemoteAppPageComponent: (...args: unknown[]) => mocks.loadRemoteAppPageComponent(...args),
}))

vi.mock('@/composables/usePluginNativeSubscribe', () => ({
  usePluginNativeSubscribe: () => mocks.nativeSubscribe,
}))

vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => mocks.createConfirm,
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: mocks.openSharedDialog,
}))

vi.mock('vue-toastification', () => ({
  useToast: () => mocks.toast,
}))

vi.mock('vue-router', async importOriginal => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => mocks.route,
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
}

function remotePage(label: string) {
  return defineComponent({
    name: `${label}RemotePage`,
    props: {
      api: Object,
      nativeSubscribe: Function,
      navKey: String,
      pluginId: String,
    },
    setup: () => () => h('div', label),
  })
}

function capabilityPage() {
  return defineComponent({
    name: 'CapabilityRemotePage',
    props: {
      api: Object,
      nativeSubscribe: Function,
      hostSdk: Object,
      subscriptionManager: Function,
      navKey: String,
      pluginId: String,
    },
    emits: ['action'],
    setup(props, { emit }) {
      const sdk = inject('moviepilot:sdk')
      expect(props.hostSdk).toBe(sdk)
      if (!isPluginHostSDK(sdk)) throw new Error('联邦宿主没有提供 SDK v1')
      expect(sdk.supports('subscription.manage.edit')).toBe(true)
      expect(props.subscriptionManager).toBe(sdk.subscriptions?.manage)
      expect(sdk.context.pluginId).toBe(props.pluginId)
      const injectedToast = inject('moviepilot:toast')
      const injectedNativeSubscribe = inject('moviepilot:nativeSubscribe')
      const injectedDialog = inject('moviepilot:dialog')
      const injectedConfirm = inject('moviepilot:confirm')
      return () =>
        h(
          'button',
          { onClick: () => emit('action') },
          [
            props.pluginId,
            props.navKey,
            props.api === mocks.api,
            props.nativeSubscribe === mocks.nativeSubscribe,
            injectedToast === mocks.toast,
            injectedNativeSubscribe === mocks.nativeSubscribe,
            injectedDialog === mocks.openSharedDialog,
            injectedConfirm === mocks.createConfirm,
          ].join(':'),
        )
    },
  })
}

describe('plugin-app page', () => {
  beforeEach(() => {
    mocks.loadRemoteAppPageComponent.mockReset()
    mocks.openSharedDialog.mockReset()
    mocks.api.get.mockReset()
    mocks.api.post.mockReset()
    mocks.nativeSubscribe.mockReset()
    mocks.createConfirm.mockReset()
    mocks.route = reactive({ params: { navKey: 'main', pluginId: 'alpha' } })
    mocks.toast.error.mockReset()
    mocks.toast.success.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('shows loading, forwards host props and provides the same host capabilities', async () => {
    const pageLoad = deferred<ReturnType<typeof capabilityPage>>()
    mocks.route.params.navKey = 'settings'
    mocks.loadRemoteAppPageComponent.mockReturnValue(pageLoad.promise)

    const { container } = await renderWithProviders(PluginAppPage)
    expect(container.querySelector('.v-skeleton-loader')).toBeInTheDocument()

    pageLoad.resolve(capabilityPage())
    const remoteAction = await screen.findByRole('button', {
      name: 'alpha:settings:true:true:true:true:true:true',
    })
    await fireEvent.click(remoteAction)

    expect(remoteAction).toBeInTheDocument()
    expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledWith('alpha', 'settings')
  })

  it('lets a settings page emit live preview events that the running pet receives on the shared bus', async () => {
    const settingsPage = defineComponent({
      name: 'PetSettingsRemotePage',
      props: { pluginId: String },
      setup() {
        const agent = inject<MoviePilotAgentHost>('moviepilot:agent')
        return () => h('button', { onClick: () => agent?.emit('pet.config', { scale: 1.5 }) }, 'apply')
      },
    })
    mocks.loadRemoteAppPageComponent.mockResolvedValue(settingsPage)
    // 形象组件收到的 agent 视图与宿主注入对象来自同一核心，这里模拟另一插件实例的形象。
    const petAgent = agentHost.createScoped(() => 'OtherPetPlugin')
    const received: AgentHostEvent[] = []
    const stop = petAgent.on('pet.config', payload => received.push(payload))

    await renderWithProviders(PluginAppPage)
    await fireEvent.click(await screen.findByRole('button', { name: 'apply' }))

    expect(received).toHaveLength(1)
    expect(received[0]).toMatchObject({ name: 'pet.config', source: 'alpha', data: { scale: 1.5 } })
    stop()
    petAgent.dispose()
  })

  it('uses main when the optional nav key is absent', async () => {
    mocks.route.params.navKey = undefined
    mocks.loadRemoteAppPageComponent.mockResolvedValue(remotePage('main page'))

    await renderWithProviders(PluginAppPage)

    expect(await screen.findByText('main page')).toBeInTheDocument()
    expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledWith('alpha', 'main')
  })

  it('does not start a remote load without a plugin id', async () => {
    mocks.route.params.pluginId = undefined

    const { container } = await renderWithProviders(PluginAppPage)
    await nextTick()

    expect(mocks.loadRemoteAppPageComponent).not.toHaveBeenCalled()
    expect(container.querySelector('.v-skeleton-loader')).toBeInTheDocument()
  })

  it('clears the previous page while a new route is loading', async () => {
    const beta = deferred<ReturnType<typeof remotePage>>()
    mocks.loadRemoteAppPageComponent.mockImplementation((pluginId: string) => {
      return pluginId === 'alpha' ? Promise.resolve(remotePage('alpha page')) : beta.promise
    })

    const { container } = await renderWithProviders(PluginAppPage)
    expect(await screen.findByText('alpha page')).toBeInTheDocument()

    mocks.route.params.pluginId = 'beta'
    await waitFor(() => expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledWith('beta', 'main'))

    expect(screen.queryByText('alpha page')).not.toBeInTheDocument()
    expect(container.querySelector('.v-skeleton-loader')).toBeInTheDocument()

    beta.resolve(remotePage('beta page'))
    expect(await screen.findByText('beta page')).toBeInTheDocument()
  })

  it('keeps the latest route component when an earlier load resolves late', async () => {
    const alpha = deferred<ReturnType<typeof remotePage>>()
    const beta = deferred<ReturnType<typeof remotePage>>()
    mocks.loadRemoteAppPageComponent.mockImplementation((pluginId: string) => {
      return pluginId === 'alpha' ? alpha.promise : beta.promise
    })

    await renderWithProviders(PluginAppPage)
    await waitFor(() => expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledWith('alpha', 'main'))

    mocks.route.params.pluginId = 'beta'
    await waitFor(() => expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledWith('beta', 'main'))

    beta.resolve(remotePage('beta page'))
    expect(await screen.findByText('beta page')).toBeInTheDocument()

    alpha.resolve(remotePage('alpha page'))
    await alpha.promise
    await nextTick()

    expect(screen.queryByText('alpha page')).not.toBeInTheDocument()
    expect(screen.getByText('beta page')).toBeInTheDocument()
  })

  it('ignores an earlier route error after the latest page has loaded', async () => {
    const alpha = deferred<ReturnType<typeof remotePage>>()
    mocks.loadRemoteAppPageComponent.mockImplementation((pluginId: string) => {
      return pluginId === 'alpha' ? alpha.promise : Promise.resolve(remotePage('beta page'))
    })

    await renderWithProviders(PluginAppPage)
    await waitFor(() => expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledWith('alpha', 'main'))

    mocks.route.params.pluginId = 'beta'
    expect(await screen.findByText('beta page')).toBeInTheDocument()

    alpha.reject(new Error('alpha failed'))
    await alpha.promise.catch(() => undefined)
    await nextTick()

    expect(screen.queryByText('组件加载错误')).not.toBeInTheDocument()
    expect(screen.getByText('beta page')).toBeInTheDocument()
    expect(console.error).not.toHaveBeenCalled()
  })

  it('refreshes plugin sidebar navigation when the remote app page emits saved', async () => {
    const savedPage = defineComponent({
      name: 'SavedRemoteAppPage',
      emits: ['saved'],
      setup(_, { emit }) {
        return () => h('button', { onClick: () => emit('saved'), type: 'button' }, '完成自管保存')
      },
    })
    mocks.loadRemoteAppPageComponent.mockResolvedValue(savedPage)

    const { pinia } = await renderWithProviders(PluginAppPage)
    const sidebarStore = usePluginSidebarNavStore(pinia)
    vi.mocked(sidebarStore.ensureSidebarNav)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('sidebar unavailable'))

    const button = await screen.findByRole('button', { name: '完成自管保存' })
    await fireEvent.click(button)
    await waitFor(() => expect(sidebarStore.ensureSidebarNav).toHaveBeenCalledTimes(1))
    expect(sidebarStore.ensureSidebarNav).toHaveBeenLastCalledWith(true)

    await fireEvent.click(button)
    await waitFor(() => expect(sidebarStore.ensureSidebarNav).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(console.error).toHaveBeenCalledOnce())
    expect(screen.getByRole('button', { name: '完成自管保存' })).toBeInTheDocument()
  })

  it('shows an observable error state when the current remote load fails', async () => {
    mocks.loadRemoteAppPageComponent.mockRejectedValue(new Error('current route failed'))

    const { container } = await renderWithProviders(PluginAppPage)

    expect(await screen.findByText('组件加载错误')).toBeInTheDocument()
    expect(screen.getByText(/无法加载插件全页组件/)).toBeInTheDocument()
    expect(container.querySelector('.v-skeleton-loader')).not.toBeInTheDocument()
    expect(console.error).toHaveBeenCalledOnce()
  })
})
