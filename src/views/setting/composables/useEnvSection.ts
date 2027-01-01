import { cloneDeep, isEqual } from 'lodash-es'
import api from '@/api'
import { isApiBusinessFailure, isApiRequestCancellation, isApiResponse } from '@/api/client'
import { getSharedConfiguration } from '@/api/configuration'
import { invalidateSharedDataKey } from '@/utils/sharedDataCache'

/** 环境配置草稿按域读写、差量提交与部分失败恢复的选项。 */
export interface UseEnvSectionOptions<T extends Record<string, unknown>> {
  /** 从 `system/env` 读取后对草稿进行额外字段规范化或能力探测。 */
  onLoaded?: (raw: Record<string, unknown>, draft: T) => void
  /** 提交前校验或清洗变更集合；返回 `false` 取消提交。 */
  beforeSave?: (changes: Record<string, unknown>, draft: T) => boolean | void
  /** 空字符串需转换为 `null` 让后端恢复默认值的字段列表。 */
  cleanEmptyKeys?: Array<keyof T & string>
  /** 从最终提交载荷中排除的键（如旧后端未声明或独立接口托管的键）。 */
  omitKeys?: () => Array<keyof T & string>
  /** 提交（含部分成功）后同步前端全局 store 或刷新目录。 */
  onSaved?: (saved: T, rawChanges: Record<string, unknown>) => Promise<void> | void
}

/**
 * 为单个设置分区提供独立的 `system/env` 差量草稿管理：
 * 只读取与提交自身负责的环境变量键，避免不同卡片之间互相覆盖。
 */
export function useEnvSection<T extends Record<string, unknown>>(defaults: T, options: UseEnvSectionOptions<T> = {}) {
  const form = ref(cloneDeep(defaults)) as Ref<T>
  const saved = ref(cloneDeep(defaults)) as Ref<T>
  const loading = ref(false)
  const loadError = ref(false)
  const saving = ref(false)

  /** 当前草稿相较已保存快照发生变化的字段集合。 */
  const changes = computed<Record<string, unknown>>(() => {
    const result: Record<string, unknown> = {}
    for (const key of Object.keys(defaults)) {
      if (!isEqual(form.value[key], saved.value[key])) {
        result[key] = form.value[key]
      }
    }
    return result
  })

  const dirty = computed(() => Object.keys(changes.value).length > 0)

  /** 读取 `system/env` 并仅同步本分区负责的键。 */
  async function load(refresh = false): Promise<Record<string, unknown> | null> {
    loading.value = true
    try {
      const result = await getSharedConfiguration<Record<string, unknown>>('system/env', refresh)
      const next = cloneDeep(defaults)
      for (const key of Object.keys(defaults) as Array<keyof T>) {
        if (Object.prototype.hasOwnProperty.call(result, key)) {
          const incoming = result[key as string]
          if (incoming !== undefined) {
            next[key] = cloneDeep(incoming) as T[keyof T]
          }
        }
      }
      options.onLoaded?.(result, next)
      form.value = next
      saved.value = cloneDeep(next)
      loadError.value = false
      return result
    } catch (error) {
      if (isApiRequestCancellation(error)) return null
      loadError.value = true
      console.log(error)
      return null
    } finally {
      loading.value = false
    }
  }

  /** 将当前草稿还原到最近一次加载或保存成功的快照。 */
  function reset() {
    form.value = cloneDeep(saved.value)
  }

  /** 后端在部分字段成功时可能返回业务失败，需保留成功基准并刷新缓存。 */
  function applyPartialSuccess(error: unknown, submitted: Record<string, unknown>): boolean {
    if (!isApiBusinessFailure(error) || !isApiResponse<{ success_updates?: Record<string, unknown> }>(error.payload)) {
      return false
    }
    const keys = Object.keys(error.payload.data?.success_updates ?? {})
    if (!keys.length) return false
    invalidateSharedDataKey('configuration:system/env')
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(submitted, key)) {
        ;(saved.value as Record<string, unknown>)[key] = cloneDeep(submitted[key])
      }
    }
    return true
  }

  /**
   * 仅提交发生变化的字段；若无修改且未强制全量提交则直接视为成功。
   */
  async function save(forceAll = false): Promise<'saved' | 'noop' | 'cancelled' | 'failed'> {
    if (saving.value) return 'cancelled'
    const payload: Record<string, unknown> = forceAll ? cloneDeep(form.value) : cloneDeep(changes.value)

    if (options.omitKeys) {
      for (const omitted of options.omitKeys()) {
        delete payload[omitted]
      }
    }

    if (options.beforeSave?.(payload, form.value) === false) {
      return 'cancelled'
    }

    if (options.cleanEmptyKeys) {
      for (const key of options.cleanEmptyKeys) {
        if (Object.prototype.hasOwnProperty.call(payload, key)) {
          const val = payload[key]
          if (typeof val === 'string' && val.trim() === '') {
            payload[key] = null
          }
        }
      }
    }

    if (!Object.keys(payload).length) {
      return 'noop'
    }

    saving.value = true
    let ok = false
    try {
      await api.post('system/env', payload, { feedback: 'silent' })
      saved.value = cloneDeep(form.value)
      invalidateSharedDataKey('configuration:system/env')
      ok = true
    } catch (error) {
      console.log(error)
      if (!applyPartialSuccess(error, payload)) {
        return 'failed'
      }
    } finally {
      saving.value = false
    }

    await options.onSaved?.(saved.value, payload)
    return ok ? 'saved' : 'failed'
  }

  return {
    form,
    saved,
    changes,
    dirty,
    loading,
    loadError,
    saving,
    load,
    reset,
    save,
  }
}
