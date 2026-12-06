import api from '@/api'
import type {
  StorageOption,
  TransferManualReviewDecision,
  TransferManualReviewDiscardData,
  TransferManualReviewTask,
} from '@/api/types'
import { findStorage } from '@/utils/storage'

/** 人工复核支持执行的动作类型。 */
export type TransferManualReviewAction = TransferManualReviewDecision | 'discard'

/** 后端禁止直接判定为已完成的异常复核步骤类型。 */
export const NON_APPLIABLE_REVIEW_STEP_KINDS: ReadonlySet<string> = new Set([
  'legacy_execution_review',
  'unhandled_execution_review',
])

/** 批量“确认已完成”前的适用性评估结果。 */
export interface ManualReviewBatchAppliedEligibility {
  // none: 不可批量确认；evidence: 全部具备目标落地证据；cleanup: 全部为源文件清理确认
  mode: 'none' | 'evidence' | 'cleanup'
  eligible: boolean
  ineligibleCount: number
  mixedCleanup: boolean
}

/** 批量处理中的单条失败明细。 */
export interface ManualReviewBatchFailure {
  review: TransferManualReviewTask
  message: string
}

/** 批量人工复核汇总结果。 */
export interface ManualReviewBatchResult {
  succeeded: TransferManualReviewTask[]
  failed: ManualReviewBatchFailure[]
}

/** 判断步骤是否为后端禁止直接标记完成的兜底异常复核。 */
export function isUnhandledReviewStep(review: TransferManualReviewTask): boolean {
  return NON_APPLIABLE_REVIEW_STEP_KINDS.has(review.step.kind)
}

/** 判断步骤是否为跨存储移动后的源文件清理确认。 */
export function isMoveSourceCleanupStep(review: TransferManualReviewTask): boolean {
  return review.step.kind === 'delete_move_source'
}

/** 提取删除源文件步骤中冻结的叶文件路径。 */
export function getCleanupSourcePath(review: TransferManualReviewTask): string {
  const source = review.step.intent?.source
  if (!source || typeof source !== 'object' || Array.isArray(source)) return ''
  const path = (source as Record<string, unknown>).path
  return typeof path === 'string' ? path : ''
}

/** 返回详情与列表展示使用的源路径；清理步骤优先展示冻结的叶文件路径。 */
export function getManualReviewDisplaySourcePath(review: TransferManualReviewTask): string {
  if (isMoveSourceCleanupStep(review)) return getCleanupSourcePath(review) || review.source.path
  return review.source.path
}

/** 提取步骤冻结意图中的目标路径。 */
export function getManualReviewTargetPath(review: TransferManualReviewTask): string {
  const value = review.step.intent?.target_path
  return typeof value === 'string' ? value : ''
}

/** 从完整路径提取文件名，兼容 POSIX 与 Windows 分隔符。 */
export function getManualReviewFileName(path: string): string {
  const normalizedPath = path.replace(/\\/g, '/')
  return normalizedPath.split('/').pop() || path
}

/** 计算“确认已完成”需要回传给后端的证据负载；不满足条件时返回 null。 */
export function getManualReviewAppliedPayload(
  review: TransferManualReviewTask,
  options: { sourceCleanupConfirmed?: boolean } = {},
): Record<string, unknown> | null {
  if (isMoveSourceCleanupStep(review)) {
    const cleanupSourcePath = getCleanupSourcePath(review)
    return options.sourceCleanupConfirmed && cleanupSourcePath
      ? { source_path: cleanupSourcePath, deleted: true }
      : null
  }
  if (isUnhandledReviewStep(review)) return null
  const evidence = review.step.evidence
  return evidence?.item ? evidence : null
}

/**
 * 评估所选任务是否支持批量“确认已完成”。
 * 源文件清理步骤与普通目标落地步骤风险不同，混选时禁止一起确认完成。
 */
export function getBatchAppliedEligibility(
  reviews: readonly TransferManualReviewTask[],
): ManualReviewBatchAppliedEligibility {
  if (reviews.length === 0) {
    return { mode: 'none', eligible: false, ineligibleCount: 0, mixedCleanup: false }
  }

  const cleanupCount = reviews.filter(isMoveSourceCleanupStep).length
  if (cleanupCount > 0 && cleanupCount < reviews.length) {
    return { mode: 'none', eligible: false, ineligibleCount: reviews.length, mixedCleanup: true }
  }

  if (cleanupCount === reviews.length) {
    const ineligibleCount = reviews.filter(review => !getCleanupSourcePath(review)).length
    return {
      mode: ineligibleCount === 0 ? 'cleanup' : 'none',
      eligible: ineligibleCount === 0,
      ineligibleCount,
      mixedCleanup: false,
    }
  }

  const ineligibleCount = reviews.filter(review => getManualReviewAppliedPayload(review) === null).length
  return {
    mode: ineligibleCount === 0 ? 'evidence' : 'none',
    eligible: ineligibleCount === 0,
    ineligibleCount,
    mixedCleanup: false,
  }
}

/** 将存储实例 ID 或类型标识映射为用户可读名称，未知标识保留原值。 */
export function resolveManualReviewStorageName(storages: readonly StorageOption[], reference: string): string {
  if (!reference) return '-'
  return findStorage(storages, reference)?.name || reference
}

/** 将后端步骤类型翻译为可读标签；遇到新增未知步骤时回退为原始标识。 */
export function formatManualReviewStepKind(
  kind: string,
  t: (key: string) => string,
  te: (key: string) => boolean,
): string {
  const key = `dialog.transferQueue.stepKinds.${kind}`
  return te(key) ? t(key) : kind
}

/** 提交单条人工复核判定（重新整理或确认已完成）。 */
export async function submitManualReviewDecision(
  review: TransferManualReviewTask,
  decision: TransferManualReviewDecision,
  reason: string,
  resultPayload?: Record<string, unknown> | null,
): Promise<void> {
  const payload: {
    operation_id: string
    decision: TransferManualReviewDecision
    reason: string
    result_payload?: Record<string, unknown>
  } = {
    operation_id: review.step.operation_id,
    decision,
    reason,
  }
  if (decision === 'applied' && resultPayload) {
    payload.result_payload = resultPayload
  }

  await api.post(`transfer/tasks/${encodeURIComponent(review.task_id)}/manual-review`, payload, {
    feedback: 'silent',
  })
}

/**
 * 放弃单条人工复核任务并校验业务响应中的 discarded 标志。
 * 后端在状态冲突或任务正在执行时可能以 HTTP 200 返回 discarded=false，前端不得误报成功。
 */
export async function submitManualReviewDiscard(
  review: TransferManualReviewTask,
  reason: string,
  fallbackErrorMessage: string,
): Promise<TransferManualReviewDiscardData | undefined> {
  const response = await api.post<TransferManualReviewDiscardData | undefined>(
    `transfer/tasks/${encodeURIComponent(review.task_id)}/manual-review/discard`,
    {
      operation_id: review.step.operation_id,
      reason,
    },
    { feedback: 'silent' },
  )
  if (response && response.discarded === false) {
    throw new Error(response.message || fallbackErrorMessage)
  }
  return response
}

/**
 * 以受控并发批量执行人工复核动作，避免一次性打满后端短事务连接池，同时逐条保留成功与失败结果。
 */
export async function runManualReviewBatch(
  reviews: readonly TransferManualReviewTask[],
  executor: (review: TransferManualReviewTask) => Promise<void>,
  options: {
    concurrency?: number
    fallbackErrorMessage: string
    onProgress?: (completed: number, total: number) => void
  },
): Promise<ManualReviewBatchResult> {
  const total = reviews.length
  if (total === 0) return { succeeded: [], failed: [] }

  const concurrency = Math.max(1, Math.min(options.concurrency ?? 5, total))
  const succeeded: TransferManualReviewTask[] = []
  const failed: ManualReviewBatchFailure[] = []
  let nextIndex = 0
  let completed = 0

  async function worker() {
    while (nextIndex < total) {
      const currentIndex = nextIndex++
      const review = reviews[currentIndex]
      try {
        await executor(review)
        succeeded.push(review)
      } catch (error) {
        const message = error instanceof Error && error.message ? error.message : options.fallbackErrorMessage
        failed.push({ review, message })
      } finally {
        completed += 1
        options.onProgress?.(completed, total)
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  return { succeeded, failed }
}
