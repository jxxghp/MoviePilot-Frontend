import { computed, ref, shallowRef, watch, type ComputedRef } from 'vue'
import { checkRuleDraft, type RuleDraftAnalysis, type RuleDraftRequest } from '@/api/rule'

/** 页面已生成独立的公开字段快照，合并同一轮编辑产生的多次响应式变更。 */
export function useRuleDraftAnalysis(snapshot: ComputedRef<RuleDraftRequest>, checkGroups: ComputedRef<string[]>) {
  const analysis = shallowRef<RuleDraftAnalysis | null>(null)
  const ruleError = ref('')
  const checking = ref(false)
  const stale = ref(false)
  const fingerprint = computed(() => JSON.stringify([snapshot.value, checkGroups.value]))
  let generation = 0
  let inspected = false

  function clear() {
    generation += 1
    analysis.value = null
    ruleError.value = ''
    inspected = false
    checking.value = false
    stale.value = false
  }

  watch(fingerprint, () => {
    const outdated = inspected || stale.value
    clear()
    stale.value = outdated
  })

  /** 手动检查和保存共用失效时机。保存只接收与当前页面相同的快照诊断。 */
  function markInspected(result: RuleDraftAnalysis | null = null) {
    analysis.value = result
    ruleError.value = ''
    inspected = true
    stale.value = false
  }

  /** 只提交按钮触发时的完整快照，迟到的成功和失败响应都不能覆盖后续编辑。 */
  async function check() {
    const request = snapshot.value
    const expected = fingerprint.value
    const version = ++generation
    checking.value = true
    try {
      const names = checkGroups.value
      const result = await checkRuleDraft(names.length > 1 ? { ...request, check_groups: names } : request)
      if (version === generation && expected === fingerprint.value) markInspected(result)
    } catch (error) {
      if (version === generation && expected === fingerprint.value) throw error
    } finally {
      if (version === generation) checking.value = false
    }
  }

  return { analysis, checking, stale, ruleError, markInspected, check, clear }
}
