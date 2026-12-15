<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import CryptoJS from 'crypto-js'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'
import noImage from '@images/no-image.jpeg'
import { formatFileSize } from '@/@core/utils/formatters'
import api from '@/api'
import { listStorageOptions } from '@/api/storage'
import type {
  FileItem,
  MediaInfo,
  StorageOption,
  TransferManualReviewPage,
  TransferManualReviewTask,
  TransferQueue,
  TransferQueueClearData,
  TransferQueuePage,
} from '@/api/types'
import { useBackground } from '@/composables/useBackground'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useGlobalSettingsStore } from '@/stores'
import { getDisplayImageUrl, getTmdbImageUrl } from '@/utils/imageUtils'
import TransferManualReviewDialog from './TransferManualReviewDialog.vue'
import TransferManualReviewPanel from './TransferManualReviewPanel.vue'

type TransferTask = TransferQueue['tasks'][number]
type FileProgressSSE = ReturnType<ReturnType<typeof useBackground>['useProgressSSE']>
type QueueWorkspace = 'queue' | 'review'
type ManualReviewState = 'manual_review' | 'retry_wait'

interface MediaTaskGroup {
  key: string
  media: TransferQueue['media']
  season?: number
  tasks: TransferTask[]
  total: number
  completed: number
}

const TRANSFER_QUEUE_PAGE_SIZE = 100
const MANUAL_REVIEW_PAGE_SIZE = 100
const MAX_FILE_PROGRESS_STREAMS = 12

// 多语言支持
const { t } = useI18n()
const { useProgressSSE } = useBackground()
const toast = useToast()

// 显示器宽度
const display = useDisplay()

// 全局图片设置
const globalSettingsStore = useGlobalSettingsStore()
const globalSettings = globalSettingsStore.globalSettings

// 定义触发的自定义事件
const emit = defineEmits(['close'])

// 数据列表
const dataList = ref<TransferQueue[]>([])
const queueTotal = ref(0)
const pendingTotal = ref(0)
const queueLoadFailed = ref(false)
const stopAllDialogOpen = ref(false)
const stoppingAll = ref(false)

// durable 整理执行异常后等待管理员判定的任务，按状态分桶以支持独立分页与批量操作。
const manualReviewItems = ref<TransferManualReviewTask[]>([])
const retryWaitItems = ref<TransferManualReviewTask[]>([])
const manualReviewPendingTotal = ref(0)
const retryWaitTotal = ref(0)
const manualReviewLoadedPages = ref(1)
const retryWaitLoadedPages = ref(1)
const manualReviewLoadFailed = ref(false)
const manualReviewLoadingMore = ref(false)
const manualReviewBusy = ref(false)

// 懒加载存储配置以把多实例存储 ID 映射为可读名称。
const storages = ref<StorageOption[]>([])
let storagesLoadStarted = false

// 活动工作区：仅有人工复核任务时直接全屏展开复核工作区；同时存在整理进度时提供标签切换。
const activeWorkspace = ref<QueueWorkspace>('queue')
const hasUserSelectedWorkspace = ref(false)

// 文件进度映射
const fileProgressMap = ref<Map<string, { enable: boolean; value: number }>>(new Map())

// 进度是否激活
const progressActive = ref(false)

// 活动媒体
const activeTab = ref('')

// 定时器引用
const queueTimer = ref<ReturnType<typeof setTimeout> | null>(null)

// 文件进度SSE连接映射
const fileProgressSSEMap = ref<Map<string, FileProgressSSE>>(new Map())

// 请求只能覆盖更早提交的快照，较新的未完成请求不阻塞当前可用结果。
let nextQueueRequestId = 0
let latestCommittedQueueRequestId = 0
let nextManualReviewRequestId = 0
let latestCommittedManualReviewRequestId = 0
let queueRefreshInFlight = false

// 异步操作完成后只有仍挂载的弹窗可以继续刷新队列或提示错误。
let isMounted = false

// 状态标签
const stateDict = computed<Record<string, string>>(() => ({
  waiting: t('dialog.transferQueue.waitingState'),
  running: t('dialog.transferQueue.runningState'),
  completed: t('dialog.transferQueue.finishedState'),
  failed: t('dialog.transferQueue.failedState'),
  cancelled: t('dialog.transferQueue.cancelledState'),
}))

const hasQueueTasks = computed(() => dataList.value.length > 0 || pendingTotal.value > 0)
const hasManualReviewItems = computed(() => manualReviewItems.value.length > 0 || retryWaitItems.value.length > 0)
const manualReviewTotal = computed(() => manualReviewPendingTotal.value + retryWaitTotal.value)
const hasReviewContent = computed(() => hasManualReviewItems.value || manualReviewLoadFailed.value)
const showWorkspaceTabs = computed(() => hasQueueTasks.value && hasReviewContent.value)

// 根据当前队列与复核任务的存在情况同步工作区视图，但尊重用户手动切换的选择。
watch(
  () => [hasQueueTasks.value, hasReviewContent.value] as const,
  ([hasQueue, hasReview]) => {
    if (!hasQueue && hasReview) {
      activeWorkspace.value = 'review'
      return
    }
    if (!hasReview && hasQueue) {
      activeWorkspace.value = 'queue'
      return
    }
    if (!hasUserSelectedWorkspace.value) {
      activeWorkspace.value = hasQueue ? 'queue' : 'review'
    }
  },
  { immediate: true },
)

function selectWorkspace(workspace: QueueWorkspace) {
  hasUserSelectedWorkspace.value = true
  activeWorkspace.value = workspace
}

// 队列作业由来源原生媒体 ID 与季号共同标识；缺少媒体 ID 时才退回展示标题。
function getMediaIdentity(item: TransferQueue) {
  const source = item.media.media_source
  const mediaIdentity =
    source && item.media.media_id
      ? `${source}:${item.media.media_id}`
      : `title:${item.media.title_year || item.media.title || ''}`

  return `${mediaIdentity}:season:${item.season ?? ''}`
}

// 按真实媒体标识聚合队列，避免同名同年但来源不同的媒体互相合并。
const mediaTaskGroups = computed<MediaTaskGroup[]>(() => {
  const groupMap = new Map<string, MediaTaskGroup>()

  dataList.value.forEach(item => {
    const key = getMediaIdentity(item)
    let group = groupMap.get(key)

    if (!group) {
      group = {
        key,
        media: item.media,
        season: item.season,
        tasks: [],
        total: 0,
        completed: 0,
      }
      groupMap.set(key, group)
    }

    group.tasks.push(...item.tasks)
    group.total += item.tasks.length
    group.completed += item.tasks.filter(task => task.state === 'completed').length
  })

  return Array.from(groupMap.values())
})

// 当前选中的媒体分组
const activeMediaGroup = computed(() => {
  return mediaTaskGroups.value.find(item => item.key === activeTab.value)
})

// 当前媒体的文件任务
const activeTasks = computed(() => activeMediaGroup.value?.tasks ?? [])

// 当前页队列任务总数
const totalTaskCount = computed(() => {
  return mediaTaskGroups.value.reduce((total, group) => total + group.total, 0)
})

// 含未展示分页与数据库待恢复任务在内的队列总任务数
const allQueueTaskCount = computed(() => {
  return Math.max(totalTaskCount.value, queueTotal.value) + pendingTotal.value
})

// 当队列超出首页窗口或存在待恢复持久任务时提示真实总数
const hasTruncatedQueue = computed(() => allQueueTaskCount.value > totalTaskCount.value)

// 已完成任务总数
const completedTaskCount = computed(() => {
  return mediaTaskGroups.value.reduce((total, group) => total + group.completed, 0)
})

// 当前媒体文件总大小
const activeMediaSize = computed(() => {
  return activeTasks.value.reduce((total, task) => total + (task.fileitem.size || 0), 0)
})

// 计算整体进度
const overallProgressComputed = computed(() => {
  return totalTaskCount.value > 0 ? (completedTaskCount.value / totalTaskCount.value) * 100 : 0
})

// 整体进度整数显示
const overallProgressDisplay = computed(() => Math.round(overallProgressComputed.value))

// 获取状态颜色。
function getStateColor(state: string) {
  if (state === 'running') return 'info'
  if (state === 'completed') return 'success'
  if (state === 'failed') return 'error'
  if (state === 'cancelled') return 'warning'
  return 'secondary'
}

// 获取状态图标。
function getStateIcon(state: string) {
  if (state === 'running') return 'mdi-progress-clock'
  if (state === 'completed') return 'mdi-check-circle-outline'
  if (state === 'failed') return 'mdi-alert-outline'
  if (state === 'cancelled') return 'mdi-cancel'
  return 'mdi-clock-outline'
}

// 获取媒体显示标题。
function getMediaTitle(media?: MediaInfo, season?: number) {
  if (!media) return '-'
  const title = media.title_year || [media.title, media.year ? `（${media.year}）` : ''].filter(Boolean).join('') || '-'
  if (season === undefined || season === null) return title

  return `${title} S${String(season).padStart(2, '0')}`
}

// 获取适配全局图片设置的媒体海报地址。
function getPosterUrl(media?: MediaInfo) {
  const posterPath = media?.poster_path
  if (!posterPath) return noImage

  const posterUrl = posterPath.startsWith('/')
    ? getTmdbImageUrl(posterPath, 'w500', globalSettings.TMDB_IMAGE_DOMAIN)
    : posterPath.replace('original', 'w500')

  return getDisplayImageUrl(posterUrl, globalSettings.GLOBAL_IMAGE_CACHE)
}

// 获取媒体完成数量文本。
function getMediaCount(group: MediaTaskGroup) {
  return t('dialog.transferQueue.mediaProgressCount', {
    completed: group.completed,
    total: group.total,
  })
}

// 获取媒体完成进度。
function getMediaProgress(group: MediaTaskGroup) {
  return group.total > 0 ? (group.completed / group.total) * 100 : 0
}

// 获取文件实时进度信息。
function getFileProgress(filePath: string) {
  return fileProgressMap.value.get(filePath) || { enable: false, value: 0 }
}

// 获取文件任务的展示进度。
function getTaskProgress(task: TransferTask) {
  if (task.state === 'completed') return 100
  if (task.state !== 'running') return 0
  return getFileProgress(task.fileitem.path).value
}

// 仅在存在人工复核任务时加载存储选项，避免空队列额外发起网络请求。
async function ensureStorageOptionsLoaded() {
  if (storagesLoadStarted) return
  storagesLoadStarted = true
  try {
    const values = await listStorageOptions()
    if (isMounted) storages.value = values
  } catch (error) {
    storagesLoadStarted = false
    console.error('加载存储名称映射失败:', error)
  }
}

// 按状态拉取 1..pageCount 页人工复核任务，并按 task_id 去重保持服务端顺序。
async function fetchManualReviewStatePages(state: ManualReviewState, pageCount: number) {
  const pages = await Promise.all(
    Array.from({ length: pageCount }, (_, index) =>
      api.get<TransferManualReviewPage>('transfer/tasks/manual-reviews', {
        params: {
          state,
          page: index + 1,
          page_size: MANUAL_REVIEW_PAGE_SIZE,
        },
      }),
    ),
  )

  const uniqueItems = new Map<string, TransferManualReviewTask>()
  let total = 0
  pages.forEach(page => {
    if (typeof page?.total === 'number') total = page.total
    if (Array.isArray(page?.items)) {
      page.items.forEach(item => uniqueItems.set(item.task_id, item))
    }
  })

  return {
    items: Array.from(uniqueItems.values()),
    total,
  }
}

// 调用API获取队列信息。
async function get_transfer_queue() {
  const requestId = ++nextQueueRequestId

  try {
    const response = await api.get<TransferQueuePage | TransferQueue[]>('transfer/queue/page', {
      params: {
        page: 1,
        count: TRANSFER_QUEUE_PAGE_SIZE,
      },
    })
    const queue = Array.isArray(response) ? response : response.items
    const pageTotal = Array.isArray(response)
      ? queue.reduce((sum, item) => sum + item.tasks.length, 0)
      : typeof response?.total === 'number'
        ? response.total
        : queue.reduce((sum, item) => sum + item.tasks.length, 0)
    const nextPendingTotal = Array.isArray(response)
      ? 0
      : typeof response?.pending_total === 'number'
        ? response.pending_total
        : 0
    if (!isMounted || requestId < latestCommittedQueueRequestId) return

    latestCommittedQueueRequestId = requestId
    queueLoadFailed.value = false
    dataList.value = queue
    queueTotal.value = pageTotal
    pendingTotal.value = nextPendingTotal
    if (dataList.value.length > 0) {
      if (!activeTab.value || activeTasks.value.length === 0) activeTab.value = mediaTaskGroups.value[0].key

      if (!progressActive.value) startLoadingProgress()
    } else if (progressActive.value) {
      stopLoadingProgress()
    }
  } catch (error) {
    if (!isMounted || requestId < latestCommittedQueueRequestId) return

    latestCommittedQueueRequestId = requestId
    queueLoadFailed.value = true
    console.error(error)
  }
}

// 单独拉取人工复核列表，避免队列接口异常时覆盖另一类状态的可见结果。
async function get_manual_reviews() {
  const requestId = ++nextManualReviewRequestId

  try {
    const [manualResult, retryResult] = await Promise.allSettled([
      fetchManualReviewStatePages('manual_review', manualReviewLoadedPages.value),
      fetchManualReviewStatePages('retry_wait', retryWaitLoadedPages.value),
    ])
    if (!isMounted || requestId < latestCommittedManualReviewRequestId) return

    latestCommittedManualReviewRequestId = requestId
    if (manualResult.status === 'fulfilled') {
      manualReviewItems.value = manualResult.value.items
      manualReviewPendingTotal.value = manualResult.value.total
      const maxPages = Math.max(1, Math.ceil(manualResult.value.total / MANUAL_REVIEW_PAGE_SIZE))
      if (manualReviewLoadedPages.value > maxPages) manualReviewLoadedPages.value = maxPages
    } else {
      manualReviewItems.value = []
      manualReviewPendingTotal.value = 0
    }

    if (retryResult.status === 'fulfilled') {
      retryWaitItems.value = retryResult.value.items
      retryWaitTotal.value = retryResult.value.total
      const maxPages = Math.max(1, Math.ceil(retryResult.value.total / MANUAL_REVIEW_PAGE_SIZE))
      if (retryWaitLoadedPages.value > maxPages) retryWaitLoadedPages.value = maxPages
    } else {
      retryWaitItems.value = []
      retryWaitTotal.value = 0
    }

    // 任一状态页失败都向用户保留重试入口；已成功返回的另一页仍照常展示，
    // 避免“人工复核可见但后台重试被静默漏掉”的半成功假象。
    manualReviewLoadFailed.value = manualResult.status === 'rejected' || retryResult.status === 'rejected'

    if (manualReviewItems.value.length > 0 || retryWaitItems.value.length > 0) {
      void ensureStorageOptionsLoaded()
    }
  } catch (error) {
    if (!isMounted || requestId < latestCommittedManualReviewRequestId) return

    latestCommittedManualReviewRequestId = requestId
    manualReviewLoadFailed.value = true
    console.error('加载整理人工复核任务失败:', error)
  }
}

// 加载更多分页任务，突破单页 100 条上限。
async function loadMoreManualReviews(state: ManualReviewState) {
  if (manualReviewLoadingMore.value) return
  manualReviewLoadingMore.value = true
  if (state === 'manual_review') manualReviewLoadedPages.value += 1
  else retryWaitLoadedPages.value += 1

  try {
    await get_manual_reviews()
  } finally {
    manualReviewLoadingMore.value = false
  }
}

// 打开人工复核详情；提交成功后同时刷新 durable 复核列表和活动队列。
function openManualReview(review: TransferManualReviewTask) {
  openSharedDialog(
    TransferManualReviewDialog,
    { review, storages: storages.value },
    {
      resolved: () => {
        void refreshQueue()
      },
      discarded: () => {
        void refreshQueue()
      },
    },
    { closeOn: ['close', 'resolved', 'discarded'] },
  )
}

function handleManualReviewBusyChange(busy: boolean) {
  manualReviewBusy.value = busy
}

// 移除队列任务。
async function remove_queue_task(fileitem: FileItem) {
  try {
    await api.delete('transfer/queue', { data: fileitem })
    if (!isMounted) return

    void refreshQueue()
  } catch (error) {
    if (!isMounted) return

    console.error(error)
    toast.error(t('common.serverConnectionFailed'))
  }
}

// 打开批量停止全部整理任务确认弹窗。
function openStopAllDialog() {
  if (stoppingAll.value) return
  stopAllDialogOpen.value = true
}

// 根据批量停止接口返回的摘要生成多语言提示文案。
function formatStopAllMessage(summary?: TransferQueueClearData | null): string {
  const cancelled = typeof summary?.cancelled === 'number' ? summary.cancelled : 0
  const stopping = typeof summary?.stopping === 'number' ? summary.stopping : 0
  if (cancelled > 0 && stopping > 0) {
    return t('dialog.transferQueue.stopAllSuccessWithStopping', { cancelled, stopping })
  }
  if (cancelled > 0) {
    return t('dialog.transferQueue.stopAllSuccessCount', { cancelled })
  }
  if (stopping > 0) {
    return t('dialog.transferQueue.stopAllSuccessStoppingOnly', { stopping })
  }
  return summary ? t('dialog.transferQueue.stopAllNothingToStop') : t('dialog.transferQueue.stopAllSuccess')
}

// 批量停止所有排队与待恢复整理任务，并向运行中任务发出停止信号。
async function confirmStopAllQueue() {
  if (stoppingAll.value) return
  stoppingAll.value = true
  try {
    const result = await api.delete<TransferQueueClearData>('transfer/queue/all')
    if (!isMounted) return
    stopAllDialogOpen.value = false
    toast.success(formatStopAllMessage(result))
    await refreshQueue(true)
  } catch (error) {
    if (!isMounted) return
    console.error('批量停止整理队列失败:', error)
    toast.error(t('dialog.transferQueue.stopAllFailed'))
  } finally {
    if (isMounted) stoppingAll.value = false
  }
}

// 创建文件进度SSE消息处理函数。
function createFileProgressHandler(filePath: string) {
  // 处理单个文件的进度消息。
  function handleFileProgressMessage(event: MessageEvent) {
    try {
      const progress = JSON.parse(event.data)
      if (progress) {
        fileProgressMap.value.set(filePath, {
          enable: progress.enable || false,
          value: progress.value || 0,
        })
      }
    } catch (error) {
      console.error('解析文件进度消息失败:', error)
    }
  }

  return handleFileProgressMessage
}

// 启动文件进度监听。
function startFileProgress(filePath: string) {
  if (fileProgressSSEMap.value.has(filePath)) return

  const filePathMd5 = CryptoJS.MD5(filePath).toString()
  const uniqueListenerId = `transfer-queue-file-progress-${filePathMd5}`
  const fileProgressUrl = `${import.meta.env.VITE_API_BASE_URL}system/progress/${filePathMd5}`
  const fileProgressSSE = useProgressSSE(
    fileProgressUrl,
    createFileProgressHandler(filePath),
    uniqueListenerId,
    progressActive,
  )

  fileProgressSSE.start()
  fileProgressSSEMap.value.set(filePath, fileProgressSSE)
}

// 停止所有文件进度监听。
function stopAllFileProgress() {
  fileProgressSSEMap.value.forEach(sse => sse.stop())
  fileProgressSSEMap.value.clear()
  fileProgressMap.value.clear()
}

// 监听队列变化，自动管理文件进度SSE
watch(dataList, newDataList => {
  const currentRunningFiles = new Set<string>()
  newDataList.forEach(item => {
    item.tasks.forEach(task => {
      if (task.state === 'running') currentRunningFiles.add(task.fileitem.path)
    })
  })

  const currentSSEFiles = new Set(fileProgressSSEMap.value.keys())
  currentSSEFiles.forEach(filePath => {
    if (!currentRunningFiles.has(filePath)) {
      fileProgressSSEMap.value.get(filePath)?.stop()
      fileProgressSSEMap.value.delete(filePath)
      fileProgressMap.value.delete(filePath)
    }
  })

  currentRunningFiles.forEach(filePath => {
    if (fileProgressSSEMap.value.size >= MAX_FILE_PROGRESS_STREAMS) return
    if (!fileProgressSSEMap.value.has(filePath)) startFileProgress(filePath)
  })
})

// 使用SSE监听加载进度。
function startLoadingProgress() {
  progressActive.value = true
}

// 停止监听加载进度。
function stopLoadingProgress() {
  progressActive.value = false
  if (dataList.value.length === 0) stopAllFileProgress()
}

// 启动定时获取队列。
function scheduleQueueRefresh() {
  if (!isMounted) return

  if (queueTimer.value) clearTimeout(queueTimer.value)
  queueTimer.value = setTimeout(() => {
    queueTimer.value = null
    void refreshQueue()
  }, 3000)
}

async function refreshQueue(force = false) {
  if (!isMounted || queueRefreshInFlight) return
  if ((manualReviewBusy.value || stoppingAll.value) && !force) {
    scheduleQueueRefresh()
    return
  }

  queueRefreshInFlight = true
  try {
    await Promise.all([get_transfer_queue(), get_manual_reviews()])
  } finally {
    queueRefreshInFlight = false
    scheduleQueueRefresh()
  }
}

function startQueueTimer() {
  stopQueueTimer()
  void refreshQueue()
}

// 停止定时获取队列。
function stopQueueTimer() {
  if (queueTimer.value) {
    clearTimeout(queueTimer.value)
    queueTimer.value = null
  }
}

onMounted(() => {
  isMounted = true
  startQueueTimer()
})

onUnmounted(() => {
  isMounted = false
  stopQueueTimer()
  progressActive.value = false
  stopAllFileProgress()
})
</script>

<template>
  <VDialog scrollable max-width="64rem" :fullscreen="!display.mdAndUp.value">
    <VCard class="transfer-queue-card mx-auto" width="100%">
      <VCardItem :class="{ 'py-2': hasQueueTasks || hasManualReviewItems }">
        <VDialogCloseBtn @click="emit('close')" />
        <template #prepend>
          <VIcon icon="mdi-menu" color="primary" size="28" class="me-2" />
        </template>
        <VCardTitle class="d-flex align-center ga-2">
          <span>{{ t('dialog.transferQueue.title') }}</span>
          <VChip
            v-if="hasManualReviewItems"
            :color="manualReviewPendingTotal > 0 ? 'warning' : 'info'"
            size="small"
            variant="tonal"
          >
            {{ manualReviewTotal }}
          </VChip>
        </VCardTitle>
        <VCardSubtitle v-if="dataList.length > 0">
          {{
            t('dialog.transferQueue.queueSummary', {
              media: mediaTaskGroups.length,
              tasks: allQueueTaskCount,
            })
          }}
        </VCardSubtitle>
        <VCardSubtitle v-else-if="pendingTotal > 0">
          {{ t('dialog.transferQueue.pendingTasksHeadline', { count: pendingTotal }) }}
        </VCardSubtitle>
      </VCardItem>

      <div v-if="showWorkspaceTabs" class="workspace-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          class="workspace-tab"
          :class="{ 'workspace-tab--active': activeWorkspace === 'queue' }"
          :aria-selected="activeWorkspace === 'queue'"
          @click="selectWorkspace('queue')"
        >
          <VIcon icon="mdi-playlist-play" size="18" />
          <span>{{ t('dialog.transferQueue.manualReviewTabQueue') }}</span>
          <VChip size="x-small" color="primary" variant="tonal">{{ allQueueTaskCount }}</VChip>
        </button>
        <button
          type="button"
          role="tab"
          class="workspace-tab"
          :class="{ 'workspace-tab--active': activeWorkspace === 'review' }"
          :aria-selected="activeWorkspace === 'review'"
          @click="selectWorkspace('review')"
        >
          <VIcon icon="mdi-help-circle-outline" size="18" />
          <span>{{ t('dialog.transferQueue.manualReviewTabReview') }}</span>
          <VChip size="x-small" :color="manualReviewPendingTotal > 0 ? 'warning' : 'info'" variant="tonal">
            {{ manualReviewTotal }}
          </VChip>
        </button>
      </div>

      <VDivider />

      <VCardText
        v-if="queueLoadFailed && !hasQueueTasks && !hasManualReviewItems && !manualReviewLoadFailed"
        class="transfer-queue-empty"
      >
        <VIcon class="transfer-queue-empty__icon" icon="mdi-alert-outline" size="30" />
        <div class="transfer-queue-empty__headline">
          {{ t('common.serverConnectionFailed') }}
        </div>
        <VBtn color="primary" variant="tonal" @click="refreshQueue(true)">
          {{ t('common.retry') }}
        </VBtn>
      </VCardText>

      <VCardText
        v-else-if="!hasQueueTasks && !hasManualReviewItems && !manualReviewLoadFailed"
        class="transfer-queue-empty"
      >
        <VIcon class="transfer-queue-empty__icon" icon="mdi-sync" size="30" />
        <div class="transfer-queue-empty__headline">
          {{ t('dialog.transferQueue.noTasks') }}
        </div>
        <div class="transfer-queue-empty__description">
          {{ t('dialog.transferQueue.noTasksHint') }}
        </div>
      </VCardText>

      <VCardText v-else class="transfer-queue-content">
        <section v-if="queueLoadFailed" class="manual-review-load-error app-surface-shape" role="alert">
          <VIcon icon="mdi-alert-outline" color="error" size="22" />
          <span class="manual-review-load-error__message">{{ t('common.serverConnectionFailed') }}</span>
          <VBtn color="primary" variant="tonal" size="small" @click="refreshQueue(true)">
            {{ t('common.retry') }}
          </VBtn>
        </section>

        <TransferManualReviewPanel
          v-if="activeWorkspace === 'review' && hasReviewContent"
          :manual-reviews="manualReviewItems"
          :retry-wait-reviews="retryWaitItems"
          :manual-review-total="manualReviewPendingTotal"
          :retry-wait-total="retryWaitTotal"
          :storages="storages"
          :load-failed="manualReviewLoadFailed"
          :loading-more="manualReviewLoadingMore"
          @inspect="openManualReview"
          @reload="get_manual_reviews"
          @load-more="loadMoreManualReviews"
          @mutated="refreshQueue(true)"
          @busy-change="handleManualReviewBusyChange"
        />

        <template v-else-if="dataList.length > 0">
          <section v-if="manualReviewPendingTotal > 0" class="manual-review-banner app-surface-shape">
            <VIcon icon="mdi-help-circle-outline" color="warning" size="20" />
            <span class="manual-review-banner__text">
              {{ t('dialog.transferQueue.manualReviewBannerText', { count: manualReviewPendingTotal }) }}
            </span>
            <VBtn color="warning" variant="tonal" size="small" @click="selectWorkspace('review')">
              {{ t('dialog.transferQueue.manualReviewBannerAction') }}
            </VBtn>
          </section>

          <section v-if="manualReviewLoadFailed" class="manual-review-load-error app-surface-shape" role="alert">
            <VIcon icon="mdi-alert-outline" color="warning" size="22" />
            <span class="manual-review-load-error__message">{{
              t('dialog.transferQueue.manualReviewLoadFailed')
            }}</span>
            <VBtn color="warning" variant="tonal" size="small" @click="get_manual_reviews">
              {{ t('dialog.transferQueue.manualReviewRetry') }}
            </VBtn>
          </section>

          <section class="queue-overall app-surface-shape" :aria-label="t('dialog.transferQueue.overallProgress')">
            <div class="queue-overall__label">{{ t('dialog.transferQueue.overallProgress') }}</div>
            <div class="queue-overall__count">
              {{
                t('dialog.transferQueue.overallCount', {
                  completed: completedTaskCount,
                  total: totalTaskCount,
                })
              }}
            </div>
            <div class="queue-overall__value">{{ overallProgressDisplay }}%</div>
            <VProgressLinear
              class="queue-overall__progress"
              :model-value="overallProgressComputed"
              color="primary"
              bg-color="secondary"
              :height="6"
              rounded
            />
            <VBtn
              class="queue-overall__stop-btn"
              color="error"
              variant="tonal"
              size="small"
              prepend-icon="mdi-stop-circle-outline"
              :loading="stoppingAll"
              :disabled="stoppingAll"
              @click="openStopAllDialog"
            >
              {{ t('dialog.transferQueue.stopAll') }}
            </VBtn>
            <div v-if="hasTruncatedQueue" class="queue-overall__truncated">
              {{
                t('dialog.transferQueue.queueSummaryMore', {
                  shown: totalTaskCount,
                  total: allQueueTaskCount,
                })
              }}
            </div>
          </section>

          <div class="queue-main">
            <nav class="media-selector" :aria-label="t('dialog.transferQueue.mediaList')">
              <button
                v-for="group in mediaTaskGroups"
                :key="group.key"
                type="button"
                class="media-selector__item app-surface-shape"
                :class="{ 'media-selector__item--active': activeTab === group.key }"
                :aria-current="activeTab === group.key ? 'true' : undefined"
                @click="activeTab = group.key"
              >
                <VImg
                  class="media-selector__poster"
                  :src="getPosterUrl(group.media)"
                  :alt="getMediaTitle(group.media, group.season)"
                  cover
                  rounded="md"
                />
                <div class="media-selector__info">
                  <div class="media-selector__title">{{ getMediaTitle(group.media, group.season) }}</div>
                  <div class="media-selector__meta">
                    <span>{{ getMediaCount(group) }}</span>
                    <span class="media-selector__percent">{{ Math.round(getMediaProgress(group)) }}%</span>
                  </div>
                  <VProgressLinear
                    :model-value="getMediaProgress(group)"
                    color="primary"
                    bg-color="secondary"
                    :height="4"
                    rounded
                  />
                </div>
              </button>
            </nav>

            <section class="queue-detail">
              <header class="active-media">
                <VImg
                  class="active-media__poster"
                  :src="getPosterUrl(activeMediaGroup?.media)"
                  :alt="getMediaTitle(activeMediaGroup?.media, activeMediaGroup?.season)"
                  cover
                  rounded="md"
                />
                <div class="active-media__info">
                  <h3 class="active-media__title">
                    {{ getMediaTitle(activeMediaGroup?.media, activeMediaGroup?.season) }}
                  </h3>
                  <p class="active-media__meta">
                    {{
                      t('dialog.transferQueue.mediaFileSummary', {
                        count: activeTasks.length,
                        size: formatFileSize(activeMediaSize),
                      })
                    }}
                  </p>
                </div>
              </header>

              <div class="queue-task-header" aria-hidden="true">
                <span></span>
                <span>{{ t('dialog.transferQueue.fileName') }}</span>
                <span>{{ t('dialog.transferQueue.sizeTitle') }}</span>
                <span>{{ t('dialog.transferQueue.state') }}</span>
                <span>{{ t('dialog.transferQueue.progress') }}</span>
                <span>{{ t('dialog.transferQueue.operation') }}</span>
              </div>

              <div class="queue-task-list">
                <div v-for="task in activeTasks" :key="task.fileitem.path" class="queue-task">
                  <VIcon
                    class="queue-task__state-icon"
                    :icon="getStateIcon(task.state)"
                    :color="getStateColor(task.state)"
                    size="22"
                  />
                  <div class="queue-task__content">
                    <div class="queue-task__name" :title="task.fileitem.name">
                      {{ task.fileitem.name }}
                    </div>
                    <div class="queue-task__size">{{ formatFileSize(task.fileitem.size || 0) }}</div>
                    <div class="queue-task__status">
                      <VChip size="small" :color="getStateColor(task.state)" variant="tonal">
                        {{ stateDict[task.state] }}
                      </VChip>
                    </div>
                    <div
                      class="queue-task__progress"
                      :class="{ 'queue-task__progress--completed': task.state === 'completed' }"
                    >
                      <VProgressLinear
                        v-if="task.state !== 'completed'"
                        :model-value="getTaskProgress(task)"
                        color="primary"
                        bg-color="secondary"
                        :height="5"
                        rounded
                      />
                      <span>{{ Math.round(getTaskProgress(task)) }}%</span>
                    </div>
                  </div>
                  <IconBtn
                    class="queue-task__action"
                    size="small"
                    icon="mdi-close-circle-outline"
                    :aria-label="t('dialog.transferQueue.cancelTask')"
                    :disabled="task.state === 'completed'"
                    @click="remove_queue_task(task.fileitem)"
                  />
                </div>
              </div>
            </section>
          </div>
        </template>

        <section v-else-if="pendingTotal > 0" class="transfer-queue-empty">
          <VIcon class="transfer-queue-empty__icon" icon="mdi-clock-outline" size="32" />
          <div class="transfer-queue-empty__headline">
            {{ t('dialog.transferQueue.pendingTasksHeadline', { count: pendingTotal }) }}
          </div>
          <div class="transfer-queue-empty__description">
            {{ t('dialog.transferQueue.pendingTasksHint') }}
          </div>
          <VBtn
            color="error"
            variant="tonal"
            prepend-icon="mdi-stop-circle-outline"
            :loading="stoppingAll"
            :disabled="stoppingAll"
            @click="openStopAllDialog"
          >
            {{ t('dialog.transferQueue.stopAll') }}
          </VBtn>
        </section>
      </VCardText>
    </VCard>

    <VDialog v-model="stopAllDialogOpen" max-width="30rem">
      <VCard>
        <VCardTitle class="d-flex align-center ga-2 pt-4 px-5">
          <VIcon icon="mdi-stop-circle-outline" color="error" size="22" />
          <span>{{ t('dialog.transferQueue.stopAllConfirmTitle') }}</span>
        </VCardTitle>
        <VCardText class="px-5 py-3 text-body-2">
          {{ t('dialog.transferQueue.stopAllConfirmText', { count: allQueueTaskCount }) }}
        </VCardText>
        <VDivider />
        <VCardActions class="px-5 py-3">
          <VSpacer />
          <VBtn variant="text" :disabled="stoppingAll" @click="stopAllDialogOpen = false">
            {{ t('common.cancel') }}
          </VBtn>
          <VBtn
            color="error"
            variant="flat"
            :loading="stoppingAll"
            :disabled="stoppingAll"
            @click="confirmStopAllQueue"
          >
            {{ t('dialog.transferQueue.stopAllConfirmAction') }}
          </VBtn>
        </VCardActions>
      </VCard>
    </VDialog>
  </VDialog>
</template>

<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.workspace-tabs {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0 1.5rem 0.75rem;
}

.workspace-tab {
  display: inline-flex;
  align-items: center;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 0.625rem;
  background: transparent;
  color: rgba(var(--v-theme-on-surface), 0.72);
  cursor: pointer;
  font-size: var(--mp-text-body);
  font-weight: 500;
  gap: 0.45rem;
  padding: 0.42rem 0.85rem;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease;
}

.workspace-tab:hover {
  background: rgba(var(--v-theme-on-surface), 0.04);
  color: rgba(var(--v-theme-on-surface), 0.92);
}

.workspace-tab--active {
  border-color: rgba(var(--v-theme-primary), 0.32);
  background: rgba(var(--v-theme-primary), 0.1);
  color: rgba(var(--v-theme-on-surface), 0.96);
  font-weight: 600;
}

.transfer-queue-content {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  padding: 1.25rem 1.5rem !important;
  block-size: min(44rem, 76vh);
  min-block-size: 32rem;
  scrollbar-width: none;
}

.manual-review-banner {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  border: 1px solid rgba(var(--v-theme-warning), 0.28);
  background: rgba(var(--v-theme-warning), 0.06);
  gap: 0.65rem;
  margin-block-end: 1rem;
  padding: 0.65rem 1rem;
}

.manual-review-banner__text {
  flex: 1 1 auto;
  min-inline-size: 0;
  color: rgba(var(--v-theme-on-surface), 0.86);
  font-size: var(--mp-text-body);
}

.manual-review-load-error {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  color: rgba(var(--v-theme-on-surface), 0.78);
  gap: 0.65rem;
  margin-block-end: 1rem;
  padding: 0.8rem 1rem;
}

.manual-review-load-error__message {
  flex: 1 1 auto;
  min-inline-size: 0;
  font-size: var(--mp-text-subbody);
}

.transfer-queue-content::-webkit-scrollbar,
.media-selector::-webkit-scrollbar,
.queue-task-list::-webkit-scrollbar {
  display: none;
}

.queue-overall {
  display: grid;
  align-items: center;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  gap: 0.65rem 1.25rem;
  grid-template-columns: auto auto auto minmax(8rem, 1fr) auto;
  padding-block: 1.05rem;
  padding-inline: 1.25rem;
}

.queue-overall__label {
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-size: var(--mp-text-title);
  font-weight: 600;
}

.queue-overall__count {
  color: rgba(var(--v-theme-on-surface), 0.65);
  font-size: var(--mp-text-body);
}

.queue-overall__value {
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-title);
  font-weight: 700;
}

.queue-overall__progress {
  min-inline-size: 0;
}

.queue-overall__stop-btn {
  flex: 0 0 auto;
  justify-self: end;
}

.queue-overall__truncated {
  grid-column: 1 / -1;
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: var(--mp-text-subbody);
}

.queue-main {
  display: grid;
  overflow: hidden;
  flex: 1 1 auto;
  grid-template-columns: minmax(14rem, 19rem) minmax(0, 1fr);
  margin-block-start: 1.5rem;
  min-block-size: 0;
}

.media-selector {
  display: flex;
  flex-direction: column;
  border-inline-end: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  gap: 0.75rem;
  overflow-y: auto;
  padding-block: 0.25rem;
  padding-inline: 0.25rem 1rem;
  scrollbar-width: none;
}

.media-selector__item {
  position: relative;
  display: grid;
  align-items: center;
  padding: 0.9rem;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  gap: 0.9rem;
  grid-template-columns: 4.25rem minmax(0, 1fr);
  inline-size: 100%;
  text-align: start;
  transition:
    background-color 0.18s ease,
    color 0.18s ease;
}

.media-selector__item + .media-selector__item {
  border-block-start: 0;
}

.media-selector__item:hover {
  background: rgba(var(--v-theme-on-surface), var(--v-hover-opacity));
}

.media-selector__item--active {
  background: rgba(var(--v-theme-primary), 0.08);
}

.media-selector__poster,
.active-media__poster {
  background: rgba(var(--v-theme-on-surface), 0.06);
}

.media-selector__poster {
  flex: 0 0 4.25rem;
  aspect-ratio: 2 / 3;
  inline-size: 4.25rem;
  max-inline-size: 4.25rem;
}

.media-selector__info {
  min-inline-size: 0;
}

.media-selector__title {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.92);
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-selector__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: rgba(var(--v-theme-on-surface), 0.55);
  font-size: var(--mp-text-caption);
  gap: 0.75rem;
  margin-block: 0.65rem 0.4rem;
}

.media-selector__percent {
  color: var(--mp-primary-fg);
}

.queue-detail {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  min-block-size: 0;
  min-inline-size: 0;
  padding-inline-start: 1.5rem;
}

.active-media {
  display: flex;
  align-items: center;
  border-block-end: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  gap: 1rem;
  min-block-size: 7rem;
  padding-block: 0 1rem;
}

.active-media__poster {
  flex: 0 0 4rem;
  aspect-ratio: 2 / 3;
  inline-size: 4rem !important;
  max-inline-size: 4rem;
}

.active-media__info {
  min-inline-size: 0;
}

.active-media__title {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.95);
  font-size: var(--mp-text-heading);
  font-weight: 600;
  line-height: 1.45;
}

.active-media__meta {
  color: rgba(var(--v-theme-on-surface), 0.55);
  font-size: var(--mp-text-body);
  margin-block: 0.5rem 0;
}

.queue-task-header,
.queue-task {
  display: grid;
  align-items: center;
  grid-template-columns: 2rem minmax(0, 1fr) 5.75rem 6.75rem 8.75rem 2.5rem;
}

.queue-task-header {
  border-block-end: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  color: rgba(var(--v-theme-on-surface), 0.5);
  font-size: var(--mp-text-caption);
  gap: 0.5rem;
  min-block-size: 3rem;
}

.queue-task-list {
  flex: 1 1 auto;
  min-block-size: 0;
  max-block-size: none;
  overflow-y: auto;
  scrollbar-width: none;
}

.queue-task {
  border-block-end: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  gap: 0.5rem;
  min-block-size: 4.15rem;
}

.queue-task__content {
  display: contents;
}

.queue-task__name {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-size: var(--mp-text-subbody);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.queue-task__size {
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: var(--mp-text-caption);
}

.queue-task__status :deep(.v-chip) {
  max-inline-size: 100%;
}

.queue-task__progress {
  display: grid;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: var(--mp-text-caption);
  gap: 0.5rem;
  grid-template-columns: minmax(0, 1fr) auto;
}

.queue-task__progress--completed {
  display: block;
  text-align: end;
}

.queue-task__action {
  justify-self: end;
}

.transfer-queue-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  min-block-size: 13rem;
  padding-block: 2.5rem !important;
  padding-inline: 1.5rem !important;
  text-align: center;
}

.transfer-queue-empty__icon {
  color: rgba(var(--v-theme-on-surface), 0.32);
}

.transfer-queue-empty__headline {
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-size: var(--mp-text-heading);
  font-weight: 600;
  line-height: 1.4;
}

.transfer-queue-empty__description {
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: var(--mp-text-body);
  line-height: 1.65;
  max-inline-size: 25rem;
}

@media (width <= 959.98px) {
  .workspace-tabs {
    padding: 0 1rem 0.65rem;
  }

  .transfer-queue-content {
    block-size: auto;
    min-block-size: 0;
    overflow-y: auto;
    padding-block: 0.75rem calc(0.75rem + env(safe-area-inset-bottom)) !important;
    padding-inline: 1rem !important;
  }

  .queue-overall {
    flex: 0 0 auto;
    gap: 0.5rem 0.75rem;
    grid-template-columns: auto 1fr auto;
    padding-block: 0.75rem;
    padding-inline: 1rem;
  }

  .queue-overall__count {
    justify-self: center;
  }

  .queue-overall__progress {
    grid-column: 1 / -1;
    margin-block-start: 0.25rem;
  }

  .queue-overall__stop-btn {
    grid-column: 1 / -1;
    justify-self: stretch;
  }

  .queue-main {
    display: block;
    overflow: visible;
    margin-block-start: 1rem;
  }

  .media-selector {
    flex-direction: row;
    border-inline-end: 0;
    gap: 0.75rem;
    margin-inline: -1rem;
    overflow: auto hidden;
    padding-block: 0.5rem 1rem;
    padding-inline: 1.25rem;
    scroll-snap-type: inline mandatory;
  }

  .media-selector__item {
    flex: 0 0 10rem;
    padding: 0.5rem;
    border: 1px solid transparent;
    gap: 0.5rem;
    grid-template-columns: 3.5rem minmax(0, 1fr);
    scroll-snap-align: start;
  }

  .media-selector__item + .media-selector__item {
    border-block-start-color: transparent;
  }

  .media-selector__item--active {
    border-color: rgba(var(--v-theme-primary), 0.2);
  }

  .media-selector__poster {
    flex-basis: 3.25rem;
    inline-size: 3.25rem;
    max-inline-size: 3.25rem;
  }

  .media-selector__title {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    white-space: normal;
  }

  .media-selector__meta {
    font-size: var(--mp-text-micro);
    gap: 0.25rem;
  }

  .media-selector__meta > span {
    white-space: nowrap;
  }

  .queue-detail {
    overflow: visible;
    padding-inline-start: 0;
  }

  .active-media {
    min-block-size: 7rem;
    padding-block: 0.75rem;
  }

  .active-media__poster {
    flex-basis: 3.25rem;
    inline-size: 3.25rem !important;
    max-inline-size: 3.25rem;
  }

  .active-media__title {
    font-size: var(--mp-text-heading);
  }

  .queue-task-header {
    display: none;
  }

  .queue-task-list {
    flex: 0 0 auto;
    overflow: visible;
    max-block-size: none;
  }

  .queue-task {
    align-items: start;
    gap: 0.75rem;
    grid-template-columns: 2rem minmax(0, 1fr) 2.75rem;
    min-block-size: 0;
    padding-block: 1rem;
  }

  .queue-task__state-icon {
    margin-block-start: 0.15rem;
  }

  .queue-task__content {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .queue-task__name {
    font-size: var(--mp-text-body);
    line-height: 1.45;
  }

  .queue-task__size {
    font-size: var(--mp-text-subbody);
    margin-block-start: 0.55rem;
  }

  .queue-task__status {
    margin-block-start: 0.45rem;
  }

  .queue-task__progress {
    margin-block-start: 0.75rem;
  }

  .queue-task__progress--completed {
    display: none;
  }

  .queue-task__action {
    align-self: start;
    margin-block-start: -0.35rem;
  }
}

@media (width <= 600px) {
  .manual-review-banner {
    flex-wrap: wrap;
  }

  .manual-review-load-error {
    align-items: flex-start;
    flex-wrap: wrap;
  }

  .manual-review-load-error :deep(.v-btn) {
    margin-inline-start: 2rem;
  }

  .transfer-queue-empty {
    min-block-size: 11rem;
    padding-block: 2rem !important;
    padding-inline: 1rem !important;
  }

  .transfer-queue-empty__headline {
    font-size: var(--mp-text-title);
  }

  .transfer-queue-empty__description {
    font-size: var(--mp-text-body);
  }
}
</style>
