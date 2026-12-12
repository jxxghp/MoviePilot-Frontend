import type { TemplateContextOverrides, TemplateContextScalar } from '@/api/notificationTemplateTypes'

function isScalar(value: unknown): value is TemplateContextScalar {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
}

/** 编辑器与 API 共用覆盖值结构校验；公开字段及规模限制由后端决定。 */
export function isTemplateContextOverrides(value: unknown): value is TemplateContextOverrides {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.values(value).every(item => isScalar(item) || (Array.isArray(item) && item.every(isScalar)))
  )
}
