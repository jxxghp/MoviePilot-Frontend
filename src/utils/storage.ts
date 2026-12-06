import type { StorageOption } from '@/api/types'

/** 返回稳定实例引用；兼容没有 id 的旧服务端选项。 */
export function storageReference(storage: Pick<StorageOption, 'id' | 'type'>): string {
  return storage.id || storage.type
}

/** 精确实例优先；旧类型别名严格选择配置顺序中的第一项。 */
export function findStorage<T extends Pick<StorageOption, 'id' | 'type'>>(
  storages: readonly T[],
  reference: string,
): T | undefined {
  return storages.find(storage => storage.id === reference) ?? storages.find(storage => storage.type === reference)
}

/** 只解析已配置引用；未知或已删除身份保持原值，不能回落到其他账号。 */
export function resolveStorageReference(storages: readonly StorageOption[], reference: string): string {
  const storage = findStorage(storages, reference)
  return storage ? storageReference(storage) : reference
}

/** 为不支持多实例的旧调用方保留每种提供方的配置首项及原有顺序。 */
export function firstStorageInstances<T extends Pick<StorageOption, 'type'>>(storages: readonly T[]): T[] {
  const seen = new Set<string>()
  return storages.filter(storage => {
    if (seen.has(storage.type)) return false
    seen.add(storage.type)
    return true
  })
}

/** 拆分实例或插件类型 URI，保留 Windows 绝对和 drive-relative 盘符路径。 */
export function splitStorageUri(uri: string, defaultStorage = 'local'): { storage: string; path: string } {
  const match = /^([A-Za-z0-9][A-Za-z0-9_.-]*):([\s\S]*)$/.exec(uri)
  if (match && !/^[A-Za-z]$/.test(match[1])) return { storage: match[1], path: match[2] }
  return { storage: defaultStorage, path: uri }
}

let instanceSequence = 0

/** 生成与提供方、名称无关的公开实例身份，兼容非安全 HTTP 环境。 */
export function createStorageId(): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  if (uuid) return `storage-${uuid}`
  instanceSequence++
  return `storage-${Date.now().toString(36)}-${instanceSequence.toString(36)}-${Math.random().toString(36).slice(2, 14)}`
}
