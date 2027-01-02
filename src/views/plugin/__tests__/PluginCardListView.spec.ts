import type { Plugin, PluginRating, PluginRuntimeSummary, PluginSourceOptions } from '@/api/types'
import type { DynamicButtonMenuItem } from '@/composables/useDynamicButton'
import PluginCardListView from '@/views/plugin/PluginCardListView.vue'
import { usePluginSidebarNavStore } from '@/stores/pluginSidebarNav'
import { usePluginRuntimeStore } from '@/stores/pluginRuntime'
import { DEFAULT_PERMISSIONS } from '@/utils/permission'
import { getActiveRequestsCount, setNavigatingState } from '@/utils/requestOptimizer'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { server } from '@tests/support/msw/server'
import { renderWithProviders } from '@tests/support/render'
import { compileSfcStyleSelectors } from '@tests/support/sfcStyles'
import { HttpResponse, http, type JsonBodyType } from 'msw'
import { apiFailureJson, apiJson } from '@tests/support/msw/response'
import { computed, defineComponent, h, nextTick, unref, type ComputedRef, type PropType, type Ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const API_BASE_URL = 'http://localhost/api/v1/'
const apiUrls = {
  assignFolderPlugin: (folderName: string, pluginId: string) =>
    new URL(`plugin/folders/${folderName}/plugins/${pluginId}`, API_BASE_URL).href,
  createFolder: (folderName: string) => new URL(`plugin/folders/${folderName}`, API_BASE_URL).href,
  deleteFolder: (folderName: string) => new URL(`plugin/folders/${folderName}`, API_BASE_URL).href,
  folders: new URL('plugin/folders', API_BASE_URL).href,
  folderPlugins: (folderName: string) => new URL(`plugin/folders/${folderName}/plugins`, API_BASE_URL).href,
  install: (pluginId: string) => new URL(`plugin/install/${pluginId}`, API_BASE_URL).href,
  list: new URL('plugin/', API_BASE_URL).href,
  market: new URL('plugin/market/page', API_BASE_URL).href,
  order: new URL('user/config/PluginOrder', API_BASE_URL).href,
  rating: new URL('plugin/rating', API_BASE_URL).href,
  runtime: new URL('plugin/runtime', API_BASE_URL).href,
  sidebar: new URL('plugin/sidebar_nav', API_BASE_URL).href,
  sourceOptions: new URL('plugin/source/:pluginId/options', API_BASE_URL).href,
  sourceBind: (pluginId: string) => new URL(`plugin/source/${pluginId}/install`, API_BASE_URL).href,
  sourceChange: (pluginId: string) => new URL(`plugin/source/${pluginId}`, API_BASE_URL).href,
  statistic: new URL('plugin/statistic', API_BASE_URL).href,
  updateFolder: (folderName: string) => new URL(`plugin/folders/${folderName}`, API_BASE_URL).href,
}

const mocks = vi.hoisted(() => ({
  appMode: false,
  keepAliveHandler: undefined as undefined | ((context?: Record<string, unknown>) => Promise<void>),
  infiniteDone: vi.fn(),
  openSharedDialog: vi.fn(),
  registerHeaderTab: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  useDynamicButton: vi.fn(),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, success: mocks.toastSuccess, warning: mocks.toastWarning }),
}))

vi.mock('@/composables/useDynamicButton', () => ({
  useDynamicButton: (options: unknown) => mocks.useDynamicButton(options),
}))

vi.mock('@/composables/useDynamicHeaderTab', () => ({
  useDynamicHeaderTab: () => ({ registerHeaderTab: mocks.registerHeaderTab }),
}))

vi.mock('@/composables/useKeepAliveRefresh', () => ({
  useKeepAliveRefresh: (handler: (context?: Record<string, unknown>) => Promise<void>) => {
    mocks.keepAliveHandler = handler
    return { refresh: handler }
  },
}))

vi.mock('@/@core/utils/image', () => ({
  extractDominantColor: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/composables/usePWA', () => ({
  usePWA: () => ({ appMode: computed(() => mocks.appMode) }),
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: (...args: unknown[]) => mocks.openSharedDialog(...args),
}))

type MaybeRef<T> = T | Ref<T> | ComputedRef<T>

/** 页头操作按钮在测试中使用的最小契约。 */
interface HeaderButton {
  action?: () => void | Promise<void>
  dataAttr?: string
  icon: string
}

/** 页头标签和按钮的注册快照。 */
interface HeaderConfig {
  appendButtons: HeaderButton[]
  modelValue: Ref<string>
}

/** 页面动态操作菜单的测试契约。 */
interface DynamicButtonConfig {
  menuItems?: MaybeRef<DynamicButtonMenuItem[] | undefined>
  onClick: () => void
}

/** 由用例控制响应完成时机的异步结果。 */
interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

/** 创建可手动完成的异步结果，用于验证并发请求的写入顺序。 */
function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(nextResolve => {
    resolve = nextResolve
  })
  return { promise, resolve }
}

/** 创建带最小市场元数据的插件，并允许用例覆盖业务字段。 */
function createPlugin(overrides: Partial<Plugin> = {}): Plugin {
  return {
    id: 'DemoPlugin',
    plugin_name: '演示插件',
    plugin_author: 'MoviePilot',
    plugin_desc: '插件市场测试数据',
    plugin_label: '工具,整理',
    plugin_version: '1.0.0',
    repo_url: 'https://github.com/example/plugins',
    ...overrides,
  }
}

const PassthroughStub = defineComponent({
  name: 'PassthroughStub',
  /** 保留默认插槽内容，省略与业务断言无关的布局。 */
  setup(_props, { slots }) {
    return () => h('div', slots.default?.())
  },
})

const ProgressiveCardGridStub = defineComponent({
  name: 'ProgressiveCardGrid',
  props: {
    getItemKey: { type: Function as PropType<(item: unknown) => string>, default: undefined },
    items: { type: Array as PropType<unknown[]>, required: true },
    scrollToIndex: { type: Number, default: undefined },
  },
  /** 渲染渐进列表条目并保留键和定位属性。 */
  setup(props, { slots }) {
    return () =>
      h(
        'section',
        { 'data-scroll-to-index': props.scrollToIndex ?? '' },
        props.items.flatMap(item => {
          props.getItemKey?.(item)
          return slots.default?.({ item }) ?? []
        }),
      )
  },
})

/**
 * 模拟真实子组件按插件 ID 大小写不敏感读取安装统计的行为。
 *
 * 父组件传入的 pluginStatistics 保留中心端原始键名，子组件负责匹配。
 */
function resolveStatistic(statistics: Record<string, number>, pluginId: string): number | undefined {
  const target = pluginId.toLowerCase()
  const key = Object.keys(statistics).find(candidate => candidate.toLowerCase() === target)
  return key ? statistics[key] : undefined
}

const PluginMixedSortCardStub = defineComponent({
  name: 'PluginMixedSortCard',
  props: {
    item: { type: Object as PropType<Record<string, unknown>>, required: true },
    pluginStatistics: { type: Object as PropType<Record<string, number>>, default: () => ({}) },
    runtimeSettling: Boolean,
    installing: Boolean,
    updating: Boolean,
    sortable: Boolean,
  },
  emits: [
    'delete-folder',
    'drop-to-folder',
    'open-folder',
    'rating',
    'refresh-data',
    'rename-folder',
    'remove-from-folder',
    'source-transition',
    'update',
    'update-folder-config',
  ],
  /** 暴露安装卡片状态及用户操作，供父组件交互测试使用。 */
  setup(props, { emit }) {
    return () => {
      const item = props.item
      const type = String(item.type)
      const id = String(item.id)
      const data = item.data as
        | {
            average_rating?: number
            config?: { color?: string }
            has_update?: boolean
            plugin_name?: string
            page_open?: boolean
            repo_url?: string
            runtime_status?: Plugin['runtime_status']
            update_candidate?: Plugin['update_candidate']
          }
        | undefined
      const name = type === 'folder' ? id : data?.plugin_name || id
      const dropTarget = document.createElement('div')
      dropTarget.classList.add('drag-over')

      return h('article', { 'data-testid': `${type}-${id}` }, [
        h('span', `${type}:${name}`),
        h('output', { 'aria-label': `sortable-${id}` }, String(props.sortable)),
        type === 'plugin'
          ? h('output', { 'aria-label': `update-${id}` }, String(data?.has_update ?? false))
          : h('output', { 'aria-label': `folder-color-${id}` }, data?.config?.color || ''),
        type === 'plugin' ? h('output', { 'aria-label': `repo-${id}` }, data?.repo_url || '') : null,
        type === 'plugin'
          ? h('output', { 'aria-label': `update-source-${id}` }, data?.update_candidate?.source_key || '')
          : null,
        type === 'plugin' ? h('output', { 'aria-label': `runtime-${id}` }, data?.runtime_status || '') : null,
        type === 'plugin' ? h('output', { 'aria-label': `page-open-${id}` }, String(data?.page_open ?? false)) : null,
        type === 'plugin' ? h('output', { 'aria-label': `settling-${id}` }, String(props.runtimeSettling)) : null,
        type === 'plugin' ? h('output', { 'aria-label': `installing-${id}` }, String(props.installing)) : null,
        type === 'plugin' ? h('output', { 'aria-label': `updating-${id}` }, String(props.updating)) : null,
        type === 'plugin'
          ? h('output', { 'aria-label': `statistic-${id}` }, String(resolveStatistic(props.pluginStatistics, id) ?? ''))
          : null,
        type === 'plugin'
          ? h('output', { 'aria-label': `installed-rating-${id}` }, String(data?.average_rating ?? ''))
          : null,
        type === 'folder'
          ? h('button', { onClick: () => emit('open-folder', id), type: 'button' }, `open-folder-${id}`)
          : h('button', { onClick: () => emit('refresh-data'), type: 'button' }, `refresh-plugin-${id}`),
        type === 'plugin'
          ? h('button', { onClick: () => emit('update', data), type: 'button' }, `update-plugin-${id}`)
          : null,
        type === 'folder'
          ? h(
              'button',
              { onClick: () => emit('update-folder-config', id, { color: '#ff0000' }), type: 'button' },
              `configure-folder-${id}`,
            )
          : null,
        type === 'folder'
          ? h(
              'button',
              { onClick: () => emit('rename-folder', id, `${id}-renamed`), type: 'button' },
              `rename-folder-${id}`,
            )
          : null,
        type === 'folder'
          ? h('button', { onClick: () => emit('delete-folder', id), type: 'button' }, `delete-folder-${id}`)
          : null,
        type === 'folder'
          ? h(
              'button',
              {
                onClick: () =>
                  emit(
                    'drop-to-folder',
                    { currentTarget: dropTarget, preventDefault: vi.fn(), stopPropagation: vi.fn() },
                    id,
                  ),
                type: 'button',
              },
              `drop-to-folder-${id}`,
            )
          : null,
        type === 'plugin'
          ? h('button', { onClick: () => emit('remove-from-folder', id), type: 'button' }, `remove-plugin-${id}`)
          : null,
        type === 'plugin'
          ? h(
              'button',
              {
                onClick: () =>
                  emit('source-transition', data, {
                    action: 'change',
                    expected_revision: 7,
                    repo_url: 'https://github.com/example/target',
                  }),
                type: 'button',
              },
              `change-source-${id}`,
            )
          : null,
        type === 'plugin'
          ? h(
              'button',
              {
                onClick: () =>
                  emit('source-transition', data, {
                    action: 'bind',
                    repo_url: 'https://github.com/example/target',
                  }),
                type: 'button',
              },
              `bind-source-${id}`,
            )
          : null,
        type === 'plugin'
          ? h(
              'button',
              {
                onClick: () =>
                  emit('rating', {
                    average_rating: 4.7,
                    plugin_id: id,
                    rating_count: 10,
                    user_rating: 5,
                  } satisfies PluginRating),
                type: 'button',
              },
              `rate-plugin-${id}`,
            )
          : null,
      ])
    }
  },
})

const PluginAppCardStub = defineComponent({
  name: 'PluginAppCard',
  props: {
    plugin: { type: Object as PropType<Plugin>, required: true },
    count: { type: Number, default: undefined },
    installHandler: Function as PropType<() => unknown>,
  },
  emits: ['install'],
  /** 渲染市场卡片指标并转发安装操作。 */
  setup(props, { emit }) {
    return () =>
      h('article', { 'data-testid': `market-${props.plugin.id}` }, [
        h('span', `market:${props.plugin.plugin_name}`),
        h('output', { 'aria-label': `market-count-${props.plugin.id}` }, String(props.count ?? '')),
        h('output', { 'aria-label': `rating-${props.plugin.id}` }, String(props.plugin.average_rating ?? '')),
        h(
          'button',
          {
            onClick: () => (props.installHandler ? props.installHandler() : emit('install')),
            type: 'button',
          },
          `installed-${props.plugin.id}`,
        ),
      ])
  },
})

const DraggableStub = defineComponent({
  name: 'Draggable',
  props: { modelValue: { type: Array as PropType<unknown[]>, required: true } },
  emits: ['end', 'start', 'update:modelValue'],
  /** 保留拖拽排序的值更新、开始和结束事件。 */
  setup(props, { emit, slots }) {
    /** 模拟用户完成一次反向排序。 */
    async function reverse() {
      emit('update:modelValue', [...props.modelValue].reverse())
      await nextTick()
      emit('end')
    }

    return () =>
      h('section', [
        ...props.modelValue.flatMap(element => slots.item?.({ element }) ?? []),
        h('button', { onClick: reverse, type: 'button' }, 'reverse-plugin-order'),
        ...props.modelValue.map((_item, index) =>
          h(
            'button',
            { onClick: () => emit('start', { oldIndex: index }), type: 'button' },
            `start-plugin-drag-${index}`,
          ),
        ),
        h('button', { onClick: () => emit('end'), type: 'button' }, 'finish-plugin-drag'),
      ])
  },
})

const LoadingBannerStub = defineComponent({
  name: 'LoadingBanner',
  template: '<div role="status">正在加载插件</div>',
})

const NoDataFoundStub = defineComponent({
  name: 'NoDataFound',
  props: { errorDescription: String, errorTitle: String },
  template: '<section aria-label="插件空态">{{ errorTitle }} {{ errorDescription }}<slot name="button" /></section>',
})

const InfiniteScrollStub = defineComponent({
  name: 'VInfiniteScroll',
  emits: ['load'],
  /** 复刻 VInfiniteScroll 在 done('empty') 后锁定结束状态、需重挂才恢复加载的契约。 */
  setup(_props, { emit, slots }) {
    let status: 'ok' | 'empty' | 'loading' | 'error' = 'ok'
    const done = (nextStatus: 'ok' | 'empty' | 'loading' | 'error') => {
      status = nextStatus
      mocks.infiniteDone(nextStatus)
    }

    return () =>
      h('section', [
        slots.default?.(),
        h(
          'button',
          {
            onClick: () => {
              if (status === 'empty' || status === 'loading') return
              emit('load', { done })
            },
            type: 'button',
          },
          'load-more-market',
        ),
      ])
  },
})

const FieldStub = defineComponent({
  name: 'FieldStub',
  inheritAttrs: false,
  props: {
    label: String,
    modelValue: [String, Number, Array],
    placeholder: String,
    items: { type: Array, default: () => [] },
  },
  emits: ['keyup', 'update:modelValue'],
  /** 单值用原生输入框保留过滤字段的双向绑定和键盘事件；多值用按钮保留筛选项的添加移除。 */
  setup(props, { emit }) {
    return () => {
      if (Array.isArray(props.modelValue)) {
        return h('fieldset', { 'aria-label': props.label }, [
          ...(props.items as string[]).map(item =>
            h(
              'button',
              {
                onClick: () =>
                  emit(
                    'update:modelValue',
                    (props.modelValue as string[]).includes(item)
                      ? (props.modelValue as string[]).filter(value => value !== item)
                      : [...(props.modelValue as string[]), item],
                  ),
                type: 'button',
              },
              item,
            ),
          ),
        ])
      }
      return h('input', {
        'aria-label': props.label || props.placeholder,
        value: props.modelValue,
        onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value),
        onKeyup: (event: KeyboardEvent) => emit('keyup', event),
      })
    }
  },
})

const SelectStub = defineComponent({
  name: 'VSelect',
  props: {
    items: { type: Array as PropType<string[]>, default: () => [] },
    label: String,
    modelValue: { type: Array as PropType<string[]>, default: () => [] },
  },
  emits: ['update:modelValue'],
  /** 用按钮保留多选筛选项的添加和移除行为。 */
  setup(props, { emit }) {
    return () =>
      h('fieldset', { 'aria-label': props.label }, [
        ...props.items.map(item =>
          h(
            'button',
            {
              onClick: () =>
                emit(
                  'update:modelValue',
                  props.modelValue.includes(item)
                    ? props.modelValue.filter(value => value !== item)
                    : [...props.modelValue, item],
                ),
              type: 'button',
            },
            item,
          ),
        ),
      ])
  },
})

/** 每个用例按需覆盖的插件页面 HTTP 响应。 */
interface ListResponses {
  folders?: () => JsonBodyType | Promise<JsonBodyType>
  installed?: () => Plugin[] | Promise<Plugin[]>
  installedStatus?: number
  market?: () => Plugin[] | Promise<Plugin[]>
  marketStatus?: number
  marketQuery?: (params: URLSearchParams) => void
  marketOrder?: Partial<Record<string, string[]>>
  order?: unknown[]
  rating?: (request: Request) => Record<string, PluginRating> | Promise<Record<string, PluginRating>>
  runtime?: () => PluginRuntimeSummary | Promise<PluginRuntimeSummary>
  sourceOptions?: (pluginId: string) => PluginSourceOptions | Promise<PluginSourceOptions>
  statistic?: () => Record<string, number> | Promise<Record<string, number>>
}

/** 在真实 API 客户端的 HTTP 边界注册页面所需的隔离响应。 */
function registerListHandlers(responses: ListResponses = {}) {
  server.use(
    http.get(apiUrls.order, () => apiJson({ value: responses.order ?? [] })),
    http.get(apiUrls.folders, async () => apiJson((await responses.folders?.()) ?? {})),
    http.post(new URL('plugin/folders/:folderName', API_BASE_URL).href, () => apiJson(null)),
    http.patch(new URL('plugin/folders/:folderName', API_BASE_URL).href, () => apiJson(null)),
    http.delete(new URL('plugin/folders/:folderName', API_BASE_URL).href, () => apiJson(null)),
    http.put(new URL('plugin/folders/:folderName/plugins', API_BASE_URL).href, () => apiJson(null)),
    http.put(new URL('plugin/folders/:folderName/plugins/:pluginId', API_BASE_URL).href, () => apiJson(null)),
    http.delete(new URL('plugin/folders/:folderName/plugins/:pluginId', API_BASE_URL).href, () => apiJson(null)),
    http.get(apiUrls.list, async ({ request }) => {
      if (new URL(request.url).searchParams.get('state') !== 'installed') return HttpResponse.error()
      return apiJson(((await responses.installed?.()) ?? []) as unknown as JsonBodyType, {
        status: responses.installedStatus ?? 200,
      })
    }),
    http.get(apiUrls.market, async ({ request }) => {
      const params = new URL(request.url).searchParams
      responses.marketQuery?.(params)
      const page = Number(params.get('page'))
      const count = Number(params.get('count'))
      const all = (await responses.market?.()) ?? []
      const updates = all.filter(item => item.installed && item.has_update)
      const available = all.filter(item => !updates.includes(item))
      const repo = (item: Plugin) => (item.repo_url?.startsWith('local://') ? 'local://' : (item.repo_url ?? ''))
      const labels = (item: Plugin) => item.plugin_label?.split(',') ?? []
      const options = {
        authors: [...new Set(available.map(item => item.plugin_author).filter(Boolean))],
        labels: [...new Set(available.flatMap(labels))],
        repos: [...new Set(available.map(repo).filter(Boolean))],
        updates,
      }
      const keyword = (params.get('keyword') ?? '').toLowerCase()
      const items = available.filter(
        item =>
          (!keyword || [item.plugin_name, item.plugin_desc].some(value => value?.toLowerCase().includes(keyword))) &&
          (!params.has('author') || params.getAll('author').includes(item.plugin_author ?? '')) &&
          (!params.has('label') || params.getAll('label').some(label => labels(item).includes(label))) &&
          (!params.has('repo') || params.getAll('repo').includes(repo(item))),
      )
      if (params.get('sort_by') === 'plugin_name') items.sort((a, b) => (a.plugin_name! < b.plugin_name! ? -1 : 1))
      const order = responses.marketOrder?.[params.get('sort_by') ?? '']
      if (order) items.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
      return apiJson(
        {
          items: items.slice((page - 1) * count, page * count),
          total: items.length,
          revision: 'v1',
          options: page === 1 ? options : null,
        } as unknown as JsonBodyType,
        { status: responses.marketStatus ?? 200 },
      )
    }),
    http.get(apiUrls.statistic, async () => apiJson((await responses.statistic?.()) ?? {})),
    http.get(apiUrls.runtime, async () =>
      apiJson(
        (await responses.runtime?.()) ?? {
          failed_count: 0,
          generation: 0,
          pending_count: 0,
          ready: true,
          restart_required_plugin_ids: [],
        },
      ),
    ),
    http.get(apiUrls.sidebar, () => apiJson([])),
    http.get(apiUrls.sourceOptions, async ({ params }) => {
      const pluginId = String(params.pluginId)
      return apiJson(
        ((await responses.sourceOptions?.(pluginId)) ?? {
          plugin_id: pluginId,
          inventory_complete: true,
          selection_status: 'selected',
          selection_reason: '唯一在线来源',
          identity: null,
          candidates: [
            {
              source_type: 'third_party',
              source_key: 'github:example/plugins',
              repo_url: 'https://github.com/example/plugins',
              package_generation: 'v3',
              plugin_version: '1.0.0',
            },
          ],
        }) as unknown as JsonBodyType,
      )
    }),
    http.get(apiUrls.rating, async ({ request }) => {
      return apiJson(((await responses.rating?.(request)) ?? {}) as unknown as JsonBodyType)
    }),
  )
}

/** 挂载插件页面，注入权限和轻量 UI 替身。 */
async function renderList(responses: ListResponses = {}, options: { superUser?: boolean; initialRoute?: string } = {}) {
  registerListHandlers(responses)
  return renderWithProviders(PluginCardListView, {
    initialRoute: options.initialRoute ?? '/plugins',
    initialState: {
      user: {
        permissions: DEFAULT_PERMISSIONS,
        superUser: options.superUser ?? true,
      },
    },
    global: {
      stubs: {
        LoadingBanner: LoadingBannerStub,
        NoDataFound: NoDataFoundStub,
        PluginAppCard: PluginAppCardStub,
        PluginMixedSortCard: PluginMixedSortCardStub,
        ProgressiveCardGrid: ProgressiveCardGridStub,
        VCombobox: FieldStub,
        VInfiniteScroll: InfiniteScrollStub,
        VMenu: PassthroughStub,
        VSelect: SelectStub,
        VTextField: FieldStub,
        VPageContentTitle: true,
        VWindow: PassthroughStub,
        VWindowItem: PassthroughStub,
        draggable: DraggableStub,
      },
    },
  })
}

/** 读取页面最近一次注册的页头契约。 */
function getHeaderConfig() {
  return mocks.registerHeaderTab.mock.calls.at(-1)?.[0] as HeaderConfig
}

/** 读取页面最近一次注册的动态操作菜单。 */
function getDynamicButtonConfig() {
  return mocks.useDynamicButton.mock.calls.at(-1)?.[0] as DynamicButtonConfig
}

/** 按标题键定位用户可执行的动态菜单项。 */
function getDynamicMenuItem(titleKey: string) {
  const item = unref(getDynamicButtonConfig().menuItems)?.find(candidate => candidate.titleKey === titleKey)
  if (!item) throw new Error(`未注册动态操作 ${titleKey}`)
  return item
}

/** 按图标定位带操作回调的页头按钮。 */
function getHeaderButton(icon: string) {
  const button = getHeaderConfig().appendButtons.find(candidate => candidate.icon === icon)
  if (!button?.action) throw new Error(`未注册 header 操作 ${icon}`)
  return button
}

/** 按当前 DOM 顺序读取插件和文件夹标签。 */
function getInstalledLabels() {
  return [...document.querySelectorAll('[data-testid^="folder-"], [data-testid^="plugin-"]')].map(
    node => node.querySelector('span')?.textContent,
  )
}

/** 读取指定共享弹窗向页面暴露的事件回调。 */
function getDialogEvents(index = -1) {
  const call = mocks.openSharedDialog.mock.calls.at(index)
  if (!call) throw new Error('未打开共享弹窗')
  return call[2] as Record<string, (...args: unknown[]) => unknown>
}

/** 读取指定共享弹窗接收的插件和安装参数。 */
function getDialogProps(index = -1) {
  const call = mocks.openSharedDialog.mock.calls.at(index)
  if (!call) throw new Error('未打开共享弹窗')
  return call[1] as { plugin?: Plugin; installHandler?: (...args: unknown[]) => unknown }
}

/** 等待请求及其 Vue 提交完成，防止用例结束时仍有在途写入。 */
async function waitForRequestsToFinish() {
  await new Promise(resolve => setTimeout(resolve, 0))
  await waitFor(() => expect(getActiveRequestsCount()).toBe(0))
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(getActiveRequestsCount()).toBe(0)
}

describe('PluginCardListView loading and request ownership', () => {
  beforeEach(() => {
    mocks.appMode = false
    mocks.keepAliveHandler = undefined
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('keeps the newest forced market response when the older ordinary request finishes last', async () => {
    const older = createDeferred<Plugin[]>()
    const newer = createDeferred<Plugin[]>()
    let marketRequest = 0
    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })],
      market: () => (marketRequest++ === 0 ? older.promise : newer.promise),
    })

    await waitFor(() => expect(marketRequest).toBe(1))
    await getHeaderConfig()
      .appendButtons.find(button => button.icon === 'mdi-refresh')
      ?.action?.()
    await waitFor(() => expect(marketRequest).toBe(2))

    newer.resolve([createPlugin({ id: 'Newest', plugin_name: '最新市场插件' })])
    expect(await screen.findByText('market:最新市场插件')).toBeInTheDocument()

    older.resolve([createPlugin({ id: 'Stale', plugin_name: '过期市场插件' })])
    await waitForRequestsToFinish()
    expect(screen.queryByText('market:过期市场插件')).not.toBeInTheDocument()
    expect(screen.getByText('market:最新市场插件')).toBeInTheDocument()
  })

  it('keeps the newest installed response when an older refresh finishes last', async () => {
    const older = createDeferred<Plugin[]>()
    const newer = createDeferred<Plugin[]>()
    let installedRequest = 0
    await renderList({
      installed: () => (installedRequest++ === 0 ? older.promise : newer.promise),
    })

    await waitFor(() => expect(installedRequest).toBe(1))
    if (!mocks.keepAliveHandler) throw new Error('未注册 keep-alive 刷新回调')
    const newestRefresh = mocks.keepAliveHandler({ source: 'resume' })
    await waitFor(() => expect(installedRequest).toBe(2))

    newer.resolve([createPlugin({ id: 'NewestInstalled', installed: true, plugin_name: '最新已安装快照' })])
    expect(await screen.findByText('plugin:最新已安装快照')).toBeInTheDocument()
    await newestRefresh

    older.resolve([createPlugin({ id: 'StaleInstalled', installed: true, plugin_name: '过期已安装快照' })])
    await waitForRequestsToFinish()
    expect(screen.queryByText('plugin:过期已安装快照')).not.toBeInTheDocument()
    expect(screen.getByText('plugin:最新已安装快照')).toBeInTheDocument()
  })

  it('keeps rating and statistic results from the newest refresh generation', async () => {
    const olderRatings = createDeferred<Record<string, PluginRating>>()
    const newerRatings = createDeferred<Record<string, PluginRating>>()
    const olderStatistics = createDeferred<Record<string, number>>()
    const newerStatistics = createDeferred<Record<string, number>>()
    let ratingRequest = 0
    let statisticRequest = 0
    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })],
      rating: () => {
        ratingRequest += 1
        if (ratingRequest === 1) {
          return { Installed: { average_rating: 3, plugin_id: 'Installed', rating_count: 1 } }
        }
        return ratingRequest === 2 ? olderRatings.promise : newerRatings.promise
      },
      statistic: () => {
        statisticRequest += 1
        if (statisticRequest === 1) return { Installed: 1 }
        return statisticRequest === 2 ? olderStatistics.promise : newerStatistics.promise
      },
    })
    await waitForRequestsToFinish()

    if (!mocks.keepAliveHandler) throw new Error('未注册 keep-alive 刷新回调')
    const olderRefresh = mocks.keepAliveHandler({ source: 'resume' })
    await waitFor(() => {
      expect(ratingRequest).toBe(2)
      expect(statisticRequest).toBe(2)
    })
    const newerRefresh = mocks.keepAliveHandler({ source: 'resume' })
    await waitFor(() => {
      expect(ratingRequest).toBe(3)
      expect(statisticRequest).toBe(3)
    })

    newerRatings.resolve({ Installed: { average_rating: 4.9, plugin_id: 'Installed', rating_count: 9 } })
    newerStatistics.resolve({ Installed: 99 })
    await newerRefresh
    expect(screen.getByLabelText('installed-rating-Installed')).toHaveTextContent('4.9')
    expect(screen.getByLabelText('statistic-Installed')).toHaveTextContent('99')

    olderRatings.resolve({ Installed: { average_rating: 1, plugin_id: 'Installed', rating_count: 1 } })
    olderStatistics.resolve({ Installed: 2 })
    await olderRefresh
    await waitForRequestsToFinish()
    expect(screen.getByLabelText('installed-rating-Installed')).toHaveTextContent('4.9')
    expect(screen.getByLabelText('statistic-Installed')).toHaveTextContent('99')
  })

  it('updates only the submitted plugin from the POST result without reloading market metrics', async () => {
    let ratingRequest = 0
    let statisticRequest = 0
    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })],
      rating: () => {
        ratingRequest += 1
        return { Installed: { average_rating: 3, plugin_id: 'Installed', rating_count: 1 } }
      },
      statistic: () => {
        statisticRequest += 1
        return { Installed: 24 }
      },
    })
    await waitForRequestsToFinish()

    expect(ratingRequest).toBe(1)
    expect(statisticRequest).toBe(1)
    await fireEvent.click(screen.getByRole('button', { name: 'rate-plugin-Installed' }))

    expect(screen.getByLabelText('installed-rating-Installed')).toHaveTextContent('4.7')
    expect(ratingRequest).toBe(1)
    expect(statisticRequest).toBe(1)
  })

  it('keeps the previous rating visible while a tab refresh loads the next rating snapshot', async () => {
    const refreshedRatings = createDeferred<Record<string, PluginRating>>()
    let ratingRequest = 0
    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })],
      rating: () => {
        ratingRequest += 1
        if (ratingRequest === 1) {
          return { Installed: { average_rating: 4.2, plugin_id: 'Installed', rating_count: 3 } }
        }
        return refreshedRatings.promise
      },
    })
    await waitForRequestsToFinish()

    if (!mocks.keepAliveHandler) throw new Error('未注册 keep-alive 刷新回调')
    const refresh = mocks.keepAliveHandler({ silent: true, source: 'tab' })
    await waitFor(() => expect(ratingRequest).toBe(2))
    expect(screen.getByLabelText('installed-rating-Installed')).toHaveTextContent('4.2')

    refreshedRatings.resolve({
      Installed: { average_rating: 4.8, plugin_id: 'Installed', rating_count: 4 },
    })
    await refresh
    expect(screen.getByLabelText('installed-rating-Installed')).toHaveTextContent('4.8')
  })

  it('rejects a rating snapshot when the current plugin ID set changes before the next rating request', async () => {
    const staleRatings = createDeferred<Record<string, PluginRating>>()
    const currentMarket = createDeferred<Plugin[]>()
    let installedRequest = 0
    let marketRequest = 0
    let ratingRequest = 0
    await renderList({
      installed: () => {
        installedRequest += 1
        if (installedRequest === 1) {
          return [createPlugin({ average_rating: 4, id: 'Shared', installed: true, plugin_name: '共享插件' })]
        }
        if (installedRequest === 2) {
          return [
            createPlugin({ average_rating: 4.2, id: 'Shared', installed: true, plugin_name: '共享插件' }),
            createPlugin({ id: 'Removed', installed: true, plugin_name: '即将移除' }),
          ]
        }
        return [
          createPlugin({ average_rating: 4.6, id: 'Shared', installed: true, plugin_name: '共享插件' }),
          createPlugin({ id: 'Added', installed: true, plugin_name: '当前新增' }),
        ]
      },
      market: () => {
        marketRequest += 1
        return marketRequest === 3 ? currentMarket.promise : []
      },
      rating: () => {
        ratingRequest += 1
        if (ratingRequest === 1) {
          return { Shared: { average_rating: 4, plugin_id: 'Shared', rating_count: 1 } }
        }
        if (ratingRequest === 2) return staleRatings.promise
        return { Shared: { average_rating: 4.9, plugin_id: 'Shared', rating_count: 9 } }
      },
    })
    await waitForRequestsToFinish()

    if (!mocks.keepAliveHandler) throw new Error('未注册 keep-alive 刷新回调')
    const staleRefresh = mocks.keepAliveHandler({ source: 'resume' })
    await waitFor(() => expect(ratingRequest).toBe(2))

    const currentRefresh = mocks.keepAliveHandler({ source: 'resume' })
    expect(await screen.findByText('plugin:当前新增')).toBeInTheDocument()
    await waitFor(() => expect(marketRequest).toBe(3))

    staleRatings.resolve({
      Removed: { average_rating: 1, plugin_id: 'Removed', rating_count: 1 },
      Shared: { average_rating: 1, plugin_id: 'Shared', rating_count: 1 },
    })
    await staleRefresh
    expect(screen.getByLabelText('installed-rating-Shared')).toHaveTextContent('4.6')

    currentMarket.resolve([])
    await currentRefresh
    expect(screen.getByLabelText('installed-rating-Shared')).toHaveTextContent('4.9')
    await waitForRequestsToFinish()
  })

  it('merges update metadata into installed cards and excludes update entries from the market list', async () => {
    await renderList({
      installed: () => [
        createPlugin({ id: 'Shared', installed: true, plugin_name: '已安装共享插件', repo_url: 'old/repo' }),
      ],
      market: () => [
        createPlugin({
          has_update: true,
          id: 'Shared',
          installed: true,
          plugin_name: '市场更新项',
          repo_url: 'new/repo',
        }),
        createPlugin({ id: 'Available', plugin_name: '可安装插件' }),
      ],
    })

    await waitFor(() => expect(screen.getByLabelText('update-Shared')).toHaveTextContent('true'))
    expect(screen.getByLabelText('repo-Shared')).toHaveTextContent('new/repo')
    expect(screen.queryByText('market:市场更新项')).not.toBeInTheDocument()
    expect(screen.getByText('market:可安装插件')).toBeInTheDocument()
    await waitForRequestsToFinish()
  })

  it('clears the installed update marker after a successful update refresh removes the market entry', async () => {
    let marketRequest = 0
    await renderList({
      installed: () => [createPlugin({ id: 'Shared', installed: true, plugin_name: '已更新插件' })],
      market: () => {
        marketRequest += 1
        return marketRequest === 1
          ? [
              createPlugin({
                has_update: true,
                id: 'Shared',
                installed: true,
                plugin_name: '待更新插件',
                update_candidate: {
                  source_type: 'official',
                  source_key: 'github:jxxghp/moviepilot-plugins',
                  repo_url: 'https://github.com/jxxghp/MoviePilot-Plugins',
                  version: '2.0.0',
                  is_bound: false,
                },
              }),
            ]
          : []
      },
    })

    await waitFor(() => expect(screen.getByLabelText('update-Shared')).toHaveTextContent('true'))
    expect(screen.getByLabelText('update-source-Shared')).toHaveTextContent('github:jxxghp/moviepilot-plugins')
    await fireEvent.click(screen.getByRole('button', { name: 'refresh-plugin-Shared' }))

    await waitFor(() => expect(screen.getByLabelText('update-Shared')).toHaveTextContent('false'))
    expect(screen.getByLabelText('update-source-Shared')).toBeEmptyDOMElement()
    expect(marketRequest).toBe(2)
    await waitForRequestsToFinish()
  })

  it('keeps an initial installed failure retryable instead of presenting a successful empty list', async () => {
    await renderList({ installedStatus: 500 })

    expect(await screen.findByRole('button', { name: '重试' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('正在加载插件')).not.toBeInTheDocument())

    server.use(
      http.get(apiUrls.list, ({ request }) => {
        const state = new URL(request.url).searchParams.get('state')
        const plugins =
          state === 'installed' ? [createPlugin({ id: 'Recovered', installed: true, plugin_name: '重试恢复插件' })] : []
        return apiJson(plugins as unknown as JsonBodyType)
      }),
    )
    await fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('plugin:重试恢复插件')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('正在加载插件')).not.toBeInTheDocument())
    await waitForRequestsToFinish()
  })

  it('refreshes only the installed snapshot when the shared runtime generation changes', async () => {
    let installedRequests = 0
    let marketRequests = 0
    const { pinia } = await renderList({
      installed: () => {
        installedRequests += 1
        return [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })]
      },
      market: () => {
        marketRequests += 1
        return [createPlugin({ id: 'Market', plugin_name: '市场插件' })]
      },
    })
    await waitForRequestsToFinish()
    const initialInstalledRequests = installedRequests
    const initialMarketRequests = marketRequests

    const runtimeStore = usePluginRuntimeStore(pinia)
    runtimeStore.reconciliation = 1

    await waitFor(() => expect(installedRequests).toBe(initialInstalledRequests + 1))
    expect(marketRequests).toBe(initialMarketRequests)
    await waitForRequestsToFinish()
  })

  it('applies a runtime generation received while the market tab is open', async () => {
    let installedRequests = 0
    const { pinia } = await renderList({
      installed: () => {
        installedRequests += 1
        return [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })]
      },
      market: () => [createPlugin({ id: 'Market', plugin_name: '市场插件' })],
    })
    await waitForRequestsToFinish()
    const initialInstalledRequests = installedRequests
    const runtimeStore = usePluginRuntimeStore(pinia)

    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    runtimeStore.reconciliation = 1
    await nextTick()
    expect(installedRequests).toBe(initialInstalledRequests)

    getHeaderConfig().modelValue.value = 'installed'
    await waitFor(() => expect(installedRequests).toBe(initialInstalledRequests + 1))
    await waitForRequestsToFinish()
  })

  it('does not request the superuser runtime summary for an ordinary administrator', async () => {
    server.use(
      http.get(apiUrls.runtime, () => {
        throw new Error('ordinary administrator must not request plugin runtime')
      }),
    )

    await renderList({}, { superUser: false })
    await waitForRequestsToFinish()
  })

  it('leaves an initial market failure in a retryable error state instead of permanent loading', async () => {
    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })],
      marketStatus: 500,
    })
    getHeaderConfig().modelValue.value = 'market'
    await nextTick()

    expect(await screen.findByRole('button', { name: '重试' })).toBeInTheDocument()
    await waitForRequestsToFinish()
    expect(screen.queryByText('正在加载插件')).not.toBeInTheDocument()

    server.use(
      http.get(apiUrls.market, () =>
        apiJson({
          items: [createPlugin({ id: 'MarketRecovered', plugin_name: '市场重试恢复插件' })],
          total: 1,
          revision: 'v2',
          options: { authors: [], labels: [], repos: [], updates: [] },
        } as unknown as JsonBodyType),
      ),
    )
    await fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('market:市场重试恢复插件')).toBeInTheDocument()
    await waitForRequestsToFinish()
  })

  it('loads one rating snapshot without plugin ID parameters and maps lowercase keys into current cards', async () => {
    const requestedUrls: URL[] = []
    const installed = Array.from({ length: 101 }, (_, index) =>
      createPlugin({ id: `Installed-${index}`, installed: true, plugin_name: `已安装-${index}` }),
    )
    const market = Array.from({ length: 101 }, (_, index) =>
      createPlugin({ id: `Market-${index}`, plugin_name: `市场-${index}` }),
    )
    await renderList({
      installed: () => installed,
      market: () => market,
      rating: request => {
        requestedUrls.push(new URL(request.url))
        return Object.fromEntries(
          [...installed, ...market].map(({ id }) => [
            id.toLowerCase(),
            { average_rating: id === 'Market-0' ? 4.8 : 4, plugin_id: id.toLowerCase(), rating_count: 2 },
          ]),
        )
      },
    })

    await waitForRequestsToFinish()
    expect(requestedUrls.map(url => url.href)).toEqual([apiUrls.rating])
    expect(screen.getByLabelText('installed-rating-Installed-0')).toHaveTextContent('4')
    expect(await screen.findByLabelText('rating-Market-0')).toHaveTextContent('4.8')
  })
})

describe('PluginCardListView rating snapshot requests', () => {
  it('keeps a 600-plugin catalog to one in-flight rating request while the list remains visible', async () => {
    const ratings = createDeferred<Record<string, PluginRating>>()
    const requestedUrls: string[] = []
    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true })],
      market: () => Array.from({ length: 599 }, (_, index) => createPlugin({ id: `Market-${index}` })),
      rating: request => {
        requestedUrls.push(request.url)
        return ratings.promise
      },
    })

    try {
      expect(await screen.findByTestId('market-Market-0')).toBeInTheDocument()
      await waitFor(() => expect(requestedUrls.length).toBeGreaterThan(0))
      expect(requestedUrls).toEqual([apiUrls.rating])
    } finally {
      ratings.resolve({})
      await waitForRequestsToFinish()
    }
    expect(screen.getByLabelText('rating-Market-0')).toHaveTextContent('0')
  })
})

describe('PluginCardListView market snapshot reuse', () => {
  it('keeps the full catalog on tab switches and reuses it on reactivation for five minutes', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    let marketRequests = 0
    await renderList({
      market: () => {
        marketRequests += 1
        return [createPlugin({ id: 'Cached', plugin_name: '已缓存市场插件' })]
      },
    })
    try {
      await waitForRequestsToFinish()
      getHeaderConfig().modelValue.value = 'market'
      await nextTick()
      getHeaderConfig().modelValue.value = 'installed'
      await nextTick()
      expect(marketRequests).toBe(1)
      await mocks.keepAliveHandler?.({ silent: true, source: 'activated' })
      expect(marketRequests).toBe(1)
      now.mockReturnValue(301001)
      await mocks.keepAliveHandler?.({ silent: true, source: 'activated' })
      expect(marketRequests).toBe(2)
      getHeaderButton('mdi-refresh').action?.()
      await waitFor(() => expect(marketRequests).toBe(3))
      await waitForRequestsToFinish()
    } finally {
      now.mockRestore()
    }
  })

  it('fetches a new catalog after an installed plugin changes version', async () => {
    let version = '1.0.0'
    let marketRequests = 0
    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_version: version })],
      market: () => {
        marketRequests += 1
        return [createPlugin({ id: 'Market' })]
      },
    })
    await waitForRequestsToFinish()
    version = '2.0.0'
    await mocks.keepAliveHandler?.({ silent: true, source: 'activated' })
    expect(marketRequests).toBe(2)
    await mocks.keepAliveHandler?.({ silent: true, source: 'activated' })
    expect(marketRequests).toBe(2)
    await waitForRequestsToFinish()
  })

  it('shows loading banner only when the initial market request is waiting on an empty snapshot', async () => {
    const initialMarket = createDeferred<Plugin[]>()
    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })],
      market: () => initialMarket.promise,
    })
    expect(await screen.findByText('plugin:已安装插件')).toBeInTheDocument()
    getHeaderConfig().modelValue.value = 'market'
    await nextTick()

    expect(screen.getByText('正在加载插件')).toBeInTheDocument()
    initialMarket.resolve([createPlugin({ id: 'Fresh', plugin_name: '首次拉取插件' })])
    expect(await screen.findByText('market:首次拉取插件')).toBeInTheDocument()
    expect(screen.queryByText('正在加载插件')).not.toBeInTheDocument()
    await waitForRequestsToFinish()
  })

  it('renders persisted market plugins immediately and silently updates after background refresh finishes', async () => {
    const refreshedPage = createDeferred<JsonBodyType>()
    const marketQueries: URLSearchParams[] = []
    let ratingRequests = 0
    await renderList({
      installed: () => [createPlugin({ id: 'Shared', installed: true, plugin_name: '已安装共享插件' })],
      rating: () => {
        ratingRequests += 1
        return {
          NewMarket: { average_rating: 4.9, plugin_id: 'NewMarket', rating_count: 8 },
          OldMarket: { average_rating: 4.1, plugin_id: 'OldMarket', rating_count: 2 },
        }
      },
    })
    await waitForRequestsToFinish()

    server.use(
      http.get(apiUrls.market, ({ request }) => {
        const params = new URL(request.url).searchParams
        marketQueries.push(params)
        if (params.get('wait') === 'true') {
          return refreshedPage.promise.then(payload => apiJson(payload))
        }
        return apiJson({
          items: [createPlugin({ id: 'OldMarket', plugin_name: '旧缓存插件' })],
          total: 1,
          revision: 'rev-old',
          stale: false,
          refreshing: true,
          options: {
            authors: ['MoviePilot'],
            labels: ['工具'],
            repos: ['https://github.com/example/plugins'],
            updates: [],
          },
        } as unknown as JsonBodyType)
      }),
    )

    const initialRatingCount = ratingRequests
    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    await mocks.keepAliveHandler?.({ silent: false, source: 'manual' })

    expect(await screen.findByText('market:旧缓存插件')).toBeInTheDocument()
    expect(screen.queryByText('正在加载插件')).not.toBeInTheDocument()
    expect(screen.getByLabelText('update-Shared')).toHaveTextContent('false')
    await waitFor(() => expect(marketQueries.some(params => params.get('wait') === 'true')).toBe(true))

    refreshedPage.resolve({
      items: [createPlugin({ id: 'NewMarket', plugin_name: '刷新后新插件' })],
      total: 1,
      revision: 'rev-new',
      stale: false,
      refreshing: false,
      options: {
        authors: ['MoviePilot'],
        labels: ['工具'],
        repos: ['https://github.com/example/plugins'],
        updates: [createPlugin({ id: 'Shared', installed: true, has_update: true, plugin_name: '已安装共享插件' })],
      },
    } as unknown as JsonBodyType)

    expect(await screen.findByText('market:刷新后新插件')).toBeInTheDocument()
    expect(screen.queryByText('market:旧缓存插件')).not.toBeInTheDocument()
    expect(screen.queryByText('正在加载插件')).not.toBeInTheDocument()
    expect(screen.getByLabelText('update-Shared')).toHaveTextContent('true')
    await waitFor(() => expect(ratingRequests).toBeGreaterThan(initialRatingCount + 1))
    await waitForRequestsToFinish()
  })

  it('keeps cached market plugins visible and shows stale warning when background refresh fails', async () => {
    const failedRefresh = createDeferred<JsonBodyType>()
    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })],
    })
    await waitForRequestsToFinish()

    server.use(
      http.get(apiUrls.market, ({ request }) => {
        const params = new URL(request.url).searchParams
        if (params.get('wait') === 'true') {
          return failedRefresh.promise.then(payload => apiJson(payload))
        }
        return apiJson({
          items: [createPlugin({ id: 'CachedOnly', plugin_name: '失败后保留插件' })],
          total: 1,
          revision: 'rev-1',
          stale: false,
          refreshing: true,
          options: { authors: [], labels: [], repos: [], updates: [] },
        } as unknown as JsonBodyType)
      }),
    )

    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    await mocks.keepAliveHandler?.({ silent: false, source: 'manual' })

    expect(await screen.findByText('market:失败后保留插件')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()

    failedRefresh.resolve({
      items: [createPlugin({ id: 'CachedOnly', plugin_name: '失败后保留插件' })],
      total: 1,
      revision: 'rev-1',
      stale: true,
      refreshing: false,
      options: { authors: [], labels: [], repos: [], updates: [] },
    } as unknown as JsonBodyType)

    expect(await screen.findByRole('button', { name: '重试' })).toBeInTheDocument()
    expect(screen.getByText('market:失败后保留插件')).toBeInTheDocument()
    await waitForRequestsToFinish()
  })

  it('discards stale background refresh sync when the user changes market filters mid-flight', async () => {
    const staleWait = createDeferred<JsonBodyType>()
    let waitStarted = false
    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })],
    })
    await waitForRequestsToFinish()

    server.use(
      http.get(apiUrls.market, ({ request }) => {
        const params = new URL(request.url).searchParams
        if (params.get('wait') === 'true') {
          waitStarted = true
          return staleWait.promise.then(payload => apiJson(payload))
        }
        if (params.get('keyword') === '筛选目标') {
          return apiJson({
            items: [createPlugin({ id: 'Target', plugin_name: '筛选目标插件' })],
            total: 1,
            revision: 'rev-filtered',
            stale: false,
            refreshing: false,
            options: { authors: [], labels: [], repos: [], updates: [] },
          } as unknown as JsonBodyType)
        }
        return apiJson({
          items: [createPlugin({ id: 'Initial', plugin_name: '初始缓存插件' })],
          total: 1,
          revision: 'rev-init',
          stale: false,
          refreshing: true,
          options: { authors: [], labels: [], repos: [], updates: [] },
        } as unknown as JsonBodyType)
      }),
    )

    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    await mocks.keepAliveHandler?.({ silent: false, source: 'manual' })
    expect(await screen.findByText('market:初始缓存插件')).toBeInTheDocument()
    await waitFor(() => expect(waitStarted).toBe(true))

    getHeaderConfig()
      .appendButtons.find(button => button.dataAttr === 'market-filter-btn')
      ?.action?.()
    await nextTick()
    await fireEvent.update(screen.getByRole('textbox', { name: '名称' }), '筛选目标')
    expect(await screen.findByText('market:筛选目标插件')).toBeInTheDocument()

    staleWait.resolve({
      items: [createPlugin({ id: 'StaleResult', plugin_name: '迟到后台结果' })],
      total: 1,
      revision: 'rev-late',
      stale: false,
      refreshing: false,
      options: { authors: [], labels: [], repos: [], updates: [] },
    } as unknown as JsonBodyType)
    await waitForRequestsToFinish()
    expect(screen.getByText('market:筛选目标插件')).toBeInTheDocument()
    expect(screen.queryByText('market:迟到后台结果')).not.toBeInTheDocument()
  })
})

describe('PluginCardListView market filtering and pagination', () => {
  beforeEach(() => {
    mocks.appMode = false
    mocks.keepAliveHandler = undefined
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('fills a tall viewport automatically and restarts at page one when the filter changes', async () => {
    const queries: URLSearchParams[] = []
    const height = vi
      .spyOn(document.documentElement, 'scrollHeight', 'get')
      .mockImplementation(() => (queries.length < 3 ? 600 : 1600))
    try {
      await renderList({
        market: () => Array.from({ length: 75 }, (_, i) => createPlugin({ id: 'Item' + i, plugin_name: '插件' + i })),
        marketQuery: params => queries.push(params),
      })
      getHeaderConfig().modelValue.value = 'market'
      await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(60))
      expect(queries.map(query => query.get('page'))).toEqual(['1', '2', '3'])
      expect(queries.every(query => query.get('count') === '20')).toBe(true)
      await mocks.keepAliveHandler?.({ silent: true, source: 'manual' })
      expect(queries.at(-1)?.get('count')).toBe('60')
      getHeaderConfig()
        .appendButtons.find(button => button.dataAttr === 'market-filter-btn')
        ?.action?.()
      await nextTick()
      await fireEvent.update(screen.getByRole('textbox', { name: '名称' }), '插件74')
      expect(await screen.findByText('market:插件74')).toBeInTheDocument()
      expect(queries.at(-1)?.get('page')).toBe('1')
      expect(queries.at(-1)?.get('keyword')).toBe('插件74')
    } finally {
      height.mockRestore()
    }
  })

  it('sorts market entries by rating descending when asynchronous ratings arrive', async () => {
    const ratings = createDeferred<Record<string, PluginRating>>()
    await renderList({
      marketOrder: { average_rating: ['High', 'Medium', 'Low', 'Unrated'] },
      market: () => [
        createPlugin({ id: 'Low', plugin_name: '低评分插件' }),
        createPlugin({ id: 'Unrated', plugin_name: '未评分插件' }),
        createPlugin({ id: 'High', plugin_name: '高评分插件' }),
        createPlugin({ id: 'Medium', plugin_name: '中评分插件' }),
      ],
      rating: () => ratings.promise,
    })

    expect(await screen.findByText('market:低评分插件')).toBeInTheDocument()
    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    const marketFilterButton = getHeaderConfig().appendButtons.find(button => button.dataAttr === 'market-filter-btn')
    if (!marketFilterButton?.action) throw new Error('未注册市场过滤操作')
    marketFilterButton.action()
    await nextTick()
    await fireEvent.click(screen.getByText('评分'))

    ratings.resolve({
      High: { average_rating: 4.8, plugin_id: 'High', rating_count: 12 },
      Low: { average_rating: 2.1, plugin_id: 'Low', rating_count: 3 },
      Medium: { average_rating: 3.6, plugin_id: 'Medium', rating_count: 6 },
    })

    await waitFor(() => {
      const labels = [...document.querySelectorAll('[data-testid^="market-"]')].map(node => node.textContent)
      expect(labels).toEqual([
        expect.stringContaining('market:高评分插件'),
        expect.stringContaining('market:中评分插件'),
        expect.stringContaining('market:低评分插件'),
        expect.stringContaining('market:未评分插件'),
      ])
    })
    await waitForRequestsToFinish()
  })

  it('filters and sorts market entries, labels local repos, and appends pages of 20', async () => {
    const market = Array.from({ length: 25 }, (_, index) =>
      createPlugin({
        add_time: index,
        id: `Market-${index}`,
        plugin_author: index % 2 === 0 ? 'Alice' : 'Bob',
        plugin_desc: index === 5 ? 'Contains Needle' : `描述 ${index}`,
        plugin_label: index % 3 === 0 ? '工具,整理' : '通知',
        plugin_name: index === 0 ? 'Zulu' : index === 24 ? 'Alpha' : `插件 ${String(index).padStart(2, '0')}`,
        repo_url:
          index === 0
            ? 'local://repo?path=%2Ftmp%2Fplugins'
            : index === 1
              ? 'local://repo'
              : 'https://github.com/example/repo',
      }),
    )
    await renderList({
      market: () => market,
      statistic: () => Object.fromEntries(market.map((plugin, index) => [plugin.id, 100 - index])),
    })
    getHeaderConfig().modelValue.value = 'market'
    await nextTick()

    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(20))
    expect(document.querySelector('[data-testid^="market-"]')).toHaveTextContent('market:Zulu')

    await fireEvent.click(screen.getByRole('button', { name: 'load-more-market' }))
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(25))
    await waitFor(() => expect(mocks.infiniteDone).toHaveBeenLastCalledWith('ok'))
    await fireEvent.click(screen.getByRole('button', { name: 'load-more-market' }))
    await waitFor(() => expect(mocks.infiniteDone).toHaveBeenLastCalledWith('empty'))

    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    await waitForRequestsToFinish()
    const marketFilterButton = getHeaderConfig().appendButtons.find(button => button.dataAttr === 'market-filter-btn')
    if (!marketFilterButton?.action) throw new Error('未注册市场过滤操作')
    marketFilterButton.action()
    await nextTick()

    const initialRepository = screen.getByRole('group', { name: '仓库' })
    expect(within(initialRepository).getByRole('button', { name: '本地' })).toBeInTheDocument()
    expect(within(initialRepository).queryByRole('button', { name: '/tmp/plugins' })).not.toBeInTheDocument()

    await fireEvent.click(screen.getByText('插件名称'))
    await waitFor(() => expect(document.querySelector('[data-testid^="market-"]')).toHaveTextContent('market:Alpha'))

    marketFilterButton.action()
    await nextTick()
    const nameInput = screen.getByRole('textbox', { name: '名称' })
    await fireEvent.update(nameInput, 'needle')
    await fireEvent.keyUp(nameInput, { key: 'Enter' })
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(1))
    expect(screen.getByText('market:插件 05')).toBeInTheDocument()

    marketFilterButton.action()
    await nextTick()
    const reopenedNameInput = screen.getByRole('textbox', { name: '名称' })
    const repository = screen.getByRole('group', { name: '仓库' })
    await fireEvent.update(reopenedNameInput, '')
    const author = screen.getByRole('group', { name: '作者' })
    await fireEvent.click(within(author).getByRole('button', { name: 'Alice' }))
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(13))
    expect(screen.queryByText('market:插件 05')).not.toBeInTheDocument()

    await fireEvent.click(within(author).getByRole('button', { name: 'Alice' }))
    const label = screen.getByRole('group', { name: '标签' })
    await fireEvent.click(within(label).getByRole('button', { name: '工具' }))
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(9))

    await fireEvent.click(within(label).getByRole('button', { name: '工具' }))
    await fireEvent.click(within(repository).getByRole('button', { name: '本地' }))
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(2))
    expect(screen.getByText('market:Zulu')).toBeInTheDocument()
    expect(screen.getByText('market:插件 01')).toBeInTheDocument()
    await waitForRequestsToFinish()
  })

  it('restores market pagination after clearing a filter that exhausted infinite scroll, and avoids wrapping filter selects in VListItem', async () => {
    const market = Array.from({ length: 45 }, (_, index) =>
      createPlugin({
        id: `Market-${index}`,
        plugin_author: index < 2 ? 'cwd0204' : 'Alice',
        plugin_name: `市场插件 ${String(index).padStart(2, '0')}`,
        repo_url: 'https://github.com/example/repo',
      }),
    )
    await renderList({
      market: () => market,
      statistic: () => Object.fromEntries(market.map((plugin, index) => [plugin.id, 100 - index])),
    })
    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(20))

    const marketFilterButton = getHeaderConfig().appendButtons.find(button => button.dataAttr === 'market-filter-btn')
    if (!marketFilterButton?.action) throw new Error('未注册市场过滤操作')
    marketFilterButton.action()
    await nextTick()

    const authorGroup = screen.getByRole('group', { name: '作者' })
    expect(authorGroup.closest('.market-filter-options-list__controls')).not.toBeNull()
    expect(authorGroup.closest('.v-list-item')).toBeNull()

    // 筛选到少于单页的 2 个插件并触发 VInfiniteScroll 锁定 empty 状态
    await fireEvent.click(within(authorGroup).getByRole('button', { name: 'cwd0204' }))
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(2))
    await fireEvent.click(screen.getByRole('button', { name: 'load-more-market' }))
    await waitFor(() => expect(mocks.infiniteDone).toHaveBeenLastCalledWith('empty'))

    // 清除作者筛选后，先恢复首批 20 个插件，并解除 empty 锁定以继续分页加载全部 45 个插件
    await fireEvent.click(within(authorGroup).getByRole('button', { name: 'cwd0204' }))
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(20))

    await fireEvent.click(screen.getByRole('button', { name: 'load-more-market' }))
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(40))
    await waitFor(() => expect(mocks.infiniteDone).toHaveBeenLastCalledWith('ok'))

    await fireEvent.click(screen.getByRole('button', { name: 'load-more-market' }))
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(45))
    await waitFor(() => expect(mocks.infiniteDone).toHaveBeenLastCalledWith('ok'))

    // 全部展开后触底，手动刷新市场回到第一页时同样应解除 empty 锁定
    await fireEvent.click(screen.getByRole('button', { name: 'load-more-market' }))
    await waitFor(() => expect(mocks.infiniteDone).toHaveBeenLastCalledWith('empty'))

    getHeaderButton('mdi-refresh').action?.()
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(20))
    await waitForRequestsToFinish()

    await fireEvent.click(screen.getByRole('button', { name: 'load-more-market' }))
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(40))
    await waitFor(() => expect(mocks.infiniteDone).toHaveBeenLastCalledWith('ok'))
  })

  it('preserves loaded market pages when switching tabs without refetching', async () => {
    const market = Array.from({ length: 45 }, (_, index) =>
      createPlugin({
        id: `Market-${index}`,
        plugin_name: `市场插件 ${index}`,
        repo_url: 'https://github.com/example/repo',
      }),
    )
    let marketRequests = 0
    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })],
      market: () => {
        marketRequests += 1
        return market
      },
    })

    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(20))
    await fireEvent.click(screen.getByRole('button', { name: 'load-more-market' }))
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(40))
    expect(marketRequests).toBe(2)

    getHeaderConfig().modelValue.value = 'installed'
    await nextTick()
    getHeaderConfig().modelValue.value = 'market'
    await nextTick()

    expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(40)
    expect(screen.getByText('market:市场插件 39')).toBeInTheDocument()
    expect(marketRequests).toBe(2)

    getHeaderButton('mdi-refresh').action?.()
    await waitFor(() => expect(marketRequests).toBe(3))
    await waitForRequestsToFinish()
    expect(document.querySelectorAll('[data-testid^="market-"]')).toHaveLength(20)
    expect(screen.queryByText('market:市场插件 39')).not.toBeInTheDocument()
  })

  it('closes the inactive tab filter menu when switching tabs', async () => {
    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })],
      market: () => [createPlugin({ id: 'Market', plugin_name: '市场插件' })],
    })
    await waitForRequestsToFinish()

    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    const marketFilterButton = getHeaderConfig().appendButtons.find(button => button.dataAttr === 'market-filter-btn')
    const installedFilterButton = getHeaderConfig().appendButtons.find(
      button => button.dataAttr === 'installed-filter-btn',
    )
    if (!marketFilterButton?.action || !installedFilterButton?.action) {
      throw new Error('未注册插件过滤操作')
    }

    marketFilterButton.action()
    await nextTick()
    expect(screen.getByText('插件名称')).toBeInTheDocument()

    getHeaderConfig().modelValue.value = 'installed'
    await nextTick()
    expect(screen.queryByText('插件名称')).not.toBeInTheDocument()

    installedFilterButton.action()
    await nextTick()
    expect(screen.getByText('运行中')).toBeInTheDocument()

    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    expect(screen.queryByText('运行中')).not.toBeInTheDocument()
  })

  it('restores each tab window scroll position after switching tabs', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    let currentScrollTop = 0
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => currentScrollTop)

    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })],
      market: () => Array.from({ length: 25 }, (_, index) => createPlugin({ id: `Market-${index}` })),
    })

    await waitForRequestsToFinish()

    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    currentScrollTop = 1800
    getHeaderConfig().modelValue.value = 'installed'
    await nextTick()
    currentScrollTop = 0
    getHeaderConfig().modelValue.value = 'market'
    await nextTick()

    await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith({ behavior: 'auto', top: 1800 }))
    scrollTo.mockRestore()
  })

  it('keeps the previous market snapshot until a manual refresh is complete', async () => {
    const refreshedMarket = createDeferred<Plugin[]>()
    const refreshedStatistics = createDeferred<Record<string, number>>()
    let marketRequests = 0
    let statisticRequests = 0

    await renderList({
      market: () => {
        marketRequests += 1
        return marketRequests === 1
          ? [createPlugin({ id: 'BeforeRefresh', plugin_name: '刷新前插件' })]
          : refreshedMarket.promise
      },
      statistic: () => {
        statisticRequests += 1
        return statisticRequests === 1 ? {} : refreshedStatistics.promise
      },
    })

    expect(await screen.findByText('market:刷新前插件')).toBeInTheDocument()
    const refresh = getHeaderButton('mdi-refresh').action
    if (!refresh) throw new Error('未注册市场刷新操作')
    void refresh()

    await waitFor(() => expect(marketRequests).toBe(2))
    refreshedMarket.resolve([createPlugin({ id: 'AfterRefresh', plugin_name: '刷新后插件' })])
    await waitFor(() => expect(statisticRequests).toBe(2))
    await nextTick()

    expect(screen.getByText('market:刷新前插件')).toBeInTheDocument()
    expect(screen.queryByText('market:刷新后插件')).not.toBeInTheDocument()

    refreshedStatistics.resolve({})
    expect(await screen.findByText('market:刷新后插件')).toBeInTheDocument()
    expect(screen.queryByText('market:刷新前插件')).not.toBeInTheDocument()
    await waitForRequestsToFinish()
  })

  it('keeps the previous market snapshot when a manual metric request fails', async () => {
    let marketRequests = 0
    await renderList({
      market: () => {
        marketRequests += 1
        return marketRequests === 1
          ? [createPlugin({ id: 'BeforeRefresh', plugin_name: '刷新前插件' })]
          : [createPlugin({ id: 'AfterRefresh', plugin_name: '刷新后插件' })]
      },
      statistic: () => ({ BeforeRefresh: 10 }),
    })

    expect(await screen.findByText('market:刷新前插件')).toBeInTheDocument()
    server.use(http.get(apiUrls.statistic, () => HttpResponse.json({ message: 'metrics failed' }, { status: 503 })))

    const refresh = getHeaderButton('mdi-refresh').action
    if (!refresh) throw new Error('未注册市场刷新操作')
    await refresh()
    await waitForRequestsToFinish()

    expect(screen.getByText('market:刷新前插件')).toBeInTheDocument()
    expect(screen.queryByText('market:刷新后插件')).not.toBeInTheDocument()
    server.use(http.get(apiUrls.statistic, () => apiJson({ AfterRefresh: 11 })))
    await mocks.keepAliveHandler?.({ silent: true, source: 'activated' })
    expect(marketRequests).toBe(3)
    expect(await screen.findByText('market:刷新后插件')).toBeInTheDocument()
  })
})

describe('PluginCardListView installed filtering and host callbacks', () => {
  beforeEach(() => {
    mocks.appMode = true
    mocks.keepAliveHandler = undefined
    mocks.openSharedDialog.mockImplementation(() => ({ close: vi.fn(), id: 1, updateProps: vi.fn() }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('responds when a global plugin link changes the target on the active page', async () => {
    const { router } = await renderList({
      installed: () => [
        createPlugin({ id: 'Alpha', installed: true, plugin_name: 'Alpha' }),
        createPlugin({ id: 'Beta', installed: true, plugin_name: 'Beta' }),
      ],
    })
    await screen.findByText('plugin:Beta')

    await router.push('/plugins?id=Beta')

    await waitFor(() => expect(screen.getByLabelText('page-open-Beta')).toHaveTextContent('true'))
    expect(document.querySelector('[data-scroll-to-index]')).toHaveAttribute('data-scroll-to-index', '1')
    await waitForRequestsToFinish()
  })

  it('opens the route target as soon as installed plugins load without waiting for the market', async () => {
    const market = createDeferred<Plugin[]>()
    await renderList(
      {
        installed: () => [createPlugin({ id: 'Beta', installed: true, plugin_name: 'Beta' })],
        market: () => market.promise,
      },
      { initialRoute: '/plugins?id=Beta' },
    )

    await waitFor(() => expect(screen.getByLabelText('page-open-Beta')).toHaveTextContent('true'))
    expect(screen.queryByText(/^market:/)).not.toBeInTheDocument()

    market.resolve([createPlugin({ id: 'Market', plugin_name: '市场插件' })])
    expect(await screen.findByText('market:市场插件')).toBeInTheDocument()
    expect(screen.getByLabelText('page-open-Beta')).toHaveTextContent('true')
    await waitForRequestsToFinish()
  })

  it('applies running, update, and name filters through the installed menu', async () => {
    await renderList({
      installed: () => [
        createPlugin({ has_update: true, id: 'Alpha', installed: true, plugin_name: 'Alpha', state: true }),
        createPlugin({ has_update: false, id: 'Beta', installed: true, plugin_name: 'Beta', state: true }),
        createPlugin({ has_update: true, id: 'Gamma', installed: true, plugin_name: 'Gamma', state: false }),
      ],
      market: () => [
        createPlugin({ has_update: true, id: 'Alpha', installed: true, plugin_name: 'Alpha' }),
        createPlugin({ has_update: true, id: 'Gamma', installed: true, plugin_name: 'Gamma' }),
      ],
    })
    await screen.findByText('plugin:Alpha')
    await waitForRequestsToFinish()
    const installedFilterButton = getHeaderConfig().appendButtons.find(
      button => button.dataAttr === 'installed-filter-btn',
    )
    if (!installedFilterButton?.action) throw new Error('未注册已安装过滤操作')

    installedFilterButton.action()
    await nextTick()
    await fireEvent.click(screen.getByText('运行中'))
    await waitFor(() => expect(screen.queryByText('plugin:Gamma')).not.toBeInTheDocument())
    expect(screen.getByText('plugin:Alpha')).toBeInTheDocument()
    expect(screen.getByText('plugin:Beta')).toBeInTheDocument()

    installedFilterButton.action()
    await nextTick()
    await fireEvent.click(screen.getByText('有新版本'))
    await waitFor(() => expect(screen.queryByText('plugin:Beta')).not.toBeInTheDocument())
    expect(screen.getByText('plugin:Alpha')).toBeInTheDocument()

    installedFilterButton.action()
    await nextTick()
    await fireEvent.click(screen.getByText('运行中'))
    installedFilterButton.action()
    await nextTick()
    await fireEvent.click(screen.getByText('有新版本'))
    installedFilterButton.action()
    await nextTick()
    const nameInput = screen.getByRole('textbox', { name: '名称' })
    await fireEvent.update(nameInput, 'bet')
    await fireEvent.keyUp(nameInput, { key: 'Enter' })
    expect(screen.getByText('plugin:Beta')).toBeInTheDocument()
    expect(screen.queryByText('plugin:Alpha')).not.toBeInTheDocument()
    expect(screen.queryByText('plugin:Gamma')).not.toBeInTheDocument()
  })

  it('updates search results and refreshes market and sidebar through public callbacks', async () => {
    let marketRequests = 0
    const controller = { close: vi.fn(), id: 1, updateProps: vi.fn() }
    mocks.openSharedDialog.mockReturnValue(controller)
    const { pinia } = await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })],
      market: () => {
        marketRequests += 1
        return [createPlugin({ id: 'Available', plugin_desc: 'Needle', plugin_name: '可安装插件' })]
      },
    })
    await waitForRequestsToFinish()
    const sidebarStore = usePluginSidebarNavStore(pinia)

    getDynamicButtonConfig().onClick()
    const searchEvents = getDialogEvents()
    searchEvents['update:keyword']('needle')
    expect(controller.updateProps).toHaveBeenCalledWith(
      expect.objectContaining({ keyword: 'needle', plugins: [expect.objectContaining({ id: 'Available' })] }),
    )

    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    await waitForRequestsToFinish()
    expect(marketRequests).toBe(1)
    getDynamicMenuItem('dialog.pluginMarketSetting.title').action()
    getDialogEvents().save()
    await waitFor(() => expect(marketRequests).toBe(2))

    const requestsAfterSave = marketRequests
    getDynamicMenuItem('dialog.pluginMarketSetting.title').action()
    expect(mocks.openSharedDialog.mock.calls.at(-1)?.[3]).toEqual({ closeOn: ['close', 'save'] })
    getDialogEvents().changed()
    await waitFor(() => expect(marketRequests).toBeGreaterThan(requestsAfterSave))

    server.use(http.get(apiUrls.install('Available'), () => apiJson(null)))
    await fireEvent.click(screen.getByRole('button', { name: 'installed-Available' }))
    await waitFor(() => expect(sidebarStore.ensureSidebarNav).toHaveBeenCalledWith(true))
    await waitForRequestsToFinish()
  })

  it('moves a market installation to the installed tab and targets its card', async () => {
    const installGate = createDeferred<void>()
    let installed = false
    const target = createPlugin({ id: 'MarketInstall', plugin_name: '市场安装插件' })
    const existing = createPlugin({ id: 'Existing', installed: true, plugin_name: '原有插件', state: true })
    await renderList({
      folders: () => ({ Tools: ['Existing'] }),
      installed: () => (installed ? [existing, { ...target, installed: true }] : [existing]),
      market: () => [target],
    })
    await waitForRequestsToFinish()

    server.use(
      http.get(apiUrls.install('MarketInstall'), async () => {
        await installGate.promise
        installed = true
        return apiJson(null)
      }),
    )

    await fireEvent.click(screen.getByRole('button', { name: 'open-folder-Tools' }))
    getHeaderButton('mdi-filter-multiple-outline').action?.()
    await nextTick()
    await fireEvent.update(screen.getByRole('textbox', { name: '名称' }), '原有')
    await fireEvent.click(screen.getByText('运行中'))
    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    await fireEvent.click(screen.getByRole('button', { name: 'installed-MarketInstall' }))

    await waitFor(() => expect(getHeaderConfig().modelValue.value).toBe('installed'))
    expect(await screen.findByText('plugin:市场安装插件')).toBeInTheDocument()
    expect(screen.getByText('folder:Tools')).toBeInTheDocument()
    expect(document.querySelector('[data-scroll-to-index="1"]')).toBeInTheDocument()
    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    expect(screen.queryByTestId('market-MarketInstall')).not.toBeInTheDocument()

    installGate.resolve()
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('插件 市场安装插件 安装成功！'))
    await waitForRequestsToFinish()

    await waitFor(() => expect(screen.queryByTestId('market-MarketInstall')).not.toBeInTheDocument())
    expect(getHeaderConfig().modelValue.value).toBe('installed')
    expect(screen.getByTestId('plugin-MarketInstall')).toBeInTheDocument()
  })

  it('restores a market plugin after an installation failure', async () => {
    const installGate = createDeferred<void>()
    const target = createPlugin({ id: 'FailedMarketInstall', plugin_name: '失败市场插件' })
    await renderList({ installed: () => [], market: () => [target] })
    await waitForRequestsToFinish()

    server.use(
      http.get(apiUrls.install('FailedMarketInstall'), async () => {
        await installGate.promise
        return HttpResponse.json({ message: '安装失败' }, { status: 500 })
      }),
    )

    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    await fireEvent.click(screen.getByRole('button', { name: 'installed-FailedMarketInstall' }))
    await waitFor(() => expect(getHeaderConfig().modelValue.value).toBe('installed'))

    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    expect(screen.queryByTestId('market-FailedMarketInstall')).not.toBeInTheDocument()

    installGate.resolve()
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByTestId('market-FailedMarketInstall')).toBeInTheDocument())
  })
})

describe('PluginCardListView search installation', () => {
  beforeEach(() => {
    mocks.appMode = false
    mocks.keepAliveHandler = undefined
    mocks.openSharedDialog.mockImplementation(() => ({ close: vi.fn(), id: 1, updateProps: vi.fn() }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('opens the install detail before making a request and preserves install failures', async () => {
    let installRequests = 0
    let mode: 'business' | 'http' = 'business'
    await renderList()
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.install('SearchPlugin'), () => {
        installRequests += 1
        return mode === 'business'
          ? apiFailureJson('Rejected')
          : HttpResponse.json({ message: 'HTTP failure' }, { status: 500 })
      }),
    )

    getDynamicButtonConfig().onClick()
    await getDialogEvents()['open-plugin'](
      createPlugin({
        id: 'SearchPlugin',
        plugin_name: '不兼容插件',
        system_version_compatible: false,
        system_version_message: '版本不兼容',
      }),
    )
    expect(getDialogProps().plugin).toMatchObject({ id: 'SearchPlugin', plugin_name: '不兼容插件' })
    expect(installRequests).toBe(0)
    await getDialogProps().installHandler?.()
    expect(mocks.toastError).toHaveBeenLastCalledWith('版本不兼容')
    expect(installRequests).toBe(0)

    mocks.toastError.mockClear()
    getDynamicButtonConfig().onClick()
    await getDialogEvents()['open-plugin'](createPlugin({ id: 'SearchPlugin', plugin_name: '业务失败插件' }))
    await getDialogProps().installHandler?.()
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
    expect(installRequests).toBe(1)
    expect(mocks.toastSuccess).not.toHaveBeenCalled()

    mocks.toastError.mockClear()
    mode = 'http'
    getDynamicButtonConfig().onClick()
    await getDialogEvents()['open-plugin'](createPlugin({ id: 'SearchPlugin', plugin_name: 'HTTP 失败插件' }))
    await getDialogProps().installHandler?.()
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
    expect(installRequests).toBe(2)
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    await waitForRequestsToFinish()
  })

  it('uses the source-neutral install endpoint and refreshes the list and sidebar after success', async () => {
    let installed = false
    let installUrl: URL | undefined
    const target = createPlugin({
      has_update: true,
      id: 'SearchPlugin',
      plugin_name: '搜索安装插件',
      repo_url: 'https://github.com/example/search-plugin',
    })
    const { pinia } = await renderList({
      installed: () =>
        installed ? [createPlugin({ id: 'SearchPlugin', installed: true, plugin_name: '搜索安装插件' })] : [],
      market: () => [target],
    })
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.install('SearchPlugin'), ({ request }) => {
        installUrl = new URL(request.url)
        installed = true
        return apiJson(null)
      }),
    )
    const sidebarStore = usePluginSidebarNavStore(pinia)

    getDynamicButtonConfig().onClick()
    await getDialogEvents()['open-plugin'](target)
    await getDialogProps().installHandler?.()

    expect(await screen.findByText('plugin:搜索安装插件')).toBeInTheDocument()
    await waitFor(() => expect(sidebarStore.ensureSidebarNav).toHaveBeenCalledWith(true))
    expect(installUrl?.searchParams.has('repo_url')).toBe(false)
    expect(installUrl?.searchParams.get('force')).toBe('true')
    expect(mocks.toastSuccess).toHaveBeenCalledWith('插件 搜索安装插件 安装成功！')
    await waitForRequestsToFinish()
  })

  it('reuses the inspected source snapshot when installing from the detail dialog', async () => {
    let sourceOptionRequests = 0
    let installRequests = 0
    const target = createPlugin({ id: 'InspectedPlugin', plugin_name: '已检查来源插件' })
    const sourceOptions: PluginSourceOptions = {
      plugin_id: 'InspectedPlugin',
      inventory_complete: true,
      selection_status: 'selected',
      selection_reason: '',
      identity: null,
      candidates: [
        {
          source_type: 'official',
          source_key: 'github:jxxghp/moviepilot-plugins',
          repo_url: 'https://github.com/jxxghp/MoviePilot-Plugins',
          package_generation: 'v3',
          plugin_version: '1.0.0',
        },
      ],
    }
    await renderList({
      market: () => [target],
      sourceOptions: () => {
        sourceOptionRequests += 1
        return sourceOptions
      },
    })
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.install('InspectedPlugin'), () => {
        installRequests += 1
        return apiJson(null)
      }),
    )

    getDynamicButtonConfig().onClick()
    await getDialogEvents()['open-plugin'](target)
    await getDialogProps().installHandler?.(undefined, undefined, sourceOptions)

    expect(sourceOptionRequests).toBe(0)
    expect(installRequests).toBe(1)
    expect(getHeaderConfig().modelValue.value).toBe('installed')
    await waitForRequestsToFinish()
  })

  it('keeps a local repository selection on the ordinary install endpoint', async () => {
    let installUrl: URL | undefined
    const localRepoUrl = 'local://ArchiveManager?path=%2Ftmp%2Fplugins&version=v3'
    const target = createPlugin({
      id: 'ArchiveManager',
      plugin_name: '压缩归档',
      is_local: true,
      repo_url: localRepoUrl,
    })
    const sourceOptions: PluginSourceOptions = {
      plugin_id: 'ArchiveManager',
      inventory_complete: true,
      selection_status: 'selected',
      selection_reason: '',
      identity: null,
      candidates: [
        {
          source_type: 'local',
          source_key: null,
          repo_url: localRepoUrl,
          package_generation: 'v3',
          plugin_version: '0.1.1',
        },
      ],
    }
    await renderList({ market: () => [target] })
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.install('ArchiveManager'), ({ request }) => {
        installUrl = new URL(request.url)
        return apiJson(null)
      }),
    )

    getDynamicButtonConfig().onClick()
    await getDialogEvents()['open-plugin'](target)
    await getDialogProps().installHandler?.(undefined, localRepoUrl, sourceOptions)

    await waitFor(() => expect(installUrl?.searchParams.get('repo_url')).toBe(localRepoUrl))
    await waitForRequestsToFinish()
  })

  it('preserves an explicitly confirmed third-party source from the detail dialog', async () => {
    let requestBody: unknown
    let ordinaryInstallRequests = 0
    const target = createPlugin({ id: 'ConfirmedPlugin', plugin_name: '确认来源插件' })
    const sourceOptions: PluginSourceOptions = {
      plugin_id: 'ConfirmedPlugin',
      inventory_complete: true,
      selection_status: 'selected',
      selection_reason: '唯一在线来源',
      identity: null,
      candidates: [
        {
          source_type: 'third_party',
          source_key: 'github:example/plugins',
          repo_url: 'https://github.com/example/plugins',
          package_generation: 'v3',
          plugin_version: '1.0.0',
        },
      ],
    }
    await renderList({ market: () => [target] })
    await waitForRequestsToFinish()
    server.use(
      http.post(apiUrls.sourceBind('ConfirmedPlugin'), async ({ request }) => {
        requestBody = await request.json()
        return apiJson(null)
      }),
      http.get(apiUrls.install('ConfirmedPlugin'), () => {
        ordinaryInstallRequests += 1
        return apiJson(null)
      }),
    )

    getDynamicButtonConfig().onClick()
    await getDialogEvents()['open-plugin'](target)
    await getDialogProps().installHandler?.(undefined, 'https://github.com/example/plugins', sourceOptions)

    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('插件 确认来源插件 安装成功！'))
    expect(requestBody).toEqual({
      force: false,
      repo_url: 'https://github.com/example/plugins',
    })
    expect(ordinaryInstallRequests).toBe(0)
    await waitForRequestsToFinish()
  })

  it('uses the explicitly selected source to reinstall an unbound market plugin', async () => {
    let requestBody: unknown
    const target = createPlugin({ id: 'LegacyPlugin', plugin_name: '存量插件' })
    const sourceOptions: PluginSourceOptions = {
      plugin_id: 'LegacyPlugin',
      inventory_complete: true,
      selection_status: 'incomplete',
      selection_reason: '当前插件尚未绑定仓库',
      identity: {
        plugin_id: 'LegacyPlugin',
        trusted_source_type: 'unknown',
        trusted_source_key: null,
        binding_basis: 'legacy_unbound',
        payload_source_type: 'unknown',
        payload_source_key: null,
        revision: 2,
      },
      candidates: [
        {
          source_type: 'third_party',
          source_key: 'github:example/plugins',
          repo_url: 'https://github.com/example/plugins',
          package_generation: 'v3',
          plugin_version: '1.0.0',
        },
      ],
    }
    await renderList({ market: () => [target] })
    await waitForRequestsToFinish()
    server.use(
      http.post(apiUrls.sourceBind('LegacyPlugin'), async ({ request }) => {
        requestBody = await request.json()
        return apiJson(null)
      }),
    )

    getDynamicButtonConfig().onClick()
    await getDialogEvents()['open-plugin'](target)
    await getDialogProps().installHandler?.(undefined, 'https://github.com/example/plugins', sourceOptions)

    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('插件 存量插件 安装成功！'))
    expect(requestBody).toEqual({
      force: false,
      repo_url: 'https://github.com/example/plugins',
    })
    await waitForRequestsToFinish()
  })

  it('opens source selection instead of silently installing a conflicting plugin ID', async () => {
    let installRequests = 0
    const target = createPlugin({ id: 'ConflictPlugin', plugin_name: '重名插件' })
    await renderList({
      market: () => [target],
      sourceOptions: pluginId => ({
        plugin_id: pluginId,
        inventory_complete: true,
        selection_status: 'conflict',
        selection_reason: '该插件存在多个在线来源，请确认来源后安装。',
        identity: null,
        candidates: [
          {
            source_type: 'official',
            source_key: 'github:jxxghp/moviepilot-plugins',
            repo_url: 'https://github.com/jxxghp/MoviePilot-Plugins',
            package_generation: 'v3',
            plugin_version: '1.0.0',
          },
          {
            source_type: 'third_party',
            source_key: 'github:example/plugins',
            repo_url: 'https://github.com/example/plugins',
            package_generation: 'v3',
            plugin_version: '2.0.0',
          },
        ],
      }),
    })
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.install('ConflictPlugin'), () => {
        installRequests += 1
        return apiJson(null)
      }),
    )

    getHeaderConfig().modelValue.value = 'market'
    await nextTick()
    await fireEvent.click(screen.getByRole('button', { name: 'installed-ConflictPlugin' }))

    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalled())
    expect(getDialogProps().plugin).toMatchObject({ id: 'ConflictPlugin' })
    expect(installRequests).toBe(0)
    expect(getHeaderConfig().modelValue.value).toBe('market')
  })

  it('keeps installation running across navigation and reports success when it completes', async () => {
    const installGate = createDeferred<void>()
    const installStarted = createDeferred<void>()
    let installed = false
    const target = createPlugin({ id: 'PendingPlugin', plugin_name: '后台安装插件' })
    await renderList({
      installed: () =>
        installed
          ? [
              createPlugin({
                id: 'PendingPlugin',
                installed: true,
                plugin_name: '后台安装插件',
                runtime_status: 'active',
              }),
            ]
          : [],
      market: () => [target],
    })
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.install('PendingPlugin'), async () => {
        installed = true
        installStarted.resolve()
        await installGate.promise
        return apiJson(null)
      }),
    )

    getDynamicButtonConfig().onClick()
    await getDialogEvents()['open-plugin'](target)
    void getDialogProps().installHandler?.()

    expect(await screen.findByText('plugin:后台安装插件')).toBeInTheDocument()
    expect(document.querySelector('[data-scroll-to-index="0"]')).toBeInTheDocument()
    expect(screen.getByLabelText('runtime-PendingPlugin')).toBeEmptyDOMElement()
    expect(screen.getByLabelText('settling-PendingPlugin')).toHaveTextContent('true')
    expect(screen.getByLabelText('installing-PendingPlugin')).toHaveTextContent('true')
    expect(mocks.toastSuccess).not.toHaveBeenCalled()

    await installStarted.promise
    setNavigatingState(true)
    setNavigatingState(false)
    expect(mocks.toastError).not.toHaveBeenCalled()
    await mocks.keepAliveHandler?.({ silent: true })
    expect(screen.getByLabelText('installing-PendingPlugin')).toHaveTextContent('true')
    expect(mocks.toastSuccess).not.toHaveBeenCalled()

    installGate.resolve()
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('插件 后台安装插件 安装成功！'))
    await waitFor(() => expect(screen.getByLabelText('runtime-PendingPlugin')).toHaveTextContent('active'))
    await waitFor(() => expect(screen.getByLabelText('installing-PendingPlugin')).toHaveTextContent('false'))
    await waitForRequestsToFinish()
  })

  it('shows a per-plugin updating state, warns about restart, and clears the consumed update marker', async () => {
    const updateGate = createDeferred<void>()
    const updateStarted = createDeferred<void>()
    let installedVersion = '1.0.0'
    const target = createPlugin({
      has_update: true,
      id: 'NativeUpdatePlugin',
      installed: true,
      plugin_name: '原生更新插件',
      plugin_version: '2.0.0',
    })
    await renderList({
      installed: () => [
        createPlugin({
          id: 'NativeUpdatePlugin',
          installed: true,
          plugin_name: '原生更新插件',
          plugin_version: installedVersion,
          runtime_status: 'active',
        }),
      ],
      market: () => [target],
    })
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.install('NativeUpdatePlugin'), async () => {
        updateStarted.resolve()
        await updateGate.promise
        installedVersion = '2.0.0'
        return apiJson({ restart_required: true })
      }),
    )

    expect(screen.getByLabelText('update-NativeUpdatePlugin')).toHaveTextContent('true')
    await fireEvent.click(screen.getByRole('button', { name: 'update-plugin-NativeUpdatePlugin' }))
    await updateStarted.promise

    expect(screen.getByLabelText('installing-NativeUpdatePlugin')).toHaveTextContent('true')
    expect(screen.getByLabelText('updating-NativeUpdatePlugin')).toHaveTextContent('true')
    expect(mocks.toastWarning).not.toHaveBeenCalled()

    updateGate.resolve()
    await waitFor(() =>
      expect(mocks.toastWarning).toHaveBeenCalledWith('插件 原生更新插件 已更新，重启 MoviePilot 后完成依赖更新'),
    )
    await waitFor(() => expect(screen.getByLabelText('update-NativeUpdatePlugin')).toHaveTextContent('false'))
    await waitFor(() => expect(screen.getByLabelText('installing-NativeUpdatePlugin')).toHaveTextContent('false'))
    expect(screen.getByLabelText('updating-NativeUpdatePlugin')).toHaveTextContent('false')
    await waitForRequestsToFinish()
  })

  it('reports an update failure for an installed plugin', async () => {
    const target = createPlugin({
      has_update: true,
      id: 'FailedUpdatePlugin',
      installed: true,
      plugin_name: '更新失败插件',
      plugin_version: '2.0.0',
    })
    await renderList({
      installed: () => [target],
      market: () => [target],
    })
    await waitForRequestsToFinish()
    server.use(http.get(apiUrls.install('FailedUpdatePlugin'), () => apiFailureJson('依赖更新失败')))

    await fireEvent.click(screen.getByRole('button', { name: 'update-plugin-FailedUpdatePlugin' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('插件 更新失败插件 更新失败：依赖更新失败'))
    expect(mocks.toastError).not.toHaveBeenCalledWith(expect.stringContaining('安装失败'))
    await waitForRequestsToFinish()
  })

  it('blocks an installed update when the market entry reports a runtime incompatibility', async () => {
    let installRequests = 0
    await renderList({
      installed: () => [
        createPlugin({
          id: 'RuntimeBlockedPlugin',
          installed: true,
          plugin_name: '运行时不兼容插件',
          plugin_version: '1.0.0',
        }),
      ],
      market: () => [
        createPlugin({
          has_update: true,
          id: 'RuntimeBlockedPlugin',
          installed: true,
          plugin_name: '运行时不兼容插件',
          plugin_version: '2.0.0',
          runtime_compatible: false,
          runtime_message: '插件声明不支持 free-threaded 运行时（v3t）',
        }),
      ],
    })
    await waitFor(() => expect(screen.getByLabelText('update-RuntimeBlockedPlugin')).toHaveTextContent('true'))
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.install('RuntimeBlockedPlugin'), () => {
        installRequests += 1
        return apiJson({})
      }),
    )

    await fireEvent.click(screen.getByRole('button', { name: 'update-plugin-RuntimeBlockedPlugin' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('插件声明不支持 free-threaded 运行时（v3t）'))
    expect(installRequests).toBe(0)
    await waitForRequestsToFinish()
  })

  it('keeps the installed runtime verdict when the market entry omits the runtime fields', async () => {
    let installRequests = 0
    await renderList({
      installed: () => [
        createPlugin({
          id: 'RuntimeKnownPlugin',
          installed: true,
          plugin_name: '已知不兼容插件',
          plugin_version: '1.0.0',
          runtime_compatible: false,
        }),
      ],
      market: () => [
        createPlugin({
          has_update: true,
          id: 'RuntimeKnownPlugin',
          installed: true,
          plugin_name: '已知不兼容插件',
          plugin_version: '2.0.0',
        }),
      ],
    })
    await waitFor(() => expect(screen.getByLabelText('update-RuntimeKnownPlugin')).toHaveTextContent('true'))
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.install('RuntimeKnownPlugin'), () => {
        installRequests += 1
        return apiJson({})
      }),
    )

    await fireEvent.click(screen.getByRole('button', { name: 'update-plugin-RuntimeKnownPlugin' }))

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith('插件声明不支持 free-threaded 运行时（v3t），无法安装'),
    )
    expect(installRequests).toBe(0)
    await waitForRequestsToFinish()
  })

  it('deduplicates concurrent installation requests for the same plugin', async () => {
    const installGate = createDeferred<void>()
    let installRequests = 0
    const target = createPlugin({ id: 'DuplicatePlugin', plugin_name: '重复安装插件' })
    await renderList({ market: () => [target] })
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.install('DuplicatePlugin'), async () => {
        installRequests += 1
        await installGate.promise
        return apiJson(null)
      }),
    )

    getDynamicButtonConfig().onClick()
    await getDialogEvents()['open-plugin'](target)
    const install = getDialogProps().installHandler
    if (!install) throw new Error('未打开插件安装操作')
    void install()
    void install()

    await waitFor(() => expect(installRequests).toBe(1))
    installGate.resolve()
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('插件 重复安装插件 安装成功！'))
    await waitForRequestsToFinish()
  })

  it('shows installation failure before a slow rollback refresh completes', async () => {
    const refreshGate = createDeferred<Plugin[]>()
    let firstInstalledRequest = true
    const target = createPlugin({ id: 'SlowRollbackPlugin', plugin_name: '慢回滚插件' })
    await renderList({
      installed: () => {
        if (firstInstalledRequest) {
          firstInstalledRequest = false
          return []
        }
        return refreshGate.promise
      },
      market: () => [target],
    })
    await waitForRequestsToFinish()
    server.use(http.get(apiUrls.install('SlowRollbackPlugin'), () => apiFailureJson('依赖安装失败')))

    getDynamicButtonConfig().onClick()
    await getDialogEvents()['open-plugin'](target)
    void getDialogProps().installHandler?.()

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
    expect(getActiveRequestsCount()).toBeGreaterThan(0)
    refreshGate.resolve([])
    await waitForRequestsToFinish()
  })

  it('rolls back only the failed optimistic plugin card', async () => {
    const stable = createPlugin({ id: 'StablePlugin', installed: true, plugin_name: '稳定插件' })
    const target = createPlugin({ id: 'FailedPlugin', plugin_name: '失败插件' })
    await renderList({ installed: () => [stable], market: () => [target] })
    await waitForRequestsToFinish()
    server.use(http.get(apiUrls.install('FailedPlugin'), () => apiFailureJson('依赖安装失败')))

    getDynamicButtonConfig().onClick()
    await getDialogEvents()['open-plugin'](target)
    void getDialogProps().installHandler?.()

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
    expect(screen.getByText('plugin:稳定插件')).toBeInTheDocument()
    expect(screen.queryByText('plugin:失败插件')).not.toBeInTheDocument()
    await waitForRequestsToFinish()
  })

  it('shows the installed card as busy and deduplicates a repository change', async () => {
    const sourceGate = createDeferred<void>()
    const sourceStarted = createDeferred<void>()
    let sourceRequests = 0
    let requestBody: unknown
    const target = createPlugin({ id: 'SourcePlugin', installed: true, plugin_name: '换仓插件' })
    let installedRequests = 0
    const { pinia } = await renderList({
      installed: () => {
        installedRequests += 1
        return [target]
      },
    })
    await waitForRequestsToFinish()
    const installedRequestsBeforeChange = installedRequests
    const runtimeStore = usePluginRuntimeStore(pinia)
    const sidebarStore = usePluginSidebarNavStore(pinia)
    server.use(
      http.post(apiUrls.sourceChange('SourcePlugin'), async ({ request }) => {
        sourceRequests += 1
        requestBody = await request.json()
        sourceStarted.resolve()
        await sourceGate.promise
        return apiJson(null)
      }),
    )

    const changeButton = screen.getByRole('button', { name: 'change-source-SourcePlugin' })
    await fireEvent.click(changeButton)
    await fireEvent.click(changeButton)
    await sourceStarted.promise

    expect(sourceRequests).toBe(1)
    expect(requestBody).toEqual({
      expected_revision: 7,
      repo_url: 'https://github.com/example/target',
    })
    expect(screen.getByLabelText('installing-SourcePlugin')).toHaveTextContent('true')

    sourceGate.resolve()
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('插件 换仓插件 的仓库已更换'))
    await waitFor(() => expect(screen.getByLabelText('installing-SourcePlugin')).toHaveTextContent('false'))
    expect(installedRequests).toBeGreaterThan(installedRequestsBeforeChange)
    expect(runtimeStore.refresh).toHaveBeenCalled()
    expect(sidebarStore.ensureSidebarNav).toHaveBeenCalledWith(true)
    await waitForRequestsToFinish()
  })

  it('runs an initial repository binding through the same installed-card transaction', async () => {
    let requestBody: unknown
    const target = createPlugin({ id: 'BindingPlugin', installed: true, plugin_name: '待绑定插件' })
    await renderList({ installed: () => [target] })
    await waitForRequestsToFinish()
    server.use(
      http.post(apiUrls.sourceBind('BindingPlugin'), async ({ request }) => {
        requestBody = await request.json()
        return apiJson(null)
      }),
    )

    await fireEvent.click(screen.getByRole('button', { name: 'bind-source-BindingPlugin' }))

    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('插件 待绑定插件 已绑定仓库'))
    expect(requestBody).toEqual({
      force: true,
      repo_url: 'https://github.com/example/target',
    })
    await waitFor(() => expect(screen.getByLabelText('installing-BindingPlugin')).toHaveTextContent('false'))
    await waitForRequestsToFinish()
  })

  it('clears the installed card state when a repository change rolls back', async () => {
    const target = createPlugin({ id: 'FailedSourcePlugin', installed: true, plugin_name: '换仓失败插件' })
    let installedRequests = 0
    await renderList({
      installed: () => {
        installedRequests += 1
        return [target]
      },
    })
    await waitForRequestsToFinish()
    const installedRequestsBeforeChange = installedRequests
    server.use(http.post(apiUrls.sourceChange('FailedSourcePlugin'), () => apiFailureJson('目标仓库不可用')))

    await fireEvent.click(screen.getByRole('button', { name: 'change-source-FailedSourcePlugin' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('插件 换仓失败插件 更换仓库失败：目标仓库不可用'))
    expect(screen.getByText('plugin:换仓失败插件')).toBeInTheDocument()
    expect(screen.getByLabelText('installing-FailedSourcePlugin')).toHaveTextContent('false')
    await waitFor(() => expect(installedRequests).toBeGreaterThan(installedRequestsBeforeChange))
    await waitForRequestsToFinish()
  })
})

describe('PluginCardListView update browsing context', () => {
  beforeEach(() => {
    mocks.appMode = false
    mocks.keepAliveHandler = undefined
    mocks.openSharedDialog.mockImplementation(() => ({ close: vi.fn(), id: 1, updateProps: vi.fn() }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  /** 通过页面注册的公开操作打开已安装插件筛选菜单。 */
  async function openInstalledFilterMenu() {
    const button = getHeaderConfig().appendButtons.find(button => button.dataAttr === 'installed-filter-btn')
    if (!button?.action) throw new Error('未注册已安装过滤操作')
    button.action()
    await nextTick()
  }

  it.each([
    { appMode: false, succeeds: true },
    { appMode: false, succeeds: false },
    { appMode: true, succeeds: true },
    { appMode: true, succeeds: false },
  ])(
    'keeps the folder, filters, order and scroll during an update ($appMode, $succeeds)',
    async ({ appMode, succeeds }) => {
      mocks.appMode = appMode
      const updateGate = createDeferred<void>()
      const updateStarted = createDeferred<void>()
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
      let scrollTop = 950
      vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollTop)
      const target = createPlugin({ id: 'Target', installed: true, plugin_name: 'Folder target', state: true })
      const sibling = createPlugin({ id: 'Sibling', installed: true, plugin_name: 'Folder sibling', state: true })
      const stopped = createPlugin({ id: 'Stopped', installed: true, plugin_name: 'Stopped', state: false })
      let updated = false
      await renderList({
        folders: () => ({ Tools: ['Target', 'Sibling', 'Stopped'] }),
        installed: () => [target, sibling, stopped],
        market: () => (updated ? [] : [{ ...target, has_update: true }]),
      })
      await waitForRequestsToFinish()
      server.use(
        http.get(apiUrls.install('Target'), async () => {
          updateStarted.resolve()
          await updateGate.promise
          updated = succeeds
          return succeeds ? apiJson(null) : apiFailureJson('更新失败')
        }),
      )

      await fireEvent.click(screen.getByRole('button', { name: 'open-folder-Tools' }))
      await openInstalledFilterMenu()
      await fireEvent.update(screen.getByRole('textbox', { name: '名称' }), 'Folder')
      await fireEvent.click(screen.getByText('运行中'))
      const expectedLabels = ['plugin:Folder target', 'plugin:Folder sibling']
      expect(getInstalledLabels()).toEqual(expectedLabels)
      scrollTo.mockClear()

      await fireEvent.click(screen.getByRole('button', { name: 'update-plugin-Target' }))
      await updateStarted.promise
      try {
        expect(getInstalledLabels()).toEqual(expectedLabels)
        expect(screen.getByLabelText('updating-Target')).toHaveTextContent('true')
        expect(screen.queryByText('folder:Tools')).not.toBeInTheDocument()
        expect(scrollTo).not.toHaveBeenCalled()
      } finally {
        updateGate.resolve()
        await waitForRequestsToFinish()
      }

      await waitFor(() => expect(screen.getByLabelText('updating-Target')).toHaveTextContent('false'))
      await waitForRequestsToFinish()
      expect(getInstalledLabels()).toEqual(expectedLabels)
      expect(screen.getByLabelText('update-Target')).toHaveTextContent(String(!succeeds))
      expect(succeeds ? mocks.toastSuccess : mocks.toastError).toHaveBeenCalled()
      expect(scrollTo).not.toHaveBeenCalled()
      await openInstalledFilterMenu()
      expect(screen.getByRole('textbox', { name: '名称' })).toHaveValue('Folder')
      await fireEvent.keyUp(screen.getByRole('textbox', { name: '名称' }), { key: 'Enter' })

      getHeaderConfig().modelValue.value = 'market'
      await nextTick()
      scrollTop = 2800
      getHeaderConfig().modelValue.value = 'installed'
      await nextTick()
      await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith({ behavior: 'auto', top: 950 }))
    },
  )

  it.each([
    { destination: 'folder', succeeds: true },
    { destination: 'folder', succeeds: false },
    { destination: 'market', succeeds: true },
    { destination: 'market', succeeds: false },
  ])('respects navigation to $destination before an update finishes ($succeeds)', async ({ destination, succeeds }) => {
    const updateGate = createDeferred<void>()
    const updateStarted = createDeferred<void>()
    const target = createPlugin({ id: 'Target', installed: true, plugin_name: 'Target' })
    await renderList({
      folders: () => ({ Tools: ['Target'], Other: ['Sibling'] }),
      installed: () => [target, createPlugin({ id: 'Sibling', installed: true, plugin_name: 'Sibling' })],
      market: () => [{ ...target, has_update: true }],
    })
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.install('Target'), async () => {
        updateStarted.resolve()
        await updateGate.promise
        return succeeds ? apiJson(null) : apiFailureJson('更新失败')
      }),
    )

    await fireEvent.click(screen.getByRole('button', { name: 'open-folder-Tools' }))
    await fireEvent.click(screen.getByRole('button', { name: 'update-plugin-Target' }))
    await updateStarted.promise
    await getHeaderButton('mdi-arrow-left').action?.()
    await nextTick()
    await fireEvent.click(screen.getByRole('button', { name: 'open-folder-Other' }))
    await openInstalledFilterMenu()
    await fireEvent.update(screen.getByRole('textbox', { name: '名称' }), 'Sibling')
    await fireEvent.keyUp(screen.getByRole('textbox', { name: '名称' }), { key: 'Enter' })
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    if (destination === 'market') {
      getHeaderConfig().modelValue.value = 'market'
      await waitFor(() => expect(scrollTo).toHaveBeenCalled())
    }
    scrollTo.mockClear()

    updateGate.resolve()
    await waitFor(() => expect(succeeds ? mocks.toastSuccess : mocks.toastError).toHaveBeenCalled())
    await waitForRequestsToFinish()

    expect(getHeaderConfig().modelValue.value).toBe(destination === 'market' ? 'market' : 'installed')
    expect(getInstalledLabels()).toEqual(['plugin:Sibling'])
    expect(scrollTo).not.toHaveBeenCalled()
    if (destination === 'market') {
      getHeaderConfig().modelValue.value = 'installed'
      await nextTick()
    }
    await openInstalledFilterMenu()
    expect(screen.getByRole('textbox', { name: '名称' })).toHaveValue('Sibling')
  })

  it('keeps the top-level card order without requesting scroll-to-card during an update', async () => {
    const updateGate = createDeferred<void>()
    const updateStarted = createDeferred<void>()
    const target = createPlugin({ id: 'Target', installed: true, plugin_name: 'Target' })
    await renderList({
      installed: () => [target, createPlugin({ id: 'Sibling', installed: true, plugin_name: 'Sibling' })],
      market: () => [{ ...target, has_update: true }],
    })
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.install('Target'), async () => {
        updateStarted.resolve()
        await updateGate.promise
        return apiJson(null)
      }),
    )
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})

    await fireEvent.click(screen.getByRole('button', { name: 'update-plugin-Target' }))
    await updateStarted.promise
    try {
      expect(getInstalledLabels()).toEqual(['plugin:Target', 'plugin:Sibling'])
      expect(document.querySelector('[data-scroll-to-index]')).toHaveAttribute('data-scroll-to-index', '')
      expect(scrollTo).not.toHaveBeenCalled()
    } finally {
      updateGate.resolve()
      await waitForRequestsToFinish()
    }
    expect(getInstalledLabels()).toEqual(['plugin:Target', 'plugin:Sibling'])
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it.each([true, false])('keeps the update filter after an update finishes (success: %s)', async succeeds => {
    const target = createPlugin({ id: 'Target', installed: true, plugin_name: 'Target' })
    const sibling = createPlugin({ id: 'Sibling', installed: true, plugin_name: 'Sibling' })
    await renderList({
      folders: () => ({ Tools: ['Target', 'Sibling'] }),
      installed: () => [target, sibling],
      market: () => [{ ...target, has_update: true }],
    })
    await waitForRequestsToFinish()
    server.use(http.get(apiUrls.install('Target'), () => (succeeds ? apiJson(null) : apiFailureJson('更新失败'))))

    await fireEvent.click(screen.getByRole('button', { name: 'open-folder-Tools' }))
    await openInstalledFilterMenu()
    await fireEvent.click(screen.getByText('有新版本'))
    expect(screen.queryByTestId('plugin-Sibling')).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'update-plugin-Target' }))
    await waitFor(() => expect(succeeds ? mocks.toastSuccess : mocks.toastError).toHaveBeenCalled())
    await waitForRequestsToFinish()

    expect(screen.queryByTestId('plugin-Sibling')).not.toBeInTheDocument()
    expect(screen.queryByText('folder:Tools')).not.toBeInTheDocument()
    expect(getInstalledLabels()).toEqual(succeeds ? [] : ['plugin:Target'])
    await openInstalledFilterMenu()
    await fireEvent.click(screen.getByText('有新版本'))
    expect(getInstalledLabels()).toEqual(['plugin:Target', 'plugin:Sibling'])
  })
})

describe('PluginCardListView folders and persistence', () => {
  beforeEach(() => {
    mocks.appMode = false
    mocks.keepAliveHandler = undefined
    mocks.openSharedDialog.mockImplementation(() => ({ close: vi.fn(), id: 1, updateProps: vi.fn() }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('normalizes legacy folders and mixed PluginOrder while preserving the configured order', async () => {
    await renderList({
      folders: () => ({
        Legacy: ['Installed-B'],
        Modern: { color: '#00ff00', order: 0, plugins: ['Installed-A'], showIcon: false },
      }),
      installed: () => [
        createPlugin({ id: 'Installed-A', installed: true, plugin_name: '插件 A' }),
        createPlugin({ id: 'Installed-B', installed: true, plugin_name: '插件 B' }),
        createPlugin({ id: 'Installed-C', installed: true, plugin_name: '插件 C' }),
      ],
      order: [
        { id: 'Modern', order: 0, type: 'folder' },
        { id: 'Installed-C', order: 1, type: 'plugin' },
        { id: 'Legacy', order: 2, type: 'folder' },
      ],
    })

    await waitFor(() => expect(screen.getByText('folder:Modern')).toBeInTheDocument())
    const labels = [...document.querySelectorAll('[data-testid^="folder-"], [data-testid^="plugin-"]')].map(
      node => node.querySelector('span')?.textContent,
    )
    expect(labels.slice(0, 3)).toEqual(['folder:Modern', 'plugin:插件 C', 'folder:Legacy'])
    expect(screen.queryByText('plugin:插件 A')).not.toBeInTheDocument()
    expect(screen.queryByText('plugin:插件 B')).not.toBeInTheDocument()
    await waitForRequestsToFinish()
  })

  it('normalizes the legacy PluginOrder string array', async () => {
    await renderList({
      installed: () => [
        createPlugin({ id: 'Plugin-A', installed: true, plugin_name: '插件 A' }),
        createPlugin({ id: 'Plugin-B', installed: true, plugin_name: '插件 B' }),
      ],
      order: ['Plugin-B', 'Plugin-A'],
    })

    await screen.findByText('plugin:插件 B')
    expect(getInstalledLabels().slice(0, 2)).toEqual(['plugin:插件 B', 'plugin:插件 A'])
    await waitForRequestsToFinish()
  })

  it('rolls back a new folder and reports failure when persistence returns success false', async () => {
    mocks.appMode = true
    await renderList({
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '已安装插件' })],
    })
    await screen.findByText('plugin:已安装插件')
    await waitForRequestsToFinish()
    server.use(http.post(apiUrls.createFolder('失败文件夹'), () => apiFailureJson('保存被拒绝')))

    getDynamicMenuItem('plugin.newFolder').action()
    const events = getDialogEvents()
    events['update:name']('失败文件夹')
    await events.create()

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(screen.queryByText('folder:失败文件夹')).not.toBeInTheDocument()
    await waitForRequestsToFinish()
  })

  it('validates a new folder and persists a unique trimmed name', async () => {
    mocks.appMode = true
    await renderList({ folders: () => ({ Existing: [] }) })
    await screen.findByText('folder:Existing')
    await waitForRequestsToFinish()
    getDynamicMenuItem('plugin.newFolder').action()
    const events = getDialogEvents()
    events['update:name']('   ')
    await events.create()
    expect(mocks.toastError).toHaveBeenLastCalledWith('文件夹名称不能为空')

    events['update:name']('Existing')
    await events.create()
    expect(mocks.toastError).toHaveBeenLastCalledWith('文件夹已存在')

    events['update:name']('  New Folder  ')
    await events.create()
    expect(await screen.findByText('folder:New Folder')).toBeInTheDocument()
    expect(mocks.toastSuccess).toHaveBeenLastCalledWith('文件夹创建成功')
  })

  it('persists folder appearance, rename, and deletion on successful responses', async () => {
    await renderList({
      folders: () => ({ Tools: { color: '#00ff00', order: 0, plugins: ['Installed'] } }),
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '文件夹插件' })],
    })
    await screen.findByText('folder:Tools')
    await waitForRequestsToFinish()
    await fireEvent.click(screen.getByRole('button', { name: 'configure-folder-Tools' }))
    await waitFor(() => expect(screen.getByLabelText('folder-color-Tools')).toHaveTextContent('#ff0000'))
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('文件夹设置已保存'))

    await fireEvent.click(screen.getByRole('button', { name: 'rename-folder-Tools' }))
    expect(await screen.findByText('folder:Tools-renamed')).toBeInTheDocument()
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('文件夹重命名成功'))

    await fireEvent.click(screen.getByRole('button', { name: 'delete-folder-Tools-renamed' }))
    await waitFor(() => expect(screen.queryByText('folder:Tools-renamed')).not.toBeInTheDocument())
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('文件夹删除成功'))
    expect(screen.getByText('plugin:文件夹插件')).toBeInTheDocument()
  })

  it('rolls back appearance, rename, and deletion on business or HTTP failures', async () => {
    await renderList({
      folders: () => ({ Tools: { color: '#00ff00', order: 0, plugins: ['Installed'] } }),
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '文件夹插件' })],
    })
    await screen.findByText('folder:Tools')
    await waitForRequestsToFinish()
    server.use(
      http.patch(apiUrls.updateFolder('Tools'), () => apiFailureJson('Rejected')),
      http.delete(apiUrls.deleteFolder('Tools'), () => HttpResponse.json({ message: 'HTTP failure' }, { status: 500 })),
    )

    await fireEvent.click(screen.getByRole('button', { name: 'configure-folder-Tools' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(1))
    expect(screen.getByLabelText('folder-color-Tools')).toHaveTextContent('#00ff00')

    await fireEvent.click(screen.getByRole('button', { name: 'rename-folder-Tools' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(2))
    expect(screen.getByText('folder:Tools')).toBeInTheDocument()
    expect(screen.queryByText('folder:Tools-renamed')).not.toBeInTheDocument()

    await fireEvent.click(screen.getByRole('button', { name: 'delete-folder-Tools' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(3))
    expect(screen.getByText('folder:Tools')).toBeInTheDocument()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it('reloads folder and user-order facts when rename succeeds before order persistence fails', async () => {
    let foldersState: JsonBodyType = { Tools: { plugins: [], color: '#00ff00' } }
    const persistedOrder = [{ id: 'Tools', order: 0, type: 'folder' }]
    await renderList({
      folders: () => foldersState,
      order: persistedOrder,
    })
    await screen.findByText('folder:Tools')
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.order, () => apiJson({ value: persistedOrder })),
      http.patch(apiUrls.updateFolder('Tools'), async ({ request }) => {
        const body = (await request.json()) as { new_name?: string }
        foldersState = { 'Tools-renamed': { plugins: [], color: '#00ff00' } }
        expect(body).toEqual({ new_name: 'Tools-renamed' })
        return apiJson(null)
      }),
      http.post(apiUrls.order, () => apiFailureJson('Order rejected')),
    )

    await fireEvent.click(screen.getByRole('button', { name: 'rename-folder-Tools' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('重命名文件夹失败'))
    expect(await screen.findByText('folder:Tools-renamed')).toBeInTheDocument()
    expect(screen.queryByText('folder:Tools')).not.toBeInTheDocument()
  })

  it('rolls back a failed removal and persists a later removal from a folder', async () => {
    let saveSucceeds = false
    await renderList({
      folders: () => ({ Tools: ['Installed'] }),
      installed: () => [createPlugin({ id: 'Installed', installed: true, plugin_name: '文件夹插件' })],
    })
    await screen.findByText('folder:Tools')
    await waitForRequestsToFinish()
    server.use(
      http.delete(apiUrls.assignFolderPlugin('Tools', 'Installed'), () =>
        saveSucceeds ? apiJson(null) : HttpResponse.json({ message: 'Rejected' }, { status: 500 }),
      ),
    )

    await fireEvent.click(screen.getByRole('button', { name: 'open-folder-Tools' }))
    expect(await screen.findByText('plugin:文件夹插件')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'remove-plugin-Installed' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
    expect(screen.getByText('plugin:文件夹插件')).toBeInTheDocument()

    saveSucceeds = true
    await fireEvent.click(screen.getByRole('button', { name: 'remove-plugin-Installed' }))
    await waitFor(() => expect(screen.queryByText('plugin:文件夹插件')).not.toBeInTheDocument())
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('插件已移出文件夹'))
  })

  it('rolls back mixed order failures and persists a later successful order', async () => {
    let orderSucceeds = false
    let savedOrder: unknown
    await renderList({
      folders: () => ({ Tools: [] }),
      installed: () => [
        createPlugin({ id: 'Plugin-A', installed: true, plugin_name: '插件 A' }),
        createPlugin({ id: 'Plugin-B', installed: true, plugin_name: '插件 B' }),
      ],
      order: [
        { id: 'Plugin-A', order: 0, type: 'plugin' },
        { id: 'Tools', order: 1, type: 'folder' },
        { id: 'Plugin-B', order: 2, type: 'plugin' },
      ],
    })
    await screen.findByText('folder:Tools')
    await waitForRequestsToFinish()
    server.use(
      http.post(apiUrls.order, async ({ request }) => {
        savedOrder = await request.json()
        return orderSucceeds ? apiJson(null) : apiFailureJson('Rejected')
      }),
    )

    getHeaderButton('mdi-sort-variant').action?.()
    await nextTick()
    expect(getInstalledLabels().slice(0, 3)).toEqual(['plugin:插件 A', 'folder:Tools', 'plugin:插件 B'])
    await fireEvent.click(screen.getByRole('button', { name: 'reverse-plugin-order' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
    expect(getInstalledLabels().slice(0, 3)).toEqual(['plugin:插件 A', 'folder:Tools', 'plugin:插件 B'])

    orderSucceeds = true
    await fireEvent.click(screen.getByRole('button', { name: 'reverse-plugin-order' }))
    await waitFor(() =>
      expect(getInstalledLabels().slice(0, 3)).toEqual(['plugin:插件 B', 'folder:Tools', 'plugin:插件 A']),
    )
    expect(savedOrder).toEqual([
      { id: 'Plugin-B', order: 0, type: 'plugin' },
      { id: 'Tools', order: 1, type: 'folder' },
      { id: 'Plugin-A', order: 2, type: 'plugin' },
    ])
    await waitForRequestsToFinish()
  })

  it('persists mixed ordering without rewriting the folder snapshot', async () => {
    let persistedOrder: unknown[] = [
      { id: 'Plugin-A', order: 0, type: 'plugin' },
      { id: 'Tools', order: 1, type: 'folder' },
      { id: 'Plugin-B', order: 2, type: 'plugin' },
    ]
    let folderWrites = 0
    await renderList({
      folders: () => ({ Tools: [] }),
      installed: () => [
        createPlugin({ id: 'Plugin-A', installed: true, plugin_name: '插件 A' }),
        createPlugin({ id: 'Plugin-B', installed: true, plugin_name: '插件 B' }),
      ],
      order: persistedOrder,
    })
    await screen.findByText('folder:Tools')
    await waitForRequestsToFinish()
    server.use(
      http.post(apiUrls.order, async ({ request }) => {
        persistedOrder = (await request.json()) as unknown[]
        return apiJson(null)
      }),
      http.post(apiUrls.folders, () => {
        folderWrites += 1
        return apiFailureJson('整表保存不应发生')
      }),
    )

    getHeaderButton('mdi-sort-variant').action?.()
    await nextTick()
    await fireEvent.click(screen.getByRole('button', { name: 'reverse-plugin-order' }))

    await waitFor(() =>
      expect(getInstalledLabels().slice(0, 3)).toEqual(['plugin:插件 B', 'folder:Tools', 'plugin:插件 A']),
    )
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(folderWrites).toBe(0)
    expect(getInstalledLabels().slice(0, 3)).toEqual(['plugin:插件 B', 'folder:Tools', 'plugin:插件 A'])
    await waitFor(() =>
      expect(persistedOrder).toEqual([
        { id: 'Plugin-B', order: 0, type: 'plugin' },
        { id: 'Tools', order: 1, type: 'folder' },
        { id: 'Plugin-A', order: 2, type: 'plugin' },
      ]),
    )
    await waitForRequestsToFinish()
  })

  it('reloads both ordering sources when an internal folder sort is only partially persisted', async () => {
    let persistedOrder: unknown[] = [
      { id: 'Tools', order: 0, type: 'folder' },
      { id: 'Plugin-A', order: 0.1, type: 'plugin' },
      { id: 'Plugin-B', order: 0.2, type: 'plugin' },
    ]
    let folderReads = 0
    let orderReads = 0
    await renderList({
      folders: () => ({ Tools: ['Plugin-A', 'Plugin-B'] }),
      installed: () => [
        createPlugin({ id: 'Plugin-A', installed: true, plugin_name: '插件 A' }),
        createPlugin({ id: 'Plugin-B', installed: true, plugin_name: '插件 B' }),
      ],
      order: persistedOrder,
    })
    await screen.findByText('folder:Tools')
    await waitForRequestsToFinish()
    server.use(
      http.get(apiUrls.order, () => {
        orderReads += 1
        return apiJson({ value: persistedOrder })
      }),
      http.get(apiUrls.folders, () => {
        folderReads += 1
        return apiJson({ Tools: ['Plugin-A', 'Plugin-B'] })
      }),
      http.post(apiUrls.order, async ({ request }) => {
        persistedOrder = (await request.json()) as unknown[]
        return apiJson(null)
      }),
      http.put(apiUrls.folderPlugins('Tools'), () => HttpResponse.json({ message: 'Rejected' }, { status: 500 })),
    )

    await fireEvent.click(screen.getByRole('button', { name: 'open-folder-Tools' }))
    getHeaderButton('mdi-sort-variant').action?.()
    await nextTick()
    await fireEvent.click(screen.getByRole('button', { name: 'reverse-plugin-order' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
    expect(orderReads).toBe(1)
    expect(folderReads).toBe(1)
    expect(getInstalledLabels().slice(0, 2)).toEqual(['plugin:插件 A', 'plugin:插件 B'])
    await waitForRequestsToFinish()
  })

  it('rolls back a failed folder drop and persists a later successful drop', async () => {
    let folderSaveSucceeds = false
    await renderList({
      folders: () => ({ Tools: [] }),
      installed: () => [createPlugin({ id: 'Plugin-A', installed: true, plugin_name: '插件 A' })],
      order: [
        { id: 'Plugin-A', order: 0, type: 'plugin' },
        { id: 'Tools', order: 1, type: 'folder' },
      ],
    })
    await screen.findByText('folder:Tools')
    await waitForRequestsToFinish()
    server.use(
      http.post(apiUrls.order, () => apiJson(null)),
      http.put(apiUrls.assignFolderPlugin('Tools', 'Plugin-A'), () =>
        folderSaveSucceeds ? apiJson(null) : apiFailureJson('Rejected'),
      ),
    )

    getHeaderButton('mdi-sort-variant').action?.()
    await nextTick()
    await fireEvent.click(screen.getByRole('button', { name: 'start-plugin-drag-0' }))
    await fireEvent.click(screen.getByRole('button', { name: 'drop-to-folder-Tools' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())

    folderSaveSucceeds = true
    await fireEvent.click(screen.getByRole('button', { name: 'finish-plugin-drag' }))
    await waitFor(() => expect(screen.getByText('plugin:插件 A')).toBeInTheDocument())

    await fireEvent.click(screen.getByRole('button', { name: 'start-plugin-drag-0' }))
    await fireEvent.click(screen.getByRole('button', { name: 'drop-to-folder-Tools' }))
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('插件已移动到文件夹 "Tools"'))
    await fireEvent.click(screen.getByRole('button', { name: 'finish-plugin-drag' }))
    await waitForRequestsToFinish()

    await fireEvent.click(screen.getByRole('button', { name: 'open-folder-Tools' }))
    expect(await screen.findByText('plugin:插件 A')).toBeInTheDocument()
  })

  it('rolls back folder-internal order and persists a later successful order', async () => {
    let orderSucceeds = false
    let folderUpdateBody: unknown
    await renderList({
      folders: () => ({ Tools: ['Plugin-A', 'Plugin-B'] }),
      installed: () => [
        createPlugin({ id: 'Plugin-A', installed: true, plugin_name: '插件 A' }),
        createPlugin({ id: 'Plugin-B', installed: true, plugin_name: '插件 B' }),
      ],
      order: [
        { id: 'Tools', order: 0, type: 'folder' },
        { id: 'Plugin-A', order: 0.1, type: 'plugin' },
        { id: 'Plugin-B', order: 0.2, type: 'plugin' },
      ],
    })
    await screen.findByText('folder:Tools')
    await waitForRequestsToFinish()
    server.use(
      http.post(apiUrls.order, () => (orderSucceeds ? apiJson(null) : apiFailureJson('Rejected'))),
      http.put(apiUrls.folderPlugins('Tools'), async ({ request }) => {
        folderUpdateBody = await request.json()
        return apiJson(null)
      }),
    )

    await fireEvent.click(screen.getByRole('button', { name: 'open-folder-Tools' }))
    getHeaderButton('mdi-sort-variant').action?.()
    await nextTick()
    expect(getInstalledLabels().slice(0, 2)).toEqual(['plugin:插件 A', 'plugin:插件 B'])
    await fireEvent.click(screen.getByRole('button', { name: 'reverse-plugin-order' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
    expect(getInstalledLabels().slice(0, 2)).toEqual(['plugin:插件 A', 'plugin:插件 B'])

    orderSucceeds = true
    await fireEvent.click(screen.getByRole('button', { name: 'reverse-plugin-order' }))
    await waitFor(() => expect(getInstalledLabels().slice(0, 2)).toEqual(['plugin:插件 B', 'plugin:插件 A']))
    await waitFor(() =>
      expect(folderUpdateBody).toEqual({
        expected_plugins: ['Plugin-A', 'Plugin-B'],
        plugins: ['Plugin-B', 'Plugin-A'],
      }),
    )
    await waitForRequestsToFinish()

    getHeaderButton('mdi-arrow-left').action?.()
    expect(await screen.findByText('folder:Tools')).toBeInTheDocument()
  })

  it('matches plugin install statistics case-insensitively', async () => {
    await renderList({
      installed: () => [createPlugin({ id: 'IqiyiDiscover', installed: true, plugin_name: '爱奇艺探索' })],
      statistic: () => ({ IQiyiDiscover: 714 }),
    })
    await waitForRequestsToFinish()

    expect(screen.getByLabelText('statistic-IqiyiDiscover')).toHaveTextContent('714')
  })

  it('keeps the larger value when statistics keys differ only by case', async () => {
    await renderList({
      installed: () => [createPlugin({ id: 'IqiyiDiscover', installed: true, plugin_name: '爱奇艺探索' })],
      statistic: () => ({ IQiyiDiscover: 714, IqiyiDiscover: 3 }),
    })
    await waitForRequestsToFinish()

    expect(screen.getByLabelText('statistic-IqiyiDiscover')).toHaveTextContent('714')
  })

  it('matches market install statistics case-insensitively', async () => {
    await renderList({
      market: () => [createPlugin({ id: 'IqiyiDiscover', plugin_name: '爱奇艺探索' })],
      statistic: () => ({ IQiyiDiscover: 714 }),
    })
    getHeaderConfig().modelValue.value = 'market'
    await nextTick()

    await waitFor(() => expect(screen.getByLabelText('market-count-IqiyiDiscover')).toHaveTextContent('714'))
    await waitForRequestsToFinish()
  })

  it('keeps the first statistics key when market statistics keys differ only by case', async () => {
    await renderList({
      market: () => [createPlugin({ id: 'IqiyiDiscover', plugin_name: '爱奇艺探索' })],
      statistic: () => ({ IQiyiDiscover: 714, IqiyiDiscover: 3 }),
    })
    getHeaderConfig().modelValue.value = 'market'
    await nextTick()

    await waitFor(() => expect(screen.getByLabelText('market-count-IqiyiDiscover')).toHaveTextContent('714'))
    await waitForRequestsToFinish()
  })

  it('orders the market list by the case-insensitive install statistic', async () => {
    await renderList({
      market: () => [
        createPlugin({ id: 'Alpha', plugin_name: '低安装量插件' }),
        createPlugin({ id: 'Beta', plugin_name: '高安装量插件' }),
        createPlugin({ id: 'Gamma', plugin_name: '中安装量插件' }),
      ],
      marketOrder: { count: ['Beta', 'Gamma', 'Alpha'] },
      statistic: () => ({ ALPHA: 5, beta: 90, Gamma: 40 }),
    })
    getHeaderConfig().modelValue.value = 'market'
    await nextTick()

    await waitFor(() => {
      const labels = [...document.querySelectorAll('[data-testid^="market-"]')].map(node => node.textContent)
      expect(labels).toEqual([
        expect.stringContaining('market:高安装量插件'),
        expect.stringContaining('market:中安装量插件'),
        expect.stringContaining('market:低安装量插件'),
      ])
    })
    await waitForRequestsToFinish()
    expect(screen.getByLabelText('market-count-Beta')).toHaveTextContent('90')
  })
})

describe('PluginCardListView scoped styles', () => {
  it('keeps app-shell clearance rules scoped to .plugin-card-list-view--fab-clearance instead of bare layout shell', () => {
    const scopeId = 'data-v-plugin-card-list'
    const selectors = compileSfcStyleSelectors('src/views/plugin/PluginCardListView.vue', scopeId)

    expect(selectors).toContain(`.plugin-card-list-view--app-shell[${scopeId}]`)
    expect(selectors).toContain(`.layout-wrapper.layout-app-shell .plugin-card-list-view--fab-clearance[${scopeId}]`)
    expect(selectors).not.toContain('.layout-wrapper.layout-app-shell')
  })
})
