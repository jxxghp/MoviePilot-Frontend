<script lang="ts" setup>
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'
import type { StorageOption, TransferManualReviewTask } from '@/api/types'
import {
  formatManualReviewStepKind,
  getBatchAppliedEligibility,
  getManualReviewAppliedPayload,
  getManualReviewDisplaySourcePath,
  getManualReviewFileName,
  getManualReviewTargetPath,
  resolveManualReviewStorageName,
  runManualReviewBatch,
  submitManualReviewDecision,
  submitManualReviewDiscard,
  type ManualReviewBatchFailure,
  type TransferManualReviewAction,
} from '@/utils/transferManualReview'

type ReviewStateTab = 'manual_review' | 'retry_wait'

const props = defineProps<{
  manualReviews: TransferManualReviewTask[]
  retryWaitReviews: TransferManualReviewTask[]
  manualReviewTotal: number
  retryWaitTotal: number
  storages: StorageOption[]
  loadFailed: boolean
  loadingMore?: boolean
}>()

const emit = defineEmits<{
  inspect: [review: TransferManualReviewTask]
  reload: []
  'load-more': [state: ReviewStateTab]
  mutated: []
  'busy-change': [busy: boolean]
}>()

const { t, te } = useI18n()
const toast = useToast()

const activeState = ref<ReviewStateTab>(
  props.manualReviews.length > 0 || props.retryWaitReviews.length === 0 ? 'manual_review' : 'retry_wait',
)
const hasUserSelectedState = ref(false)
// Vuetify clearable 清空时会写回 null，统一在归一化计算属性中兜底为空串。
const searchQuery = ref<string | null>('')
const selectedStorageFilter = ref<string>('all')
const selectedKindFilter = ref<string>('all')

// 使用集合维护多选状态，轮询刷新时只清理已消失的任务，不重置用户勾选。
const selectedTaskIds = ref<Set<string>>(new Set())
const quickRetryingTaskIds = ref<Set<string>>(new Set())

// 批量确认弹窗与执行状态。
const batchDialogOpen = ref(false)
const batchAction = ref<TransferManualReviewAction | null>(null)
const batchReason = ref('')
const batchConfirmed = ref(false)
const isBatchRunning = ref(false)
const batchProgress = ref({ completed: 0, total: 0 })
const batchFailures = ref<ManualReviewBatchFailure[]>([])
const batchSummaryMessage = ref('')

// 当前待人工复核任务被清空且后台存在重试任务时自动切到重试页；用户主动切换后保持其选择。
watch(
  () => [props.manualReviews.length, props.retryWaitReviews.length],
  ([manualCount, retryCount]) => {
    if (!hasUserSelectedState.value) {
      activeState.value = manualCount > 0 || retryCount === 0 ? 'manual_review' : 'retry_wait'
    } else if (activeState.value === 'manual_review' && manualCount === 0 && retryCount > 0) {
      activeState.value = 'retry_wait'
    } else if (activeState.value === 'retry_wait' && retryCount === 0 && manualCount > 0) {
      activeState.value = 'manual_review'
    }
  },
  { immediate: true },
)

// 轮询更新后自动剔除已离开 manual_review 状态的勾选任务。
watch(
  () => props.manualReviews,
  reviews => {
    if (selectedTaskIds.value.size === 0) return
    const activeIds = new Set(reviews.map(item => item.task_id))
    let changed = false
    const next = new Set<string>()
    selectedTaskIds.value.forEach(taskId => {
      if (activeIds.has(taskId)) next.add(taskId)
      else changed = true
    })
    if (changed) selectedTaskIds.value = next
  },
)

watch(isBatchRunning, busy => {
  emit('busy-change', busy)
})

const currentStateReviews = computed(() =>
  activeState.value === 'manual_review' ? props.manualReviews : props.retryWaitReviews,
)

const currentStateTotal = computed(() =>
  activeState.value === 'manual_review' ? props.manualReviewTotal : props.retryWaitTotal,
)

const hasMoreInCurrentState = computed(() => currentStateReviews.value.length < currentStateTotal.value)

function getStorageDisplay(storageRef: string): string {
  return resolveManualReviewStorageName(props.storages, storageRef)
}

function getStepKindDisplay(kind: string): string {
  return formatManualReviewStepKind(kind, t, te)
}

// 从当前状态列表动态提取存储与步骤筛选项，避免展示无效空选项。
const storageFilterOptions = computed(() => {
  const seen = new Map<string, string>()
  currentStateReviews.value.forEach(review => {
    const refId = review.source.storage
    if (refId && !seen.has(refId)) {
      seen.set(refId, getStorageDisplay(refId))
    }
  })
  return [
    { title: t('dialog.transferQueue.manualReviewFilterAllStorages'), value: 'all' },
    ...Array.from(seen.entries()).map(([value, title]) => ({ title, value })),
  ]
})

const stepKindFilterOptions = computed(() => {
  const seen = new Map<string, string>()
  currentStateReviews.value.forEach(review => {
    const kind = review.step.kind
    if (kind && !seen.has(kind)) {
      seen.set(kind, getStepKindDisplay(kind))
    }
  })
  return [
    { title: t('dialog.transferQueue.manualReviewFilterAllKinds'), value: 'all' },
    ...Array.from(seen.entries()).map(([value, title]) => ({ title, value })),
  ]
})

watch(storageFilterOptions, options => {
  if (!options.some(option => option.value === selectedStorageFilter.value)) {
    selectedStorageFilter.value = 'all'
  }
})

watch(stepKindFilterOptions, options => {
  if (!options.some(option => option.value === selectedKindFilter.value)) {
    selectedKindFilter.value = 'all'
  }
})

const normalizedSearchQuery = computed(() => (searchQuery.value ?? '').trim().toLowerCase())

const hasActiveFilters = computed(
  () =>
    normalizedSearchQuery.value.length > 0 ||
    selectedStorageFilter.value !== 'all' ||
    selectedKindFilter.value !== 'all',
)

const filteredReviews = computed(() => {
  const keyword = normalizedSearchQuery.value
  return currentStateReviews.value.filter(review => {
    if (selectedStorageFilter.value !== 'all' && review.source.storage !== selectedStorageFilter.value) {
      return false
    }
    if (selectedKindFilter.value !== 'all' && review.step.kind !== selectedKindFilter.value) {
      return false
    }
    if (!keyword) return true
    const displayPath = getManualReviewDisplaySourcePath(review)
    const targetPath = getManualReviewTargetPath(review)
    const storageName = getStorageDisplay(review.source.storage)
    const stepLabel = getStepKindDisplay(review.step.kind)
    return [
      getManualReviewFileName(displayPath),
      displayPath,
      targetPath,
      review.source.storage,
      storageName,
      review.step.kind,
      stepLabel,
      review.step.error || '',
    ].some(field => field.toLowerCase().includes(keyword))
  })
})

// 始终从最新列表快照解析已选任务，避免提交过期的 operation_id。
const selectedReviews = computed(() => props.manualReviews.filter(review => selectedTaskIds.value.has(review.task_id)))
const selectedCount = computed(() => selectedReviews.value.length)

const filteredSelectedCount = computed(
  () => filteredReviews.value.filter(review => selectedTaskIds.value.has(review.task_id)).length,
)
const allFilteredSelected = computed(
  () => filteredReviews.value.length > 0 && filteredSelectedCount.value === filteredReviews.value.length,
)
const someFilteredSelected = computed(
  () => filteredSelectedCount.value > 0 && filteredSelectedCount.value < filteredReviews.value.length,
)

const batchAppliedEligibility = computed(() => getBatchAppliedEligibility(selectedReviews.value))

const batchNeedsConfirmCheckbox = computed(() => batchAction.value === 'discard' || batchAction.value === 'applied')

const batchDialogTitle = computed(() => {
  const count = selectedReviews.value.length
  if (batchAction.value === 'discard') {
    return t('dialog.transferQueue.manualReviewBatchDiscardTitle', { count })
  }
  if (batchAction.value === 'applied') {
    return t('dialog.transferQueue.manualReviewBatchAppliedTitle', { count })
  }
  return t('dialog.transferQueue.manualReviewBatchRetryTitle', { count })
})

const batchDialogNotice = computed(() => {
  if (batchAction.value === 'discard') {
    return t('dialog.transferQueue.manualReviewBatchDiscardNotice')
  }
  if (batchAction.value === 'applied') {
    return batchAppliedEligibility.value.mode === 'cleanup'
      ? t('dialog.transferQueue.manualReviewBatchCleanupAppliedNotice')
      : t('dialog.transferQueue.manualReviewBatchAppliedNotice')
  }
  return t('dialog.transferQueue.manualReviewBatchRetryNotice')
})

const batchDialogConfirmLabel = computed(() => {
  const count = selectedReviews.value.length
  if (batchAction.value === 'discard') {
    return t('dialog.transferQueue.manualReviewBatchDiscardConfirm', { count })
  }
  if (batchAppliedEligibility.value.mode === 'cleanup') {
    return t('dialog.transferQueue.manualReviewBatchCleanupConfirm', { count })
  }
  return t('dialog.transferQueue.manualReviewBatchAppliedConfirm', { count })
})

const batchConfirmColor = computed(() => {
  if (batchAction.value === 'discard') return 'error'
  if (batchAction.value === 'applied') return 'primary'
  return 'warning'
})

const batchPreviewItems = computed(() => selectedReviews.value.slice(0, 5))
const batchPreviewOverflow = computed(() => Math.max(0, selectedReviews.value.length - batchPreviewItems.value.length))

function switchState(state: ReviewStateTab) {
  hasUserSelectedState.value = true
  activeState.value = state
}

function resetFilters() {
  searchQuery.value = ''
  selectedStorageFilter.value = 'all'
  selectedKindFilter.value = 'all'
}

function toggleTaskSelection(taskId: string, checked: boolean) {
  const next = new Set(selectedTaskIds.value)
  if (checked) next.add(taskId)
  else next.delete(taskId)
  selectedTaskIds.value = next
}

function toggleSelectAllFiltered(checked: boolean | null) {
  const next = new Set(selectedTaskIds.value)
  if (checked) {
    filteredReviews.value.forEach(review => next.add(review.task_id))
  } else {
    filteredReviews.value.forEach(review => next.delete(review.task_id))
  }
  selectedTaskIds.value = next
}

function clearSelection() {
  selectedTaskIds.value = new Set()
}

function openBatchDialog(action: TransferManualReviewAction) {
  if (selectedReviews.value.length === 0 || isBatchRunning.value) return
  if (action === 'applied' && !batchAppliedEligibility.value.eligible) return
  batchAction.value = action
  batchReason.value = ''
  batchConfirmed.value = false
  batchDialogOpen.value = true
}

function closeBatchDialog() {
  if (isBatchRunning.value) return
  batchDialogOpen.value = false
}

// 单行快捷重新整理，减少高频异常场景下反复打开详情弹窗的点击成本。
async function quickRetryReview(review: TransferManualReviewTask) {
  if (isBatchRunning.value || quickRetryingTaskIds.value.has(review.task_id)) return
  const next = new Set(quickRetryingTaskIds.value)
  next.add(review.task_id)
  quickRetryingTaskIds.value = next

  try {
    await submitManualReviewDecision(review, 'not_applied', '')
    const updatedSelection = new Set(selectedTaskIds.value)
    updatedSelection.delete(review.task_id)
    selectedTaskIds.value = updatedSelection
    toast.success(t('dialog.transferQueue.manualReviewSubmitted'))
    emit('mutated')
  } catch (error) {
    console.error('快捷重新整理人工复核任务失败:', error)
    toast.error(error instanceof Error ? error.message : t('dialog.transferQueue.manualReviewSubmitFailed'))
  } finally {
    const done = new Set(quickRetryingTaskIds.value)
    done.delete(review.task_id)
    quickRetryingTaskIds.value = done
  }
}

async function confirmBatchExecution() {
  const action = batchAction.value
  const targets = [...selectedReviews.value]
  if (!action || targets.length === 0 || isBatchRunning.value) return
  if (batchNeedsConfirmCheckbox.value && !batchConfirmed.value) return

  const trimmedReason = batchReason.value.trim()
  const fallbackError =
    action === 'discard'
      ? t('dialog.transferQueue.manualReviewDiscardFailed')
      : t('dialog.transferQueue.manualReviewSubmitFailed')

  isBatchRunning.value = true
  batchFailures.value = []
  batchSummaryMessage.value = ''
  batchProgress.value = { completed: 0, total: targets.length }

  try {
    const result = await runManualReviewBatch(
      targets,
      async review => {
        if (action === 'discard') {
          await submitManualReviewDiscard(review, trimmedReason, fallbackError)
          return
        }
        if (action === 'applied') {
          const payload = getManualReviewAppliedPayload(review, {
            sourceCleanupConfirmed: batchAppliedEligibility.value.mode === 'cleanup' && batchConfirmed.value,
          })
          if (!payload) {
            throw new Error(t('dialog.transferQueue.manualReviewAppliedUnavailable'))
          }
          await submitManualReviewDecision(review, 'applied', trimmedReason, payload)
          return
        }
        await submitManualReviewDecision(review, 'not_applied', trimmedReason)
      },
      {
        concurrency: 5,
        fallbackErrorMessage: fallbackError,
        onProgress: (completed, total) => {
          batchProgress.value = { completed, total }
        },
      },
    )

    // 仅保留失败项勾选，便于用户直接重试或查看详情。
    selectedTaskIds.value = new Set(result.failed.map(item => item.review.task_id))
    batchFailures.value = result.failed

    if (result.failed.length === 0) {
      toast.success(t('dialog.transferQueue.manualReviewBatchAllSucceeded', { count: result.succeeded.length }))
    } else if (result.succeeded.length > 0) {
      batchSummaryMessage.value = t('dialog.transferQueue.manualReviewBatchPartialResult', {
        total: targets.length,
        succeeded: result.succeeded.length,
        failed: result.failed.length,
      })
      toast.warning(batchSummaryMessage.value)
    } else {
      batchSummaryMessage.value = t('dialog.transferQueue.manualReviewBatchAllFailed', {
        failed: result.failed.length,
      })
      toast.error(batchSummaryMessage.value)
    }

    batchDialogOpen.value = false
    emit('mutated')
  } finally {
    isBatchRunning.value = false
  }
}

function dismissBatchSummary() {
  batchFailures.value = []
  batchSummaryMessage.value = ''
}
</script>

<template>
  <section class="review-workspace" :aria-label="t('dialog.transferQueue.manualReviewTitle')">
    <section v-if="loadFailed" class="review-load-error app-surface-shape" role="alert">
      <VIcon icon="mdi-alert-outline" color="warning" size="22" />
      <span class="review-load-error__message">{{ t('dialog.transferQueue.manualReviewLoadFailed') }}</span>
      <VBtn color="warning" variant="tonal" size="small" @click="emit('reload')">
        {{ t('dialog.transferQueue.manualReviewRetry') }}
      </VBtn>
    </section>

    <div class="review-toolbar">
      <div class="review-state-tabs" role="tablist" :aria-label="t('dialog.transferQueue.manualReviewTitle')">
        <button
          type="button"
          role="tab"
          class="review-state-tab"
          :class="{ 'review-state-tab--active': activeState === 'manual_review' }"
          :aria-selected="activeState === 'manual_review'"
          @click="switchState('manual_review')"
        >
          <span>{{ t('dialog.transferQueue.manualReviewStatePending') }}</span>
          <VChip size="x-small" :color="manualReviewTotal > 0 ? 'warning' : 'secondary'" variant="tonal">
            {{ manualReviewTotal }}
          </VChip>
        </button>
        <button
          type="button"
          role="tab"
          class="review-state-tab"
          :class="{ 'review-state-tab--active': activeState === 'retry_wait' }"
          :aria-selected="activeState === 'retry_wait'"
          @click="switchState('retry_wait')"
        >
          <span>{{ t('dialog.transferQueue.manualReviewStateRetrying') }}</span>
          <VChip size="x-small" :color="retryWaitTotal > 0 ? 'info' : 'secondary'" variant="tonal">
            {{ retryWaitTotal }}
          </VChip>
        </button>
      </div>

      <div class="review-filters">
        <VTextField
          v-model="searchQuery"
          class="review-filters__search"
          :placeholder="t('dialog.transferQueue.manualReviewSearchPlaceholder')"
          prepend-inner-icon="mdi-magnify"
          density="compact"
          variant="outlined"
          clearable
          hide-details
        />
        <VSelect
          v-if="storageFilterOptions.length > 2"
          v-model="selectedStorageFilter"
          class="review-filters__select"
          :items="storageFilterOptions"
          density="compact"
          variant="outlined"
          hide-details
        />
        <VSelect
          v-if="stepKindFilterOptions.length > 2"
          v-model="selectedKindFilter"
          class="review-filters__select"
          :items="stepKindFilterOptions"
          density="compact"
          variant="outlined"
          hide-details
        />
      </div>
    </div>

    <div
      v-if="activeState === 'manual_review' && manualReviews.length > 0"
      class="review-batch-bar app-surface-shape"
      :class="{ 'review-batch-bar--active': selectedCount > 0 }"
    >
      <div class="review-batch-bar__selection">
        <VCheckboxBtn
          id="manual-review-select-all"
          class="review-batch-bar__checkbox"
          :model-value="allFilteredSelected"
          :indeterminate="someFilteredSelected"
          :disabled="isBatchRunning || filteredReviews.length === 0"
          :aria-label="
            selectedCount > 0
              ? t('dialog.transferQueue.manualReviewSelectedCount', { count: selectedCount })
              : t('dialog.transferQueue.manualReviewSelectAll', { count: filteredReviews.length })
          "
          density="compact"
          @update:model-value="toggleSelectAllFiltered"
        />
        <label for="manual-review-select-all" class="review-batch-bar__label">
          {{
            selectedCount > 0
              ? t('dialog.transferQueue.manualReviewSelectedCount', { count: selectedCount })
              : t('dialog.transferQueue.manualReviewSelectAll', { count: filteredReviews.length })
          }}
        </label>
        <VBtn v-if="selectedCount > 0" variant="text" size="small" :disabled="isBatchRunning" @click="clearSelection">
          {{ t('dialog.transferQueue.manualReviewClearSelection') }}
        </VBtn>
      </div>

      <div class="review-batch-bar__actions">
        <VBtn
          color="warning"
          variant="tonal"
          size="small"
          prepend-icon="mdi-refresh"
          :disabled="selectedCount === 0 || isBatchRunning"
          @click="openBatchDialog('not_applied')"
        >
          {{ t('dialog.transferQueue.manualReviewBatchRetry') }}
        </VBtn>
        <span
          :title="
            selectedCount > 0 && !batchAppliedEligibility.eligible
              ? t('dialog.transferQueue.manualReviewBatchAppliedDisabledHint')
              : undefined
          "
        >
          <VBtn
            color="primary"
            variant="tonal"
            size="small"
            prepend-icon="mdi-check-circle-outline"
            :disabled="selectedCount === 0 || !batchAppliedEligibility.eligible || isBatchRunning"
            @click="openBatchDialog('applied')"
          >
            {{ t('dialog.transferQueue.manualReviewBatchApplied') }}
          </VBtn>
        </span>
        <VBtn
          color="error"
          variant="text"
          size="small"
          prepend-icon="mdi-close-circle-outline"
          :disabled="selectedCount === 0 || isBatchRunning"
          @click="openBatchDialog('discard')"
        >
          {{ t('dialog.transferQueue.manualReviewBatchDiscard') }}
        </VBtn>
      </div>
    </div>

    <div v-if="isBatchRunning" class="review-batch-progress app-surface-shape" role="status">
      <div class="review-batch-progress__label">
        {{ t('dialog.transferQueue.manualReviewBatchProgress', batchProgress) }}
      </div>
      <VProgressLinear
        :model-value="batchProgress.total > 0 ? (batchProgress.completed / batchProgress.total) * 100 : 0"
        color="warning"
        :height="6"
        rounded
      />
    </div>

    <VAlert
      v-if="batchSummaryMessage"
      class="review-batch-result"
      type="warning"
      variant="tonal"
      density="comfortable"
      closable
      @click:close="dismissBatchSummary"
    >
      <div class="review-batch-result__title">{{ batchSummaryMessage }}</div>
      <ul v-if="batchFailures.length > 0" class="review-batch-result__list">
        <li v-for="failure in batchFailures.slice(0, 5)" :key="failure.review.task_id">
          <strong>{{ getManualReviewFileName(getManualReviewDisplaySourcePath(failure.review)) }}</strong>
          ：{{ failure.message }}
        </li>
      </ul>
    </VAlert>

    <div v-if="filteredReviews.length === 0" class="review-empty">
      <VIcon
        class="review-empty__icon"
        :icon="hasActiveFilters ? 'mdi-filter-off-outline' : 'mdi-check-circle-outline'"
        size="32"
      />
      <div class="review-empty__text">
        {{
          hasActiveFilters
            ? t('dialog.transferQueue.manualReviewEmptyFiltered')
            : activeState === 'manual_review'
              ? t('dialog.transferQueue.manualReviewEmptyStatePending')
              : t('dialog.transferQueue.manualReviewEmptyStateRetrying')
        }}
      </div>
      <VBtn v-if="hasActiveFilters" color="primary" variant="tonal" size="small" @click="resetFilters">
        {{ t('dialog.transferQueue.manualReviewResetFilters') }}
      </VBtn>
    </div>

    <div v-else id="transfer-manual-review-list" class="review-list">
      <article
        v-for="review in filteredReviews"
        :key="review.task_id"
        class="review-row"
        :class="{ 'review-row--selected': selectedTaskIds.has(review.task_id) }"
      >
        <div class="review-row__leading">
          <VCheckboxBtn
            v-if="review.state === 'manual_review'"
            :model-value="selectedTaskIds.has(review.task_id)"
            :disabled="isBatchRunning"
            :aria-label="getManualReviewFileName(getManualReviewDisplaySourcePath(review))"
            density="compact"
            @update:model-value="value => toggleTaskSelection(review.task_id, Boolean(value))"
          />
          <VIcon v-else icon="mdi-refresh" color="info" size="20" class="review-row__retry-icon" />
        </div>

        <div class="review-row__body">
          <div class="review-row__header">
            <span class="review-row__name" :title="getManualReviewDisplaySourcePath(review)">
              {{ getManualReviewFileName(getManualReviewDisplaySourcePath(review)) }}
            </span>
            <div class="review-row__badges">
              <VChip size="x-small" color="secondary" variant="tonal" :title="review.source.storage">
                {{ getStorageDisplay(review.source.storage) }}
              </VChip>
              <VChip
                size="x-small"
                :color="review.state === 'manual_review' ? 'warning' : 'info'"
                variant="tonal"
                :title="review.step.kind"
              >
                {{ getStepKindDisplay(review.step.kind) }}
              </VChip>
            </div>
          </div>

          <div class="review-row__path" :title="getManualReviewDisplaySourcePath(review)">
            {{ getManualReviewDisplaySourcePath(review) }}
          </div>

          <div
            v-if="getManualReviewTargetPath(review)"
            class="review-row__target"
            :title="getManualReviewTargetPath(review)"
          >
            → {{ getManualReviewTargetPath(review) }}
          </div>

          <div v-if="review.step.error" class="review-row__error" :title="review.step.error">
            <VIcon icon="mdi-alert-circle-outline" size="15" class="review-row__error-icon" />
            <span>{{ review.step.error }}</span>
          </div>

          <div v-if="review.state === 'retry_wait'" class="review-row__retry-hint">
            {{ t('dialog.transferQueue.manualReviewRetryWaitHint') }}
          </div>
        </div>

        <div class="review-row__actions">
          <template v-if="review.state === 'manual_review'">
            <VBtn
              color="warning"
              variant="text"
              size="small"
              prepend-icon="mdi-refresh"
              :loading="quickRetryingTaskIds.has(review.task_id)"
              :disabled="isBatchRunning || quickRetryingTaskIds.has(review.task_id)"
              @click="quickRetryReview(review)"
            >
              {{ t('dialog.transferQueue.manualReviewQuickRetry') }}
            </VBtn>
            <VBtn
              color="warning"
              variant="tonal"
              size="small"
              :disabled="isBatchRunning"
              @click="emit('inspect', review)"
            >
              {{ t('dialog.transferQueue.manualReviewDetails') }}
            </VBtn>
          </template>
          <VChip v-else color="info" size="small" variant="tonal">
            {{ t('dialog.transferQueue.manualReviewRetryWait') }}
          </VChip>
        </div>
      </article>

      <div v-if="hasMoreInCurrentState" class="review-list__footer">
        <span class="review-list__summary">
          {{
            t('dialog.transferQueue.manualReviewLoadedSummary', {
              loaded: currentStateReviews.length,
              total: currentStateTotal,
            })
          }}
        </span>
        <VBtn
          color="primary"
          variant="tonal"
          size="small"
          :loading="loadingMore"
          :disabled="loadingMore || isBatchRunning"
          @click="emit('load-more', activeState)"
        >
          {{ t('dialog.transferQueue.manualReviewLoadMore') }}
        </VBtn>
      </div>
    </div>

    <VDialog v-model="batchDialogOpen" max-width="34rem" :persistent="isBatchRunning" scrollable>
      <VCard class="batch-confirm-dialog">
        <VCardItem>
          <VCardTitle class="batch-confirm-dialog__title">{{ batchDialogTitle }}</VCardTitle>
        </VCardItem>
        <VDivider />
        <VCardText class="batch-confirm-dialog__content">
          <VAlert type="warning" variant="tonal" density="comfortable" class="batch-confirm-dialog__alert">
            {{ batchDialogNotice }}
          </VAlert>

          <div class="batch-confirm-dialog__preview app-surface-shape">
            <div
              v-for="item in batchPreviewItems"
              :key="item.task_id"
              class="batch-confirm-dialog__preview-item"
              :title="getManualReviewDisplaySourcePath(item)"
            >
              {{ getManualReviewFileName(getManualReviewDisplaySourcePath(item)) }}
            </div>
            <div v-if="batchPreviewOverflow > 0" class="batch-confirm-dialog__preview-more">
              {{ t('dialog.transferQueue.manualReviewBatchPreviewMore', { count: batchPreviewOverflow }) }}
            </div>
          </div>

          <VCheckbox
            v-if="batchNeedsConfirmCheckbox"
            v-model="batchConfirmed"
            :label="batchDialogConfirmLabel"
            :disabled="isBatchRunning"
            density="compact"
            hide-details
          />

          <VTextarea
            v-model="batchReason"
            :label="t('dialog.transferQueue.manualReviewReasonLabel')"
            :placeholder="t('dialog.transferQueue.manualReviewReasonPlaceholder')"
            :disabled="isBatchRunning"
            rows="2"
            auto-grow
            counter="2000"
            maxlength="2000"
            variant="outlined"
          />

          <div v-if="isBatchRunning" class="batch-confirm-dialog__progress">
            <div class="review-batch-progress__label">
              {{ t('dialog.transferQueue.manualReviewBatchProgress', batchProgress) }}
            </div>
            <VProgressLinear
              :model-value="batchProgress.total > 0 ? (batchProgress.completed / batchProgress.total) * 100 : 0"
              :color="batchConfirmColor"
              :height="6"
              rounded
            />
          </div>
        </VCardText>
        <VDivider />
        <VCardActions class="batch-confirm-dialog__actions">
          <VBtn variant="text" :disabled="isBatchRunning" @click="closeBatchDialog">
            {{ t('common.cancel') }}
          </VBtn>
          <VSpacer />
          <VBtn
            :color="batchConfirmColor"
            variant="flat"
            :loading="isBatchRunning"
            :disabled="isBatchRunning || (batchNeedsConfirmCheckbox && !batchConfirmed)"
            @click="confirmBatchExecution"
          >
            {{ t('dialog.transferQueue.manualReviewBatchConfirmAction') }}
          </VBtn>
        </VCardActions>
      </VCard>
    </VDialog>
  </section>
</template>

<style scoped>
.review-workspace {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.9rem;
  min-block-size: 0;
  min-inline-size: 0;
}

.review-load-error {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  border: 1px solid rgba(var(--v-theme-warning), 0.32);
  color: rgba(var(--v-theme-on-surface), 0.8);
  gap: 0.65rem;
  padding: 0.75rem 1rem;
}

.review-load-error__message {
  flex: 1 1 auto;
  min-inline-size: 0;
  font-size: var(--mp-text-subbody);
}

.review-toolbar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.review-state-tabs {
  display: inline-flex;
  align-items: center;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 0.625rem;
  background: rgba(var(--v-theme-on-surface), 0.03);
  gap: 0.25rem;
  padding: 0.2rem;
}

.review-state-tab {
  display: inline-flex;
  align-items: center;
  border: 0;
  border-radius: 0.5rem;
  background: transparent;
  color: rgba(var(--v-theme-on-surface), 0.7);
  cursor: pointer;
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  gap: 0.45rem;
  padding: 0.35rem 0.75rem;
  transition:
    background-color 0.16s ease,
    color 0.16s ease;
}

.review-state-tab:hover {
  color: rgba(var(--v-theme-on-surface), 0.92);
}

.review-state-tab--active {
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  color: rgba(var(--v-theme-on-surface), 0.95);
  font-weight: 600;
}

.review-filters {
  display: flex;
  flex: 1 1 18rem;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.5rem;
  min-inline-size: 0;
}

.review-filters__search {
  flex: 1 1 14rem;
  max-inline-size: 22rem;
  min-inline-size: 11rem;
}

.review-filters__select {
  flex: 0 1 10.5rem;
  min-inline-size: 8.5rem;
}

.review-batch-bar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  background: rgba(var(--v-theme-on-surface), 0.02);
  gap: 0.65rem 1rem;
  padding: 0.5rem 0.85rem;
  transition:
    background-color 0.18s ease,
    border-color 0.18s ease;
}

.review-batch-bar--active {
  border-color: rgba(var(--v-theme-warning), 0.38);
  background: rgba(var(--v-theme-warning), 0.06);
}

.review-batch-bar__selection {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.review-batch-bar__checkbox {
  flex: 0 0 auto;
}

.review-batch-bar__label {
  color: rgba(var(--v-theme-on-surface), 0.86);
  cursor: pointer;
  font-size: var(--mp-text-body);
  font-weight: 500;
  user-select: none;
}

.review-batch-bar__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
}

.review-batch-progress {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  border: 1px solid rgba(var(--v-theme-warning), 0.28);
  gap: 0.45rem;
  padding: 0.65rem 0.9rem;
}

.review-batch-progress__label {
  color: rgba(var(--v-theme-on-surface), 0.78);
  font-size: var(--mp-text-subbody);
  font-weight: 500;
}

.review-batch-result {
  flex: 0 0 auto;
  margin: 0;
}

.review-batch-result__title {
  font-weight: 600;
}

.review-batch-result__list {
  margin: 0.4rem 0 0;
  font-size: var(--mp-text-subbody);
  padding-inline-start: 1.15rem;
}

.review-empty {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: rgba(var(--v-theme-on-surface), 0.58);
  gap: 0.65rem;
  min-block-size: 12rem;
  padding: 2rem 1rem;
  text-align: center;
}

.review-empty__icon {
  color: rgba(var(--v-theme-on-surface), 0.3);
}

.review-empty__text {
  font-size: var(--mp-text-body);
}

.review-list {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 0.75rem;
  min-block-size: 0;
  overflow-y: auto;
  scrollbar-width: thin;
}

.review-row {
  display: grid;
  align-items: start;
  gap: 0.75rem;
  grid-template-columns: auto minmax(0, 1fr) auto;
  padding: 0.85rem 1rem;
  transition: background-color 0.15s ease;
}

.review-row + .review-row {
  border-block-start: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.review-row:hover {
  background: rgba(var(--v-theme-on-surface), 0.025);
}

.review-row--selected {
  background: rgba(var(--v-theme-warning), 0.07);
}

.review-row--selected:hover {
  background: rgba(var(--v-theme-warning), 0.1);
}

.review-row__leading {
  display: flex;
  align-items: center;
  justify-content: center;
  min-inline-size: 1.75rem;
  padding-block-start: 0.05rem;
}

.review-row__retry-icon {
  margin-block-start: 0.2rem;
}

.review-row__body {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  min-inline-size: 0;
}

.review-row__header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem 0.55rem;
  min-inline-size: 0;
}

.review-row__name {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.94);
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.4;
  max-inline-size: 100%;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-row__badges {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
}

.review-row__path,
.review-row__target {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.58);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;
  font-size: var(--mp-text-caption);
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-row__target {
  color: rgba(var(--v-theme-on-surface), 0.48);
}

.review-row__error {
  display: flex;
  align-items: flex-start;
  color: var(--mp-destructive-fg);
  font-size: var(--mp-text-subbody);
  gap: 0.35rem;
  line-height: 1.45;
  min-inline-size: 0;
}

.review-row__error-icon {
  flex: 0 0 auto;
  margin-block-start: 0.14rem;
}

.review-row__error > span {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.review-row__retry-hint {
  color: var(--mp-info-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.45;
}

.review-row__actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  align-self: center;
  gap: 0.35rem;
}

.review-list__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-block-start: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  gap: 0.75rem;
  padding: 0.75rem 1rem;
}

.review-list__summary {
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: var(--mp-text-subbody);
}

.batch-confirm-dialog__title {
  white-space: normal;
}

.batch-confirm-dialog__content {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  padding: 1.25rem !important;
}

.batch-confirm-dialog__alert {
  flex: 0 0 auto;
  margin: 0;
}

.batch-confirm-dialog__preview {
  display: flex;
  flex-direction: column;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  gap: 0.3rem;
  padding: 0.7rem 0.85rem;
}

.batch-confirm-dialog__preview-item {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.86);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;
  font-size: var(--mp-text-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-confirm-dialog__preview-more {
  color: rgba(var(--v-theme-on-surface), 0.56);
  font-size: var(--mp-text-caption);
}

.batch-confirm-dialog__progress {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.batch-confirm-dialog__actions {
  padding: 0.85rem 1.25rem;
}

@media (width <= 959.98px) {
  .review-workspace {
    flex: 0 0 auto;
  }

  .review-list {
    overflow: visible;
  }

  .review-filters {
    flex: 1 1 100%;
    justify-content: stretch;
  }

  .review-filters__search {
    max-inline-size: none;
  }
}

@media (width <= 600px) {
  .review-row {
    gap: 0.5rem 0.6rem;
    grid-template-columns: auto minmax(0, 1fr);
    padding: 0.8rem 0.75rem;
  }

  .review-row__actions {
    grid-column: 2;
    justify-self: start;
    margin-block-start: 0.2rem;
  }

  .review-batch-bar {
    padding: 0.6rem 0.75rem;
  }

  .review-batch-bar__actions {
    inline-size: 100%;
  }
}
</style>
