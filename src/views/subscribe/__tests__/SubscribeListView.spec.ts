import type { Subscribe, SubscriptionBatchStatus } from '@/api/types'
import type { SubscribeSource } from '@/utils/subscribeSource'
import SubscribeListView from '@/views/subscribe/SubscribeListView.vue'
import { NativeLayoutAdapter } from '@/native/layout'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { createSubscribe } from '@tests/support/factories/subscribe'
import {
  deleteSubscribeByIdHandler,
  cancelSubscriptionExecutionBatchHandler,
  saveSubscribeOrderConfigHandler,
  subscribeApiUrls,
  subscribePageHandler,
  subscriptionExecutionBatchesHandler,
  subscribeOrderConfigHandler,
  subscribeSourceDirectoryHandlers,
  updateSubscribeStatusHandler,
  type SubscribeMediaType,
} from '@tests/support/msw/handlers/subscribe'
import { server } from '@tests/support/msw/server'
import { http, HttpResponse } from 'msw'
import { renderWithProviders } from '@tests/support/render'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, watch, type PropType } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const nativeLayout = new NativeLayoutAdapter(document, window)
afterEach(() => nativeLayout.setActive(false))

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  openSharedDialog: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    error: mocks.toastError,
    success: mocks.toastSuccess,
    warning: mocks.toastWarning,
  }),
}))

vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => mocks.confirm,
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: (...args: unknown[]) => mocks.openSharedDialog(...args),
}))

const SubscribeCardStub = defineComponent({
  name: 'SubscribeCard',
  props: {
    batchMode: Boolean,
    media: { type: Object as PropType<Subscribe>, required: true },
    selected: Boolean,
    sortable: Boolean,
    source: { type: Object as PropType<SubscribeSource | null>, default: null },
  },
  emits: ['remove', 'save', 'select'],
  setup(props, { emit }) {
    return () =>
      h(
        'article',
        {
          'data-batch': String(props.batchMode),
          'data-page-open': String(Boolean(props.media.page_open)),
          'data-selected': String(props.selected),
          'data-sortable': String(props.sortable),
          'data-source': props.source ? `${props.source.kind}:${props.source.label}` : '',
          'data-testid': `subscribe-card-${props.media.id}`,
        },
        [
          h('span', props.media.name),
          h(
            'button',
            { 'aria-label': `select-${props.media.id}`, onClick: () => emit('select'), type: 'button' },
            'select',
          ),
          h('button', { 'aria-label': `save-${props.media.id}`, onClick: () => emit('save'), type: 'button' }, 'save'),
          h(
            'button',
            { 'aria-label': `remove-${props.media.id}`, onClick: () => emit('remove'), type: 'button' },
            'remove',
          ),
        ],
      )
  },
})

const ProgressiveCardGridStub = defineComponent({
  name: 'ProgressiveCardGrid',
  props: {
    items: { type: Array as PropType<Subscribe[]>, required: true },
    scrollToIndex: Number,
  },
  setup(props, { slots }) {
    return () =>
      h(
        'section',
        {
          'data-scroll-to-index': props.scrollToIndex ?? '',
          'data-testid': 'progressive-grid',
        },
        props.items.flatMap(item => slots.default?.({ item }) ?? []),
      )
  },
})

const DraggableStub = defineComponent({
  name: 'Draggable',
  props: {
    modelValue: { type: Array as PropType<Subscribe[]>, required: true },
  },
  emits: ['end', 'update:modelValue'],
  setup(props, { emit, slots }) {
    async function reverseOrder() {
      emit('update:modelValue', [...props.modelValue].reverse())
      await nextTick()
      emit('end')
    }

    return () =>
      h('section', { 'data-testid': 'draggable-list' }, [
        ...props.modelValue.flatMap(element => slots.item?.({ element }) ?? []),
        h('button', { onClick: reverseOrder, type: 'button' }, 'reverse-order'),
      ])
  },
})

const LoadingBannerStub = defineComponent({
  name: 'LoadingBanner',
  template: '<div role="status" data-testid="loading-banner">loading</div>',
})

const NoDataFoundStub = defineComponent({
  name: 'NoDataFound',
  props: {
    errorDescription: String,
    errorTitle: String,
  },
  template: '<section data-testid="no-data">{{ errorTitle }} {{ errorDescription }}</section>',
})

const VInfiniteScrollStub = defineComponent({
  name: 'VInfiniteScroll',
  props: {
    items: { type: Array, default: () => [] },
    margin: { type: [Number, String], default: 0 },
    mode: { type: String, default: 'intersect' },
    side: { type: String, default: 'end' },
  },
  emits: ['load'],
  template: `
    <div data-testid="infinite-scroll">
      <slot />
      <button type="button" data-testid="infinite-load-trigger" @click="$emit('load', { done: () => {} })">
        trigger-infinite-load
      </button>
    </div>
  `,
})

interface BatchState {
  allSelected: boolean
  enabled: boolean
  selectedCount: number
  totalCount: number
}

interface ListActions {
  batchDeleteSubscribes: () => Promise<void>
  batchEnableSubscribes: () => Promise<void>
  batchPauseSubscribes: () => Promise<void>
  enterBatchMode: () => void
  exitBatchMode: () => void
  openHistoryDialog: () => void
  toggleBatchMode: () => void
  toggleSelectAll: () => void
}

const SubscribeListHost = defineComponent({
  name: 'SubscribeListHost',
  components: { SubscribeListView },
  props: {
    active: { type: Boolean, default: true },
    keyword: { type: String, default: '' },
    sortBy: { type: String, default: '' },
    sortMode: { type: Boolean, default: false },
    statusFilter: { type: String, default: 'all' },
    subid: { type: String, default: '' },
    type: { type: String as PropType<SubscribeMediaType>, default: '电影' },
  },
  setup(props) {
    const list = ref<ListActions | null>(null)
    const currentSortBy = ref(props.sortBy)
    const currentSortMode = ref(props.sortMode)
    const batchState = ref<BatchState>({ allSelected: false, enabled: false, selectedCount: 0, totalCount: 0 })

    watch(
      () => props.sortBy,
      value => {
        currentSortBy.value = value
      },
    )
    watch(
      () => props.sortMode,
      value => {
        currentSortMode.value = value
      },
    )

    function call(action: keyof ListActions) {
      return list.value?.[action]()
    }

    return { batchState, call, currentSortBy, currentSortMode, list }
  },
  template: `
    <SubscribeListView
      ref="list"
      :active="active"
      :keyword="keyword"
      :sort-by="currentSortBy"
      :sort-mode="currentSortMode"
      :status-filter="statusFilter"
      :subid="subid"
      :type="type"
      @batch-state-change="batchState = $event"
      @update:sort-by="currentSortBy = $event"
      @update:sort-mode="currentSortMode = $event"
    />
    <button type="button" @click="call('enterBatchMode')">host-enter-batch</button>
    <button type="button" @click="call('exitBatchMode')">host-exit-batch</button>
    <button type="button" @click="call('toggleBatchMode')">host-toggle-batch</button>
    <button type="button" @click="call('toggleSelectAll')">host-toggle-select-all</button>
    <button type="button" @click="call('batchEnableSubscribes')">host-batch-enable</button>
    <button type="button" @click="call('batchPauseSubscribes')">host-batch-pause</button>
    <button type="button" @click="call('batchDeleteSubscribes')">host-batch-delete</button>
    <button type="button" @click="call('openHistoryDialog')">host-open-history</button>
    <output data-testid="batch-state">{{ JSON.stringify(batchState) }}</output>
    <output data-testid="sort-by-state">{{ currentSortBy }}</output>
    <output data-testid="sort-mode-state">{{ String(currentSortMode) }}</output>
  `,
})

interface RenderListOptions {
  active?: boolean
  batchResponse?:
    SubscriptionBatchStatus[] | ((url: URL) => SubscriptionBatchStatus[] | Promise<SubscriptionBatchStatus[]>)
  batchStatus?: number
  onBatchRequest?: (url: URL) => void
  keyword?: string
  listResponse?: Subscribe[] | ((url: URL) => Subscribe[] | Promise<Subscribe[]>)
  listStatus?: number
  onListRequest?: (url: URL) => void
  onOrderRequest?: (url: URL) => void
  orderStatus?: number
  orderValue?: Parameters<typeof subscribeOrderConfigHandler>[1]
  sortBy?: string
  sortMode?: boolean
  statusFilter?: string
  subid?: string
  superUser?: boolean
  type?: SubscribeMediaType
  userName?: string
  sourceUsers?: Parameters<typeof subscribeSourceDirectoryHandlers>[0]
  sourcePlugins?: Parameters<typeof subscribeSourceDirectoryHandlers>[1]
  onSourceDirectoryRequest?: Parameters<typeof subscribeSourceDirectoryHandlers>[2]
}

async function renderList(options: RenderListOptions = {}) {
  const type = options.type ?? '电影'
  const customOrderIds = Array.isArray(options.orderValue)
    ? options.orderValue
        .map(entry => (typeof entry === 'object' && entry && 'id' in entry ? Number(entry.id) : Number(entry)))
        .filter(id => Number.isFinite(id))
    : []
  server.use(
    subscribeOrderConfigHandler(type, options.orderValue, options.orderStatus ?? 200, options.onOrderRequest),
    subscribePageHandler(options.listResponse ?? [], options.listStatus ?? 200, options.onListRequest, customOrderIds),
    subscriptionExecutionBatchesHandler(
      options.batchResponse ?? [],
      options.batchStatus ?? 200,
      options.onBatchRequest,
    ),
    ...subscribeSourceDirectoryHandlers(options.sourceUsers, options.sourcePlugins, options.onSourceDirectoryRequest),
  )

  return renderWithProviders(SubscribeListHost, {
    props: {
      active: options.active ?? true,
      keyword: options.keyword ?? '',
      sortBy: options.sortBy ?? '',
      sortMode: options.sortMode ?? false,
      statusFilter: options.statusFilter ?? 'all',
      subid: options.subid ?? '',
      type,
    },
    initialState: {
      user: {
        superUser: options.superUser ?? false,
        userName: options.userName ?? 'tester',
      },
    },
    global: {
      stubs: {
        Draggable: DraggableStub,
        LoadingBanner: LoadingBannerStub,
        NoDataFound: NoDataFoundStub,
        ProgressiveCardGrid: ProgressiveCardGridStub,
        SubscribeCard: SubscribeCardStub,
        VInfiniteScroll: VInfiniteScrollStub,
        draggable: DraggableStub,
      },
    },
  })
}

function movie(id: number, name: string, overrides: Partial<Subscribe> = {}) {
  return createSubscribe({ id, name, type: '电影', username: 'tester', ...overrides })
}

function tv(id: number, name: string, overrides: Partial<Subscribe> = {}) {
  return createSubscribe({ id, name, type: '电视剧', username: 'tester', ...overrides })
}

function album(id: number, name: string, overrides: Partial<Subscribe> = {}) {
  return createSubscribe({
    id,
    name,
    music_type: 'album',
    type: '音乐',
    username: 'tester',
    ...overrides,
  })
}

function executionBatch(overrides: Partial<SubscriptionBatchStatus> = {}): SubscriptionBatchStatus {
  return {
    batch_id: 'batch-1',
    can_cancel: false,
    cancelled_count: 0,
    created_at: '2026-09-01T00:00:00+00:00',
    failed_count: 0,
    finished_count: 0,
    phase: 'searching',
    processed_count: 0,
    skipped_count: 0,
    source: 'manual',
    state: 'running',
    total_count: 3,
    updated_at: '2026-09-01T00:01:00+00:00',
    ...overrides,
  }
}

function sequenceResponse<T>(responses: T[]) {
  let index = 0
  return () => responses[Math.min(index++, responses.length - 1)]
}

function mockDocumentHidden(initialValue = false) {
  let hidden = initialValue
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
  return {
    set(value: boolean) {
      hidden = value
    },
  }
}

async function flushAsync() {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

function card(id: number) {
  return screen.getByTestId(`subscribe-card-${id}`)
}

function displayedNames() {
  return screen.queryAllByTestId(/^subscribe-card-/).map(element => element.querySelector('span')?.textContent)
}

function batchState(): BatchState {
  return JSON.parse(screen.getByTestId('batch-state').textContent || '{}') as BatchState
}

beforeEach(() => {
  Object.values(mocks).forEach(mock => mock.mockReset())
  mocks.confirm.mockResolvedValue(true)
  mocks.openSharedDialog.mockReturnValue({ close: vi.fn(), id: 1, updateProps: vi.fn() })
})

describe('SubscribeListView loading and filtering', () => {
  it('loads exact endpoints and restricts a normal user by owner and media type', async () => {
    const listRequested = vi.fn()
    const orderRequested = vi.fn()
    await renderList({
      listResponse: [movie(1, 'Own movie'), movie(2, 'Other movie', { username: 'other' }), tv(3, 'Own TV')],
      onListRequest: listRequested,
      onOrderRequest: orderRequested,
    })

    expect(await screen.findByText('Own movie')).toBeInTheDocument()
    expect(screen.queryByText('Other movie')).not.toBeInTheDocument()
    expect(screen.queryByText('Own TV')).not.toBeInTheDocument()
    expect(orderRequested.mock.calls[0][0].href).toBe(subscribeApiUrls.orderConfig('电影'))
    expect(listRequested.mock.calls[0][0].origin + listRequested.mock.calls[0][0].pathname).toBe(subscribeApiUrls.page)
    expect(listRequested.mock.calls[0][0].searchParams.get('page')).toBe('1')
    expect(listRequested.mock.calls[0][0].searchParams.get('count')).toBe('24')
    expect(listRequested.mock.calls[0][0].searchParams.get('type')).toBe('电影')
    expect(screen.getByTestId('sort-by-state')).toHaveTextContent('date')
  })

  it('shows batch progress and sends cancellation to the stable batch endpoint', async () => {
    const cancelRequested = vi.fn()
    const batch: SubscriptionBatchStatus = {
      batch_id: 'batch-42',
      can_cancel: true,
      cancelled_count: 0,
      created_at: '2026-09-01T00:00:00+00:00',
      failed_count: 0,
      finished_count: 1,
      phase: 'searching',
      processed_count: 1,
      skipped_count: 0,
      source: 'manual',
      state: 'running',
      total_count: 3,
      updated_at: '2026-09-01T00:01:00+00:00',
    }
    server.use(cancelSubscriptionExecutionBatchHandler(batch.batch_id, { success: true }, 200, cancelRequested))
    await renderList({ batchResponse: [batch], listResponse: [movie(1, 'Own movie')] })

    expect(await screen.findByText('搜索中')).toBeInTheDocument()
    expect(screen.getByText('1/3')).toBeInTheDocument()
    await fireEvent.click(screen.getByTitle('停止这次搜索'))

    await waitFor(() => expect(cancelRequested).toHaveBeenCalledOnce())
    expect(mocks.toastSuccess).toHaveBeenCalledWith('正在停止这次搜索')
  })

  it('keeps batch failures folded behind the search details action', async () => {
    await renderList({
      batchResponse: [
        executionBatch({
          error: '测试站点连接失败',
          phase: 'failed',
          state: 'failed',
          updated_at: new Date().toISOString(),
        }),
      ],
      listResponse: [movie(1, 'Own movie')],
    })
    expect(await screen.findByText('搜索失败')).toBeInTheDocument()
    expect(screen.queryByText('测试站点连接失败')).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: '搜索详情' }))
    expect(await screen.findByText('查看失败详情')).toBeInTheDocument()
    expect(screen.getByText('测试站点连接失败')).not.toBeVisible()
    expect(screen.queryByRole('button', { name: '重新搜索' })).not.toBeInTheDocument()
  })

  it.each([true, false])('does not carry an opened batch dialog to another batch (gap: %s)', async withGap => {
    vi.useFakeTimers()
    const firstBatch = executionBatch({ batch_id: 'batch-a' })
    const nextBatch = executionBatch({ batch_id: 'batch-b', phase: 'waiting_site_budget' })
    const batches = withGap ? [[firstBatch], [], [nextBatch]] : [[firstBatch], [nextBatch]]
    const { unmount } = await renderList({
      batchResponse: sequenceResponse(batches),
      listResponse: [movie(1, 'Own movie')],
    })
    await flushAsync()
    await fireEvent.click(screen.getByRole('button', { name: '搜索详情' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(3000)
    await flushAsync()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    if (withGap) {
      await vi.advanceTimersByTimeAsync(3000)
      await flushAsync()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: '搜索详情' })).toHaveTextContent('搜索中')
    unmount()
  })

  it('keeps a successful subscription list visible when the batch endpoint fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const listRequested = vi.fn()
    const batchRequested = vi.fn()
    await renderList({
      batchStatus: 500,
      listResponse: [movie(1, '列表仍可见')],
      onBatchRequest: batchRequested,
      onListRequest: listRequested,
    })

    expect(await screen.findByText('列表仍可见')).toBeInTheDocument()
    await waitFor(() => expect(batchRequested).toHaveBeenCalledOnce())
    await flushAsync()
    expect(listRequested).toHaveBeenCalledOnce()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByTestId('no-data')).not.toBeInTheDocument()
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('synchronizes subscriptions after the batch endpoint recovers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.useFakeTimers()
    const listRequested = vi.fn()
    const batchRequested = vi.fn()
    await renderList({
      batchStatus: 500,
      listResponse: sequenceResponse([[movie(1, '批次接口恢复前')], [movie(1, '批次接口恢复后')]]),
      onBatchRequest: batchRequested,
      onListRequest: listRequested,
    })
    await flushAsync()

    expect(batchRequested).toHaveBeenCalledOnce()
    expect(listRequested).toHaveBeenCalledOnce()

    server.use(
      subscriptionExecutionBatchesHandler(
        [executionBatch({ phase: 'completed', state: 'skipped' })],
        200,
        batchRequested,
      ),
    )
    await vi.advanceTimersByTimeAsync(2500)
    await flushAsync()

    expect(batchRequested).toHaveBeenCalledTimes(2)
    expect(listRequested).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('批次接口恢复后')).toBeInTheDocument()
  })

  it('shows only one notification while silent list recovery keeps failing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.useFakeTimers()
    await renderList({ listStatus: 500 })
    await flushAsync()

    expect(mocks.toastError).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(30_000)
    await flushAsync()

    expect(mocks.toastError).toHaveBeenCalledOnce()
  })

  it('keeps polling lightweight batches after an idle initial response', async () => {
    vi.useFakeTimers()
    const listRequested = vi.fn()
    const batchRequested = vi.fn()
    await renderList({
      batchResponse: sequenceResponse([[], [executionBatch()]]),
      listResponse: [movie(1, '空闲后发现新批次')],
      onBatchRequest: batchRequested,
      onListRequest: listRequested,
    })
    await flushAsync()

    expect(batchRequested).toHaveBeenCalledOnce()
    expect(listRequested).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(2500)
    await flushAsync()

    expect(batchRequested).toHaveBeenCalledTimes(2)
    expect(listRequested).toHaveBeenCalledTimes(2)
  })

  it('retries a failed subscription list while an active batch remains unchanged', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const hidden = mockDocumentHidden(true)
    const initialListRequested = vi.fn()
    const recoveredListRequested = vi.fn()
    const stableBatch = executionBatch()
    await renderList({
      batchResponse: [stableBatch],
      listStatus: 500,
      onListRequest: initialListRequested,
    })

    await waitFor(() => expect(initialListRequested).toHaveBeenCalledOnce())
    expect(await screen.findByText('请求失败，请稍后重试')).toBeInTheDocument()

    server.use(subscribePageHandler([movie(1, '列表已恢复')], 200, recoveredListRequested))
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(15_000)
    hidden.set(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await flushAsync()

    expect(recoveredListRequested).toHaveBeenCalledOnce()
    expect(await screen.findByText('列表已恢复')).toBeInTheDocument()
    expect(screen.queryByText('请求失败，请稍后重试')).not.toBeInTheDocument()
  })

  it('keeps a failed subscription list on a recovery poll without an active execution', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.useFakeTimers()
    const listRequested = vi.fn()
    const recoveredListRequested = vi.fn()
    await renderList({ listStatus: 500, onListRequest: listRequested })
    await flushAsync()

    expect(listRequested).toHaveBeenCalledOnce()
    expect(screen.getByText('请求失败，请稍后重试')).toBeInTheDocument()

    server.use(subscribePageHandler([movie(1, '无活动任务时已恢复')], 200, recoveredListRequested))
    await vi.advanceTimersByTimeAsync(15_000)
    await flushAsync()

    expect(recoveredListRequested).toHaveBeenCalledOnce()
    expect(await screen.findByText('无活动任务时已恢复')).toBeInTheDocument()
    expect(screen.queryByText('请求失败，请稍后重试')).not.toBeInTheDocument()
  })

  it('polls an unchanged active batch without reloading a large subscription list', async () => {
    const scrollHeightSpy = vi.spyOn(document.body, 'scrollHeight', 'get').mockReturnValue(1400)
    const innerHeightDescriptor = Object.getOwnPropertyDescriptor(window, 'innerHeight')
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    try {
      const hidden = mockDocumentHidden(true)
      const listRequested = vi.fn()
      const batchRequested = vi.fn()
      const activeExecution = {
        batch_id: 'batch-1',
        can_cancel: true,
        phase: 'queued',
        source: 'scheduler',
        state: 'queued',
        task_id: 'task-1',
        updated_at: '2026-09-01T00:01:00+00:00',
      }
      const subscriptions = Array.from({ length: 120 }, (_, index) =>
        movie(index + 1, `批量订阅 ${index + 1}`, { execution_status: activeExecution }),
      )
      const stableBatch = executionBatch({ source: 'scheduler', total_count: subscriptions.length })
      await renderList({
        batchResponse: sequenceResponse([[stableBatch], [stableBatch], [stableBatch]]),
        listResponse: subscriptions,
        onBatchRequest: batchRequested,
        onListRequest: listRequested,
      })

      expect(await screen.findByText('批量订阅 1')).toBeInTheDocument()
      expect(listRequested).toHaveBeenCalledOnce()
      expect(batchRequested).toHaveBeenCalledOnce()
      await flushAsync()

      vi.useFakeTimers()
      hidden.set(false)
      document.dispatchEvent(new Event('visibilitychange'))
      await flushAsync()
      expect(batchRequested).toHaveBeenCalledTimes(2)
      expect(listRequested).toHaveBeenCalledOnce()

      for (let index = 0; index < 4; index += 1) {
        await vi.advanceTimersByTimeAsync(2500)
        await flushAsync()
      }
      expect(batchRequested).toHaveBeenCalledTimes(6)
      expect(listRequested).toHaveBeenCalledOnce()
    } finally {
      scrollHeightSpy.mockRestore()
      if (innerHeightDescriptor) Object.defineProperty(window, 'innerHeight', innerHeightDescriptor)
    }
  })

  it('reloads subscriptions when batch progress changes during polling', async () => {
    const hidden = mockDocumentHidden(true)
    const listRequested = vi.fn()
    const batchRequested = vi.fn()
    const initial = movie(1, '初始订阅')
    const refreshed = movie(1, '进度变化后的订阅')
    await renderList({
      batchResponse: sequenceResponse([
        [executionBatch({ processed_count: 0 })],
        [executionBatch({ processed_count: 1, updated_at: '2026-09-01T00:02:00+00:00' })],
      ]),
      listResponse: sequenceResponse([[initial], [refreshed]]),
      onBatchRequest: batchRequested,
      onListRequest: listRequested,
    })

    expect(await screen.findByText('初始订阅')).toBeInTheDocument()
    expect(listRequested).toHaveBeenCalledOnce()
    await waitFor(() => expect(batchRequested).toHaveBeenCalledOnce())
    await flushAsync()

    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(15_000)
    hidden.set(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await flushAsync()

    expect(batchRequested).toHaveBeenCalledTimes(2)
    expect(listRequested).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('进度变化后的订阅')).toBeInTheDocument()
  })

  it('keeps lightweight batch polling active while a subscription refresh is pending', async () => {
    vi.useFakeTimers()
    const batchRequested = vi.fn()
    const listRequested = vi.fn()
    let resolveList!: (subscribes: Subscribe[]) => void
    let listCallCount = 0
    const pendingList = new Promise<Subscribe[]>(resolve => {
      resolveList = resolve
    })
    await renderList({
      batchResponse: sequenceResponse([
        [],
        [executionBatch()],
        [executionBatch({ processed_count: 1, updated_at: '2026-09-01T00:02:00+00:00' })],
      ]),
      listResponse: () => {
        listCallCount += 1
        return listCallCount === 1 ? [movie(1, '慢列表刷新订阅')] : pendingList
      },
      onBatchRequest: batchRequested,
      onListRequest: listRequested,
    })
    await flushAsync()

    await vi.advanceTimersByTimeAsync(2500)
    await flushAsync()
    expect(batchRequested).toHaveBeenCalledTimes(2)
    expect(listRequested).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(2500)
    await flushAsync()
    expect(batchRequested).toHaveBeenCalledTimes(3)
    expect(listRequested).toHaveBeenCalledTimes(2)

    resolveList([movie(1, '慢列表刷新完成')])
    await flushAsync()
    expect(await screen.findByText('慢列表刷新完成')).toBeInTheDocument()
  })

  it('runs one trailing list refresh when a card action overlaps a poll refresh', async () => {
    vi.useFakeTimers()
    const listRequested = vi.fn()
    const batchRequested = vi.fn()
    let resolvePollingList!: (subscribes: Subscribe[]) => void
    let listCallCount = 0
    const pollingList = new Promise<Subscribe[]>(resolve => {
      resolvePollingList = resolve
    })
    const initial = movie(1, '交错刷新前')
    const refreshed = movie(1, '交错刷新后')

    await renderList({
      batchResponse: sequenceResponse([[], [executionBatch({ processed_count: 1 })]]),
      listResponse: () => {
        listCallCount += 1
        if (listCallCount === 1) return [initial]
        if (listCallCount === 2) return pollingList
        return [refreshed]
      },
      onBatchRequest: batchRequested,
      onListRequest: listRequested,
    })
    await flushAsync()

    expect(await screen.findByText('交错刷新前')).toBeInTheDocument()
    expect(listRequested).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(2500)
    await flushAsync()
    expect(batchRequested).toHaveBeenCalledTimes(2)
    expect(listRequested).toHaveBeenCalledTimes(2)

    await fireEvent.click(screen.getByRole('button', { name: 'save-1' }))
    await flushAsync()
    expect(listRequested).toHaveBeenCalledTimes(2)

    resolvePollingList([initial])
    await flushAsync()

    expect(listRequested).toHaveBeenCalledTimes(3)
    expect(await screen.findByText('交错刷新后')).toBeInTheDocument()
  })

  it('reloads subscriptions after the active-card refresh interval', async () => {
    const hidden = mockDocumentHidden(true)
    const listRequested = vi.fn()
    const batchRequested = vi.fn()
    const activeExecution = {
      can_cancel: false,
      phase: 'searching',
      state: 'searching',
      updated_at: '2026-09-01T00:01:00+00:00',
    }
    const initial = movie(1, '卡片执行中')
    const refreshed = movie(1, '卡片状态已更新')
    await renderList({
      batchResponse: sequenceResponse([[], []]),
      listResponse: sequenceResponse([[{ ...initial, execution_status: activeExecution }], [refreshed]]),
      onBatchRequest: batchRequested,
      onListRequest: listRequested,
    })

    expect(await screen.findByText('卡片执行中')).toBeInTheDocument()
    expect(listRequested).toHaveBeenCalledOnce()
    expect(batchRequested).toHaveBeenCalledOnce()
    await flushAsync()

    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(15_000)
    hidden.set(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await flushAsync()

    expect(batchRequested).toHaveBeenCalledTimes(2)
    expect(listRequested).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('卡片状态已更新')).toBeInTheDocument()
  })

  it('stops polling while hidden and resumes with an immediate batch request when visible', async () => {
    const hidden = mockDocumentHidden(false)
    const listRequested = vi.fn()
    const batchRequested = vi.fn()
    const stableBatch = executionBatch()
    await renderList({
      batchResponse: sequenceResponse([[stableBatch], [stableBatch]]),
      listResponse: [movie(1, '可见性订阅')],
      onBatchRequest: batchRequested,
      onListRequest: listRequested,
    })

    expect(await screen.findByText('可见性订阅')).toBeInTheDocument()
    expect(batchRequested).toHaveBeenCalledOnce()
    expect(listRequested).toHaveBeenCalledOnce()

    hidden.set(true)
    document.dispatchEvent(new Event('visibilitychange'))
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(5000)
    await flushAsync()
    expect(batchRequested).toHaveBeenCalledOnce()
    expect(listRequested).toHaveBeenCalledOnce()

    hidden.set(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await flushAsync()
    expect(batchRequested).toHaveBeenCalledTimes(2)
    expect(listRequested).toHaveBeenCalledOnce()
  })

  it('reuses an in-flight batch request when visibility changes', async () => {
    const hidden = mockDocumentHidden(false)
    const batchRequested = vi.fn()
    let resolveBatch!: (batches: SubscriptionBatchStatus[]) => void
    const pendingBatch = new Promise<SubscriptionBatchStatus[]>(resolve => {
      resolveBatch = resolve
    })
    const { rerender } = await renderList({
      batchResponse: () => pendingBatch,
      listResponse: [movie(1, '并发读取订阅')],
      onBatchRequest: batchRequested,
    })

    await waitFor(() => expect(batchRequested).toHaveBeenCalledOnce())
    hidden.set(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await rerender({ active: false })
    await rerender({ active: true })
    hidden.set(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await flushAsync()

    expect(batchRequested).toHaveBeenCalledOnce()
    resolveBatch([executionBatch()])
    await flushAsync()
    expect(batchRequested).toHaveBeenCalledOnce()
    expect(await screen.findByText('并发读取订阅')).toBeInTheDocument()
  })

  it('serializes the complete poll when visibility changes during a batch request', async () => {
    const hidden = mockDocumentHidden(true)
    const listRequested = vi.fn()
    const batchRequested = vi.fn()
    let resolveBatch!: (batches: SubscriptionBatchStatus[]) => void
    let batchCallCount = 0
    const pendingBatch = new Promise<SubscriptionBatchStatus[]>(resolve => {
      resolveBatch = resolve
    })
    const activeExecution = {
      can_cancel: false,
      phase: 'searching',
      state: 'searching',
      updated_at: '2026-09-01T00:01:00+00:00',
    }
    await renderList({
      batchResponse: () => {
        batchCallCount += 1
        return batchCallCount === 1 ? [] : pendingBatch
      },
      listResponse: [movie(1, '轮询串行订阅', { execution_status: activeExecution })],
      onBatchRequest: batchRequested,
      onListRequest: listRequested,
    })

    expect(await screen.findByText('轮询串行订阅')).toBeInTheDocument()
    await waitFor(() => expect(batchRequested).toHaveBeenCalledOnce())

    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(15_000)
    hidden.set(false)
    document.dispatchEvent(new Event('visibilitychange'))
    hidden.set(true)
    document.dispatchEvent(new Event('visibilitychange'))
    hidden.set(false)
    document.dispatchEvent(new Event('visibilitychange'))

    await flushAsync()
    expect(batchRequested).toHaveBeenCalledTimes(2)
    resolveBatch([executionBatch()])
    await flushAsync()

    expect(listRequested).toHaveBeenCalledTimes(2)
  })

  it('hides a finished batch that skipped some subscriptions, like a completed batch', async () => {
    await renderList({
      batchResponse: [
        executionBatch({
          batch_id: 'batch-skipped',
          failed_count: 0,
          finished_count: 1,
          phase: 'searching',
          processed_count: 2,
          skipped_count: 1,
          state: 'skipped',
          total_count: 3,
          updated_at: new Date().toISOString(),
        }),
      ],
      listResponse: [movie(1, '跳过批次订阅')],
    })

    expect(await screen.findByText('跳过批次订阅')).toBeInTheDocument()
    expect(screen.queryByText('已跳过')).not.toBeInTheDocument()
    expect(document.querySelector('.subscribe-execution-banner')).not.toBeInTheDocument()
  })

  it('does not show background automatic batches in the user action banner', async () => {
    await renderList({
      batchResponse: [executionBatch({ source: 'new', state: 'queued', phase: 'scheduled' })],
      listResponse: [movie(1, '后台自动搜索订阅')],
    })

    expect(await screen.findByText('后台自动搜索订阅')).toBeInTheDocument()
    expect(screen.queryByText('排队中')).not.toBeInTheDocument()
    expect(document.querySelector('.subscribe-execution-banner')).not.toBeInTheDocument()
  })

  it('lets a superuser see subscriptions from every owner while retaining type defense', async () => {
    await renderList({
      listResponse: [movie(1, 'Own movie'), movie(2, 'Other movie', { username: 'other' }), tv(3, 'Other TV')],
      superUser: true,
    })

    expect(await screen.findByText('Own movie')).toBeInTheDocument()
    expect(screen.getByText('Other movie')).toBeInTheDocument()
    expect(screen.queryByText('Other TV')).not.toBeInTheDocument()
  })

  it('marks subscription sources only when more than one source is visible', async () => {
    const requests: string[] = []
    await renderList({
      listResponse: [
        movie(1, 'Own movie', { username: 'tester' }),
        movie(2, 'Family movie', { username: 'mom' }),
        movie(3, 'Plugin movie', { username: '订阅助手增强' }),
        movie(4, 'Seerr movie', { username: 'Seerr' }),
        movie(5, 'Unknown movie', { username: '' }),
      ],
      superUser: true,
      sourceUsers: [{ name: 'tester' }, { name: 'mom', nickname: '妈妈' }],
      sourcePlugins: [{ id: 'SubscribeAssistantEnhanced', plugin_name: '订阅助手增强' }],
      onSourceDirectoryRequest: endpoint => requests.push(endpoint),
    })

    // 账号使用昵称，插件名对上已安装插件，其余名字作为外部来源，空名字不标
    await waitFor(() => expect(card(2)).toHaveAttribute('data-source', 'user:妈妈'))
    expect(card(1)).toHaveAttribute('data-source', 'user:tester')
    expect(card(3)).toHaveAttribute('data-source', 'plugin:订阅助手增强')
    expect(card(4)).toHaveAttribute('data-source', 'other:Seerr')
    expect(card(5)).toHaveAttribute('data-source', '')
    expect(requests.sort()).toEqual(['plugins', 'users'])
  })

  it('does not mark sources or load the directory when only one source is visible', async () => {
    const requests: string[] = []
    await renderList({
      listResponse: [movie(1, 'Own movie'), movie(2, 'Other movie', { username: 'other' })],
      onSourceDirectoryRequest: endpoint => requests.push(endpoint),
    })

    // 普通用户只能看到自己的订阅，只有一个来源，不展示标识也不请求管理员接口
    expect(await screen.findByText('Own movie')).toBeInTheDocument()
    await flushAsync()
    expect(card(1)).toHaveAttribute('data-source', '')
    expect(requests).toEqual([])
  })

  it('normalizes keyword filtering', async () => {
    await renderList({ keyword: '  ALPHA  ', listResponse: [movie(1, 'Alpha One'), movie(2, 'Beta Two')] })

    expect(await screen.findByText('Alpha One')).toBeInTheDocument()
    expect(screen.queryByText('Beta Two')).not.toBeInTheDocument()
  })

  it.each([
    ['pending', 'Pending'],
    ['paused', 'Paused'],
    ['completed', 'Completed'],
    ['subscribing', 'Subscribing'],
    ['not_started', 'Not started'],
  ])('derives the %s status defensively', async (statusFilter, expectedName) => {
    const subscriptions = [
      tv(12, 'Pending', { state: 'P' }),
      tv(13, 'Paused', { state: 'S' }),
      tv(14, 'Completed', { completed_episode: 10, lack_episode: 0, total_episode: 10 }),
      tv(15, 'Subscribing', { completed_episode: 6, lack_episode: 4, total_episode: 10 }),
      tv(16, 'Not started', { completed_episode: 0, lack_episode: 10, total_episode: 10 }),
    ]
    await renderList({ listResponse: subscriptions, statusFilter, type: '电视剧' })

    expect(await screen.findByText(expectedName)).toBeInTheDocument()
    expect(displayedNames()).toEqual([expectedName])
  })

  it.each(['电影', '电视剧'] as const)(
    'keeps best-version %s subscriptions visible under their pending and paused filters',
    async type => {
      const subscriptions = [
        createSubscribe({ id: 31, name: 'Running', type }),
        createSubscribe({ id: 32, name: 'Paused', state: 'S', type }),
        createSubscribe({ id: 33, name: 'Pending', state: 'P', type }),
        createSubscribe({ id: 34, name: 'Best running', best_version: 1, type }),
        createSubscribe({ id: 35, name: 'Best paused', best_version: 1, state: 'S', type }),
        createSubscribe({ id: 36, name: 'Best pending', best_version: 1, state: 'P', type }),
        createSubscribe({ id: 37, name: 'Other user', best_version: 1, state: 'S', type, username: 'other' }),
        createSubscribe({ id: 38, name: 'Other type', best_version: 1, state: 'S', type: '音乐' }),
      ]
      const { rerender } = await renderList({ listResponse: subscriptions, statusFilter: 'best_version', type })

      await screen.findByText('Best running')
      expect(displayedNames()).toEqual(['Best running', 'Best paused', 'Best pending'])

      await rerender({ statusFilter: 'paused' })
      await waitFor(() => expect(displayedNames()).toEqual(['Paused', 'Best paused']))

      await rerender({ statusFilter: 'pending' })
      await waitFor(() => expect(displayedNames()).toEqual(['Pending', 'Best pending']))

      await rerender({ statusFilter: 'all' })
      await waitFor(() =>
        expect(displayedNames()).toEqual([
          'Running',
          'Paused',
          'Pending',
          'Best running',
          'Best paused',
          'Best pending',
        ]),
      )

      await rerender({ keyword: 'Best', statusFilter: 'paused' })
      await waitFor(() => expect(displayedNames()).toEqual(['Best paused']))
    },
  )

  it.each([
    ['completed', 'Best completed', { completed_episode: 10, lack_episode: 0, total_episode: 10 }],
    ['subscribing', 'Best subscribing', { completed_episode: 6, lack_episode: 4, total_episode: 10 }],
    ['not_started', 'Best not started', { completed_episode: 0, lack_episode: 10, total_episode: 10 }],
  ] as const)('includes best-version TV progress in the %s filter', async (statusFilter, expectedName, progress) => {
    await renderList({
      listResponse: [
        tv(41, expectedName, { ...progress, best_version: 1 }),
        tv(42, `${expectedName} full`, { ...progress, best_version: 1, best_version_full: 1 }),
        tv(43, 'Paused', { ...progress, best_version: 1, state: 'S' }),
        tv(44, 'Pending', { ...progress, best_version: 1, state: 'P' }),
        tv(45, 'Other progress', {
          best_version: 1,
          completed_episode: statusFilter === 'completed' ? 0 : 10,
          lack_episode: statusFilter === 'completed' ? 10 : 0,
          total_episode: 10,
        }),
      ],
      statusFilter,
      type: '电视剧',
    })

    await screen.findByText(expectedName)
    expect(displayedNames()).toEqual([expectedName, `${expectedName} full`])
  })

  it.each([
    ['not_started', ['Mid-season not started', 'Mid-season best not started']],
    ['subscribing', ['Mid-season subscribing', 'Mid-season best subscribing']],
    ['completed', ['Mid-season completed', 'Mid-season best completed']],
  ] as const)(
    'discounts skipped episodes before start_episode when filtering %s TV subscriptions',
    async (statusFilter, expectedNames) => {
      await renderList({
        listResponse: [
          tv(51, 'Mid-season not started', {
            completed_episode: 19,
            lack_episode: 3,
            start_episode: 20,
            total_episode: 22,
          }),
          tv(52, 'Mid-season best not started', {
            best_version: 1,
            completed_episode: 19,
            lack_episode: 3,
            start_episode: 20,
            total_episode: 22,
          }),
          tv(53, 'Mid-season subscribing', {
            completed_episode: 20,
            lack_episode: 2,
            start_episode: 20,
            total_episode: 22,
          }),
          tv(54, 'Mid-season best subscribing', {
            best_version: 1,
            completed_episode: 20,
            lack_episode: 2,
            start_episode: 20,
            total_episode: 22,
          }),
          tv(55, 'Mid-season completed', {
            completed_episode: 22,
            lack_episode: 0,
            start_episode: 20,
            total_episode: 22,
          }),
          tv(56, 'Mid-season best completed', {
            best_version: 1,
            completed_episode: 22,
            lack_episode: 0,
            start_episode: 20,
            total_episode: 22,
          }),
        ],
        statusFilter,
        type: '电视剧',
      })

      await screen.findByText(expectedNames[0])
      expect(displayedNames()).toEqual([...expectedNames])
    },
  )

  it.each([
    ['completed', 'Completed', { completed_tracks: 11, total_tracks: 11 }],
    ['subscribing', 'Subscribing', { completed_tracks: 3, total_tracks: 11 }],
    ['not_started', 'Not started', { completed_tracks: 0, total_tracks: 11 }],
  ])('derives the %s status for an album from accumulated tracks', async (statusFilter, expectedName, progress) => {
    await renderList({
      listResponse: [album(21, expectedName, progress)],
      statusFilter,
      type: '音乐',
    })

    expect(await screen.findByText(expectedName)).toBeInTheDocument()
    expect(displayedNames()).toEqual([expectedName])
  })

  it('shows the empty state after a successful empty list response', async () => {
    await renderList({ listResponse: [] })

    expect(await screen.findByTestId('no-data')).toBeInTheDocument()
    expect(screen.queryByTestId('loading-banner')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('finishes the initial loading state and shows a visible error when the list request fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const listRequested = vi.fn()
    await renderList({ listResponse: [], listStatus: 500, onListRequest: listRequested })

    await waitFor(() => expect(listRequested).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.queryByTestId('loading-banner')).not.toBeInTheDocument())
    expect(screen.getByRole('alert')).toHaveTextContent('请求失败，请稍后重试')
    expect(screen.queryByTestId('no-data')).not.toBeInTheDocument()
    expect(mocks.toastError).toHaveBeenCalledWith('请求失败，请稍后重试')
  })

  it('keeps old data through a silent refresh failure and clears the error after recovery', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const failedRequest = vi.fn()
    const recoveredRequest = vi.fn()
    const { rerender } = await renderList({ listResponse: [movie(1, 'Cached movie')] })
    await screen.findByText('Cached movie')

    await rerender({ active: false })
    server.use(subscribePageHandler([], 500, failedRequest))
    await rerender({ active: true })

    await waitFor(() => expect(failedRequest).toHaveBeenCalledOnce())
    expect(screen.getByText('Cached movie')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('请求失败，请稍后重试')
    expect(screen.queryByTestId('loading-banner')).not.toBeInTheDocument()

    await rerender({ active: false })
    server.use(subscribePageHandler([movie(2, 'Recovered movie')], 200, recoveredRequest))
    await rerender({ active: true })

    await waitFor(() => expect(recoveredRequest).toHaveBeenCalledOnce())
    expect(await screen.findByText('Recovered movie')).toBeInTheDocument()
    expect(screen.queryByText('Cached movie')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('SubscribeListView sorting and refresh boundaries', () => {
  it('keeps filtered subscriptions visible when the host requests drag mode', async () => {
    const { rerender } = await renderList({
      listResponse: [movie(1, 'Visible movie')],
      keyword: 'Visible',
      sortBy: 'custom',
    })
    await screen.findByText('Visible movie')
    await rerender({ keyword: 'Visible', sortBy: 'custom', sortMode: true })
    expect(screen.getByTestId('subscribe-card-1')).toBeInTheDocument()
    expect(screen.queryByTestId('draggable-list')).not.toBeInTheDocument()
  })

  it('applies custom order first and appends unconfigured subscriptions by date', async () => {
    await renderList({
      listResponse: [
        movie(1, 'Old unconfigured', { date: '2024-01-01' }),
        movie(2, 'Configured', { date: '2023-01-01' }),
        movie(3, 'New unconfigured', { date: '2025-01-01' }),
      ],
      orderValue: [{ id: 2 }],
      sortBy: 'custom',
    })

    await screen.findByText('Configured')
    expect(displayedNames()).toEqual(['Configured', 'New unconfigured', 'Old unconfigured'])
  })

  it.each([
    [
      'date',
      [movie(1, 'Invalid date', { date: 'not-a-date' }), movie(2, 'Newest', { date: '2025-02-01' })],
      ['Newest', 'Invalid date'],
    ],
    [
      'last_update',
      [movie(1, 'Invalid update', { last_update: 'bad' }), movie(2, 'Latest update', { last_update: '2025-02-01' })],
      ['Latest update', 'Invalid update'],
    ],
    [
      'lack_episode',
      [
        tv(1, 'Few missing', { date: '2025-03-01', lack_episode: 1 }),
        tv(2, 'Many missing', { date: '2024-01-01', lack_episode: 8 }),
        tv(3, 'Few newer', { date: '2025-04-01', lack_episode: 1 }),
      ],
      ['Many missing', 'Few newer', 'Few missing'],
    ],
  ])('sorts by %s and treats invalid dates as zero', async (sortBy, subscriptions, expected) => {
    await renderList({
      listResponse: subscriptions,
      sortBy,
      type: sortBy === 'lack_episode' ? '电视剧' : '电影',
    })

    await screen.findByText(expected[0])
    expect(displayedNames()).toEqual(expected)
  })

  it('marks and scrolls to the initial subscription id', async () => {
    await renderList({ listResponse: [movie(1, 'First'), movie(2, 'Target')], subid: '2' })

    await screen.findByText('Target')
    expect(card(2)).toHaveAttribute('data-page-open', 'true')
    expect(screen.getByTestId('progressive-grid')).toHaveAttribute('data-scroll-to-index', '1')
  })

  it('refreshes from card save/remove and the history save boundary', async () => {
    const listRequested = vi.fn()
    await renderList({ listResponse: [movie(1, 'Refresh target')], onListRequest: listRequested })
    await screen.findByText('Refresh target')
    expect(listRequested).toHaveBeenCalledTimes(1)

    await fireEvent.click(screen.getByRole('button', { name: 'save-1' }))
    await waitFor(() => expect(listRequested).toHaveBeenCalledTimes(2))
    await fireEvent.click(screen.getByRole('button', { name: 'remove-1' }))
    await waitFor(() => expect(listRequested).toHaveBeenCalledTimes(3))
    await fireEvent.click(screen.getByRole('button', { name: 'host-open-history' }))

    expect(mocks.openSharedDialog).toHaveBeenCalledOnce()
    expect(mocks.openSharedDialog.mock.calls[0][1]).toEqual({ type: '电影' })
    const events = mocks.openSharedDialog.mock.calls[0][2] as { save: () => void }
    events.save()
    await waitFor(() => expect(listRequested).toHaveBeenCalledTimes(4))
  })

  it('commits a custom order only after a successful response', async () => {
    const saved = vi.fn()
    server.use(saveSubscribeOrderConfigHandler('电影', { success: true }, 200, saved))
    await renderList({
      listResponse: [movie(1, 'First'), movie(2, 'Second')],
      orderValue: [{ id: 1 }, { id: 2 }],
      sortBy: 'custom',
      sortMode: true,
    })
    await screen.findByText('First')

    await fireEvent.click(screen.getByRole('button', { name: 'reverse-order' }))

    await waitFor(() => expect(saved).toHaveBeenCalledOnce())
    expect(saved.mock.calls[0][0]).toEqual([{ id: 2 }, { id: 1 }])
    expect(saved.mock.calls[0][1].href).toBe(subscribeApiUrls.orderConfig('电影'))
    expect(displayedNames()).toEqual(['Second', 'First'])
    expect(screen.getByTestId('sort-mode-state')).toHaveTextContent('true')
  })

  it('rolls back the confirmed order and remains sortable after a request failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    server.use(saveSubscribeOrderConfigHandler('电影', { message: 'server error', success: false }, 500))
    await renderList({
      listResponse: [movie(1, 'First'), movie(2, 'Second')],
      orderValue: [{ id: 1 }, { id: 2 }],
      sortBy: 'custom',
      sortMode: true,
    })
    await screen.findByText('First')

    await fireEvent.click(screen.getByRole('button', { name: 'reverse-order' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('请求失败，请稍后重试'))
    expect(displayedNames()).toEqual(['First', 'Second'])
    expect(screen.getByTestId('sort-mode-state')).toHaveTextContent('true')
  })
})

describe('SubscribeListView batch operations', () => {
  it('shows native batch selection feedback and exits through the existing list action', async () => {
    await renderList({ listResponse: [movie(1, 'Alpha'), movie(2, 'Beta')] })
    await screen.findByText('Alpha')
    await fireEvent.click(screen.getByRole('button', { name: 'host-enter-batch' }))
    expect(screen.queryByText('批量操作')).not.toBeInTheDocument()

    nativeLayout.setActive(true)
    expect(await screen.findByText('已选择 0/2 项')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'select-1' }))
    expect(screen.getByText('已选择 1/2 项')).toBeInTheDocument()
    expect(card(1)).toHaveAttribute('data-selected', 'true')

    await fireEvent.click(screen.getByRole('button', { name: '退出批量操作' }))
    expect(screen.queryByText('批量操作')).not.toBeInTheDocument()
    expect(card(1)).toHaveAttribute('data-selected', 'false')
    expect(batchState()).toMatchObject({ enabled: false, selectedCount: 0 })
  })

  it('exits drag sorting when batch mode makes the list unsortable', async () => {
    await renderList({
      listResponse: [movie(1, 'Alpha'), movie(2, 'Beta')],
      orderValue: [{ id: 1 }, { id: 2 }],
      sortBy: 'custom',
      sortMode: true,
    })
    await screen.findByText('Alpha')
    expect(screen.getByTestId('sort-mode-state')).toHaveTextContent('true')

    await fireEvent.click(screen.getByRole('button', { name: 'host-enter-batch' }))

    await waitFor(() => expect(screen.getByTestId('sort-mode-state')).toHaveTextContent('false'))
    expect(batchState()).toMatchObject({ enabled: true, selectedCount: 0, totalCount: 2 })
  })

  it('intersects selection with the visible list and never treats equal lengths as equal ids', async () => {
    const statusRequested = vi.fn()
    server.use(updateSubscribeStatusHandler(1, { success: true }, 200, statusRequested))
    const { rerender } = await renderList({ listResponse: [movie(1, 'Alpha'), movie(2, 'Beta')] })
    await screen.findByText('Alpha')

    await fireEvent.click(screen.getByRole('button', { name: 'host-enter-batch' }))
    await fireEvent.click(screen.getByRole('button', { name: 'select-1' }))
    expect(batchState()).toMatchObject({ allSelected: false, enabled: true, selectedCount: 1, totalCount: 2 })

    await rerender({ keyword: 'Beta' })
    await waitFor(() => expect(displayedNames()).toEqual(['Beta']))
    expect(card(2)).toHaveAttribute('data-selected', 'false')
    expect(batchState()).toMatchObject({ allSelected: false, enabled: true, selectedCount: 0, totalCount: 1 })

    await fireEvent.click(screen.getByRole('button', { name: 'host-batch-enable' }))
    expect(mocks.toastWarning).toHaveBeenCalledWith('请先选择要操作的订阅')
    expect(statusRequested).not.toHaveBeenCalled()
  })

  it('selects and deselects the exact visible id set', async () => {
    await renderList({ listResponse: [movie(1, 'Alpha'), movie(2, 'Beta')] })
    await screen.findByText('Alpha')
    await fireEvent.click(screen.getByRole('button', { name: 'host-enter-batch' }))

    await fireEvent.click(screen.getByRole('button', { name: 'host-toggle-select-all' }))
    expect(card(1)).toHaveAttribute('data-selected', 'true')
    expect(card(2)).toHaveAttribute('data-selected', 'true')
    expect(batchState()).toMatchObject({ allSelected: true, selectedCount: 2, totalCount: 2 })

    await fireEvent.click(screen.getByRole('button', { name: 'host-toggle-select-all' }))
    expect(card(1)).toHaveAttribute('data-selected', 'false')
    expect(card(2)).toHaveAttribute('data-selected', 'false')
    expect(batchState()).toMatchObject({ allSelected: false, selectedCount: 0, totalCount: 2 })
  })

  it('does not request a mutation without selection or after confirmation is cancelled', async () => {
    const requested = vi.fn()
    server.use(updateSubscribeStatusHandler(1, { success: true }, 200, requested))
    await renderList({ listResponse: [movie(1, 'Alpha')] })
    await screen.findByText('Alpha')
    await fireEvent.click(screen.getByRole('button', { name: 'host-enter-batch' }))

    await fireEvent.click(screen.getByRole('button', { name: 'host-batch-enable' }))
    expect(mocks.toastWarning).toHaveBeenCalledWith('请先选择要操作的订阅')
    expect(requested).not.toHaveBeenCalled()

    mocks.confirm.mockResolvedValueOnce(false)
    await fireEvent.click(screen.getByRole('button', { name: 'select-1' }))
    await fireEvent.click(screen.getByRole('button', { name: 'host-batch-enable' }))
    expect(requested).not.toHaveBeenCalled()
    expect(card(1)).toHaveAttribute('data-selected', 'true')
  })

  it.each([
    ['enable', 'host-batch-enable', 'R'],
    ['pause', 'host-batch-pause', 'S'],
  ])('completes a successful batch %s and sends the expected state query', async (_case, buttonName, state) => {
    const requested = vi.fn()
    server.use(updateSubscribeStatusHandler(1, { success: true }, 200, requested))
    await renderList({ listResponse: [movie(1, 'Alpha')] })
    await screen.findByText('Alpha')
    await fireEvent.click(screen.getByRole('button', { name: 'host-enter-batch' }))
    await fireEvent.click(screen.getByRole('button', { name: 'select-1' }))

    await fireEvent.click(screen.getByRole('button', { name: buttonName }))

    await waitFor(() => expect(requested).toHaveBeenCalledOnce())
    expect(requested.mock.calls[0][0].pathname).toBe(new URL(subscribeApiUrls.statusById(1)).pathname)
    expect(requested.mock.calls[0][0].searchParams.get('state')).toBe(state)
    await waitFor(() => expect(batchState()).toMatchObject({ enabled: false, selectedCount: 0 }))
  })

  it('completes a successful batch delete through the id endpoint', async () => {
    const deleted = vi.fn()
    server.use(deleteSubscribeByIdHandler(1, { data: { status: 'deleted' }, success: true }, 200, deleted))
    await renderList({ listResponse: [movie(1, 'Alpha')] })
    await screen.findByText('Alpha')
    await fireEvent.click(screen.getByRole('button', { name: 'host-enter-batch' }))
    await fireEvent.click(screen.getByRole('button', { name: 'select-1' }))

    await fireEvent.click(screen.getByRole('button', { name: 'host-batch-delete' }))

    await waitFor(() => expect(deleted).toHaveBeenCalledOnce())
    await waitFor(() => expect(batchState()).toMatchObject({ enabled: false, selectedCount: 0 }))
  })

  it('keeps failed subscriptions selected for an immediate retry', async () => {
    const firstDeleted = vi.fn()
    const secondDeleted = vi.fn()
    server.use(
      deleteSubscribeByIdHandler(1, { data: { status: 'deleted' }, success: true }, 200, firstDeleted),
      deleteSubscribeByIdHandler(2, { message: '暂时失败', success: false }, 503, secondDeleted),
    )
    await renderList({ listResponse: [movie(1, 'Alpha'), movie(2, 'Beta')] })
    await screen.findByText('Alpha')
    await fireEvent.click(screen.getByRole('button', { name: 'host-enter-batch' }))
    await fireEvent.click(screen.getByRole('button', { name: 'host-toggle-select-all' }))

    await fireEvent.click(screen.getByRole('button', { name: 'host-batch-delete' }))

    await waitFor(() => expect(firstDeleted).toHaveBeenCalledOnce())
    await waitFor(() => expect(secondDeleted).toHaveBeenCalledOnce())
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('成功删除 1 个订阅'))
    expect(mocks.toastError).toHaveBeenCalledWith('删除失败 1 个订阅')
    await waitFor(() => expect(card(2)).toHaveAttribute('data-selected', 'true'))
    expect(batchState()).toMatchObject({ enabled: true, selectedCount: 1 })
  })

  it.each([
    ['enable', 'host-batch-enable', '启用'],
    ['pause', 'host-batch-pause', '暂停'],
  ])('classifies a %s success false response as a failure', async (_case, buttonName, actionName) => {
    const requested = vi.fn()
    server.use(updateSubscribeStatusHandler(1, { message: 'rejected', success: false }, 200, requested))
    await renderList({ listResponse: [movie(1, 'Alpha')] })
    await screen.findByText('Alpha')
    await fireEvent.click(screen.getByRole('button', { name: 'host-enter-batch' }))
    await fireEvent.click(screen.getByRole('button', { name: 'select-1' }))

    await fireEvent.click(screen.getByRole('button', { name: buttonName }))

    await waitFor(() => expect(requested).toHaveBeenCalledOnce())
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(`${actionName}失败 1 个订阅`))
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    await waitFor(() => expect(batchState()).toMatchObject({ enabled: false, selectedCount: 0 }))
  })

  it('reports mixed status results without changing the existing completion flow', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const firstRequested = vi.fn()
    const secondRequested = vi.fn()
    server.use(
      updateSubscribeStatusHandler(1, { success: true }, 200, firstRequested),
      updateSubscribeStatusHandler(2, { message: 'failed', success: false }, 500, secondRequested),
    )
    await renderList({ listResponse: [movie(1, 'Alpha'), movie(2, 'Beta')] })
    await screen.findByText('Alpha')
    await fireEvent.click(screen.getByRole('button', { name: 'host-enter-batch' }))
    await fireEvent.click(screen.getByRole('button', { name: 'host-toggle-select-all' }))

    await fireEvent.click(screen.getByRole('button', { name: 'host-batch-enable' }))

    await waitFor(() => expect(firstRequested).toHaveBeenCalledOnce())
    await waitFor(() => expect(secondRequested).toHaveBeenCalledOnce())
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('成功启用 1 个订阅'))
    expect(mocks.toastError).toHaveBeenCalledWith('启用失败 1 个订阅')
    await waitFor(() => expect(batchState()).toMatchObject({ enabled: false, selectedCount: 0 }))
  })
})

describe('SubscribeListView pagination, auto-fill, server search/sort, sort mode and batch mode', () => {
  it('auto-loads pages to fill an underfilled viewport and loads next page on scroll', async () => {
    const requestedPages: number[] = []
    const allMovies = Array.from({ length: 70 }, (_, idx) =>
      movie(idx + 1, `影片 ${idx + 1}`, { date: `2026-01-${String(1 + (idx % 28)).padStart(2, '0')} 00:00:00` }),
    )
    const scrollHeightSpy = vi.spyOn(document.body, 'scrollHeight', 'get').mockImplementation(() => {
      // 第 1 页 24 条未满 1000px 视口，自动续载第 2 页后超出视口并停止。
      return requestedPages.length < 2 ? 500 : 1400
    })
    const innerHeightDescriptor = Object.getOwnPropertyDescriptor(window, 'innerHeight')
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1000 })
    try {
      await renderList({
        listResponse: allMovies,
        onListRequest: url => {
          requestedPages.push(Number(url.searchParams.get('page')))
        },
      })
      await waitFor(() => expect(requestedPages).toEqual([1, 2]))
      await waitFor(() => expect(screen.getAllByTestId(/^subscribe-card-/)).toHaveLength(48))
      await flushAsync()

      // 滚动触底继续加载第 3 页
      await fireEvent.click(screen.getByTestId('infinite-load-trigger'))
      await waitFor(() => expect(requestedPages).toEqual([1, 2, 3]))
      await waitFor(() => expect(screen.getAllByTestId(/^subscribe-card-/)).toHaveLength(70))
    } finally {
      scrollHeightSpy.mockRestore()
      if (innerHeightDescriptor) Object.defineProperty(window, 'innerHeight', innerHeightDescriptor)
    }
  })

  it('restores unchanged blocks and removes a deleted tail on subsequent polls', async () => {
    vi.spyOn(document.body, 'scrollHeight', 'get').mockReturnValue(4000)
    vi.useFakeTimers()
    const movies = Array.from({ length: 48 }, (_, i) => movie(i + 1, 'Film ' + i))
    await renderList({
      listResponse: movies,
      batchResponse: sequenceResponse([
        [],
        [executionBatch()],
        [executionBatch({ processed_count: 1 })],
        [executionBatch({ processed_count: 2 })],
      ]),
    })
    await flushAsync()
    await fireEvent.click(screen.getByTestId('infinite-load-trigger'))
    await flushAsync()
    const requested: (string | null)[] = []
    const pages = [
      { items: movies, block_versions: ['a', 'b'], total: 48 },
      { items: [movie(25, 'Updated')], block_versions: ['a', 'c'], total: 25 },
      { items: [], block_versions: ['a'], total: 24 },
    ]
    server.use(
      http.get(subscribeApiUrls.page, ({ request }) => {
        requested.push(new URL(request.url).searchParams.get('blocks'))
        return HttpResponse.json({
          success: true,
          message: '',
          data: { ...pages.shift(), page: 1, count: 48, has_more: false },
        })
      }),
    )
    for (const length of [48, 25, 24]) {
      await vi.advanceTimersByTimeAsync(2500)
      await flushAsync()
      expect(screen.getAllByTestId(/^subscribe-card-/)).toHaveLength(length)
      expect(card(1)).toBeInTheDocument()
      if (length === 25) expect(card(25)).toHaveTextContent('Updated')
    }
    expect(requested).toEqual(['v1', 'v1.a.b', 'v1.a.c'])
  })

  it('refreshes all nine loaded pages and resumes at item 217', async () => {
    vi.spyOn(document.body, 'scrollHeight', 'get').mockReturnValue(4000)
    vi.useFakeTimers()
    const movies = Array.from({ length: 241 }, (_, i) => movie(i + 1, 'Film ' + i, { date: '2026-01-01' }))
    const calls: string[] = []
    await renderList({
      batchResponse: sequenceResponse([[], [executionBatch({ processed_count: 1 })]]),
      listResponse: movies,
      onListRequest: url => calls.push(url.searchParams.get('page') + '/' + url.searchParams.get('count')),
    })
    await flushAsync()
    for (let i = 1; i < 9; i++) {
      await fireEvent.click(screen.getByTestId('infinite-load-trigger'))
      await flushAsync()
    }
    expect(screen.getAllByTestId(/^subscribe-card-/)).toHaveLength(216)
    await vi.advanceTimersByTimeAsync(2500)
    await flushAsync()
    expect(screen.getAllByTestId(/^subscribe-card-/)).toHaveLength(216)
    await fireEvent.click(screen.getByTestId('infinite-load-trigger'))
    await flushAsync()
    expect(calls.slice(-3)).toEqual(['1/192', '9/24', '10/24'])
    expect(screen.getAllByTestId(/^subscribe-card-/)).toHaveLength(240)
    expect(card(201)).toBeInTheDocument()
    expect(card(217)).toBeInTheDocument()
  })

  it('allows another scroll after a filter change invalidates an outstanding page', async () => {
    vi.spyOn(document.body, 'scrollHeight', 'get').mockReturnValue(4000)
    const movies = Array.from({ length: 60 }, (_, i) => movie(i + 1, 'Film ' + i, { state: 'S' }))
    const pages: string[] = []
    let finish!: (items: Subscribe[]) => void
    const pending = new Promise<Subscribe[]>(resolve => {
      finish = resolve
    })
    const { rerender } = await renderList({
      listResponse: url => {
        const key = (url.searchParams.get('status') || 'all') + url.searchParams.get('page')
        pages.push(key)
        return key === 'all2' ? pending : movies
      },
    })
    await waitFor(() => expect(screen.getAllByTestId(/^subscribe-card-/)).toHaveLength(24))
    await flushAsync()
    await fireEvent.click(screen.getByTestId('infinite-load-trigger'))
    await waitFor(() => expect(pages).toEqual(['all1', 'all2']))
    await rerender({ statusFilter: 'paused' })
    await waitFor(() => expect(pages).toEqual(['all1', 'all2', 'paused1']))
    finish(movies)
    await flushAsync()
    await fireEvent.click(screen.getByTestId('infinite-load-trigger'))
    await waitFor(() => expect(screen.getAllByTestId(/^subscribe-card-/)).toHaveLength(48))
    expect(pages).toEqual(['all1', 'all2', 'paused1', 'paused2'])
  })

  it('preserves unloaded custom order ids when saving drag sort on paginated subscriptions', async () => {
    const allMovies = Array.from({ length: 30 }, (_, idx) => movie(idx + 1, `电影 ${idx + 1}`))
    const initialOrder = allMovies.map(item => ({ id: item.id }))
    const savedOrders: unknown[] = []
    const scrollHeightSpy = vi.spyOn(document.body, 'scrollHeight', 'get').mockReturnValue(1400)
    const innerHeightDescriptor = Object.getOwnPropertyDescriptor(window, 'innerHeight')
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    try {
      server.use(
        saveSubscribeOrderConfigHandler('电影', { success: true }, 200, body => {
          savedOrders.push(body)
        }),
      )
      await renderList({
        listResponse: allMovies,
        orderValue: initialOrder,
        sortBy: 'custom',
        sortMode: true,
      })
      await waitFor(() => expect(screen.getAllByTestId(/^subscribe-card-/)).toHaveLength(24))
      await fireEvent.click(screen.getByRole('button', { name: 'reverse-order' }))
      await waitFor(() => expect(savedOrders).toHaveLength(1))
      const saved = savedOrders[0] as { id: number }[]
      // 前 24 条按拖拽倒序保存，后 6 条未加载项的原顺序完整保留在末尾。
      expect(saved).toHaveLength(30)
      expect(saved.slice(0, 24).map(item => item.id)).toEqual(Array.from({ length: 24 }, (_, idx) => 24 - idx))
      expect(saved.slice(24).map(item => item.id)).toEqual([25, 26, 27, 28, 29, 30])
    } finally {
      scrollHeightSpy.mockRestore()
      if (innerHeightDescriptor) Object.defineProperty(window, 'innerHeight', innerHeightDescriptor)
    }
  })

  it('keeps multi-select selections intact as additional pages load', async () => {
    const allMovies = Array.from({ length: 30 }, (_, idx) =>
      movie(idx + 1, `批次电影 ${idx + 1}`, { date: `2026-01-${String(1 + (idx % 28)).padStart(2, '0')} 00:00:00` }),
    )
    const scrollHeightSpy = vi.spyOn(document.body, 'scrollHeight', 'get').mockReturnValue(1400)
    const innerHeightDescriptor = Object.getOwnPropertyDescriptor(window, 'innerHeight')
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    try {
      await renderList({ listResponse: allMovies })
      await waitFor(() => expect(screen.getAllByTestId(/^subscribe-card-/)).toHaveLength(24))
      await fireEvent.click(screen.getByRole('button', { name: 'host-enter-batch' }))
      const firstCardSelect = screen.getAllByRole('button', { name: /^select-/ })[0]
      await fireEvent.click(firstCardSelect)
      expect(batchState()).toMatchObject({ enabled: true, selectedCount: 1, totalCount: 24 })

      await fireEvent.click(screen.getByTestId('infinite-load-trigger'))
      await waitFor(() => expect(screen.getAllByTestId(/^subscribe-card-/)).toHaveLength(30))
      expect(batchState()).toMatchObject({ enabled: true, selectedCount: 1, totalCount: 30 })
    } finally {
      scrollHeightSpy.mockRestore()
      if (innerHeightDescriptor) Object.defineProperty(window, 'innerHeight', innerHeightDescriptor)
    }
  })
})
