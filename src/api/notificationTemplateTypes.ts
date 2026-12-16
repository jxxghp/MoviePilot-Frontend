/** 三个文字字段；缺省使用系统来源，空字符串显式清空，禁止 null。 */
export interface NotificationTemplateContent {
  title?: string
  text?: string
  rich_message?: string
}
/** 可持久化的自定义模板，rich_message 固定按 HTML 处理。 */
export type NotificationTemplate = NotificationTemplateContent
/** 系统／插件默认源码仅供展示，其原有格式由后端处理。 */
export type NotificationTemplateDefaults = NotificationTemplateContent
/** 既有系统场景与通用插件模板 pluginMessage。 */
export type NotificationTemplateScene =
  'organizeSuccess' | 'downloadAdded' | 'subscribeAdded' | 'subscribeComplete' | 'pluginMessage'
/** 单个插件的覆盖键，插件 ID 以字母开头，只含 ASCII 字母、数字、下划线，最长 128。 */
export type PluginNotificationTemplateKey = `pluginMessage:${string}`
/** 配置映射、上下文路径与预览请求共用的模板键。 */
export type NotificationTemplateKey = NotificationTemplateScene | PluginNotificationTemplateKey
/** 全部场景与插件覆盖仍存于一个 NotificationTemplates 配置项；插件覆盖与 pluginMessage 逐字段合并。 */
export type NotificationTemplates = Partial<Record<NotificationTemplateKey, NotificationTemplate>>

/** 插件声明的一类通知，模板中以 notice.type 区分。 */
export interface PluginNotificationTypeInfo {
  type: string
  name: string
  description?: string | null
}
/** 已加载且声明了通知类型的源插件；configured 表示已保存该插件的覆盖。 */
export interface PluginNotificationTypesItem {
  plugin_id: string
  plugin_name: string
  /** 与插件列表相同的图标引用，可为网络地址或本地文件名。 */
  plugin_icon?: string | null
  types: PluginNotificationTypeInfo[]
  configured: boolean
}
/** 插件通知模板设置所需的插件目录；orphans 是已保存覆盖但插件未加载或未声明类型的插件 ID。 */
export interface PluginNotificationTypes {
  plugins: PluginNotificationTypesItem[]
  orphans: string[]
}

/** 预览响应保留 JSON 树；业务对象由后端依据记录标识构造。 */
export type TemplateJsonValue = TemplateContextScalar | TemplateJsonValue[] | TemplateJsonObject
/** 后端投影的变量快照和渠道编码结果，不作为可编辑覆盖值的结构。 */
export interface TemplateJsonObject {
  [key: string]: TemplateJsonValue
}
/** 上下文覆盖值只允许标量或标量列表；公开字段及规模限制由后端校验。 */
export type TemplateContextScalar = string | number | boolean | null
/** 请求覆盖值保持扁平，不接受业务对象或嵌套映射。 */
export type TemplateContextOverrides = Record<string, TemplateContextScalar | TemplateContextScalar[]>
/** 同一结构化场景的两种预览格式，切换不改变三字段草稿。 */
export type NotificationTemplateFormat = 'plain' | 'rich'
/** 来源由通知场景唯一确定；记录与覆盖值只在当前编辑会话使用，不持久化。 */
export interface TemplateContextSelection {
  record_id?: string | number
  overrides?: TemplateContextOverrides
}
/** 场景上下文描述；后端有数据时提供最近记录，无数据时省略默认选择。 */
export interface TemplateContextDescriptor {
  /** 与场景描述一起读取的完整已保存配置及其修订标识；null 表示尚无配置。 */
  configuration: { value: NotificationTemplates | null; revision: string }
  defaults?: NotificationTemplateDefaults
  /** 当前场景固定来源的展示名称，不提供可切换来源标识。 */
  source_label: string
  /** 最近记录自带名称，可直接初始化选择；无记录时省略。 */
  default_record?: TemplateContextOption
  /** 仅提供插入路径，变量真实值由预览 variable_values 返回。 */
  variables?: string[]
}
/** 支持模板上下文选择的媒体类型；后端用同一中文枚举筛选记录。 */
export type TemplateMediaType = '电影' | '电视剧' | '音乐'
/** 固定场景记录的公开展示信息；响应 ID 为字符串，请求仍可使用整数 ID。 */
export interface TemplateContextOption {
  id: string
  label: string
  /** 记录的媒体类型元数据，可为空或未知字符串；不作为查询筛选枚举。 */
  media_type?: string | null
}
/** 记录选择器查询始终包含分页信息；省略媒体类型代表全部。 */
export interface TemplateContextOptionsQuery {
  query: string
  page: number
  count: number
  media_type?: TemplateMediaType
}
/** 后端返回同一查询范围的分页事实，不由前端补造。 */
export interface TemplateContextOptions {
  items: TemplateContextOption[]
  page: number
  count: number
  total: number
}
/** 权威渲染和显式测试共用同一草稿与上下文快照。 */
export interface TemplatePreviewRequest {
  template_type: string
  template: NotificationTemplate
  format: NotificationTemplateFormat
  channel: 'telegram'
  context: TemplateContextSelection
}
/** field 标识编辑区。仅可定位到模板源码时提供从 1 开始的行列号。 */
export interface TemplateDiagnostic {
  field: keyof NotificationTemplate
  message: string
  line?: number | null
  column?: number | null
}
/** 已经 Jinja2 和渠道处理后的内容；HTML 仍须在浏览器净化后展示。 */
export interface TemplateRenderedMessage {
  format: NotificationTemplateFormat
  title?: string | null
  text?: string | null
  /** 四个系统场景的富文本预览使用服务端渲染的 HTML。 */
  html?: string | null
  /** 后端从受限 HTML 提取的可读降级内容。 */
  fallback_text?: string | null
  image?: string | null
}
/** empty 由后端依据实际发送和普通内容回退规则计算。 */
export interface TemplatePreviewResponse {
  valid: boolean
  empty: boolean
  errors: TemplateDiagnostic[]
  message: TemplateRenderedMessage | null
  variables?: string[]
  /** 本次预览合并覆盖值后的安全快照；缺失键表示未提供。 */
  variable_values?: TemplateJsonObject
  /** 服务端说明请求格式采用普通正文的原因。 */
  fallback_reason?: string | null
  /** 正式 Telegram 编码分段，仅保留后端结果，不在浏览器重编码。 */
  encoded_chunks?: TemplateJsonObject[]
}
/** 测试覆盖全部已配置渠道；只有显式点击才调用。 */
export interface TemplateTestRequest extends TemplatePreviewRequest {
  target: 'all'
}
/** 后端确认已接收测试投递请求，不等于所有渠道均已投递成功。 */
export interface TemplateTestResponse {
  accepted: boolean
  /** 本次试发重新渲染的结果；失败诊断仍需反馈编辑器。 */
  preview: TemplatePreviewResponse
}
/** 区分协议损坏与一般请求失败。 */
export type TemplateServiceErrorKind = 'invalid-response' | 'request'
