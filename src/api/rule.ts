import api from '@/api'
import type { CustomRule, FilterRuleGroup } from '@/api/types'

/** 内置和自定义规则列表的公共响应字段。 */
interface RuleQueryResult {
  count?: number
  rules?: unknown
}

/** 内置规则的选择约束，由服务端提供，独立于用户草稿。 */
export type BuiltinRule = Pick<CustomRule, 'id' | 'conflict_groups'>

interface FilterRuleGroupQueryResult {
  count?: number
  rule_groups?: unknown
}

/** 内置规则与自定义规则共用互斥组名称空间。 */
function normalizeConflictGroups(value: unknown) {
  return Array.isArray(value) ? value.filter((group): group is string => typeof group === 'string') : undefined
}

/** 从结构化查询响应中保留前端规则卡片需要的公开字段。 */
function normalizeCustomRules(value: unknown): CustomRule[] {
  if (!Array.isArray(value)) return []
  return value
    .filter(item => item && typeof item === 'object')
    .map(item => {
      const rule = item as Partial<CustomRule>
      return {
        id: typeof rule.id === 'string' ? rule.id : '',
        name: typeof rule.name === 'string' ? rule.name : '',
        include: typeof rule.include === 'string' ? rule.include : undefined,
        exclude: typeof rule.exclude === 'string' ? rule.exclude : undefined,
        size_range: typeof rule.size_range === 'string' ? rule.size_range : undefined,
        seeders: typeof rule.seeders === 'string' ? rule.seeders : undefined,
        publish_time: typeof rule.publish_time === 'string' ? rule.publish_time : undefined,
        conflict_groups: normalizeConflictGroups(rule.conflict_groups),
      }
    })
    .filter(rule => rule.id && rule.name)
}

/** 从结构化查询响应中保留前端规则组卡片需要的公开字段。 */
function normalizeFilterRuleGroups(value: unknown): FilterRuleGroup[] {
  if (!Array.isArray(value)) return []
  return value
    .filter(item => item && typeof item === 'object')
    .map(item => {
      const group = item as Partial<FilterRuleGroup>
      return {
        name: typeof group.name === 'string' ? group.name : '',
        rule_string: typeof group.rule_string === 'string' ? group.rule_string : undefined,
        media_type: typeof group.media_type === 'string' ? group.media_type : undefined,
        category: typeof group.category === 'string' ? group.category : undefined,
      }
    })
    .filter(group => group.name)
}

/** 只取选择器所需的内置规则 ID 和互斥组，匹配表达式由服务端解释。 */
export async function listBuiltinRules(): Promise<BuiltinRule[]> {
  const result = await api.get<RuleQueryResult>('rule/builtin', { feedback: 'silent' })
  if (!Array.isArray(result?.rules)) return []
  return result.rules
    .filter(rule => typeof rule?.id === 'string' && rule.id)
    .map(rule => ({ id: rule.id, conflict_groups: normalizeConflictGroups(rule.conflict_groups) }))
}

/** 查询规则组，不加载订阅和全局设置引用分析。 */
export async function listFilterRuleGroups(): Promise<FilterRuleGroup[]> {
  const result = await api.get<FilterRuleGroupQueryResult>('rule/groups', {
    feedback: 'silent',
    params: { include_usage: false },
  })
  return normalizeFilterRuleGroups(result?.rule_groups)
}

/** 联合草稿中的自定义规则，原身份仅用于匹配已有条目。 */
export interface CustomRuleDraftInput extends CustomRule {
  original_id?: string
}

/** 联合草稿中的规则组，原名称用于原子更新外部引用。 */
export interface FilterRuleGroupDraftInput extends FilterRuleGroup {
  original_name?: string
}

/** 双配置的权威快照，版本用于拒绝覆盖其他入口的新修改。 */
export interface RuleDraftState {
  revision: string
  custom_rules: CustomRule[]
  rule_groups: FilterRuleGroup[]
}

/** 手动检查使用同一完整草稿快照。 */
export interface RuleDraftRequest {
  revision: string
  custom_rules: CustomRuleDraftInput[]
  rule_groups: FilterRuleGroupDraftInput[]
}

/** 保存时只提交其中一类完整集合，版本仍对应读取的双侧快照。 */
export type RuleDraftSaveRequest =
  | { revision: string; custom_rules: CustomRuleDraftInput[]; rule_groups?: never }
  | { revision: string; rule_groups: FilterRuleGroupDraftInput[]; custom_rules?: never }

/** 可选的组合顺序只用于手动检查，名称对应当前草稿的最终组名。 */
export interface RuleDraftCheckRequest extends RuleDraftRequest {
  check_groups?: string[]
}

/** 后端可解释诊断，位置和证据由唯一分析器提供。 */
export interface RuleDraftDiagnostic {
  code: string
  message: string
  rule_ids?: string[]
  group_name?: string
  priority?: number
  legacy?: boolean
  evidence?: string
}

/** 只说明已支持范围内的分析结果，不把无诊断等同于证明兼容。 */
export interface RuleDraftAnalysis {
  revision: string
  fingerprint: string
  conflicts: RuleDraftDiagnostic[]
  /** 旧版后端缺少此字段，不能据此判断所选组合已检查。 */
  warnings?: RuleDraftDiagnostic[]
  unknowns: RuleDraftDiagnostic[]
  complete: boolean
}

/** 独立保存返回规范化的双配置和本次目标快照诊断。 */
export interface RuleDraftSaveResult extends RuleDraftState {
  diagnostics: RuleDraftAnalysis
}

/** 完整编辑与导入不能像列表查询那样跳过坏行，否则后续保存可能误删配置。 */
export function parseCustomRuleDraft(value: unknown): CustomRule[] {
  const rules = normalizeCustomRules(value)
  if (
    !Array.isArray(value) ||
    rules.length !== value.length ||
    value.some(item => {
      const groups = item.conflict_groups
      return (
        !optionalStrings([item.include, item.exclude, item.size_range, item.seeders, item.publish_time]) ||
        (groups !== undefined && (!Array.isArray(groups) || groups.some(group => typeof group !== 'string')))
      )
    })
  )
    throw new TypeError('无效的自定义规则草稿')
  return rules
}

/** 历史可选字段允许空值，其余必须完整保留为字符串。 */
function optionalStrings(values: unknown[]) {
  return values.every(value => value == null || typeof value === 'string')
}

/** 规则组导入和权威快照使用同一份字段白名单。 */
export function parseRuleGroupDraft(value: unknown): FilterRuleGroup[] {
  const groups = normalizeFilterRuleGroups(value)
  if (
    !Array.isArray(value) ||
    groups.length !== value.length ||
    value.some(item => !optionalStrings([item.rule_string, item.media_type, item.category]))
  )
    throw new TypeError('无效的优先级规则组草稿')
  return groups
}

/** 拒绝把不完整的服务端数据设为下一次整批替换的基线。 */
function normalizeDraftState(result: RuleDraftState): RuleDraftState {
  if (!result?.revision) throw new TypeError('缺少规则草稿版本')
  return {
    revision: result.revision,
    custom_rules: parseCustomRuleDraft(result.custom_rules),
    rule_groups: parseRuleGroupDraft(result.rule_groups),
  }
}

/** 一次加载关联配置，避免分别读取形成混合版本。 */
export async function getRuleDraft(): Promise<RuleDraftState> {
  const result = await api.get<RuleDraftState>('rule/draft', { feedback: 'silent' })
  return normalizeDraftState(result)
}

/** 显式检查完整草稿；编辑动作本身不请求分析接口。 */
export async function checkRuleDraft(payload: RuleDraftCheckRequest): Promise<RuleDraftAnalysis> {
  return api.post<RuleDraftAnalysis>('rule/draft/check', payload, { feedback: 'silent' })
}

/** 按快照版本独立提交一个集合，服务端在事务内校验实际生效的引用。 */
export async function saveRuleDraft(payload: RuleDraftSaveRequest): Promise<RuleDraftSaveResult> {
  const result = await api.post<RuleDraftSaveResult>('rule/draft/save', payload, { feedback: 'silent' })
  return { ...normalizeDraftState(result), diagnostics: result.diagnostics }
}
