import { computed, onScopeDispose, ref, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'
import {
  getTemplateContext,
  getTemplateContextOptions,
  previewNotificationTemplate,
  TemplateServiceError,
  testNotificationTemplate,
} from '@/api/notificationTemplates'
import type {
  NotificationTemplate,
  NotificationTemplateFormat,
  TemplateContextDescriptor,
  TemplateContextOption,
  TemplateContextOverrides,
  TemplateDiagnostic,
  TemplateJsonObject,
  TemplateMediaType,
  TemplatePreviewRequest,
  TemplatePreviewResponse,
} from '@/api/notificationTemplateTypes'

/** 同一场景合并草稿的预览输入；上下文只保留在当前编辑会话。 */
export interface NotificationTemplatePreviewOptions {
  templateType: MaybeRefOrGetter<string>
  template: MaybeRefOrGetter<NotificationTemplate | null>
  format: MaybeRefOrGetter<NotificationTemplateFormat>
  enabled?: MaybeRefOrGetter<boolean>
  /** 预览面板可见时自动更新；关闭不重置编辑会话及上下文，显式提交仍可校验。 */
  autoPreview?: MaybeRefOrGetter<boolean>
  /** 设置页已读取的首次场景描述，仅挂载初始化时消费，后续刷新仍请求服务端。 */
  initialContext?: TemplateContextDescriptor
}

/** 每次请求保留独立输入及上下文代次，结果归属不依赖组件状态或对象身份。 */
interface PreviewSnapshot {
  request: TemplatePreviewRequest
  signature: string
  contextRevision: number
}
/** 最新校验与可保留展示的结果共用同一快照结构。 */
interface PreviewResult {
  snapshot: PreviewSnapshot
  response: TemplatePreviewResponse
}
/** 显式重试和提交可接管同一草稿的自动请求，使布局切换不会取消它。 */
interface PreviewTask {
  promise: Promise<void>
  controller: AbortController
  automatic: boolean
}

/** 使用后端权威校验，隔离草稿、上下文与异步请求的生命周期。 */
export function useNotificationTemplatePreview(options: NotificationTemplatePreviewOptions) {
  const descriptor = shallowRef<TemplateContextDescriptor | null>(null)
  const contextStatus = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const contextError = ref('')
  // 选择器持有完整记录，即使下一页或搜索结果为空也能回显名称。
  const selectedRecord = shallowRef<TemplateContextOption | null>(null)
  const recordId = computed(() => selectedRecord.value?.id)
  const mediaType = ref<TemplateMediaType | undefined>()
  const recordsPage = ref(0)
  const recordsCount = ref(20)
  const recordsTotal = ref(0)
  const recordsQuery = ref('')
  const hasMoreRecords = computed(() => recordsPage.value * recordsCount.value < recordsTotal.value)
  const overrides = ref<TemplateContextOverrides>({})
  const records = ref<TemplateContextOption[]>([])
  const recordsLoading = ref(false)
  const status = ref<'idle' | 'loading' | 'success' | 'invalid' | 'error'>('idle')
  const error = ref('')
  // 插入菜单和悬浮提示使用同一次上下文快照，编辑草稿不会清除可用变量。
  const variableSnapshot = shallowRef<Pick<TemplatePreviewResponse, 'variables' | 'variable_values'>>()
  const variableValues = computed<TemplateJsonObject>(() => variableSnapshot.value?.variable_values ?? {})
  const variables = computed(() => variableSnapshot.value?.variables ?? descriptor.value?.variables ?? [])
  const testing = ref(false)
  const testStatus = ref<'idle' | 'success' | 'error'>('idle')
  const testError = ref('')

  const disposed = ref(false)
  const enabled = computed(() => !disposed.value && (toValue(options.enabled) ?? true))
  const autoPreview = computed(() => toValue(options.autoPreview) ?? true)
  // 每种请求格式各保留当前输入的一份校验结果，回退消息仍归属原请求格式。
  const previewCache = new Map<NotificationTemplateFormat, PreviewResult>()
  const currentPreview = shallowRef<PreviewResult | null>(null)
  const renderedPreviews = shallowRef<Partial<Record<NotificationTemplateFormat, PreviewResult>>>({})
  const contextRevision = ref(0)
  let contextGeneration = 0
  let recordsGeneration = 0
  let previewGeneration = 0
  let testGeneration = 0
  let contextController: AbortController | undefined
  let recordsController: AbortController | undefined
  let testController: AbortController | undefined
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let previewTask: PreviewTask | undefined
  let initialContext = options.initialContext

  const context = computed(() => ({
    ...(recordId.value !== undefined ? { record_id: recordId.value } : {}),
    overrides: overrides.value,
  }))
  // 草稿和格式变化不影响变量值；上下文变化必须同步清除旧快照和图片，避免短暂串值、串图。
  const contextSignature = computed(() =>
    JSON.stringify({ enabled: enabled.value, template_type: toValue(options.templateType), context: context.value }),
  )
  function invalidateContext() {
    variableSnapshot.value = undefined
    contextRevision.value += 1
  }
  watch(contextSignature, invalidateContext, { flush: 'sync' })
  // 格式仅用于选择同一输入的缓存；草稿或上下文代次改变时两种格式一起失效。
  const inputSignature = computed(() =>
    JSON.stringify({
      enabled: enabled.value,
      template_type: toValue(options.templateType),
      template: toValue(options.template),
      context: context.value,
      contextRevision: contextRevision.value,
    }),
  )
  const signature = computed(() => JSON.stringify({ input: inputSignature.value, format: toValue(options.format) }))
  // 描述接口先返回默认记录；只有记录或非空覆盖值具备后才请求渲染，空选择是待配置状态。
  const hasPreviewContext = computed(() => recordId.value !== undefined || Object.keys(overrides.value).length > 0)
  const needsContext = computed(() => contextStatus.value === 'ready' && !hasPreviewContext.value)
  const previewEnabled = computed(
    () =>
      enabled.value && contextStatus.value === 'ready' && hasPreviewContext.value && toValue(options.template) !== null,
  )
  /** 只展示请求格式匹配的结果；跨上下文保留陈旧正文时隐藏图片，不修改后端响应。 */
  const matchingPreview = computed(() => renderedPreviews.value[toValue(options.format)] ?? null)
  const result = computed(() => matchingPreview.value?.response ?? null)
  const hideImages = computed(
    () => matchingPreview.value !== null && matchingPreview.value.snapshot.contextRevision !== contextRevision.value,
  )
  const diagnostics = computed<TemplateDiagnostic[]>(() => currentPreview.value?.response.errors ?? [])
  const stale = computed(
    () =>
      matchingPreview.value !== null &&
      (matchingPreview.value.snapshot.signature !== signature.value || status.value !== 'success'),
  )
  const canSubmit = computed(
    () =>
      previewEnabled.value &&
      status.value === 'success' &&
      currentPreview.value?.response.valid === true &&
      currentPreview.value.response.empty === false &&
      currentPreview.value.snapshot.signature === signature.value,
  )

  function messageOf(cause: unknown) {
    return cause instanceof Error ? cause.message : String(cause)
  }

  function clearDebounce() {
    if (debounceTimer !== undefined) clearTimeout(debounceTimer)
    debounceTimer = undefined
  }

  function cancelRecords() {
    recordsGeneration += 1
    recordsController?.abort()
    recordsController = undefined
    recordsLoading.value = false
  }

  function cancelTest() {
    testGeneration += 1
    testController?.abort()
    testController = undefined
    testing.value = false
    testStatus.value = 'idle'
    testError.value = ''
  }

  function cancelPreview() {
    clearDebounce()
    previewGeneration += 1
    previewTask?.controller.abort()
    previewTask = undefined
    if (status.value === 'loading') status.value = 'idle'
  }

  function invalidatePreview() {
    cancelPreview()
    currentPreview.value = null
    status.value = 'idle'
    error.value = ''
    cancelTest()
  }

  function requestSnapshot(): PreviewSnapshot {
    return {
      signature: signature.value,
      contextRevision: contextRevision.value,
      // 标量列表也需复制，防止等待期间的原地编辑改变已发出的请求。
      request: JSON.parse(
        JSON.stringify({
          template_type: toValue(options.templateType),
          template: toValue(options.template),
          format: toValue(options.format),
          channel: 'telegram',
          context: context.value,
        }),
      ) as TemplatePreviewRequest,
    }
  }

  async function searchRecords(query: string): Promise<void> {
    if (query === recordsQuery.value && (recordsLoading.value || recordsPage.value > 0)) return
    await resetRecords(query)
  }

  function clearRecordResults(query: string) {
    cancelRecords()
    recordsQuery.value = query
    records.value = []
    recordsPage.value = 0
    recordsCount.value = 20
    recordsTotal.value = 0
  }

  async function resetRecords(query: string): Promise<void> {
    clearRecordResults(query)
    await requestRecords(1)
  }

  async function loadMoreRecords(): Promise<void> {
    if (recordsLoading.value || !hasMoreRecords.value) return
    await requestRecords(recordsPage.value + 1)
  }

  async function requestRecords(page: number): Promise<void> {
    if (!enabled.value || contextStatus.value !== 'ready') return
    contextError.value = ''
    const generation = recordsGeneration
    const controller = new AbortController()
    recordsController = controller
    recordsLoading.value = true
    try {
      const response = await getTemplateContextOptions(
        toValue(options.templateType),
        {
          query: recordsQuery.value,
          page,
          count: recordsCount.value,
          ...(mediaType.value ? { media_type: mediaType.value } : {}),
        },
        controller.signal,
      )
      if (generation !== recordsGeneration || controller.signal.aborted) return
      records.value = page === 1 ? response.items : [...records.value, ...response.items]
      const selected = response.items.find(item => item.id === recordId.value)
      if (selected) selectedRecord.value = selected
      recordsPage.value = response.page
      recordsCount.value = response.count
      recordsTotal.value = response.total
    } catch (cause) {
      if (generation !== recordsGeneration || controller.signal.aborted) return
      // 搜索失败不撤销可用的默认上下文，所选记录是否必需仍由后端预览判定。
      contextError.value = messageOf(cause)
    } finally {
      if (generation === recordsGeneration) {
        recordsController = undefined
        recordsLoading.value = false
      }
    }
  }

  async function loadContext(initialContext?: TemplateContextDescriptor): Promise<void> {
    contextGeneration += 1
    const generation = contextGeneration
    contextController?.abort()
    contextController = undefined
    contextStatus.value = enabled.value ? 'loading' : 'idle'
    invalidateContext()
    contextError.value = ''
    clearRecordResults(recordsQuery.value)
    if (!enabled.value) return
    const controller = new AbortController()
    contextController = controller
    try {
      const response = initialContext ?? (await getTemplateContext(toValue(options.templateType), controller.signal))
      if (generation !== contextGeneration || controller.signal.aborted) return
      const record = response.default_record
      if (!descriptor.value) {
        const type = record?.media_type
        mediaType.value = type === '电影' || type === '电视剧' || type === '音乐' ? type : undefined
        selectedRecord.value = record ?? null
      } else if (record && record.id === recordId.value) {
        selectedRecord.value = record
      }
      descriptor.value = response
      contextStatus.value = 'ready'
    } catch (cause) {
      if (generation !== contextGeneration || controller.signal.aborted) return
      contextStatus.value = 'error'
      contextError.value = messageOf(cause)
    } finally {
      if (generation === contextGeneration) contextController = undefined
    }
  }

  function refreshContext(): Promise<void> {
    return loadContext()
  }

  // 预览与试发回执共用权威结果处理，失败诊断不能被旧的成功校验遮住。
  function applyPreview(response: TemplatePreviewResponse, snapshot: PreviewSnapshot) {
    const completed = { response, snapshot }
    const format = snapshot.request.format
    previewCache.set(format, completed)
    currentPreview.value = completed
    variableSnapshot.value = { variables: response.variables, variable_values: response.variable_values }
    status.value = response.valid && !response.empty ? 'success' : 'invalid'
    const previous = renderedPreviews.value[format]?.response
    if (status.value === 'success' || !previous?.valid) {
      renderedPreviews.value = { ...renderedPreviews.value, [format]: completed }
    }
  }

  function refreshPreview(): Promise<void> {
    return startPreview(false)
  }

  function startPreview(automatic: boolean): Promise<void> {
    if (previewTask) {
      if (!automatic) previewTask.automatic = false
      return previewTask.promise
    }
    if (!previewEnabled.value) return Promise.resolve()

    invalidatePreview()
    // 显式重试失败后不能通过切换视图恢复被本次请求撤销的旧校验资格。
    previewCache.delete(toValue(options.format))
    const controller = new AbortController()
    const promise = requestPreview(requestSnapshot(), controller, previewGeneration)
    previewTask = { promise, controller, automatic }
    status.value = 'loading'
    return promise
  }

  /** 复用正在校验的同一草稿，隐藏预览时也可按需获得权威保存资格。 */
  async function validateForSubmit(): Promise<boolean> {
    if (canSubmit.value) return true
    if (!previewEnabled.value) return false
    const task = refreshPreview()
    const generation = previewGeneration
    await task
    return generation === previewGeneration && canSubmit.value
  }

  async function requestPreview(
    snapshot: PreviewSnapshot,
    controller: AbortController,
    generation: number,
  ): Promise<void> {
    try {
      const response = await previewNotificationTemplate(snapshot.request, controller.signal)
      if (generation !== previewGeneration || controller.signal.aborted || snapshot.signature !== signature.value)
        return
      applyPreview(response, snapshot)
    } catch (cause) {
      if (generation !== previewGeneration || controller.signal.aborted) return
      status.value = 'error'
      error.value = messageOf(cause)
      variableSnapshot.value = undefined
    } finally {
      if (generation === previewGeneration) previewTask = undefined
    }
  }

  async function sendTest(): Promise<boolean> {
    if (testing.value || !canSubmit.value) return false
    const generation = ++testGeneration
    const snapshot = requestSnapshot()
    const controller = new AbortController()
    testController = controller
    testing.value = true
    testStatus.value = 'idle'
    testError.value = ''
    try {
      const response = await testNotificationTemplate({ ...snapshot.request, target: 'all' }, controller.signal)
      if (generation !== testGeneration || controller.signal.aborted || snapshot.signature !== signature.value)
        return false
      applyPreview(response.preview, snapshot)
      testStatus.value = response.accepted ? 'success' : 'error'
      return response.accepted
    } catch (cause) {
      if (generation !== testGeneration || controller.signal.aborted) return false
      // 非法回执无法提供本次重新校验的依据，旧预览只保留展示，必须刷新后才能提交。
      if (cause instanceof TemplateServiceError && cause.kind === 'invalid-response') {
        previewCache.delete(snapshot.request.format)
        currentPreview.value = null
        status.value = 'error'
        error.value = messageOf(cause)
        variableSnapshot.value = undefined
      }
      testStatus.value = 'error'
      testError.value = messageOf(cause)
      return false
    } finally {
      if (generation === testGeneration) {
        testController = undefined
        testing.value = false
      }
    }
  }

  watch(
    mediaType,
    () => {
      if (contextStatus.value !== 'ready') return
      selectedRecord.value = null
      void resetRecords('')
    },
    { flush: 'sync' },
  )
  watch(
    [inputSignature, () => toValue(options.format), contextStatus],
    ([input, , context], [previousInput, , previousContext]) => {
      // 必须同步撤销旧视图的资格；只有同一输入对应的目标格式校验才能恢复。
      invalidatePreview()
      if (input !== previousInput || context !== previousContext) previewCache.clear()
      const cached = previewEnabled.value ? previewCache.get(toValue(options.format)) : undefined
      if (cached?.snapshot.signature === signature.value) {
        applyPreview(cached.response, cached.snapshot)
        return
      }
      if (autoPreview.value && previewEnabled.value) {
        debounceTimer = setTimeout(() => void startPreview(true), 350)
      }
    },
    { flush: 'sync' },
  )
  watch(
    autoPreview,
    active => {
      if (!active && previewTask?.automatic) {
        cancelPreview()
        return
      }
      clearDebounce()
      if (
        active &&
        !testing.value &&
        previewEnabled.value &&
        currentPreview.value?.snapshot.signature !== signature.value
      ) {
        void startPreview(true)
      }
    },
    { flush: 'sync' },
  )
  watch(
    [() => toValue(options.templateType), enabled],
    () => {
      contextStatus.value = 'idle'
      descriptor.value = null
      selectedRecord.value = null
      overrides.value = {}
      mediaType.value = undefined
      recordsQuery.value = ''
      renderedPreviews.value = {}
      previewCache.clear()
      // 只在首次挂载复用设置页响应，防止重开或切换场景误用旧上下文。
      const seed = initialContext
      initialContext = undefined
      void loadContext(seed)
    },
    { immediate: true, flush: 'sync' },
  )
  onScopeDispose(() => {
    disposed.value = true
    contextGeneration += 1
    contextController?.abort()
    cancelRecords()
    invalidatePreview()
  })

  return {
    descriptor,
    contextStatus,
    contextError,
    needsContext,
    selectedRecord,
    mediaType,
    recordsPage,
    recordsTotal,
    hasMoreRecords,
    loadMoreRecords,
    overrides,
    records,
    recordsLoading,
    status,
    error,
    result,
    hideImages,
    variables,
    variableValues,
    diagnostics,
    stale,
    canSubmit,
    testing,
    testStatus,
    testError,
    refreshContext,
    searchRecords,
    refreshPreview,
    validateForSubmit,
    sendTest,
  }
}
