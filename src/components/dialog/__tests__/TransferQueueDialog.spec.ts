import type { MetaInfo, StorageOption, TransferManualReviewTask, TransferQueue, TransferQueuePage } from '@/api/types'
import TransferQueueDialog from '@/components/dialog/TransferQueueDialog.vue'
import { screen, waitFor, within } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { flushPromises } from '@vue/test-utils'
import userEvent from '@testing-library/user-event'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cwd } from 'node:process'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const transferQueueSource = readFileSync(resolve(cwd(), 'src/components/dialog/TransferQueueDialog.vue'), 'utf8')

const mocks = vi.hoisted(() => ({
  apiDelete: vi.fn(),
  apiGet: vi.fn(),
  apiManualReviewGet: vi.fn(),
  apiPost: vi.fn(),
  listStorageOptions: vi.fn(),
  openSharedDialog: vi.fn(),
  progressControllers: [] as Array<{
    handler: (event: MessageEvent) => void
    start: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
  }>,
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  useProgressSSE: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    delete: (...args: unknown[]) => mocks.apiDelete(...args),
    get: (url: unknown, ...args: unknown[]) =>
      url === 'transfer/tasks/manual-reviews' ? mocks.apiManualReviewGet(url, ...args) : mocks.apiGet(url, ...args),
    post: (...args: unknown[]) => mocks.apiPost(...args),
  },
}))

vi.mock('@/api/storage', () => ({
  listStorageOptions: (...args: unknown[]) => mocks.listStorageOptions(...args),
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: (...args: unknown[]) => mocks.openSharedDialog(...args),
}))

vi.mock('@/composables/useBackground', () => ({
  useBackground: () => ({
    useProgressSSE: mocks.useProgressSSE,
  }),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    error: mocks.toastError,
    success: mocks.toastSuccess,
    warning: mocks.toastWarning,
  }),
}))

/** 构造整理任务所需的最小识别信息。 */
function createMetaInfo(): MetaInfo {
  return {
    apply_words: [],
    audio_term: '',
    edition: '',
    episode: '',
    episode_list: [],
    episode_seq: '',
    episode_seqs: '',
    episodes: '',
    isfile: true,
    name: '',
    release_group: '',
    resource_term: '',
    sea: '',
    season: '',
    season_episode: '',
    season_list: [],
    season_seq: '',
    total_episode: 0,
    total_season: 0,
    type: '电影',
    video_term: '',
    web_source: '',
  }
}

/** 构造带有独立媒体标识和文件状态的队列分组。 */
function createQueueItem({
  id,
  path,
  season,
  state = 'running',
  title,
  titleYear = `${title} (2026)`,
}: {
  id: number
  path: string
  season?: number
  state?: string
  title: string
  titleYear?: string
}): TransferQueue {
  return {
    media: {
      episode_run_time: [],
      origin_country: [],
      media_id: String(id),
      media_source: 'themoviedb',
      title,
      title_year: titleYear,
      year: '2026',
    },
    season,
    tasks: [
      {
        fileitem: {
          name: `${title}.mkv`,
          path,
          size: 1024,
          storage: 'local',
          type: 'file',
        },
        meta: createMetaInfo(),
        state,
      },
    ],
  }
}

/** 构造单个媒体的整理队列。 */
function createQueue(title: string, path: string, state = 'running'): TransferQueue[] {
  return [createQueueItem({ id: path.length, path, state, title })]
}

/** 构造需要人工判定的整理任务及执行证据。 */
function createManualReview(
  path = '/downloads/needs-review.mkv',
  overrides: Partial<TransferManualReviewTask> = {},
): TransferManualReviewTask {
  return {
    task_id: overrides.task_id ?? 'manual-review-task-1',
    source: overrides.source ?? {
      storage: 'local',
      path,
    },
    state: overrides.state ?? 'manual_review',
    step: overrides.step ?? {
      operation_id: 'manual-review-operation-1',
      kind: 'materialize_target',
      intent: {
        target_path: '/media/needs-review.mkv',
        target_storage: 'smb',
        transfer_type: 'copy',
      },
      evidence: {
        source_exists: true,
        target_exists: true,
        item: { name: 'needs-review.mkv' },
      },
      error: '上传 smb 失败',
    },
    review_revision: overrides.review_revision ?? 1,
  }
}

/** 控制异步请求完成顺序，验证轮询竞态。 */
function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => {
    resolve = done
  })
  return { promise, resolve }
}

/** 使用真实 UI 插件渲染弹窗，并隔离传送和关闭按钮。 */
async function renderDialog() {
  return renderWithProviders(TransferQueueDialog, {
    global: {
      stubs: {
        VDialog: {
          props: ['modelValue'],
          template: '<div v-if="modelValue === undefined || modelValue"><slot /></div>',
        },
        VDialogCloseBtn: { template: '<button type="button">关闭</button>' },
      },
    },
    initialState: {
      globalSettings: {
        data: {
          GLOBAL_IMAGE_CACHE: false,
          TMDB_IMAGE_DOMAIN: 'image.tmdb.org',
        },
      },
    },
  })
}

describe('TransferQueueDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.progressControllers.length = 0
    mocks.listStorageOptions.mockResolvedValue([
      { id: 'local', type: 'local', name: '本地' },
      { id: 'storage-115-plus', type: 'u115', name: '115网盘Plus' },
    ] satisfies StorageOption[])
    mocks.apiManualReviewGet.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 100,
    })
    mocks.apiPost.mockResolvedValue({})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.useProgressSSE.mockImplementation((_url: string, handler: (event: MessageEvent) => void) => {
      const controller = {
        handler,
        start: vi.fn(),
        stop: vi.fn(),
      }
      mocks.progressControllers.push(controller)
      return controller
    })
  })

  it('loads immediately, renders a real empty state, and polls again after three seconds', async () => {
    vi.useFakeTimers()
    mocks.apiGet.mockResolvedValue([])

    await renderDialog()
    await flushPromises()

    expect(screen.getByText('没有正在整理的任务')).toBeInTheDocument()
    expect(mocks.apiGet).toHaveBeenCalledOnce()
    expect(mocks.listStorageOptions).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(3000)

    expect(mocks.apiGet).toHaveBeenCalledTimes(2)
  })

  it('renders the bounded queue page response used by the backend projection endpoint', async () => {
    const queue = createQueue('受限快照', '/downloads/bounded.mkv')
    const page = {
      items: queue,
      total: 1,
      page: 1,
      count: 100,
    } satisfies TransferQueuePage
    mocks.apiGet.mockResolvedValue(page)

    await renderDialog()

    expect(await screen.findAllByText('受限快照 (2026)')).toHaveLength(2)
    expect(mocks.apiGet).toHaveBeenCalledWith('transfer/queue/page', {
      params: { page: 1, count: 100 },
    })
  })

  it('opens directly into the manual review workspace when the active queue is empty and resolves storage/step labels', async () => {
    const user = userEvent.setup()
    const review = createManualReview('/downloads/needs-review.mkv', {
      source: { storage: 'storage-115-plus', path: '/downloads/needs-review.mkv' },
      step: {
        operation_id: 'op-unhandled',
        kind: 'unhandled_execution_review',
        intent: {},
        evidence: null,
        error: "'P115Api' object has no attribute 'supports_rename_move'",
      },
    })
    mocks.apiGet.mockResolvedValue([])
    mocks.apiManualReviewGet.mockImplementation((_url: string, config: { params: { state: string } }) =>
      Promise.resolve({
        items: config.params.state === 'manual_review' ? [review] : [],
        total: config.params.state === 'manual_review' ? 1 : 0,
        page: 1,
        page_size: 100,
      }),
    )

    await renderDialog()

    expect(await screen.findByText('needs-review.mkv')).toBeInTheDocument()
    expect(screen.getByText('/downloads/needs-review.mkv')).toBeInTheDocument()
    expect(screen.getByText("'P115Api' object has no attribute 'supports_rename_move'")).toBeInTheDocument()
    expect(await screen.findByText('115网盘Plus')).toBeInTheDocument()
    expect(screen.getByText('执行异常复核')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '查看详情' }))

    expect(mocks.openSharedDialog).toHaveBeenCalledWith(
      expect.anything(),
      {
        review,
        storages: [
          { id: 'local', type: 'local', name: '本地' },
          { id: 'storage-115-plus', type: 'u115', name: '115网盘Plus' },
        ],
      },
      { resolved: expect.any(Function), discarded: expect.any(Function) },
      { closeOn: ['close', 'resolved', 'discarded'] },
    )
  })

  it('switches cleanly between active queue and manual review workspaces without losing user selection during polling', async () => {
    vi.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    mocks.apiGet.mockResolvedValue(createQueue('正在整理', '/downloads/active.mkv'))
    const review = createManualReview()
    let reviews = [review]
    mocks.apiManualReviewGet.mockImplementation((_url: string, config: { params: { state: string } }) =>
      Promise.resolve({
        items: config.params.state === 'manual_review' ? reviews : [],
        total: config.params.state === 'manual_review' ? reviews.length : 0,
        page: 1,
        page_size: 100,
      }),
    )

    await renderDialog()
    await flushPromises()

    expect(screen.getByText('整体进度')).toBeVisible()
    expect(screen.getByText('正在整理.mkv')).toBeVisible()
    expect(screen.getByText('有 1 条整理任务等待人工复核，点击进入批量处理。')).toBeVisible()

    await user.click(screen.getByRole('button', { name: '立即处理' }))
    expect(screen.getByText('needs-review.mkv')).toBeVisible()

    reviews = [review, createManualReview('/downloads/new-review.mkv', { task_id: 'new-review' })]
    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()

    expect(screen.getByText('new-review.mkv')).toBeVisible()

    await user.click(screen.getByRole('tab', { name: /整理队列/ }))
    expect(screen.getByText('正在整理.mkv')).toBeVisible()
    expect(mocks.apiDelete).not.toHaveBeenCalled()
    expect(mocks.openSharedDialog).not.toHaveBeenCalled()
  })

  it('supports filtering, quick single-item retry, and batch retry/discard with partial failure preservation', async () => {
    const user = userEvent.setup()
    const first = createManualReview('/downloads/John.Wick.mkv', {
      task_id: 'task-john',
      source: { storage: 'local', path: '/downloads/John.Wick.mkv' },
      step: {
        operation_id: 'op-john',
        kind: 'unhandled_execution_review',
        intent: {},
        evidence: null,
        error: 'RecognitionMixin error',
      },
    })
    const second = createManualReview('/downloads/Game.of.Thrones.S02E08.mkv', {
      task_id: 'task-got-8',
      source: { storage: 'storage-115-plus', path: '/downloads/Game.of.Thrones.S02E08.mkv' },
      step: {
        operation_id: 'op-got-8',
        kind: 'unhandled_execution_review',
        intent: {},
        evidence: null,
        error: "'P115Api' object has no attribute 'supports_rename_move'",
      },
    })
    const third = createManualReview('/downloads/Game.of.Thrones.S02E07.mkv', {
      task_id: 'task-got-7',
      source: { storage: 'storage-115-plus', path: '/downloads/Game.of.Thrones.S02E07.mkv' },
      step: {
        operation_id: 'op-got-7',
        kind: 'unhandled_execution_review',
        intent: {},
        evidence: null,
        error: "'P115Api' object has no attribute 'supports_rename_move'",
      },
    })

    mocks.apiGet.mockResolvedValue([])
    mocks.apiManualReviewGet.mockImplementation((_url: string, config: { params: { state: string } }) =>
      Promise.resolve({
        items: config.params.state === 'manual_review' ? [first, second, third] : [],
        total: config.params.state === 'manual_review' ? 3 : 0,
        page: 1,
        page_size: 100,
      }),
    )

    await renderDialog()
    expect(await screen.findByText('John.Wick.mkv')).toBeInTheDocument()

    // 验证点击 Vuetify clearable 清空按钮把绑定值置为 null 后仍能恢复全量列表，不触发渲染崩溃。
    const searchInput = screen.getByPlaceholderText('搜索文件名、路径、存储或错误信息')
    await user.type(searchInput, 'P115Api')
    expect(screen.queryByText('John.Wick.mkv')).not.toBeInTheDocument()
    const clearButton = document.querySelector<HTMLElement>(
      '.review-filters__search .v-field__clearable [role="button"]',
    )
    expect(clearButton).not.toBeNull()
    await user.click(clearButton!)
    await waitFor(() => expect(searchInput).toHaveValue(''))
    expect(screen.getByText('John.Wick.mkv')).toBeInTheDocument()

    // 按关键字筛选仅选中匹配的两条剧集，并执行批量重新整理。
    await user.type(searchInput, 'P115Api')
    expect(screen.queryByText('John.Wick.mkv')).not.toBeInTheDocument()
    expect(screen.getByText('Game.of.Thrones.S02E08.mkv')).toBeInTheDocument()
    expect(screen.getByText('Game.of.Thrones.S02E07.mkv')).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: '全选当前 (2)' }))
    expect(screen.getByRole('button', { name: '批量确认完成' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: '批量重新整理' }))
    await user.click(screen.getByRole('button', { name: '确认执行' }))
    await flushPromises()

    expect(mocks.apiPost).toHaveBeenCalledTimes(2)
    expect(mocks.apiPost).toHaveBeenCalledWith(
      'transfer/tasks/task-got-8/manual-review',
      { operation_id: 'op-got-8', decision: 'not_applied', reason: '' },
      { feedback: 'silent' },
    )
    expect(mocks.apiPost).toHaveBeenCalledWith(
      'transfer/tasks/task-got-7/manual-review',
      { operation_id: 'op-got-7', decision: 'not_applied', reason: '' },
      { feedback: 'silent' },
    )
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已完成 2 条任务的批量处理')

    // 验证批量放弃时严格识别后端 discarded=false 并保留失败项勾选。
    mocks.apiPost.mockReset()
    mocks.apiPost
      .mockResolvedValueOnce({ task_id: 'task-got-8', operation_id: 'op-got-8', discarded: true, message: 'ok' })
      .mockResolvedValueOnce({
        task_id: 'task-got-7',
        operation_id: 'op-got-7',
        discarded: false,
        message: '整理任务正在处理中，暂时无法放弃',
      })

    await user.click(screen.getByRole('checkbox', { name: '全选当前 (2)' }))
    await user.click(screen.getByRole('button', { name: '批量放弃任务' }))
    const confirmAction = screen.getByRole('button', { name: '确认执行' })
    expect(confirmAction).toBeDisabled()
    await user.click(screen.getByRole('checkbox', { name: '我确认仅放弃所选 2 条整理任务，保留源文件和目标文件不变' }))
    expect(confirmAction).toBeEnabled()
    await user.click(confirmAction)
    await flushPromises()

    expect(mocks.toastWarning).toHaveBeenCalledWith('已处理 2 条：成功 1 条，失败 1 条')
    expect(screen.getByText(/整理任务正在处理中，暂时无法放弃/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Game.of.Thrones.S02E07.mkv' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Game.of.Thrones.S02E08.mkv' })).not.toBeChecked()
  })

  it('supports single-row quick retry and loading more pages when total exceeds page size', async () => {
    const user = userEvent.setup()
    const pageOneItem = createManualReview('/downloads/page-1.mkv', { task_id: 'task-page-1' })
    const pageTwoItem = createManualReview('/downloads/page-2.mkv', { task_id: 'task-page-2' })

    mocks.apiGet.mockResolvedValue([])
    mocks.apiManualReviewGet.mockImplementation((_url: string, config: { params: { state: string; page: number } }) => {
      if (config.params.state !== 'manual_review') {
        return Promise.resolve({ items: [], total: 0, page: 1, page_size: 100 })
      }
      return Promise.resolve({
        items: config.params.page === 1 ? [pageOneItem] : [pageTwoItem],
        total: 2,
        page: config.params.page,
        page_size: 100,
      })
    })

    await renderDialog()

    expect(await screen.findByText('page-1.mkv')).toBeInTheDocument()
    expect(screen.getByText('已加载 1 / 2 条')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '加载更多' }))
    expect(await screen.findByText('page-2.mkv')).toBeInTheDocument()

    const retryButtons = screen.getAllByRole('button', { name: '重新整理' })
    await user.click(retryButtons[0])
    await flushPromises()

    expect(mocks.apiPost).toHaveBeenCalledWith(
      'transfer/tasks/task-page-1/manual-review',
      { operation_id: 'manual-review-operation-1', decision: 'not_applied', reason: '' },
      { feedback: 'silent' },
    )
  })

  it('keeps retry-wait tasks visible until the durable retry reaches a terminal result', async () => {
    const review = createManualReview('/downloads/retrying.mkv', { state: 'retry_wait' })
    mocks.apiGet.mockResolvedValue([])
    mocks.apiManualReviewGet.mockImplementation(
      (_url: string, config: { params: { state: 'manual_review' | 'retry_wait' } }) =>
        Promise.resolve({
          items: config.params.state === 'retry_wait' ? [review] : [],
          total: config.params.state === 'retry_wait' ? 1 : 0,
          page: 1,
          page_size: 100,
        }),
    )

    await renderDialog()

    expect(await screen.findByText('retrying.mkv')).toBeVisible()
    expect(screen.getByText('已确认未完成，任务已交还后台重试；可在整理历史查看最终结果。')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '查看详情' })).not.toBeInTheDocument()
    expect(mocks.apiManualReviewGet).toHaveBeenCalledWith('transfer/tasks/manual-reviews', {
      params: {
        state: 'retry_wait',
        page: 1,
        page_size: 100,
      },
    })
  })

  it('shows partial manual-review load failures while preserving the successful state page', async () => {
    const review = createManualReview('/downloads/partial-retry.mkv', { state: 'retry_wait' })
    mocks.apiGet.mockResolvedValue([])
    mocks.apiManualReviewGet.mockImplementation(
      (_url: string, config: { params: { state: 'manual_review' | 'retry_wait' } }) =>
        config.params.state === 'manual_review'
          ? Promise.reject(new Error('manual-review unavailable'))
          : Promise.resolve({ items: [review], total: 1, page: 1, page_size: 100 }),
    )

    await renderDialog()

    expect(await screen.findByText('partial-retry.mkv')).toBeVisible()
    expect(screen.getByRole('alert')).toHaveTextContent('待人工复核任务加载失败')
    expect(screen.getByRole('button', { name: '重新加载' })).toBeInTheDocument()
  })

  it('keeps media with different real identities in separate tabs even when title_year matches', async () => {
    const user = userEvent.setup()
    mocks.apiGet.mockResolvedValue([
      createQueueItem({
        id: 7101,
        path: '/downloads/source-a.mkv',
        title: '来源 A',
        titleYear: '同名作品 (2026)',
      }),
      createQueueItem({
        id: 7102,
        path: '/downloads/source-b.mkv',
        title: '来源 B',
        titleYear: '同名作品 (2026)',
      }),
    ])

    await renderDialog()

    const mediaList = await screen.findByRole('navigation', { name: '媒体队列' })
    const mediaButtons = within(mediaList).getAllByRole('button')
    expect(mediaButtons).toHaveLength(2)
    expect(screen.getByText('来源 A.mkv')).toBeInTheDocument()
    expect(screen.queryByText('来源 B.mkv')).not.toBeInTheDocument()

    await user.click(mediaButtons[1])

    expect(screen.getByText('来源 B.mkv')).toBeInTheDocument()
    expect(screen.queryByText('来源 A.mkv')).not.toBeInTheDocument()
  })

  it('uses fixed medium poster rounding without an active-card accent strip', async () => {
    mocks.apiGet.mockResolvedValue(createQueue('圆角媒体', '/downloads/rounded.mkv'))

    const { container } = await renderDialog()

    await screen.findByRole('navigation', { name: '媒体队列' })
    expect(container.querySelector('.media-selector__poster')).toHaveClass('rounded-md')
    expect(container.querySelector('.active-media__poster')).toHaveClass('rounded-md')
    expect(transferQueueSource).not.toContain('.media-selector__item::before')
    expect(transferQueueSource).not.toContain('.media-selector__item--active::before')
    expect(transferQueueSource).not.toContain('border-radius: var(--app-control-radius)')
  })

  it('uses canonical built-in identities before falling back to the title', async () => {
    const builtIn = createQueueItem({
      id: 7301,
      path: '/downloads/built-in.mkv',
      title: '内置来源',
      titleYear: '重复标题 (2026)',
    })
    const custom = createQueueItem({
      id: 7302,
      path: '/downloads/custom.mkv',
      title: '自定义来源',
      titleYear: '重复标题 (2026)',
    })
    custom.media.media_source = 'bilibili'
    custom.media.media_id = 'custom-7302'
    const fallback = createQueueItem({
      id: 7399,
      path: '/downloads/title-fallback.mkv',
      title: '标题回退',
      titleYear: '唯一回退标题 (2026)',
    })
    fallback.media.media_source = undefined
    fallback.media.media_id = undefined
    mocks.apiGet.mockResolvedValue([builtIn, custom, fallback])

    await renderDialog()

    const mediaList = await screen.findByRole('navigation', { name: '媒体队列' })
    expect(within(mediaList).getAllByRole('button')).toHaveLength(3)
    expect(screen.getByText('3 部媒体 · 3 个文件')).toBeInTheDocument()
  })

  it('keeps different seasons of the same media in independent tabs', async () => {
    const user = userEvent.setup()
    mocks.apiGet.mockResolvedValue([
      createQueueItem({
        id: 7350,
        path: '/downloads/season-1.mkv',
        season: 1,
        title: '季度作品 S01',
        titleYear: '季度作品 (2026)',
      }),
      createQueueItem({
        id: 7350,
        path: '/downloads/season-2.mkv',
        season: 2,
        title: '季度作品 S02',
        titleYear: '季度作品 (2026)',
      }),
    ])

    await renderDialog()

    const mediaList = await screen.findByRole('navigation', { name: '媒体队列' })
    expect(within(mediaList).getByRole('button', { name: /季度作品 \(2026\) S01/ })).toBeInTheDocument()
    const seasonTwoButton = within(mediaList).getByRole('button', { name: /季度作品 \(2026\) S02/ })
    expect(screen.getByText('季度作品 S01.mkv')).toBeInTheDocument()

    await user.click(seasonTwoButton)

    expect(screen.getByText('季度作品 S02.mkv')).toBeInTheDocument()
    expect(screen.queryByText('季度作品 S01.mkv')).not.toBeInTheDocument()
  })

  it('preserves the active media tab when polling returns the same jobs in a different order', async () => {
    vi.useFakeTimers()
    const first = createQueueItem({
      id: 7361,
      path: '/downloads/order-a.mkv',
      title: '顺序 A',
    })
    const second = createQueueItem({
      id: 7362,
      path: '/downloads/order-b.mkv',
      title: '顺序 B',
    })
    mocks.apiGet.mockResolvedValueOnce([first, second]).mockResolvedValueOnce([second, first])

    await renderDialog()
    await flushPromises()
    const mediaList = screen.getByRole('navigation', { name: '媒体队列' })
    within(mediaList).getAllByRole('button')[1].click()
    await flushPromises()
    expect(screen.getByText('顺序 B.mkv')).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()

    expect(screen.getByText('顺序 B.mkv')).toBeInTheDocument()
    expect(screen.queryByText('顺序 A.mkv')).not.toBeInTheDocument()
    expect(within(mediaList).getAllByRole('button')[0]).toHaveAttribute('aria-current', 'true')
  })

  it('renders task states and applies dynamic SSE progress to the matching running file', async () => {
    const running = createQueueItem({
      id: 7201,
      path: '/downloads/running-progress.mkv',
      title: '进度文件',
    })
    running.tasks.push({
      fileitem: {
        name: '已经完成.mkv',
        path: '/downloads/completed.mkv',
        size: 2048,
        storage: 'local',
        type: 'file',
      },
      meta: createMetaInfo(),
      state: 'completed',
    })
    mocks.apiGet.mockResolvedValue([running])

    await renderDialog()

    await waitFor(() => expect(mocks.progressControllers).toHaveLength(1))
    mocks.progressControllers[0].handler(
      new MessageEvent('message', {
        data: JSON.stringify({ enable: true, value: 42 }),
      }),
    )
    await flushPromises()

    expect(screen.getByText('正在整理')).toBeInTheDocument()
    expect(screen.getByText('完成')).toBeInTheDocument()
    expect(screen.getByText('42%')).toBeInTheDocument()
    expect(screen.getByText('100%')).toBeInTheDocument()
    expect(screen.getAllByText('1 / 2 个文件')).toHaveLength(2)
  })

  it('renders waiting, failed, and cancelled task states without starting progress streams', async () => {
    const queue = createQueueItem({
      id: 7401,
      path: '/downloads/waiting.mkv',
      state: 'waiting',
      title: '终态展示',
    })
    queue.tasks.push(
      {
        fileitem: {
          name: '失败.mkv',
          path: '/downloads/failed.mkv',
          size: 2048,
          storage: 'local',
          type: 'file',
        },
        meta: createMetaInfo(),
        state: 'failed',
      },
      {
        fileitem: {
          name: '已取消.mkv',
          path: '/downloads/cancelled.mkv',
          size: 4096,
          storage: 'local',
          type: 'file',
        },
        meta: createMetaInfo(),
        state: 'cancelled',
      },
    )
    mocks.apiGet.mockResolvedValue([queue])

    await renderDialog()

    expect(await screen.findByText('等待中')).toBeInTheDocument()
    expect(screen.getByText('失败')).toBeInTheDocument()
    expect(screen.getByText('已取消')).toBeInTheDocument()
    expect(mocks.progressControllers).toHaveLength(0)
    expect(screen.getAllByText('0%')).toHaveLength(5)
  })

  it('stops a file stream when the task reaches a terminal state on the next poll', async () => {
    vi.useFakeTimers()
    mocks.apiGet
      .mockResolvedValueOnce(createQueue('状态迁移', '/downloads/terminal.mkv'))
      .mockResolvedValueOnce(createQueue('状态迁移', '/downloads/terminal.mkv', 'completed'))

    await renderDialog()
    await flushPromises()
    expect(mocks.progressControllers).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()

    expect(mocks.progressControllers[0].stop).toHaveBeenCalledOnce()
    expect(screen.getByText('完成')).toBeInTheDocument()
  })

  it('stops every running file progress stream when the dialog unmounts with a non-empty queue', async () => {
    mocks.apiGet.mockResolvedValue(createQueue('仍在整理', '/downloads/running.mkv'))

    const { unmount } = await renderDialog()

    await waitFor(() => expect(mocks.progressControllers).toHaveLength(1))
    expect(mocks.progressControllers[0].start).toHaveBeenCalledOnce()

    unmount()

    expect(mocks.progressControllers[0].stop).toHaveBeenCalledOnce()
  })

  it('does not overlap queue snapshots while a slow response is pending', async () => {
    vi.useFakeTimers()
    const slow = createDeferred<TransferQueue[]>()
    const next = createDeferred<TransferQueue[]>()
    mocks.apiGet.mockReturnValueOnce(slow.promise).mockReturnValueOnce(next.promise)

    await renderDialog()
    expect(mocks.apiGet).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(3000)
    expect(mocks.apiGet).toHaveBeenCalledOnce()

    slow.resolve(createQueue('慢响应快照', '/downloads/slow.mkv'))
    await flushPromises()
    expect(screen.getAllByText('慢响应快照 (2026)')).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(3000)
    expect(mocks.apiGet).toHaveBeenCalledTimes(2)

    next.resolve(createQueue('下一次快照', '/downloads/next.mkv'))
    await flushPromises()
    expect(screen.queryAllByText('慢响应快照 (2026)')).toHaveLength(0)
    expect(screen.getAllByText('下一次快照 (2026)')).toHaveLength(2)
  })

  it('keeps the current queue visible while the next serial poll is pending', async () => {
    vi.useFakeTimers()
    const first = createDeferred<TransferQueue[]>()
    const second = createDeferred<TransferQueue[]>()
    mocks.apiGet.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    await renderDialog()
    expect(mocks.apiGet).toHaveBeenCalledOnce()

    first.resolve(createQueue('首个可用快照', '/downloads/first-available.mkv'))
    await flushPromises()
    expect(screen.getAllByText('首个可用快照 (2026)')).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(3000)
    expect(mocks.apiGet).toHaveBeenCalledTimes(2)
    expect(screen.getAllByText('首个可用快照 (2026)')).toHaveLength(2)

    second.resolve(createQueue('后续快照', '/downloads/follow-up.mkv'))
    await flushPromises()
    expect(screen.queryAllByText('首个可用快照 (2026)')).toHaveLength(0)
    expect(screen.getAllByText('后续快照 (2026)')).toHaveLength(2)
  })

  it('ignores a pending queue response after the dialog unmounts', async () => {
    const pendingQueue = createDeferred<TransferQueue[]>()
    mocks.apiGet.mockReturnValue(pendingQueue.promise)

    const { unmount } = await renderDialog()
    expect(mocks.apiGet).toHaveBeenCalledOnce()
    unmount()

    pendingQueue.resolve(createQueue('卸载后快照', '/downloads/after-unmount.mkv'))
    await flushPromises()

    expect(mocks.useProgressSSE).not.toHaveBeenCalled()
  })

  it('refreshes after DELETE regardless of a response body that resembles success false', async () => {
    const user = userEvent.setup()
    const queue = createQueue('待取消', '/downloads/cancel.mkv')
    mocks.apiGet.mockResolvedValueOnce(queue).mockResolvedValueOnce([])
    mocks.apiDelete.mockResolvedValue({ success: false })

    await renderDialog()
    await user.click(await screen.findByRole('button', { name: '取消任务' }))
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledTimes(2))

    expect(mocks.apiDelete).toHaveBeenCalledWith('transfer/queue', {
      data: queue[0].tasks[0].fileitem,
    })
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(await screen.findByText('没有正在整理的任务')).toBeInTheDocument()
  })

  it('does not refresh or recreate progress streams when DELETE resolves after unmount', async () => {
    const user = userEvent.setup()
    const pendingDelete = createDeferred<unknown>()
    mocks.apiGet.mockResolvedValue(createQueue('卸载中取消', '/downloads/unmounted-delete.mkv'))
    mocks.apiDelete.mockReturnValue(pendingDelete.promise)

    const { unmount } = await renderDialog()
    await user.click(await screen.findByRole('button', { name: '取消任务' }))
    expect(mocks.apiDelete).toHaveBeenCalledOnce()
    expect(mocks.useProgressSSE).toHaveBeenCalledOnce()

    unmount()
    pendingDelete.resolve(undefined)
    await flushPromises()

    expect(mocks.apiGet).toHaveBeenCalledOnce()
    expect(mocks.useProgressSSE).toHaveBeenCalledOnce()
    expect(mocks.progressControllers[0].stop).toHaveBeenCalledOnce()
  })

  it('shows the existing error toast when DELETE fails and keeps the current queue visible', async () => {
    const user = userEvent.setup()
    mocks.apiGet.mockResolvedValue(createQueue('取消失败', '/downloads/cancel-failed.mkv'))
    mocks.apiDelete.mockRejectedValue(new Error('network failure'))

    await renderDialog()
    await user.click(await screen.findByRole('button', { name: '取消任务' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('服务器连接失败'))
    expect(screen.getByText('取消失败.mkv')).toBeInTheDocument()
    expect(mocks.apiGet).toHaveBeenCalledOnce()
  })

  it('separates GET failure from an empty queue and retries in place', async () => {
    const user = userEvent.setup()
    mocks.apiGet.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([])

    await renderDialog()

    expect(await screen.findByText('服务器连接失败')).toBeInTheDocument()
    expect(screen.queryByText('没有正在整理的任务')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '重试' }))

    expect(await screen.findByText('没有正在整理的任务')).toBeInTheDocument()
    expect(mocks.apiGet).toHaveBeenCalledTimes(2)
  })

  it('displays total and pending counts for truncated queues and stops all tasks after confirmation', async () => {
    const user = userEvent.setup()
    const queue = createQueue('超大音乐库', '/downloads/music/song-1.flac', 'waiting')
    const page: TransferQueuePage = {
      items: queue,
      total: 120,
      pending_total: 880,
      page: 1,
      count: 100,
    }
    mocks.apiGet.mockResolvedValueOnce(page).mockResolvedValueOnce({
      items: [],
      total: 0,
      pending_total: 0,
      page: 1,
      count: 100,
    })
    mocks.apiDelete.mockResolvedValue({ cancelled: 1000, stopping: 0 })

    await renderDialog()

    expect(await screen.findByText('仅展示前 1 个，共 1000 个任务')).toBeInTheDocument()
    expect(screen.getByText('1 部媒体 · 1000 个文件')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '全部停止' }))
    expect(await screen.findByText('确认停止全部整理任务？')).toBeInTheDocument()
    expect(screen.getByText(/1000 个整理任务/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '确认停止全部' }))

    await waitFor(() => expect(mocks.apiDelete).toHaveBeenCalledWith('transfer/queue/all'))
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已停止并清空 1000 个待整理任务')
    expect(await screen.findByText('没有正在整理的任务')).toBeInTheDocument()
  })

  it('renders pending-only durable tasks after restart and allows stopping them directly', async () => {
    const user = userEvent.setup()
    mocks.apiGet
      .mockResolvedValueOnce({
        items: [],
        total: 0,
        pending_total: 250,
        page: 1,
        count: 100,
      })
      .mockResolvedValueOnce({
        items: [],
        total: 0,
        pending_total: 0,
        page: 1,
        count: 100,
      })
    mocks.apiDelete.mockResolvedValue({ cancelled: 249, stopping: 1 })

    await renderDialog()

    expect(await screen.findAllByText('有 250 个整理任务正在等待后台恢复')).toHaveLength(2)
    expect(screen.queryByText('没有正在整理的任务')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '全部停止' }))
    await user.click(await screen.findByRole('button', { name: '确认停止全部' }))

    await waitFor(() => expect(mocks.apiDelete).toHaveBeenCalledWith('transfer/queue/all'))
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已取消 249 个待整理任务，并向 1 个运行中任务发送停止信号')
    expect(await screen.findByText('没有正在整理的任务')).toBeInTheDocument()
  })

  it('shows an error toast when stopping all tasks fails', async () => {
    const user = userEvent.setup()
    mocks.apiGet.mockResolvedValue(createQueue('停止失败', '/downloads/fail-stop.mkv', 'waiting'))
    mocks.apiDelete.mockRejectedValue(new Error('network error'))

    await renderDialog()
    await user.click(await screen.findByRole('button', { name: '全部停止' }))
    await user.click(await screen.findByRole('button', { name: '确认停止全部' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('停止整理队列失败，请稍后重试'))
    expect(screen.getByText('停止失败.mkv')).toBeInTheDocument()
  })
})
