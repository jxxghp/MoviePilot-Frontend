import type {
  NotificationTemplate,
  NotificationTemplateDefaults,
  NotificationTemplates,
} from '@/api/notificationTemplateTypes'

/** 编辑器只接受三个文字字段；缺省与显式空字符串保持不同语义。 */
export const notificationTemplateFields = ['title', 'text', 'rich_message'] as const
/** 字段名称同时用于诊断定位和编辑区映射。 */
export type NotificationTemplateField = (typeof notificationTemplateFields)[number]
/** 关闭自定义时暂存输入，提交只包含启用自定义的字段。 */
export interface NotificationTemplateFieldDraft {
  custom: boolean
  value: string
}
/** 三字段草稿只记录继承状态和源码。 */
export type NotificationTemplateDraft = Record<NotificationTemplateField, NotificationTemplateFieldDraft>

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

/** 四个固定场景保存为一个配置项；未知场景及非法字段整体拒绝。 */
export function isNotificationTemplates(value: unknown): value is NotificationTemplates {
  const scenes = ['organizeSuccess', 'downloadAdded', 'subscribeAdded', 'subscribeComplete']
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.entries(value).every(([key, template]) => scenes.includes(key) && isNotificationTemplate(template))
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
