import type { StorageOption, TransferManualReviewTask } from '@/api/types'
import {
  formatManualReviewStepKind,
  getBatchAppliedEligibility,
  getManualReviewAppliedPayload,
  resolveManualReviewStorageName,
  runManualReviewBatch,
  submitManualReviewDiscard,
} from '@/utils/transferManualReview'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiPost: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    post: (...args: unknown[]) => mocks.apiPost(...args),
  },
}))

/** 构造人工复核任务夹具。 */
function createReview(overrides: Partial<TransferManualReviewTask> = {}): TransferManualReviewTask {
  return {
    task_id: overrides.task_id ?? 'task-1',
    source: overrides.source ?? { storage: 'storage-abc', path: '/downloads/movie.mkv' },
    state: overrides.state ?? 'manual_review',
    step: overrides.step ?? {
      operation_id: 'op-1',
      kind: 'materialize_target',
      intent: { target_path: '/media/movie.mkv' },
      evidence: { item: { path: '/media/movie.mkv' } },
      error: '上传超时',
    },
    review_revision: overrides.review_revision ?? 1,
  }
}

describe('transferManualReview utils', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('disallows applied payload for both legacy and unhandled fallback review kinds even when evidence exists', () => {
    const legacy = createReview({
      step: {
        operation_id: 'op-legacy',
        kind: 'legacy_execution_review',
        intent: {},
        evidence: { item: { path: '/media/movie.mkv' } },
      },
    })
    const unhandled = createReview({
      step: {
        operation_id: 'op-unhandled',
        kind: 'unhandled_execution_review',
        intent: {},
        evidence: { item: { path: '/media/movie.mkv' } },
      },
    })

    expect(getManualReviewAppliedPayload(legacy)).toBeNull()
    expect(getManualReviewAppliedPayload(unhandled)).toBeNull()
  })

  it('evaluates batch applied eligibility across evidence, cleanup, mixed, and unhandled selections', () => {
    const withEvidence = createReview({ task_id: 'task-evidence' })
    const withoutEvidence = createReview({
      task_id: 'task-no-evidence',
      step: {
        operation_id: 'op-2',
        kind: 'materialize_target',
        intent: {},
        evidence: null,
      },
    })
    const cleanup = createReview({
      task_id: 'task-cleanup',
      step: {
        operation_id: 'op-3',
        kind: 'delete_move_source',
        intent: { source: { path: '/downloads/episode.mkv' } },
        evidence: null,
      },
    })
    const unhandled = createReview({
      task_id: 'task-unhandled',
      step: {
        operation_id: 'op-4',
        kind: 'unhandled_execution_review',
        intent: {},
        evidence: { item: { path: '/media/movie.mkv' } },
      },
    })

    expect(getBatchAppliedEligibility([withEvidence])).toEqual({
      mode: 'evidence',
      eligible: true,
      ineligibleCount: 0,
      mixedCleanup: false,
    })
    expect(getBatchAppliedEligibility([cleanup])).toEqual({
      mode: 'cleanup',
      eligible: true,
      ineligibleCount: 0,
      mixedCleanup: false,
    })
    expect(getBatchAppliedEligibility([withEvidence, cleanup])).toEqual({
      mode: 'none',
      eligible: false,
      ineligibleCount: 2,
      mixedCleanup: true,
    })
    expect(getBatchAppliedEligibility([withEvidence, withoutEvidence])).toEqual({
      mode: 'none',
      eligible: false,
      ineligibleCount: 1,
      mixedCleanup: false,
    })
    expect(getBatchAppliedEligibility([unhandled])).toEqual({
      mode: 'none',
      eligible: false,
      ineligibleCount: 1,
      mixedCleanup: false,
    })
  })

  it('rejects discard when the backend returns HTTP 200 with discarded=false', async () => {
    mocks.apiPost.mockResolvedValueOnce({
      task_id: 'task-1',
      operation_id: 'op-1',
      discarded: false,
      message: '整理任务正在处理中，暂时无法放弃',
    })

    await expect(submitManualReviewDiscard(createReview(), '清理卡住任务', '默认失败文案')).rejects.toThrow(
      '整理任务正在处理中，暂时无法放弃',
    )
  })

  it('executes batch actions with bounded concurrency and preserves partial failures', async () => {
    const reviews = [1, 2, 3, 4].map(index => createReview({ task_id: `task-${index}` }))
    let inFlight = 0
    let maxInFlight = 0
    const progressCalls: Array<[number, number]> = []

    const result = await runManualReviewBatch(
      reviews,
      async review => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        await Promise.resolve()
        inFlight -= 1
        if (review.task_id === 'task-2') {
          throw new Error('整理任务状态已变化')
        }
      },
      {
        concurrency: 2,
        fallbackErrorMessage: '批量失败',
        onProgress: (completed, total) => progressCalls.push([completed, total]),
      },
    )

    expect(maxInFlight).toBeLessThanOrEqual(2)
    expect(result.succeeded.map(item => item.task_id)).toEqual(['task-1', 'task-3', 'task-4'])
    expect(result.failed).toEqual([{ review: reviews[1], message: '整理任务状态已变化' }])
    expect(progressCalls.at(-1)).toEqual([4, 4])
  })

  it('resolves multi-instance storage IDs and localized step labels with safe fallbacks', () => {
    const storages: StorageOption[] = [
      { id: 'storage-abc', type: 'u115', name: '115网盘Plus' },
      { id: 'local', type: 'local', name: '本地' },
    ]

    expect(resolveManualReviewStorageName(storages, 'storage-abc')).toBe('115网盘Plus')
    expect(resolveManualReviewStorageName(storages, 'unknown-storage')).toBe('unknown-storage')
    expect(
      formatManualReviewStepKind(
        'unhandled_execution_review',
        key => (key === 'dialog.transferQueue.stepKinds.unhandled_execution_review' ? '执行异常复核' : key),
        key => key === 'dialog.transferQueue.stepKinds.unhandled_execution_review',
      ),
    ).toBe('执行异常复核')
    expect(
      formatManualReviewStepKind(
        'future_step_kind',
        key => key,
        () => false,
      ),
    ).toBe('future_step_kind')
  })
})
