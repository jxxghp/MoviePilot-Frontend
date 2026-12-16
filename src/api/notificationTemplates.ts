import {
  isNotificationTemplateDefaults,
  isNotificationTemplates,
  isValidPluginTemplateId,
  notificationTemplateFields,
} from '@/utils/notificationTemplateDraft'
import api from '@/api'
import { ApiRequestError, isApiRequestCancellation } from '@/api/client'
import type {
  NotificationTemplates,
  PluginNotificationTypeInfo,
  PluginNotificationTypes,
  PluginNotificationTypesItem,
  TemplateContextDescriptor,
  TemplateContextOption,
  TemplateContextOptions,
  TemplateContextOptionsQuery,
  TemplateDiagnostic,
  TemplateJsonObject,
  TemplateJsonValue,
  TemplatePreviewRequest,
  TemplatePreviewResponse,
  TemplateRenderedMessage,
  TemplateServiceErrorKind,
  TemplateTestRequest,
  TemplateTestResponse,
} from '@/api/notificationTemplateTypes'

const endpoint = 'system/notification/template'
const requestTimeout = 15_000

/** 通知模板服务失败类别；取消请求仍抛出原始取消对象。 */
export class TemplateServiceError extends Error {
  readonly kind: TemplateServiceErrorKind

  constructor(kind: TemplateServiceErrorKind, message: string) {
    super(message)
    this.name = 'TemplateServiceError'
    this.kind = kind
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isJsonValue(value: unknown): value is TemplateJsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isJsonValue)
  return isJsonObject(value)
}

function isJsonObject(value: unknown): value is TemplateJsonObject {
  return isObject(value) && Object.values(value).every(isJsonValue)
}

function hasValidVariables(value: Record<string, unknown>): boolean {
  return (
    value.variables === undefined ||
    (Array.isArray(value.variables) && value.variables.every(path => typeof path === 'string'))
  )
}

function isPluginNotificationTypeInfo(value: unknown): value is PluginNotificationTypeInfo {
  return (
    isObject(value) &&
    typeof value.type === 'string' &&
    value.type.length > 0 &&
    typeof value.name === 'string' &&
    (value.description == null || typeof value.description === 'string')
  )
}

function isPluginNotificationTypesItem(value: unknown): value is PluginNotificationTypesItem {
  return (
    isObject(value) &&
    typeof value.plugin_id === 'string' &&
    isValidPluginTemplateId(value.plugin_id) &&
    typeof value.plugin_name === 'string' &&
    (value.plugin_icon == null || typeof value.plugin_icon === 'string') &&
    Array.isArray(value.types) &&
    value.types.every(isPluginNotificationTypeInfo) &&
    typeof value.configured === 'boolean'
  )
}

function isPluginNotificationTypes(value: unknown): value is PluginNotificationTypes {
  return (
    isObject(value) &&
    Array.isArray(value.plugins) &&
    value.plugins.every(isPluginNotificationTypesItem) &&
    Array.isArray(value.orphans) &&
    value.orphans.every(id => typeof id === 'string' && isValidPluginTemplateId(id))
  )
}

function isContextDescriptor(value: unknown): value is TemplateContextDescriptor {
  return (
    isObject(value) &&
    isObject(value.configuration) &&
    (value.configuration.value === null || isNotificationTemplates(value.configuration.value)) &&
    typeof value.configuration.revision === 'string' &&
    value.configuration.revision.length > 0 &&
    typeof value.source_label === 'string' &&
    (value.defaults === undefined || isNotificationTemplateDefaults(value.defaults)) &&
    (value.default_record === undefined || isContextOption(value.default_record)) &&
    hasValidVariables(value)
  )
}

function isContextOption(value: unknown): value is TemplateContextOption {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    typeof value.label === 'string' &&
    (value.media_type == null || typeof value.media_type === 'string')
  )
}

function isContextOptions(value: unknown): value is TemplateContextOptions {
  return (
    isObject(value) &&
    Array.isArray(value.items) &&
    value.items.every(isContextOption) &&
    Number.isInteger(value.page) &&
    (value.page as number) > 0 &&
    Number.isInteger(value.count) &&
    (value.count as number) > 0 &&
    Number.isInteger(value.total) &&
    (value.total as number) >= 0
  )
}

function isPosition(value: unknown): boolean {
  return value == null || (typeof value === 'number' && Number.isInteger(value) && value > 0)
}

function isDiagnostic(value: unknown): value is TemplateDiagnostic {
  return (
    isObject(value) &&
    notificationTemplateFields.some(field => field === value.field) &&
    typeof value.message === 'string' &&
    isPosition(value.line) &&
    isPosition(value.column)
  )
}

function isRenderedMessage(value: unknown): value is TemplateRenderedMessage {
  return (
    isObject(value) &&
    (value.format === 'plain' || value.format === 'rich') &&
    ['title', 'text', 'html', 'fallback_text', 'image'].every(
      key => value[key] == null || typeof value[key] === 'string',
    ) &&
    (value.format !== 'plain' || value.html == null)
  )
}

/** 后端决定 empty；声明可发送时仍须有对应格式的实际展示内容。 */
function hasVisibleMessage(message: TemplateRenderedMessage | null): boolean {
  if (!message) return false
  const fields = message.format === 'rich' ? [message.html] : [message.title, message.text, message.image]
  return fields.some(value => typeof value === 'string' && value.trim().length > 0)
}

function isPreviewResponse(value: unknown): value is TemplatePreviewResponse {
  if (
    !isObject(value) ||
    typeof value.valid !== 'boolean' ||
    typeof value.empty !== 'boolean' ||
    !Array.isArray(value.errors) ||
    !value.errors.every(isDiagnostic) ||
    !(value.message === null || isRenderedMessage(value.message)) ||
    (!value.valid && value.message !== null) ||
    (value.variable_values !== undefined && !isJsonObject(value.variable_values)) ||
    (value.fallback_reason != null && typeof value.fallback_reason !== 'string') ||
    (value.encoded_chunks !== undefined &&
      !(Array.isArray(value.encoded_chunks) && value.encoded_chunks.every(isJsonObject))) ||
    !hasValidVariables(value)
  )
    return false
  // 矛盾的成功载荷不得成为允许保存或测试的权威依据。
  return !value.valid || (!value.empty && value.errors.length === 0 && hasVisibleMessage(value.message))
}

function isTestResponse(value: unknown): value is TemplateTestResponse {
  return (
    isObject(value) &&
    typeof value.accepted === 'boolean' &&
    isPreviewResponse(value.preview) &&
    (!value.accepted || (value.preview.valid && !value.preview.empty))
  )
}

/** api 已解包 envelope；此处只校验业务载荷，不补造成功值或模型根节点。 */
async function requestTemplateService<T>(request: () => Promise<unknown>, validate: (value: unknown) => value is T) {
  try {
    const value = await request()
    if (!validate(value)) throw new TemplateServiceError('invalid-response', 'Invalid notification template response')
    return value
  } catch (error) {
    if (isApiRequestCancellation(error) || error instanceof TemplateServiceError) throw error
    let kind: TemplateServiceErrorKind = 'request'
    if (error instanceof ApiRequestError) {
      const status = error.response?.status
      if (status !== undefined && status >= 200 && status < 300 && !error.businessFailure) kind = 'invalid-response'
    }
    throw new TemplateServiceError(
      kind,
      error instanceof Error ? error.message : 'Notification template request failed',
    )
  }
}

/** 查询声明了通知类型的源插件目录及未加载插件的孤立覆盖。 */
export function getPluginNotificationTypes(signal?: AbortSignal): Promise<PluginNotificationTypes> {
  return requestTemplateService(
    () =>
      api.get<unknown>(`${endpoint}/plugin/types`, {
        feedback: 'silent',
        timeout: requestTimeout,
        signal,
      }),
    isPluginNotificationTypes,
  )
}

/** 查询场景描述及动态变量树，不推断或限制后端模型属性。 */
export function getTemplateContext(templateType: string, signal?: AbortSignal): Promise<TemplateContextDescriptor> {
  return requestTemplateService(
    () =>
      api.get<unknown>(`${endpoint}/${encodeURIComponent(templateType)}/context`, {
        feedback: 'silent',
        timeout: requestTimeout,
        signal,
      }),
    isContextDescriptor,
  )
}

/** 按打开编辑器时的修订标识保存完整配置，保留冲突与超时供设置页显示。 */
export function saveNotificationTemplates(value: NotificationTemplates, revision: string) {
  return api.post('system/setting/NotificationTemplates', value, {
    params: { expected_revision: revision },
    feedback: 'silent',
    timeout: requestTimeout,
  })
}

/** 按场景固定来源、媒体类型和搜索文本分页查询；不传媒体类型代表全部。 */
export function getTemplateContextOptions(
  templateType: string,
  query: TemplateContextOptionsQuery,
  signal?: AbortSignal,
): Promise<TemplateContextOptions> {
  return requestTemplateService(
    () =>
      api.get<unknown>(`${endpoint}/${encodeURIComponent(templateType)}/context/options`, {
        feedback: 'silent',
        timeout: requestTimeout,
        signal,
        params: query,
      }),
    isContextOptions,
  )
}

/** 后端负责 Jinja2 与实际渠道回退校验，前端不执行模板。 */
export function previewNotificationTemplate(
  request: TemplatePreviewRequest,
  signal?: AbortSignal,
): Promise<TemplatePreviewResponse> {
  return requestTemplateService(
    () => api.post<unknown>(`${endpoint}/preview`, request, { feedback: 'silent', timeout: requestTimeout, signal }),
    isPreviewResponse,
  )
}

/** 仅显式测试全部已配置渠道，接收回执不代表实际投递成功。 */
export function testNotificationTemplate(
  request: TemplateTestRequest,
  signal?: AbortSignal,
): Promise<TemplateTestResponse> {
  if (request.target !== 'all')
    return Promise.reject(new TemplateServiceError('request', 'Notification template test target must be all'))
  return requestTemplateService(
    () => api.post<unknown>(`${endpoint}/test`, request, { feedback: 'silent', timeout: requestTimeout, signal }),
    isTestResponse,
  )
}
