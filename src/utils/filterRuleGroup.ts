import type { ClassificationCategory, ClassificationMediaType } from '@/api/mediaClassificationTypes'
import type { FilterRuleGroup } from '@/api/types'

/** 编辑器中的单级过滤规则及其显示优先级。 */
export interface FilterCard {
  pri: string
  rules: string[]
}

const ruleIdPattern = /^[0-9]*[A-Za-z][A-Za-z0-9]*$/

/** 与服务端写入草稿时使用的媒体类型及别名一致，检查时保留原字段。 */
export function normalizeRuleMediaType(value?: string): ClassificationMediaType | undefined {
  const type = value?.trim().toLowerCase()
  if (type === '电影' || type === 'movie' || type === 'film') return '电影'
  if (type === '电视剧' || type === 'tv' || type === 'series' || type === 'show') return '电视剧'
  if (type === '音乐' || type === 'music') return '音乐'
}

function splitConditions(level: string) {
  // 与后端语法一致，单项否定符和 ID 之间可以有空白。
  return level.split('&').map(rule => rule.trim().replace(/^![ \t\r\n]+/, '!'))
}

function isCardCondition(condition: string) {
  return ruleIdPattern.test(condition.replace(/^!/, ''))
}

/** 只允许卡片能够完整表示的规则 ID、单项否定、AND 和优先级分隔符。 */
export function isCardRuleExpression(ruleString: string): boolean {
  if (!ruleString.trim()) return true
  return ruleString.split('>').every(level => splitConditions(level).every(isCardCondition))
}

/** 将历史和 API 规则串拆为与下拉选项一致的无空格规则 ID。 */
export function parseRuleCards(ruleString: string): FilterCard[] {
  return ruleString.split('>').map((group, index) => ({
    pri: (index + 1).toString(),
    rules: splitConditions(group).filter(Boolean),
  }))
}

/** 统一生成可读的规则串，分隔符空格不属于规则 ID。 */
export function serializeRuleCards(cards: FilterCard[]): string {
  return cards
    .filter(card => Array.isArray(card.rules) && card.rules.length > 0)
    .map(card => card.rules.map(rule => rule.trim()).join(' & '))
    .join(' > ')
}

/** 同一条缺失引用只展示一次，按草稿顺序列出所有受影响的组和档位。 */
interface MissingRuleReference {
  ruleId: string
  locations: Array<{ groupName: string; priorities: number[] }>
}

/** 非阻断提示定位到当前档，并给出重复的条件或最早重复档。 */
type PriorityWarning = {
  groupName: string
  priority: number
} & ({ code: 'duplicateCondition'; ruleId: string } | { code: 'duplicatePriority'; previousPriority: number })

/** 适用范围由整组共享，定位到组名即可。 */
interface ScopeWarning {
  code: 'unknownMediaType' | 'categoryRequiresType' | 'categoryTypeMismatch' | 'categoryUnavailable'
  groupName: string
  mediaType: string
  category: string
}

/** 适用范围只依赖活动分类的类型、名称、路径和启用状态。 */
type RuleCategory = Pick<ClassificationCategory, 'media_type' | 'name' | 'path' | 'enabled'>

/** 本地检查结果只用于当前草稿，内置列表不可用时由服务端核对引用。 */
export interface RuleGroupInspection {
  missing: MissingRuleReference[]
  warnings: PriorityWarning[]
  scopes: ScopeWarning[]
}

/** 与服务端按类型优先匹配同名分类的顺序一致，只有没有同名定义时才兼容旧目录路径。 */
function inspectScope(group: FilterRuleGroup, categories: readonly RuleCategory[] | null): ScopeWarning | undefined {
  const mediaType = group.media_type?.trim() ?? ''
  const category = group.category?.trim() ?? ''
  const location = { groupName: group.name, mediaType, category }
  const type = normalizeRuleMediaType(mediaType)
  if (mediaType && !type) return { ...location, code: 'unknownMediaType' }
  if (!category) return
  if (!type) return { ...location, code: 'categoryRequiresType' }
  if (!categories) return

  const sameType = categories.filter(item => item.media_type === type)
  const named = sameType.filter(item => item.name === category)
  if (named.some(item => item.enabled)) return
  if (!named.length && sameType.some(item => item.enabled && item.path.join('/') === category)) return

  const otherType = categories.some(item => item.enabled && item.name === category && item.media_type !== type)
  return { ...location, code: otherType ? 'categoryTypeMismatch' : 'categoryUnavailable' }
}

/** 按完整操作数查找引用，保留 ID 大小写，避免把含空格的历史 ID 拆成多个缺失项。 */
function collectMissingRules(
  missing: Map<string, MissingRuleReference>,
  availableIds: ReadonlySet<string>,
  groupName: string,
  priority: number,
  expression: string,
) {
  const operands = new Set(expression.split(/[!&|()]/).map(part => part.trim()))
  for (const id of operands) {
    if (availableIds.has(id) || !ruleIdPattern.test(id)) continue
    const reference: MissingRuleReference = missing.get(id) ?? { ruleId: id, locations: [] }
    const last = reference.locations.at(-1)
    if (last?.groupName === groupName) last.priorities.push(priority)
    else reference.locations.push({ groupName, priorities: [priority] })
    missing.set(id, reference)
  }
}

/** 提示档内重复项，只用简单且没有正反冲突的与表达式进行跨档比较。 */
function inspectConditions(level: string, groupName: string, priority: number, warnings: PriorityWarning[]) {
  const conditions = splitConditions(level)
  if (!conditions.every(isCardCondition)) return null

  const unique = new Set<string>()
  const repeated = new Set<string>()
  for (const condition of conditions) {
    if (unique.has(condition)) repeated.add(condition)
    unique.add(condition)
  }
  for (const ruleId of repeated) {
    warnings.push({ groupName, priority, code: 'duplicateCondition', ruleId })
  }
  if (conditions.some(condition => unique.has('!' + condition))) return null
  return unique
}

/** 检查最终 ID 投影后的规则组，原文中的空档位仍占据原来的优先级。 */
export function inspectRuleGroups(
  groups: readonly FilterRuleGroup[],
  availableIds: ReadonlySet<string> | null,
  categories: readonly RuleCategory[] | null = null,
): RuleGroupInspection {
  const missing = new Map<string, MissingRuleReference>()
  const warnings: PriorityWarning[] = []
  const scopes: ScopeWarning[] = []
  for (const group of groups) {
    const scope = inspectScope(group, categories)
    if (scope) scopes.push(scope)
    const firstLevels = new Map<string, number>()
    const levels = (group.rule_string ?? '').split('>')
    for (const [index, level] of levels.entries()) {
      const priority = index + 1
      if (availableIds) collectMissingRules(missing, availableIds, group.name, priority, level)

      const conditions = inspectConditions(level, group.name, priority, warnings)
      if (!conditions) continue
      // 条件顺序不影响 AND 的结果，排序只用于比较，保留草稿原文。
      const sorted = [...conditions].sort()
      const key = sorted.join('&')
      const duplicate = firstLevels.get(key)
      if (duplicate) {
        warnings.push({
          groupName: group.name,
          priority,
          code: 'duplicatePriority',
          previousPriority: duplicate,
        })
        continue
      }

      firstLevels.set(key, priority)
    }
  }
  return { missing: [...missing.values()], warnings, scopes }
}
