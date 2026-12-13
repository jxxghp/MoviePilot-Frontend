import api from '@/api'
import { getSharedData } from '@/utils/sharedDataCache'

/** 在卡片、详情和设置面板之间共用配置请求，调用方仍持有可编辑的独立副本。 */
export function getSharedConfiguration<T>(path: string, refresh = false) {
  return getSharedData(`configuration:${path}`, () => api.get<T>(path), undefined, refresh)
}

/** 旧后端没有独立配置时仅在搜索中兼容原范围，设置页不向旧键写入音乐偏好。 */
export async function getMusicIndexerSites(allowLegacy = true, refresh = false): Promise<number[] | undefined> {
  try {
    const result = await getSharedData(
      'configuration:system/setting/public/MusicIndexerSites',
      () => api.get<{ value?: number[] }>('system/setting/public/MusicIndexerSites', { feedback: 'silent' }),
      undefined,
      refresh,
    )
    return result.value ?? []
  } catch (error) {
    if ((error as { response?: { status?: number } }).response?.status !== 404) throw error
    if (!allowLegacy) return undefined
    return (await getSharedConfiguration<{ value?: number[] }>('system/setting/public/IndexerSites')).value ?? []
  }
}

/** 配置留空才默认全选；已配置但全部不可用时不扩大搜索范围。 */
export function selectMusicSites(available: number[], selected: number[]) {
  return selected.length ? selected.filter(id => available.includes(id)) : [...available]
}
