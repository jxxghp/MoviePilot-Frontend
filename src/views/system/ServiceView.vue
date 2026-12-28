<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import api from '@/api'
import type { ScheduleInfo } from '@/api/types'
import { useI18n } from 'vue-i18n'
import { useBackground } from '@/composables/useBackground'
import { useSystemUpdateStatus } from '@/composables/useSystemUpdateStatus'
import {
  getScheduleName,
  getScheduleNextRunText,
  getScheduleProvider,
  getScheduleStatusText,
  isScheduleRunning,
  isScheduleWaiting,
  useScheduleProgress,
} from '@/composables/useScheduleProgress'
import { getSchedulerVisual } from '@/utils/schedulerVisual'

// 国际化
const { t } = useI18n()
const { useDataRefresh } = useBackground()
const { loadStatus: loadSystemUpdateStatus } = useSystemUpdateStatus()

// 提示框
const $toast = useToast()

// 定时服务列表
const schedulerList = ref<ScheduleInfo[]>([])
const { getScheduleProgressText, getScheduleProgressValue } = useScheduleProgress(
  schedulerList,
  'scheduler-service-progress',
)

/** 调用 API 加载定时服务列表。 */
async function loadSchedulerList() {
  try {
    const res: ScheduleInfo[] = await api.get('dashboard/schedule')

    schedulerList.value = Array.isArray(res) ? res : []
  } catch (e) {
    console.log(e)
  }
}

/** 在两种布局中保留最近一次索引结果，定时等待状态仍显示下次运行时间。 */
function getIndexResult(scheduler: ScheduleInfo) {
  const detail = scheduler.progress_detail
  if (scheduler.id !== 'local_library_index' || isScheduleRunning(scheduler) || detail?.success == null) return ''

  return detail.error_i18n || detail.error || detail.text_i18n || detail.text || ''
}

/** 根据任务状态返回桌面端状态标签颜色。 */
function getSchedulerColor(scheduler: ScheduleInfo) {
  if (isScheduleRunning(scheduler)) return 'success'
  if (isScheduleWaiting(scheduler)) return ''
  return ''
}

/** 根据任务状态返回移动端状态胶囊的语义样式。 */
function getSchedulerStatusVariant(scheduler: ScheduleInfo) {
  if (isScheduleRunning(scheduler)) return 'running'
  if (isScheduleWaiting(scheduler)) return 'waiting'
  return 'default'
}

/** 获取界面上应展示的任务状态文案，优先保证运行态语义正确。 */
function getDisplayedSchedulerStatusText(scheduler: ScheduleInfo) {
  if (isScheduleRunning(scheduler)) return t('setting.scheduler.running')
  if (isScheduleWaiting(scheduler)) return t('setting.scheduler.waiting')
  return getScheduleStatusText(scheduler)
}

/** 将后端返回的紧凑时间差转换为更适合移动端展示的文本。 */
function formatMobileNextRunTime(nextRun?: string) {
  return nextRun?.trim() || ''
}

/** 获取移动端状态胶囊文案；等待状态展示为下次运行倒计时。 */
function getMobileSchedulerStatusText(scheduler: ScheduleInfo) {
  if (isScheduleWaiting(scheduler)) {
    const readableNextRun = formatMobileNextRunTime(getScheduleNextRunText(scheduler))

    return readableNextRun
      ? t('setting.scheduler.mobileWaitingAfter', { time: readableNextRun })
      : t('setting.scheduler.mobileNoNextRun')
  }

  return getDisplayedSchedulerStatusText(scheduler)
}

/** 执行指定定时服务，并在统一更新检查完成后立即同步全局升级提示。 */
async function runCommand(id: string) {
  try {
    await api.get('system/runscheduler', {
      params: {
        jobid: id,
      },
    })
    if (id === 'system_update_check') await loadSystemUpdateStatus()
    $toast.success(t('setting.scheduler.executeSuccess'))
    setTimeout(() => {
      loadSchedulerList()
    }, 1000)
  } catch (e) {
    console.log(e)
  }
}

// 移动端任务卡片展示模型。
const mobileSchedulerCards = computed(() =>
  schedulerList.value.map(scheduler => {
    const isRunning = isScheduleRunning(scheduler)

    return {
      isRunning,
      progressText: isRunning ? getScheduleProgressText(scheduler) : '',
      progressValue: isRunning ? getScheduleProgressValue(scheduler) : 0,
      scheduler,
      statusText: getMobileSchedulerStatusText(scheduler),
      statusVariant: getSchedulerStatusVariant(scheduler),
      visual: getSchedulerVisual(scheduler),
    }
  }),
)

// 使用数据刷新定时器
const { loading: schedulerLoading } = useDataRefresh(
  'scheduler-list',
  loadSchedulerList,
  3000, // 3秒间隔，及时发现任务启停；运行中进度由独立轮询每秒刷新
  true, // 立即执行
)
</script>

<template>
  <VCard class="d-none d-md-block">
    <VTable v-if="schedulerList.length" class="text-no-wrap">
      <thead>
        <tr>
          <th scope="col">{{ t('setting.scheduler.provider') }}</th>
          <th scope="col">{{ t('setting.scheduler.taskName') }}</th>
          <th scope="col">{{ t('setting.scheduler.taskStatus') }}</th>
          <th scope="col">{{ t('setting.scheduler.nextRunTime') }}</th>
          <th scope="col" />
        </tr>
      </thead>
      <tbody>
        <tr v-for="scheduler in schedulerList" :key="scheduler.id">
          <td>
            {{ getScheduleProvider(scheduler) }}
          </td>
          <td class="scheduler-task-cell">
            <div>{{ getScheduleName(scheduler) }}</div>
            <div v-if="isScheduleRunning(scheduler)" class="scheduler-progress">
              <VProgressLinear :model-value="getScheduleProgressValue(scheduler)" color="primary" height="4" rounded />
              <div class="scheduler-progress-meta">
                <span>{{ getScheduleProgressText(scheduler) || getScheduleStatusText(scheduler) }}</span>
                <strong>{{ Math.round(getScheduleProgressValue(scheduler)) }}%</strong>
              </div>
            </div>
            <div
              v-else-if="getIndexResult(scheduler)"
              class="scheduler-index-result"
              :class="{ 'text-error': scheduler.progress_detail?.success === false }"
            >
              {{ getIndexResult(scheduler) }}
            </div>
          </td>
          <td>
            <VChip :color="getSchedulerColor(scheduler)">
              {{ getDisplayedSchedulerStatusText(scheduler) }}
            </VChip>
          </td>
          <td>
            {{ getScheduleNextRunText(scheduler) }}
          </td>
          <td>
            <VBtn size="small" :disabled="isScheduleRunning(scheduler)" @click="runCommand(scheduler.id)">
              <template #prepend>
                <VIcon>mdi-play</VIcon>
              </template>
              {{ t('setting.scheduler.execute') }}
            </VBtn>
          </td>
        </tr>
      </tbody>
    </VTable>

    <div v-else-if="!schedulerLoading" class="desktop-scheduler-empty">
      <VIcon icon="mdi-timer-off-outline" size="48" />
      <p>{{ t('setting.scheduler.noService') }}</p>
    </div>

    <div v-else class="desktop-scheduler-empty">
      <VProgressCircular indeterminate color="primary" size="22" width="2" />
      <p>{{ t('common.loadingText') }}</p>
    </div>
  </VCard>

  <div class="mobile-scheduler-view d-md-none">
    <div v-if="mobileSchedulerCards.length" class="mobile-scheduler-list">
      <article
        v-for="{
          scheduler,
          visual,
          statusText,
          statusVariant,
          isRunning,
          progressText,
          progressValue,
        } in mobileSchedulerCards"
        :key="scheduler.id"
        class="mobile-scheduler-card"
        :style="{
          '--scheduler-accent': visual.color,
          '--scheduler-accent-rgb': visual.rgb,
        }"
      >
        <div class="mobile-scheduler-icon">
          <VIcon :icon="visual.icon" size="30" />
        </div>

        <div class="mobile-scheduler-content">
          <h3>{{ getScheduleName(scheduler) }}</h3>
          <div class="mobile-scheduler-meta">
            <p>{{ getScheduleProvider(scheduler) }}</p>
            <span class="mobile-scheduler-status" :class="`mobile-scheduler-status--${statusVariant}`">
              {{ statusText }}
            </span>
          </div>
        </div>

        <div class="mobile-scheduler-actions">
          <VBtn
            icon
            class="mobile-scheduler-run-btn"
            :aria-label="t('setting.scheduler.execute')"
            :disabled="isRunning"
            @click="runCommand(scheduler.id)"
          >
            <VIcon icon="mdi-play" size="24" />
          </VBtn>
        </div>

        <div v-if="isRunning" class="mobile-scheduler-progress">
          <VProgressLinear :model-value="progressValue" color="primary" height="4" rounded />
          <div class="scheduler-progress-meta">
            <span>{{ progressText || getDisplayedSchedulerStatusText(scheduler) }}</span>
            <strong>{{ Math.round(progressValue) }}%</strong>
          </div>
        </div>
        <div
          v-else-if="getIndexResult(scheduler)"
          class="scheduler-index-result"
          :class="{ 'text-error': scheduler.progress_detail?.success === false }"
        >
          {{ getIndexResult(scheduler) }}
        </div>
      </article>
    </div>

    <div v-else-if="!schedulerLoading" class="mobile-scheduler-empty">
      <VIcon icon="mdi-timer-off-outline" size="44" />
      <p>{{ t('setting.scheduler.noService') }}</p>
    </div>

    <footer v-if="schedulerLoading" class="mobile-scheduler-footer">
      <div class="mobile-scheduler-loading">
        <VProgressCircular indeterminate color="primary" size="18" width="2" />
        <span>{{ t('common.loadingText') }}</span>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.desktop-scheduler-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: rgba(var(--v-theme-on-surface), 0.52);
  gap: 0.75rem;
  min-block-size: 16.25rem;
}

.desktop-scheduler-empty p {
  margin: 0;
  font-size: var(--mp-text-title);
}

.scheduler-task-cell {
  min-inline-size: 13.75rem;
}

.scheduler-progress {
  margin-block-start: 0.5rem;
  max-inline-size: 20rem;
}

.scheduler-progress-meta {
  display: flex;
  justify-content: space-between;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: var(--mp-text-micro);
  gap: 0.75rem;
  margin-block-start: 0.25rem;
}

.scheduler-progress-meta span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.scheduler-index-result {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: var(--mp-text-micro);
  grid-column: 1 / -1;
  line-height: 1.5;
  margin-block-start: 0.25rem;
  max-inline-size: 24rem;
  overflow-wrap: anywhere;
  white-space: normal;
}

.scheduler-progress-meta strong {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
}

.mobile-scheduler-view {
  --mobile-scheduler-card-backdrop-filter: none;
  --mobile-scheduler-card-background: rgb(var(--v-theme-surface));
  --mobile-scheduler-card-border: 0;
  --mobile-scheduler-card-shadow: none;

  background: transparent;
  min-block-size: 100%;
  padding-block: 0.75rem calc(1.375rem + env(safe-area-inset-bottom));
  padding-inline: 1.125rem;
}

.mobile-scheduler-list {
  display: flex;
  flex-direction: column;
  gap: 1.125rem;
}

.mobile-scheduler-card {
  display: grid;
  align-items: center;
  padding: 1.125rem;
  border: var(--mobile-scheduler-card-border);
  border-radius: var(--app-surface-radius);
  -webkit-backdrop-filter: var(--mobile-scheduler-card-backdrop-filter);
  backdrop-filter: var(--mobile-scheduler-card-backdrop-filter);
  background: var(--mobile-scheduler-card-background);
  box-shadow: var(--mobile-scheduler-card-shadow);
  column-gap: 0.875rem;
  grid-template-columns: 62px minmax(0, 1fr) auto;
}

.mobile-scheduler-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: rgba(var(--scheduler-accent-rgb), 0.14);
  block-size: 3.625rem;
  color: var(--scheduler-accent);
  inline-size: 3.625rem;
}

.mobile-scheduler-content {
  min-inline-size: 0;
}

.mobile-scheduler-content h3 {
  overflow: hidden;
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.92);
  font-size: var(--mp-text-heading);
  font-weight: 700;
  letter-spacing: 0.01em;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-scheduler-content p {
  overflow: hidden;
  min-inline-size: 0;
  color: rgba(var(--v-theme-on-surface), 0.58);
  font-size: var(--mp-text-body);
  font-weight: 500;
  line-height: 1;
  margin-block: 0;
  margin-inline: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-scheduler-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-block-start: 0.375rem;
  min-inline-size: 0;
}

.mobile-scheduler-actions {
  display: inline-flex;
  align-items: center;
}

.mobile-scheduler-progress {
  grid-column: 2 / -1;
  margin-block-start: 2px;
  min-inline-size: 0;
}

.mobile-scheduler-status {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  line-height: 1;
  padding-block: 0.3125rem;
  padding-inline: 0.625rem;
  white-space: nowrap;
}

.mobile-scheduler-status--running {
  background: rgba(var(--v-theme-success), 0.14);
  color: var(--mp-success-fg);
}

.mobile-scheduler-status--stopped {
  background: rgba(var(--v-theme-error), 0.12);
  color: var(--mp-destructive-fg);
}

.mobile-scheduler-run-btn {
  border-radius: 50%;
  background: linear-gradient(135deg, #ff4f87, #e91e63) !important;
  block-size: 2.875rem;
  box-shadow: 0 10px 22px rgba(233, 30, 99, 28%);
  color: #fff !important;
  inline-size: 2.875rem;
}

.mobile-scheduler-run-btn.v-btn--disabled {
  background: rgba(var(--v-theme-on-surface), 0.12) !important;
  box-shadow: none;
  color: rgba(var(--v-theme-on-surface), 0.42) !important;
}

.mobile-scheduler-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: rgba(var(--v-theme-on-surface), 0.52);
  gap: 0.75rem;
  min-block-size: 42vh;
}

.mobile-scheduler-empty p {
  margin: 0;
  font-size: var(--mp-text-title);
}

.mobile-scheduler-footer {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: rgba(var(--v-theme-on-surface), 0.55);
  font-size: var(--mp-text-body);
  gap: 0.5rem;
  padding-block: 1.75rem 0.25rem;
}

.mobile-scheduler-loading {
  display: inline-flex;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: var(--mp-text-title);
  font-weight: 600;
  gap: 0.625rem;
}

@media (width <= 480px) {
  .mobile-scheduler-view {
    padding-inline: 0.875rem;
  }

  .mobile-scheduler-card {
    padding: 1rem;
    column-gap: 0.75rem;
    grid-template-columns: 54px minmax(0, 1fr) auto;
  }

  .mobile-scheduler-icon {
    block-size: 3.125rem;
    inline-size: 3.125rem;
  }

  .mobile-scheduler-content h3 {
    font-size: var(--mp-text-title);
  }

  .mobile-scheduler-content p {
    font-size: var(--mp-text-subbody);
  }

  .mobile-scheduler-status {
    font-size: var(--mp-text-caption);
    padding-block: 0.3125rem;
    padding-inline: 0.5625rem;
  }

  .mobile-scheduler-run-btn {
    block-size: 2.625rem;
    inline-size: 2.625rem;
  }
}
</style>
