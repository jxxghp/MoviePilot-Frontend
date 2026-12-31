import { CanceledError } from 'axios'

/** 共享只读快照；每个调用方拿到独立副本，避免设置表单互相修改。 */
interface SharedEntry {
  value: unknown
  expiresAt: number
}

const values = new Map<string, SharedEntry>()
const pending = new Map<string, Promise<unknown>>()
const SHARED_DATA_TTL = 30_000
const SHARED_DATA_LIMIT = 64
let session = new AbortController()
const scopeGenerations = new Map<string, number>()

/** 当前认证会话的取消信号。切换路由和刷新单项配置不影响会话级读取。 */
export function getSessionSignal(): AbortSignal {
  return session.signal
}

/** 只合并同一会话、同一 store 的在途初始化。既不持久化任务，也不保留已完成的结果。 */
export function createSessionRequest<T>() {
  const pendingByOwner = new WeakMap<object, { signal: AbortSignal; request: Promise<T> }>()
  return {
    /** 当前请求失效后，旧回调无法提交数据或删除下一次请求。 */
    async run(owner: object, load: (signal: AbortSignal, isCurrent: () => boolean) => Promise<T>): Promise<T> {
      const signal = getSessionSignal()
      const active = pendingByOwner.get(owner)
      if (active?.signal === signal) return active.request
      const isCurrent = (): boolean => !signal.aborted && pendingByOwner.get(owner)?.request === request
      const request: Promise<T> = Promise.resolve().then(() => load(signal, isCurrent))
      pendingByOwner.set(owner, { signal, request })
      try {
        return await request
      } finally {
        if (pendingByOwner.get(owner)?.request === request) pendingByOwner.delete(owner)
      }
    },
    /** 单独重置一个 store 时立即解除其在途请求的复用。 */
    reset(owner: object) {
      pendingByOwner.delete(owner)
    },
  }
}

/** 合并并发读取并短暂复用成功快照；失败允许重试，会话或写入变化后拒绝旧响应。 */
export async function getSharedData<T>(
  key: string,
  // 排队或分段请求在真正发包前可再次检查所属会话和缓存键。
  loader: (isCurrent: () => boolean) => Promise<T>,
  shouldCache: (value: T) => boolean = () => true,
  refresh = false,
): Promise<T> {
  if (refresh) values.delete(key)
  const cached = values.get(key)
  if (cached && cached.expiresAt > Date.now()) return structuredClone(cached.value) as T
  const signal = getSessionSignal()
  const scope = key.split(':')[0]
  const scopeGeneration = scopeGenerations.get(scope) ?? 0
  let request = pending.get(key)
  if (!request) {
    const isCurrent = () =>
      !signal.aborted && (scopeGenerations.get(scope) ?? 0) === scopeGeneration && pending.get(key) === request
    request = loader(isCurrent).then(value => {
      if (!isCurrent()) throw new CanceledError('共享数据已失效')
      if (shouldCache(value)) {
        values.delete(key)
        values.set(key, { value, expiresAt: Date.now() + SHARED_DATA_TTL })
        if (values.size > SHARED_DATA_LIMIT) values.delete(values.keys().next().value!)
      }
      return value
    })
    pending.set(key, request)
  }
  try {
    return structuredClone(await request) as T
  } finally {
    if (pending.get(key) === request) pending.delete(key)
  }
}

/** 中断请求时同步解除在途复用，下一页可以立即重读同一个键，已完成的快照仍然有效。 */
export function discardPendingSharedData(scope: 'media-status' | 'configuration') {
  for (const key of pending.keys()) if (key.startsWith(`${scope}:`)) pending.delete(key)
}

/** 登录身份变化或相关写操作成功后，清空快照并隔离仍在途的旧读取。 */
export function invalidateSharedData(scope?: 'configuration' | 'media-status') {
  if (!scope) {
    const previous = session
    session = new AbortController()
    values.clear()
    pending.clear()
    scopeGenerations.clear()
    previous.abort()
    return
  }
  scopeGenerations.set(scope, (scopeGenerations.get(scope) ?? 0) + 1)
  for (const key of values.keys()) if (key.startsWith(`${scope}:`)) values.delete(key)
  discardPendingSharedData(scope)
}

/**
 * 只影响单个条目的写操作成功后，清除该键的快照并隔离其在途旧读取，同范围的其他条目不受影响。
 *
 * 用于按需查找写回共享 TMDB 关系后，让该条目的共享关系快照重新读取。
 */
export function invalidateSharedDataKey(key: string) {
  values.delete(key)
  pending.delete(key)
}
