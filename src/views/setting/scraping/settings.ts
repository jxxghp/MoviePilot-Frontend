import api from '@/api'
import { ApiRequestError, isApiBusinessFailure } from '@/api/client'
import type { Artwork, Switches } from './rules'

/** 系统设置按键关联值类型，影片偏好与历史写入策略独立保存。 */
interface Settings {
  ScrapingSwitchs: Switches
  ScrapingArtwork: Artwork
}

type SettingKey = keyof Settings
/** 首次读取时服务返回空值，仍需使用对应的修订号。 */
interface Description<T> {
  setting_key: string
  revision: string
  value: T | null
}

/** 更新后采用服务规范化的完整值作为下一次编辑的基准。 */
interface Saved<T> {
  revision: string
  saved_value: T
}

const switchesPath = 'system/setting/ScrapingSwitchs'

/** 仅未登记或接口缺失时降级，网络故障不可视为空配置。 */
async function describe<K extends SettingKey>(key: K) {
  try {
    const data = await api.get<Description<Settings[K]>>('system/settings/describe/' + key, { feedback: 'silent' })
    if (data?.setting_key !== key || !data.revision || data.value === undefined) {
      throw new Error('Invalid setting description: ' + key)
    }
    return data
  } catch (error) {
    if (isApiBusinessFailure(error) || (error instanceof ApiRequestError && error.status === 404)) return null
    throw error
  }
}

/** 按服务支持的操作提交，修订号冲突由编辑器保留草稿并提示刷新。 */
async function update<K extends SettingKey>(key: K, value: Settings[K], revision: string) {
  const result = await api.post<Saved<Settings[K]>>(
    'system/settings',
    {
      setting_key: key,
      operation: key === 'ScrapingSwitchs' ? 'merge_dict' : 'replace',
      value,
      expected_revision: revision,
    },
    { feedback: 'silent' },
  )
  if (!result?.revision || !result.saved_value) throw new Error('Invalid setting receipt: ' + key)
  return { revision: result.revision, value: result.saved_value }
}

async function readLegacySwitches() {
  const result = await api.get<{ value: Switches | null }>(switchesPath, { feedback: 'silent' })
  if (result?.value === undefined) throw new Error('Invalid legacy scraping settings')
  return result.value ?? {}
}

/** 旧版服务使用无修订号的扁平字典。 */
export async function readSwitches() {
  const data = await describe('ScrapingSwitchs')
  if (data) return { revision: data.revision, value: data.value ?? {} }
  return { revision: null, value: await readLegacySwitches() }
}

/** 旧接口为全量覆盖，保存前重新合并音乐、历史值和其他未编辑的字段。 */
export async function saveSwitches(changes: Switches, revision: string | null) {
  if (revision) return update('ScrapingSwitchs', changes, revision)
  const value = { ...(await readLegacySwitches()), ...changes }
  await api.post(switchesPath, value, { feedback: 'silent' })
  return { revision: null, value }
}

/** null 表示旧版不支持自定义来源和命名。 */
export async function readArtwork() {
  const data = await describe('ScrapingArtwork')
  if (!data) return null
  return {
    revision: data.revision,
    value: { sources: {}, names: {}, ...data.value },
  }
}

/** 来源和命名使用完整替换，删除键即恢复默认。 */
export function saveArtwork(value: Artwork, revision: string) {
  return update('ScrapingArtwork', value, revision)
}
