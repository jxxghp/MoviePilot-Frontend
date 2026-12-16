import type {
  NotificationTemplate,
  NotificationTemplateDefaults,
  NotificationTemplateKey,
  NotificationTemplateScene,
  NotificationTemplates,
  PluginNotificationTemplateKey,
} from '@/api/notificationTemplateTypes'

/** 编辑器只接受三个文字字段；缺省与显式空字符串保持不同语义。 */
export const notificationTemplateFields = ['title', 'text', 'rich_message'] as const
/** 字段名称同时用于诊断定位和编辑区映射。 */
export type NotificationTemplateField = (typeof notificationTemplateFields)[number]
/** 既有系统场景与通用插件模板键。 */
export const notificationTemplateScenes = [
  'organizeSuccess',
  'downloadAdded',
  'subscribeAdded',
  'subscribeComplete',
  'pluginMessage',
] as const satisfies readonly NotificationTemplateScene[]
/** 通用插件通知模板键。 */
export const pluginNotificationTemplateKey = 'pluginMessage'
/** 插件覆盖键前缀，后缀为源插件 ID。 */
export const pluginNotificationTemplateKeyPrefix = `${pluginNotificationTemplateKey}:`
/** 与后端物理插件 ID 一致的字符和长度约束。 */
const pluginTemplateIdPattern = /^[A-Za-z][A-Za-z0-9_]{0,127}$/
/** 关闭自定义时暂存输入，提交只包含启用自定义的字段。 */
export interface NotificationTemplateFieldDraft {
  custom: boolean
  value: string
}
/** 三字段草稿只记录继承状态和源码。 */
export type NotificationTemplateDraft = Record<NotificationTemplateField, NotificationTemplateFieldDraft>

/** 校验源插件 ID：以 ASCII 字母开头，仅含 ASCII 字母、数字或下划线，最长 128。 */
export function isValidPluginTemplateId(value: string): boolean {
  return pluginTemplateIdPattern.test(value)
}

/** 构造单个插件的覆盖模板键。 */
export function buildPluginTemplateKey(pluginId: string): PluginNotificationTemplateKey {
  if (!isValidPluginTemplateId(pluginId)) throw new Error('Invalid plugin template id')
  return `${pluginNotificationTemplateKeyPrefix}${pluginId}`
}

/** 判断是否为合法的插件覆盖模板键。 */
export function isPluginOverrideTemplateKey(value: string): value is PluginNotificationTemplateKey {
  return (
    value.startsWith(pluginNotificationTemplateKeyPrefix) &&
    isValidPluginTemplateId(value.slice(pluginNotificationTemplateKeyPrefix.length))
  )
}

/** 提取插件覆盖键对应的源插件 ID；非插件覆盖键返回 null。 */
export function getPluginTemplateOverrideId(value: string): string | null {
  return isPluginOverrideTemplateKey(value) ? value.slice(pluginNotificationTemplateKeyPrefix.length) : null
}

/** 判断模板键是否属于插件通知（通用模板或单插件覆盖）。 */
export function isPluginTemplateKey(value: string): boolean {
  return value === pluginNotificationTemplateKey || isPluginOverrideTemplateKey(value)
}

/** 判断是否为合法的通知模板键。 */
export function isNotificationTemplateKey(value: string): value is NotificationTemplateKey {
  return notificationTemplateScenes.includes(value as NotificationTemplateScene) || isPluginOverrideTemplateKey(value)
}

/** 配置与编辑入口只接受三个文字字段，不读取或迁移旧字典源码。 */
export function isNotificationTemplate(value: unknown): value is NotificationTemplate {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([key, content]) =>
        notificationTemplateFields.includes(key as NotificationTemplateField) && typeof content === 'string',
    )
  )
}

/** 默认源码使用相同的文字字段契约，不在前端解释或转换格式。 */
export function isNotificationTemplateDefaults(value: unknown): value is NotificationTemplateDefaults {
  return isNotificationTemplate(value)
}

/** 全部场景与插件覆盖保存为一个配置项；未知键、非法插件 ID 及非法字段整体拒绝。 */
export function isNotificationTemplates(value: unknown): value is NotificationTemplates {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.entries(value).every(([key, template]) => isNotificationTemplateKey(key) && isNotificationTemplate(template))
  )
}

/** 为缺省字段建立继承状态，不将系统默认源码复制进草稿。 */
export function createNotificationTemplateDraft(template: NotificationTemplate): NotificationTemplateDraft {
  if (!isNotificationTemplate(template)) throw new Error('Invalid notification template')
  return Object.fromEntries(
    notificationTemplateFields.map(field => [
      field,
      { custom: Object.hasOwn(template, field), value: template[field] ?? '' },
    ]),
  ) as NotificationTemplateDraft
}

/** 缺省字段不写入，空字符串原样清空；富文本无需额外格式标识。 */
export function serializeNotificationTemplateDraft(draft: NotificationTemplateDraft): NotificationTemplate {
  const template = Object.fromEntries(
    notificationTemplateFields.filter(field => draft[field].custom).map(field => [field, draft[field].value]),
  )
  if (!isNotificationTemplate(template)) throw new Error('Invalid notification template')
  return template
}
