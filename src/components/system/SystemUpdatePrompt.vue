<script setup lang="ts">
import api from '@/api'
import type {
  SystemUpdateItemStatus,
  SystemUpdateState,
  SystemUpdateStatus,
  SystemUpdateTarget,
  SystemUpdateType,
} from '@/api/types'
import { useConfirm } from '@/composables/useConfirm'
import { useFooterDockHeight } from '@/composables/useFooterDockHeight'
import { useSystemRestartStatus } from '@/composables/useSystemRestart'
import { SYSTEM_UPDATE_MENU_EVENT, useSystemUpdateStatus } from '@/composables/useSystemUpdateStatus'
import { useToast } from 'vue-toastification'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  avoidAgentAssistant?: boolean
  enabled: boolean
}>()

const { t } = useI18n()
const { createConfirm } = useConfirm()
const { startSystemRestart, finishSystemRestart } = useSystemRestartStatus()
const { status, setStatus, checkStatus, startPolling, stopPolling } = useSystemUpdateStatus()
const { footerDockHeight } = useFooterDockHeight()
const toast = useToast()
const actionPending = ref(false)
const pendingTarget = ref<SystemUpdateTarget | null>(null)
let restartTimer: ReturnType<typeof setTimeout> | null = null
let reminderTimer: ReturnType<typeof setTimeout> | null = null

const REMINDER_STORAGE_KEY = 'moviepilot.system-update-reminders'
const SNOOZE_DURATION = 24 * 60 * 60 * 1000

type ReminderPhase = 'available' | 'ready'

/** 记录提醒对应的目标版本及可选的稍后提醒期限。 */
interface UpdateReminder {
  version: string
  snoozedUntil?: number
}

/** 浏览器本地分别记录下载和重启阶段；忽略版本仍跨阶段生效。 */
interface UpdateReminderBucket {
  available?: UpdateReminder
  ready?: UpdateReminder
  ignored?: UpdateReminder
}

type ReminderStore = Partial<Record<SystemUpdateType, UpdateReminderBucket>>

const reminders = ref<ReminderStore>(readReminders())
const reminderClock = ref(Date.now())

const promptStyle = computed<Record<string, string | undefined>>(() => {
  if (!footerDockHeight.value) return {}

  return { '--system-update-footer-height': `${footerDockHeight.value}px` }
})

const updateItems = computed<SystemUpdateItemStatus[]>(() => {
  if (!status.value) return []
  if (status.value.updates?.length) return status.value.updates
  return [
    {
      type: 'application',
      state: status.value.state,
      current_version: status.value.current_version,
      version: status.value.version,
      frontend_version: status.value.frontend_version,
      release_name: status.value.release_name,
      release_notes: status.value.release_notes,
      published_at: status.value.published_at,
      checked_at: status.value.checked_at,
      downloaded_bytes: status.value.downloaded_bytes,
      total_bytes: status.value.total_bytes,
      progress: status.value.progress,
      error: status.value.error,
      can_update: status.value.can_update,
      can_install: status.value.can_install,
    },
  ]
})

const visibleItems = computed(() =>
  updateItems.value.filter(item => {
    // 关闭自动检查后隐藏未下载版本提醒，已准备完成和手动下载进度仍可见。
    const enabled = item.type === 'resources' ? status.value?.auto_update_resource : status.value?.auto_update
    if (item.state === 'available' && enabled !== true) return false
    if (!['available', 'downloading', 'ready', 'installing', 'failed'].includes(item.state)) return false
    // 忽略版本跨下载、安装和失败阶段生效，避免后台旧状态重新弹出提示。
    return !isCurrentVersionSuppressed(item)
  }),
)

const visible = computed(() => props.enabled && visibleItems.value.length > 0)
const updateBusy = computed(() => updateItems.value.some(item => ['downloading', 'installing'].includes(item.state)))
const batchItems = computed(() => updateItems.value.filter(item => item.state !== 'idle'))
const batchReady = computed(
  () =>
    batchItems.value.length > 0 &&
    batchItems.value.every(item => item.state === 'ready') &&
    !updateItems.value.some(item => item.state === 'idle' && item.error),
)

const isMergedMode = computed(() => visibleItems.value.length > 1)
const useUnifiedFooter = computed(() => Boolean(status.value?.supports_batch_update) || visibleItems.value.length === 1)
const primaryItem = computed(() => visibleItems.value[0] || null)

/** 汇总多条可见更新的整体阶段，供统一标题、图标与说明使用。 */
const summaryState = computed<SystemUpdateState>(() => {
  const items = visibleItems.value
  if (!items.length) return 'idle'
  if (items.length === 1) return items[0].state
  if (items.some(item => item.state === 'installing')) return 'installing'
  if (items.some(item => item.state === 'downloading')) return 'downloading'
  if (items.every(item => item.state === 'ready')) return 'ready'
  if (items.some(item => item.state === 'failed')) return 'failed'
  return 'available'
})

const hasMixedItemStates = computed(() => new Set(visibleItems.value.map(item => item.state)).size > 1)
const snoozeableItems = computed(() => visibleItems.value.filter(item => reminderPhase(item.state) !== null))
const allSnoozeableReady = computed(
  () => snoozeableItems.value.length > 0 && snoozeableItems.value.every(item => item.state === 'ready'),
)
const hasVersionedVisibleItem = computed(() => visibleItems.value.some(item => Boolean(itemVersion(item))))
const hasDownloadingItem = computed(() => visibleItems.value.some(item => item.state === 'downloading'))
const hasInstallingItem = computed(() => visibleItems.value.some(item => item.state === 'installing'))

const headerIcon = computed(() => {
  if (summaryState.value === 'failed') return 'mdi-alert-circle-outline'
  if (isMergedMode.value) {
    if (summaryState.value === 'ready') return 'mdi-restart'
    if (summaryState.value === 'downloading') return 'mdi-download-circle-outline'
    return 'mdi-update'
  }
  return primaryItem.value?.type === 'resources' ? 'mdi-database-cog-outline' : 'mdi-update'
})

const headerColor = computed(() => {
  if (summaryState.value === 'failed') return 'error'
  if (!isMergedMode.value && primaryItem.value?.type === 'resources') return 'info'
  return 'primary'
})

const headerTitle = computed(() => {
  if (!isMergedMode.value && primaryItem.value) return titleFor(primaryItem.value)
  if (summaryState.value === 'installing') return t('systemUpdate.batchInstallingTitle')
  if (summaryState.value === 'downloading') return t('systemUpdate.batchDownloadingTitle')
  if (summaryState.value === 'ready') return t('systemUpdate.readyTitle')
  if (summaryState.value === 'failed') return t('systemUpdate.failedTitle')
  return t('systemUpdate.batchAvailableTitle')
})

const headerBadge = computed(() => {
  if (isMergedMode.value) return t('systemUpdate.batchCount', { count: visibleItems.value.length })
  return primaryItem.value?.type === 'resources' ? 'RESOURCE' : 'SYSTEM'
})

const mergedDescription = computed(() => {
  if (!status.value?.supports_batch_update) return ''
  if (hasInstallingItem.value || hasDownloadingItem.value || summaryState.value === 'failed') return ''
  if (summaryState.value === 'ready') return t('systemUpdate.installAllDescription')
  return t('systemUpdate.downloadAllDescription')
})

/** 恢复当前浏览器保存的两类更新提醒，并丢弃无效记录。 */
function readReminders(): ReminderStore {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(REMINDER_STORAGE_KEY) || 'null')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {}

    const result: ReminderStore = {}
    for (const [type, value] of Object.entries(saved)) {
      if (type !== 'application' && type !== 'resources') continue
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue

      const record = value as Record<string, unknown>
      const bucket: UpdateReminderBucket = {}
      for (const phase of ['available', 'ready'] as const) {
        const reminder = parseReminder(record[phase])
        if (reminder) bucket[phase] = reminder
      }
      const ignored = parseReminder(record.ignored)
      if (ignored) bucket.ignored = ignored
      if (bucket.available || bucket.ready || bucket.ignored) result[type] = bucket
    }

    return result
  } catch {
    return {}
  }
}

/** 校验本地提醒数据，兼容没有稍后提醒期限的忽略记录。 */
function parseReminder(value: unknown): UpdateReminder | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.version !== 'string') return undefined

  return {
    version: record.version,
    ...(typeof record.snoozedUntil === 'number' ? { snoozedUntil: record.snoozedUntil } : {}),
  }
}

/** 同步页面和本地提醒记录，并重新安排稍后提醒的到期时间。 */
function saveReminders(value: ReminderStore) {
  reminders.value = value
  localStorage.setItem(REMINDER_STORAGE_KEY, JSON.stringify(value))
  scheduleReminderExpiry()
}

/** 用主程序版本或完整资源目标组合标识一次更新。 */
function itemVersion(item: SystemUpdateItemStatus): string {
  if (item.type === 'application') return item.version || ''
  return [item.version, item.auth_version, item.indexer_version].filter(Boolean).join('|')
}

/** 仅在下载前和待重启阶段读取对应的稍后提醒。 */
function itemReminder(item: SystemUpdateItemStatus): UpdateReminder | undefined {
  const phase = reminderPhase(item.state)
  return phase ? reminders.value[item.type]?.[phase] : undefined
}

/** 判定目标版本是否被永久忽略，或当前阶段是否仍在稍后提醒期限内。 */
function isCurrentVersionSuppressed(item: SystemUpdateItemStatus): boolean {
  const bucket = reminders.value[item.type]
  const reminder = itemReminder(item)
  const version = itemVersion(item)
  if (!version) return false
  if (bucket?.ignored?.version === version) return true
  if (reminder?.version !== version) return false
  return (reminder.snoozedUntil || 0) > reminderClock.value
}

/** 取消旧的提醒到期任务，避免组件销毁后继续更新状态。 */
function clearReminderTimer() {
  if (reminderTimer) clearTimeout(reminderTimer)
  reminderTimer = null
}

/** 到期时主动恢复提示，页面无需刷新。 */
function scheduleReminderExpiry() {
  clearReminderTimer()
  const expiresAt = Object.values(reminders.value).reduce(
    (latest, bucket) => Math.max(latest, bucket?.available?.snoozedUntil || 0, bucket?.ready?.snoozedUntil || 0),
    0,
  )
  if (expiresAt <= Date.now()) return
  reminderTimer = setTimeout(() => {
    reminderClock.value = Date.now()
  }, expiresAt - Date.now())
}

/** 使用紧凑二进制单位展示下载量，避免进度提示宽度跳动。 */
function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '0 MB'
  const megabytes = value / 1024 / 1024
  return `${megabytes >= 100 ? megabytes.toFixed(0) : megabytes.toFixed(1)} MB`
}

/** 取消旧的服务恢复轮询，确保同一时刻只等待一次重启。 */
function clearRestartTimer() {
  if (restartTimer) clearTimeout(restartTimer)
  restartTimer = null
}

/** 启动指定更新的后台下载，并清除该版本的下载前稍后提醒。 */
async function startDownload(item: SystemUpdateItemStatus, target: SystemUpdateTarget = item.type) {
  if (actionPending.value || updateBusy.value) return
  actionPending.value = true
  pendingTarget.value = target
  try {
    const nextStatus = await api.post<SystemUpdateStatus>('system/update/download', { target })
    setStatus(nextStatus)
    for (const current of target === 'all' ? updateItems.value : [item]) clearAvailableReminder(current)
  } catch (error) {
    console.error('[SystemUpdate] 启动下载失败', error)
    toast.error(t('systemUpdate.downloadFailed'))
  } finally {
    actionPending.value = false
    pendingTarget.value = null
  }
}

/** 合并更新只保留一个操作入口，状态取决于全部更新是否就绪。 */
function actionState(item: SystemUpdateItemStatus): SystemUpdateState {
  if (!status.value?.supports_batch_update) return item.state
  if (updateItems.value.some(current => current.state === 'installing')) return 'installing'
  if (updateBusy.value) return 'downloading'
  if (batchReady.value) return 'ready'
  return updateItems.value.some(current => current.state === 'failed' || current.error) ? 'failed' : 'available'
}

/** 按整体阶段保留操作名称，详细进度由正文展示，避免按钮重复状态文案。 */
function actionLabel(item: SystemUpdateItemStatus): string {
  const state = actionState(item)
  if (state === 'ready' || state === 'installing') return 'systemUpdate.restartNow'
  if (state === 'failed') return 'common.retry'
  return 'systemUpdate.updateNow'
}

/** 统一主按钮图标与当前动作保持一致。 */
function actionIcon(item: SystemUpdateItemStatus): string {
  const state = actionState(item)
  if (state === 'ready') return 'mdi-restart'
  if (state === 'failed') return 'mdi-refresh'
  return 'mdi-download'
}

/** 行内显示操作进度，保留请求等待、下载和安装阶段的按钮文字。 */
function isActionBusy(item: SystemUpdateItemStatus): boolean {
  return (
    ['downloading', 'installing'].includes(actionState(item)) ||
    (actionPending.value && (pendingTarget.value === 'all' || pendingTarget.value === item.type))
  )
}

/** 沿用升级和重启按钮；新宿主依次准备全部更新，旧宿主保持单类操作。 */
async function runUpdate(item: SystemUpdateItemStatus) {
  if (actionPending.value || updateBusy.value) return
  const target = status.value?.supports_batch_update ? 'all' : item.type
  if (target === 'all' && batchReady.value) {
    actionPending.value = true
    try {
      // 重启前刷新旧待安装目标，移除额外检查按钮后仍可直接更新到更高版本。
      await checkStatus()
    } catch (error) {
      console.error('[SystemUpdate] 检查最新版本失败', error)
      toast.error(t('systemUpdate.checkFailed'))
      return
    } finally {
      actionPending.value = false
    }
  }
  if (actionState(item) === 'ready') await confirmInstall(item, target)
  else await startDownload(item, target)
}

/** 映射允许稍后提醒的阶段，其余阶段只支持忽略版本。 */
function reminderPhase(state: SystemUpdateState): ReminderPhase | null {
  return state === 'available' || state === 'ready' ? state : null
}

/** 手动开始下载后仅移除当前版本的下载前稍后提醒。 */
function clearAvailableReminder(item: SystemUpdateItemStatus) {
  const version = itemVersion(item)
  const bucket = reminders.value[item.type]
  if (!version || bucket?.available?.version !== version) return

  const nextBucket = { ...bucket }
  delete nextBucket.available
  saveReminders({ ...reminders.value, [item.type]: nextBucket })
}

/** 将指定更新当前阶段的提醒推迟一天，保留其他阶段和版本忽略记录。 */
function postponeItems(items: SystemUpdateItemStatus[]) {
  const next: ReminderStore = { ...reminders.value }
  let changed = false
  const snoozedUntil = Date.now() + SNOOZE_DURATION
  for (const item of items) {
    const version = itemVersion(item)
    const phase = reminderPhase(item.state)
    if (!version || !phase) continue
    next[item.type] = {
      ...(next[item.type] || {}),
      [phase]: { version, snoozedUntil },
    }
    changed = true
  }
  if (!changed) return
  reminderClock.value = Date.now()
  saveReminders(next)
}

/** 在当前浏览器隐藏指定更新当前版本的所有提示阶段，保留后台更新任务。 */
function ignoreItems(items: SystemUpdateItemStatus[]) {
  const next: ReminderStore = { ...reminders.value }
  let changed = false
  for (const item of items) {
    const version = itemVersion(item)
    if (!version) continue
    next[item.type] = { ...(next[item.type] || {}), ignored: { version } }
    changed = true
  }
  if (changed) saveReminders(next)
}

/** 更新单类状态快照，同时兼容没有明细列表的旧后端响应。 */
function replaceItem(item: SystemUpdateItemStatus) {
  if (!status.value?.updates?.length) {
    status.value = { ...status.value!, state: item.state }
    return
  }
  status.value = {
    ...status.value,
    updates: status.value.updates.map(current => (current.type === item.type ? item : current)),
  }
}

/** 经管理员确认后申请安装，并等待服务恢复以加载新前端。 */
async function confirmInstall(item: SystemUpdateItemStatus, target: SystemUpdateTarget = item.type) {
  if (actionPending.value || updateBusy.value) return
  const confirmed = await createConfirm({
    type: 'warn',
    title: t(
      target === 'all' && batchItems.value.length > 1
        ? 'systemUpdate.restartTitle'
        : item.type === 'resources'
          ? 'systemUpdate.resourcesRestartTitle'
          : 'systemUpdate.applicationRestartTitle',
    ),
    content: t(
      target === 'all' && batchItems.value.length > 1
        ? 'systemUpdate.installAllDescription'
        : item.type === 'resources'
          ? 'systemUpdate.resourcesRestartDescription'
          : 'systemUpdate.applicationRestartDescription',
    ),
  })
  if (!confirmed) return

  actionPending.value = true
  pendingTarget.value = target
  startSystemRestart()
  try {
    await api.post<null>('system/update/install', { target })
    for (const current of target === 'all' ? batchItems.value : [item]) replaceItem({ ...current, state: 'installing' })
    pollServiceRecovery()
  } catch (error) {
    console.error('[SystemUpdate] 启动安装失败', error)
    finishSystemRestart()
    actionPending.value = false
    pendingTarget.value = null
    toast.error(t('systemUpdate.installFailed'))
  }
}

/** 头像菜单与卡片复用同一升级流程，任何入口都等待全部已发现更新就绪。 */
async function handleMenuUpdate(event: Event) {
  if (actionPending.value || updateBusy.value) return
  const target = (event as CustomEvent<{ target?: SystemUpdateType }>).detail?.target
  const item = updateItems.value.find(current => current.type === target)
  if (!item || !['available', 'ready'].includes(item.state)) return
  if (actionState(item) === 'ready') {
    await runUpdate(item)
    return
  }
  const confirmed = await createConfirm({
    type: 'warn',
    title: t(
      item.type === 'resources' ? 'systemUpdate.resourcesDownloadTitle' : 'systemUpdate.applicationDownloadTitle',
    ),
    content: t(
      status.value?.supports_batch_update && batchItems.value.length > 1
        ? 'systemUpdate.downloadAllDescription'
        : item.type === 'resources'
          ? 'systemUpdate.resourcesDownloadDescription'
          : 'systemUpdate.applicationDownloadDescription',
    ),
  })
  if (confirmed) await runUpdate(item)
}

/** 服务重启后强制刷新，确保浏览器加载与新后端配套的前端资源。 */
function pollServiceRecovery(attempt = 0) {
  if (attempt >= 90) {
    finishSystemRestart()
    actionPending.value = false
    pendingTarget.value = null
    toast.error(t('app.restartTimeout'))
    return
  }
  clearRestartTimer()
  restartTimer = setTimeout(
    async () => {
      try {
        await api.get<null>('system/ping', { timeout: 3000, feedback: 'silent' })
        finishSystemRestart()
        window.location.reload()
      } catch (error) {
        console.debug('[SystemUpdate] 等待服务重启完成', error)
        pollServiceRecovery(attempt + 1)
      }
    },
    attempt === 0 ? 5000 : 3000,
  )
}

/** 失败阶段优先展示操作结果，允许重试不代表仍处于发现更新阶段。 */
function titleFor(item: SystemUpdateItemStatus): string {
  if (item.state === 'failed') return t('systemUpdate.failedTitle')
  if (item.type === 'resources')
    return item.state === 'ready' ? t('systemUpdate.resourcesReadyTitle') : t('systemUpdate.resourcesAvailableTitle')
  return item.state === 'ready' ? t('systemUpdate.applicationReadyTitle') : t('systemUpdate.applicationAvailableTitle')
}

/** 合并列表中的短分类名称，避免重复标题文案。 */
function itemLabel(item: SystemUpdateItemStatus): string {
  return item.type === 'resources' ? t('systemUpdate.resourcesLabel') : t('systemUpdate.applicationLabel')
}

/** 仅在多项状态不一致或异常时展示行内状态标签，保持信息密度适中。 */
function itemStatusBadge(item: SystemUpdateItemStatus): { text: string; tone: string } | null {
  if (item.state === 'downloading') return { text: `${item.progress}%`, tone: 'primary' }
  if (item.state === 'failed') return { text: t('systemUpdate.stateFailed'), tone: 'error' }
  if (!hasMixedItemStates.value) return null
  if (item.state === 'ready') return { text: t('systemUpdate.stateReady'), tone: 'success' }
  if (item.state === 'available') return { text: t('systemUpdate.stateAvailable'), tone: 'neutral' }
  return null
}

/** 说明当前更新类型在下载前或安装前的操作效果。 */
function descriptionFor(item: SystemUpdateItemStatus): string {
  if (item.type === 'resources')
    return item.state === 'ready'
      ? t('systemUpdate.resourcesReadyDescription')
      : t('systemUpdate.resourcesAvailableDescription')
  return item.state === 'ready'
    ? t('systemUpdate.applicationReadyDescription')
    : t('systemUpdate.applicationAvailableDescription')
}

/** 分别展示主程序、配套前端及认证和索引资源的目标版本。 */
function versionLines(item: SystemUpdateItemStatus): string[] {
  if (item.type === 'application') {
    return item.version
      ? [
          `${item.current_version || ''} → ${item.version}`,
          ...(item.frontend_version ? [`${t('systemUpdate.frontendLabel')}: ${item.frontend_version}`] : []),
        ]
      : []
  }
  const lines: string[] = []
  if (item.auth_version)
    lines.push(`${t('systemUpdate.authResourceLabel')}: ${item.current_auth_version || ''} → ${item.auth_version}`)
  if (item.indexer_version)
    lines.push(
      `${t('systemUpdate.indexerResourceLabel')}: ${item.current_indexer_version || ''} → ${item.indexer_version}`,
    )
  return lines
}

watch(
  () => props.enabled,
  enabled => {
    if (enabled) startPolling()
    else {
      stopPolling()
      clearReminderTimer()
    }
  },
  { immediate: true },
)

watch(
  () => updateItems.value.map(item => `${item.type}:${itemVersion(item)}`).join(','),
  () => {
    reminderClock.value = Date.now()
    scheduleReminderExpiry()
  },
)

onBeforeUnmount(() => {
  if (props.enabled) stopPolling()
  window.removeEventListener(SYSTEM_UPDATE_MENU_EVENT, handleMenuUpdate)
  clearRestartTimer()
  clearReminderTimer()
})

window.addEventListener(SYSTEM_UPDATE_MENU_EVENT, handleMenuUpdate)
</script>

<template>
  <Transition name="system-update-prompt">
    <VCard
      v-if="visible && primaryItem"
      class="system-update-prompt"
      :class="{ 'system-update-prompt--avoid-agent': props.avoidAgentAssistant }"
      :style="promptStyle"
    >
      <div class="system-update-prompt__section">
        <div
          class="system-update-prompt__accent"
          :class="{
            'system-update-prompt__accent--error': summaryState === 'failed',
            'system-update-prompt__accent--resources': !isMergedMode && primaryItem.type === 'resources',
          }"
        />

        <!-- 统一头部：多项时合并标题与数量徽标，单项时沿用精确标题与类型标签 -->
        <div
          class="system-update-prompt__header"
          :class="{ 'system-update-prompt__header--centered': isMergedMode || !versionLines(primaryItem).length }"
        >
          <VAvatar class="system-update-prompt__avatar" :color="headerColor" variant="tonal" size="36" rounded="lg">
            <VIcon :icon="headerIcon" size="20" />
          </VAvatar>
          <div class="system-update-prompt__header-body">
            <div class="system-update-prompt__heading">
              <div class="system-update-prompt__title">{{ headerTitle }}</div>
              <span
                class="system-update-prompt__badge"
                :class="{
                  'system-update-prompt__badge--error': summaryState === 'failed',
                  'system-update-prompt__badge--info': !isMergedMode && primaryItem.type === 'resources',
                }"
              >
                {{ headerBadge }}
              </span>
            </div>
            <div v-if="!isMergedMode && versionLines(primaryItem).length" class="system-update-prompt__versions">
              <span v-for="line in versionLines(primaryItem)" :key="line">{{ line }}</span>
            </div>
          </div>
        </div>

        <!-- 多项合并清单：以紧凑分组列表呈现每项版本、状态及失败详情 -->
        <div v-if="isMergedMode" class="system-update-prompt__list">
          <div v-for="(item, index) in visibleItems" :key="item.type" class="system-update-prompt__item">
            <div class="system-update-prompt__item-row">
              <VAvatar
                class="system-update-prompt__item-icon"
                :color="item.state === 'failed' ? 'error' : item.type === 'resources' ? 'info' : 'primary'"
                variant="tonal"
                size="28"
                rounded="md"
              >
                <VIcon :icon="item.type === 'resources' ? 'mdi-database-cog-outline' : 'mdi-update'" size="16" />
              </VAvatar>
              <div class="system-update-prompt__item-content">
                <div class="system-update-prompt__item-head">
                  <span class="system-update-prompt__item-label">{{ itemLabel(item) }}</span>
                  <span
                    v-if="itemStatusBadge(item)"
                    class="system-update-prompt__status-chip"
                    :class="`system-update-prompt__status-chip--${itemStatusBadge(item)!.tone}`"
                  >
                    {{ itemStatusBadge(item)!.text }}
                  </span>
                </div>
                <div v-if="versionLines(item).length" class="system-update-prompt__item-versions">
                  <span v-for="line in versionLines(item)" :key="line">{{ line }}</span>
                </div>
              </div>
              <!-- 旧后端不支持 target='all' 时，保留行内独立操作以避免误合并请求 -->
              <div v-if="!useUnifiedFooter" class="system-update-prompt__item-actions">
                <VBtn
                  v-if="['available', 'ready', 'failed'].includes(item.state)"
                  size="small"
                  color="primary"
                  variant="tonal"
                  :disabled="actionPending || updateBusy"
                  :aria-busy="isActionBusy(item)"
                  @click="runUpdate(item)"
                >
                  {{ t(actionLabel(item)) }}
                </VBtn>
              </div>
            </div>

            <div v-if="item.state === 'downloading'" class="system-update-prompt__item-progress">
              <VProgressLinear
                :model-value="item.progress"
                :color="item.type === 'resources' ? 'info' : 'primary'"
                height="5"
                rounded
              />
              <span class="system-update-prompt__item-bytes">
                {{ formatBytes(item.downloaded_bytes) }} / {{ formatBytes(item.total_bytes) }}
              </span>
            </div>

            <div v-else-if="item.state === 'failed'" class="system-update-prompt__item-error">
              {{ item.error || t('systemUpdate.downloadFailed') }}
            </div>

            <div v-if="!useUnifiedFooter" class="system-update-prompt__item-meta-actions">
              <VBtn
                v-if="itemVersion(item)"
                variant="text"
                size="x-small"
                class="system-update-prompt__meta-btn"
                @click="ignoreItems([item])"
              >
                {{ t('systemUpdate.ignoreVersion') }}
              </VBtn>
              <VBtn
                v-if="['available', 'ready'].includes(item.state)"
                variant="text"
                size="x-small"
                class="system-update-prompt__meta-btn"
                @click="postponeItems([item])"
              >
                {{ t(item.state === 'ready' ? 'systemUpdate.restartLater' : 'systemUpdate.later') }}
              </VBtn>
            </div>

            <VDivider v-if="index < visibleItems.length - 1" class="system-update-prompt__item-divider" />
          </div>
        </div>

        <!-- 统一正文说明 / 单项进度 / 安装中提示 -->
        <div class="system-update-prompt__body">
          <template v-if="isMergedMode">
            <div v-if="hasInstallingItem" class="system-update-prompt__inline-status">
              <VProgressCircular indeterminate color="primary" size="18" width="2" />
              <span>{{ t('systemUpdate.installing') }}</span>
            </div>
            <div v-else-if="hasDownloadingItem" class="system-update-prompt__inline-status">
              <VProgressCircular indeterminate color="primary" size="16" width="2" />
              <span>{{ t('systemUpdate.downloading') }}</span>
            </div>
            <p v-else-if="mergedDescription" class="system-update-prompt__description">{{ mergedDescription }}</p>
          </template>

          <template v-else>
            <p
              v-if="primaryItem.state === 'available' || primaryItem.state === 'ready'"
              class="system-update-prompt__description"
            >
              {{ descriptionFor(primaryItem) }}
            </p>
            <div v-else-if="primaryItem.state === 'downloading'" class="system-update-prompt__single-progress">
              <div class="d-flex justify-space-between text-body-2 mb-2">
                <span>{{ t('systemUpdate.downloading') }}</span>
                <span class="system-update-prompt__numeric">{{ primaryItem.progress }}%</span>
              </div>
              <VProgressLinear
                :model-value="primaryItem.progress"
                :color="primaryItem.type === 'resources' ? 'info' : 'primary'"
                height="6"
                rounded
              />
              <div class="text-caption text-medium-emphasis mt-2 system-update-prompt__numeric">
                {{ formatBytes(primaryItem.downloaded_bytes) }} / {{ formatBytes(primaryItem.total_bytes) }}
              </div>
            </div>
            <div v-else-if="primaryItem.state === 'installing'" class="system-update-prompt__inline-status">
              <VProgressCircular indeterminate color="primary" size="20" width="2" />
              <span>{{ t('systemUpdate.installing') }}</span>
            </div>
            <p v-else-if="primaryItem.state === 'failed'" class="system-update-prompt__description text-error">
              {{ primaryItem.error || t('systemUpdate.downloadFailed') }}
            </p>
          </template>
        </div>

        <!-- 统一底部操作栏：整张卡片仅出现一次忽略 / 稍后 / 主操作 -->
        <VCardActions v-if="useUnifiedFooter" class="system-update-prompt__actions">
          <VBtn
            v-if="hasVersionedVisibleItem"
            class="system-update-prompt__ignore"
            color="default"
            variant="text"
            @click="ignoreItems(visibleItems)"
          >
            {{ t('systemUpdate.ignoreVersion') }}
          </VBtn>
          <div class="system-update-prompt__commands">
            <VBtn v-if="snoozeableItems.length" color="default" variant="text" @click="postponeItems(snoozeableItems)">
              {{ t(allSnoozeableReady ? 'systemUpdate.restartLater' : 'systemUpdate.later') }}
            </VBtn>
            <VBtn
              v-if="status?.supports_batch_update || ['available', 'ready', 'failed'].includes(primaryItem.state)"
              class="system-update-prompt__primary"
              color="primary"
              :disabled="actionPending || updateBusy"
              :aria-busy="isActionBusy(primaryItem)"
              @click="runUpdate(primaryItem)"
            >
              <VProgressCircular
                v-if="isActionBusy(primaryItem)"
                class="mr-2"
                color="currentColor"
                indeterminate
                :size="16"
                :width="2"
                aria-hidden="true"
              />
              <VIcon v-else :icon="actionIcon(primaryItem)" start size="18" />
              {{ t(actionLabel(primaryItem)) }}
            </VBtn>
          </div>
        </VCardActions>
      </div>
    </VCard>
  </Transition>
</template>

<style scoped>
.system-update-prompt {
  --system-update-footer-height: env(safe-area-inset-bottom, 0px);
  --system-update-prompt-bottom-gap: 20px;

  position: fixed;
  /* 更新提醒属于页面浮层，必须低于 Vuetify 确认对话框及其遮罩（2400）。 */
  z-index: 2000;
  right: max(20px, env(safe-area-inset-right));
  bottom: calc(var(--system-update-footer-height) + var(--system-update-prompt-bottom-gap));
  width: min(25.5rem, calc(100vw - 2rem));
  max-height: min(
    80vh,
    calc(
      100vh - var(--system-update-footer-height) - var(--system-update-prompt-bottom-gap) -
        max(16px, env(safe-area-inset-top, 0px))
    )
  );
  max-height: min(
    680px,
    calc(
      100dvh - var(--system-update-footer-height) - var(--system-update-prompt-bottom-gap) -
        max(16px, env(safe-area-inset-top, 0px))
    )
  );
  overflow-y: auto;
  border: var(--app-overlay-border);
  border-radius: var(--app-overlay-radius) !important;
  box-shadow: var(--app-overlay-shadow);
  background: color-mix(in srgb, rgb(var(--v-theme-surface)) 92%, rgb(var(--v-theme-primary)) 8%);
  backdrop-filter: blur(18px);
}

.system-update-prompt__section {
  position: relative;
  overflow: hidden;
}

.system-update-prompt__accent {
  height: 2px;
  background: linear-gradient(
    90deg,
    transparent,
    rgba(var(--v-theme-primary), 0.35) 25%,
    rgba(var(--v-theme-primary), 0.85) 50%,
    rgba(var(--v-theme-primary), 0.35) 75%,
    transparent
  );
}

.system-update-prompt__accent--resources {
  background: linear-gradient(
    90deg,
    transparent,
    rgba(var(--v-theme-info), 0.35) 25%,
    rgba(var(--v-theme-info), 0.85) 50%,
    rgba(var(--v-theme-info), 0.35) 75%,
    transparent
  );
}

.system-update-prompt__accent--error {
  background: linear-gradient(
    90deg,
    transparent,
    rgba(var(--v-theme-error), 0.35) 25%,
    rgba(var(--v-theme-error), 0.88) 50%,
    rgba(var(--v-theme-error), 0.35) 75%,
    transparent
  );
}

.system-update-prompt__header {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 1rem 1.125rem 0.75rem;
}

.system-update-prompt__header--centered {
  align-items: center;
}

.system-update-prompt__header--centered .system-update-prompt__avatar {
  margin-top: 0;
}

.system-update-prompt__avatar {
  flex: 0 0 auto;
  margin-top: 1px;
}

.system-update-prompt__header-body {
  flex: 1 1 auto;
  min-width: 0;
}

.system-update-prompt__heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  min-width: 0;
}

.system-update-prompt__title {
  flex: 1 1 auto;
  min-width: 0;
  color: rgba(var(--v-theme-on-surface), 0.94);
  font-size: var(--mp-text-title);
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.system-update-prompt__badge {
  flex: 0 0 auto;
  padding: 2px 0.5rem;
  border: 1px solid rgba(var(--v-theme-primary), 0.28);
  border-radius: 999px;
  background: rgba(var(--v-theme-primary), 0.1);
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-micro);
  font-weight: 700;
  letter-spacing: 0.04em;
  line-height: 1.4;
  white-space: nowrap;
}

.system-update-prompt__badge--info {
  border-color: var(--mp-info-border);
  background: var(--mp-info-soft);
  color: var(--mp-info-fg);
}

.system-update-prompt__badge--error {
  border-color: var(--mp-destructive-border);
  background: var(--mp-destructive-soft);
  color: var(--mp-destructive-fg);
}

.system-update-prompt__versions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3125rem;
  margin-top: 0.4375rem;
}

.system-update-prompt__versions span,
.system-update-prompt__item-versions span {
  padding: 2px 0.4375rem;
  border-radius: 0.375rem;
  background: rgba(var(--v-theme-on-surface), 0.07);
  color: rgba(var(--v-theme-on-surface), 0.74);
  font-size: var(--mp-text-caption);
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}

.system-update-prompt__list {
  margin: 0 1.125rem;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.09);
  border-radius: 0.75rem;
  background: rgba(var(--v-theme-on-surface), 0.035);
}

.system-update-prompt__item {
  padding: 0.6875rem 0.75rem 0;
}

.system-update-prompt__item:last-child {
  padding-bottom: 0.6875rem;
}

.system-update-prompt__item-row {
  display: flex;
  align-items: flex-start;
  gap: 0.625rem;
}

.system-update-prompt__item-icon {
  flex: 0 0 auto;
  margin-top: 1px;
}

.system-update-prompt__item-content {
  flex: 1 1 auto;
  min-width: 0;
}

.system-update-prompt__item-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.375rem;
}

.system-update-prompt__item-label {
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.35;
}

.system-update-prompt__status-chip {
  padding: 1px 0.4375rem;
  border-radius: 999px;
  font-size: var(--mp-text-micro);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.45;
  white-space: nowrap;
}

.system-update-prompt__status-chip--primary {
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

.system-update-prompt__status-chip--success {
  background: var(--mp-success-soft);
  color: var(--mp-success-fg);
}

.system-update-prompt__status-chip--error {
  background: var(--mp-destructive-soft);
  color: var(--mp-destructive-fg);
}

.system-update-prompt__status-chip--neutral {
  background: rgba(var(--v-theme-on-surface), 0.08);
  color: rgba(var(--v-theme-on-surface), 0.68);
}

.system-update-prompt__item-versions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  margin-top: 0.3125rem;
}

.system-update-prompt__item-actions {
  flex: 0 0 auto;
}

.system-update-prompt__item-progress {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.5rem;
  padding-inline-start: 2.375rem;
}

.system-update-prompt__item-bytes {
  flex: 0 0 auto;
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: var(--mp-text-caption);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.system-update-prompt__item-error {
  margin-top: 0.375rem;
  padding-inline-start: 2.375rem;
  color: rgb(var(--v-theme-error));
  font-size: var(--mp-text-caption);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.system-update-prompt__item-meta-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.25rem;
  margin-top: 0.25rem;
}

.system-update-prompt__meta-btn {
  color: rgba(var(--v-theme-on-surface), 0.64);
}

.system-update-prompt__item-divider {
  margin-top: 0.6875rem;
  opacity: 0.55;
}

.system-update-prompt__body {
  padding: 0.6875rem 1.125rem 0.875rem;
}

.system-update-prompt__body:empty {
  padding-top: 0.25rem;
  padding-bottom: 0.625rem;
}

.system-update-prompt__description {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: var(--mp-text-subbody);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.system-update-prompt__inline-status {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  color: rgba(var(--v-theme-on-surface), 0.8);
  font-size: var(--mp-text-subbody);
}

.system-update-prompt__numeric {
  font-variant-numeric: tabular-nums;
}

.system-update-prompt--avoid-agent {
  bottom: calc(var(--system-update-footer-height) + 220px);
}

.system-update-prompt__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  min-height: auto;
  padding: 0 1.125rem 1rem !important;
}

.system-update-prompt__actions :deep(.v-btn) {
  min-width: 5rem;
  height: 2.25rem;
  border-radius: 0.625rem;
  font-weight: 600;
  letter-spacing: 0;
}

/* 短标签不沿用其他操作的最小宽度，给小屏重启按钮留出空间。 */
.system-update-prompt__actions :deep(.system-update-prompt__ignore) {
  min-width: 3.25rem;
  padding-inline: 0.75rem;
}

.system-update-prompt__commands {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-inline-start: auto;
}

.system-update-prompt__actions :deep(.v-btn:not(.system-update-prompt__primary)) {
  border: 1px solid rgba(var(--v-theme-on-surface), 0.14);
  color: rgba(var(--v-theme-on-surface), 0.78) !important;
}

.system-update-prompt__actions :deep(.system-update-prompt__primary) {
  min-width: 6.5rem;
  padding-inline: 0.9375rem;
  background: linear-gradient(135deg, rgba(var(--v-theme-primary), 0.78), rgb(var(--v-theme-primary)));
  color: #fff !important;
  box-shadow: 0 6px 16px rgba(var(--v-theme-primary), 0.24);
}

.system-update-prompt__actions :deep(.system-update-prompt__primary .v-btn__content) {
  color: inherit !important;
}

/* 禁用时保留文字和进度图标的对比度，用背景和阴影区分可操作状态。 */
.system-update-prompt__actions :deep(.system-update-prompt__primary.v-btn--disabled) {
  background: rgba(var(--v-theme-on-surface), 0.12);
  color: rgba(var(--v-theme-on-surface), 0.72) !important;
  box-shadow: none;
  opacity: 1;
}

.system-update-prompt-enter-active,
.system-update-prompt-leave-active {
  transition:
    opacity 180ms ease,
    transform 180ms ease;
}

.system-update-prompt-enter-from,
.system-update-prompt-leave-to {
  opacity: 0;
  transform: translateY(12px);
}

@media (max-width: 600px) {
  .system-update-prompt {
    --system-update-prompt-bottom-gap: 16px;

    right: 16px;
  }

  .system-update-prompt__header {
    padding: 0.875rem 0.9375rem 0.625rem;
  }

  .system-update-prompt__list {
    margin-inline: 0.9375rem;
  }

  .system-update-prompt__body {
    padding: 0.625rem 0.9375rem 0.75rem;
  }

  /* 320px 屏幕下也为三个操作保留紧凑间距，仍允许较长译文自然换行。 */
  .system-update-prompt__actions {
    gap: 0.375rem;
    padding: 0 0.9375rem 0.875rem !important;
  }

  .system-update-prompt__actions :deep(.v-btn) {
    height: 2.125rem;
    padding-inline: 0.75rem;
  }

  .system-update-prompt__commands {
    gap: 0.375rem;
  }

  .system-update-prompt--avoid-agent {
    bottom: calc(var(--system-update-footer-height) + 210px);
  }
}
</style>
