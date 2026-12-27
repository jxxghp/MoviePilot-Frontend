<!-- eslint-disable sonarjs/no-duplicate-string -->
<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import { nextTick, watch } from 'vue'
import { copyToClipboard } from '@/@core/utils/navigator'
import api from '@/api'
import { ApiRequestError, isApiResponse } from '@/api/client'
import { getClassificationPolicy, type ClassificationCategory } from '@/api/mediaClassification'
import {
  getRuleDraft,
  listBuiltinRules,
  parseCustomRuleDraft,
  parseRuleGroupDraft,
  saveRuleDraft,
  type BuiltinRule,
  type RuleDraftDiagnostic,
  type RuleDraftRequest,
  type RuleDraftState,
  type RuleDraftAnalysis,
  type RuleDraftSaveRequest,
} from '@/api/rule'
import type { CustomRule, FilterRuleGroup } from '@/api/types'
import CustomerRuleCard from '@/components/cards/CustomRuleCard.vue'
import FilterRuleGroupCard from '@/components/cards/FilterRuleGroupCard.vue'
import { useI18n } from 'vue-i18n'
import { useRuleDraftAnalysis } from '@/composables/useRuleDraftAnalysis'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { inspectRuleGroups } from '@/utils/filterRuleGroup'

// 国际化
const { t } = useI18n()

const props = defineProps({
  active: {
    type: Boolean,
    default: true,
  },
})

// 拖拽库和导入弹窗只在规则编辑交互中需要，拆出设置页入口 chunk。
const Draggable = defineAsyncComponent(() => import('vuedraggable').then(module => module.default))
const ImportCodeDialog = defineAsyncComponent(() => import('@/components/dialog/ImportCodeDialog.vue'))

const originalCustomRuleId = Symbol('originalCustomRuleId')
const originalRuleGroupName = Symbol('originalRuleGroupName')
const draftKey = Symbol('draftKey')

type CustomRuleDraft = CustomRule & { [originalCustomRuleId]?: string; [draftKey]: string }
type FilterRuleGroupDraft = FilterRuleGroup & { [originalRuleGroupName]?: string; [draftKey]: string }
let draftKeySeed = 0

// 两个编辑弹窗共用本次加载的内置声明，不随用户草稿提交。
const builtinRules = shallowRef<BuiltinRule[]>([])

// 自定义规则列表
const customRules = ref<CustomRuleDraft[]>([])
const customRuleBaseline = ref<CustomRule[]>([])
const savingSide = ref<'custom' | 'groups' | null>(null)
const savingRules = computed(() => savingSide.value !== null)
const ruleRevision = ref('')
const ruleDraftLoading = ref(false)
const ruleDraftEditable = computed(() => Boolean(ruleRevision.value) && !ruleDraftLoading.value)

// 所有规则组列表
const filterRuleGroups = ref<FilterRuleGroupDraft[]>([])
const filterRuleGroupBaseline = ref<FilterRuleGroup[]>([])

// 种子优先规则
const selectedTorrentPriority = ref<string[]>(['seeder'])

// 下拉项只显示启用名称，范围检查还需要识别已停用名称和旧路径。
const mediaCategories = shallowRef<Record<string, string[]>>({})
const scopeCategories = shallowRef<ClassificationCategory[] | null>(null)
let categoryRequest = 0

// 提示框
const $toast = useToast()

// 种子优先规则下拉框
const TorrentPriorityItems = [
  { title: t('setting.rule.resourcePriority'), value: 'torrent' },
  { title: t('setting.rule.sitePriority'), value: 'site' },
  { title: t('setting.rule.siteUpload'), value: 'upload' },
  { title: t('setting.rule.resourceSeeder'), value: 'seeder' },
]

/** 活动策略不可用时沿用旧的分类列表；名称列表缺少路径信息，不能据此判定分类失效。 */
async function loadMediaCategories() {
  const request = ++categoryRequest
  const policy = await getClassificationPolicy().catch(() => null)
  if (request !== categoryRequest) return
  const categories = policy?.categories
  if (
    !Array.isArray(categories) ||
    !categories.every(
      item => item?.media_type && item.name && typeof item.enabled === 'boolean' && Array.isArray(item.path),
    )
  ) {
    scopeCategories.value = null
    const names = await api.get<Record<string, string[]>>('media/category', { feedback: 'silent' }).catch(() => ({}))
    if (request === categoryRequest) mediaCategories.value = names
    return
  }
  const options: Record<string, string[]> = { 电影: [], 电视剧: [], 音乐: [] }
  for (const item of categories) {
    const names = options[item.media_type]
    if (item.enabled && names && !names.includes(item.name)) names.push(item.name)
  }
  scopeCategories.value = categories
  mediaCategories.value = options
}

/** 复制自定义规则的公开字段，排除页面草稿身份。 */
function copyCustomRule(rule: CustomRule): CustomRule {
  return {
    id: rule.id,
    name: rule.name,
    include: rule.include,
    exclude: rule.exclude,
    size_range: rule.size_range,
    seeders: rule.seeders,
    publish_time: rule.publish_time,
    conflict_groups: rule.conflict_groups?.length ? [...rule.conflict_groups] : undefined,
  }
}

/** 复制规则组的公开字段，排除页面草稿身份。 */
function copyFilterRuleGroup(group: FilterRuleGroup): FilterRuleGroup {
  return {
    name: group.name,
    rule_string: group.rule_string,
    media_type: group.media_type,
    category: group.category,
  }
}

const customBaselineById = computed(() => new Map(customRuleBaseline.value.map(rule => [rule.id, rule])))
const groupBaselineByName = computed(() => new Map(filterRuleGroupBaseline.value.map(group => [group.name, group])))

// 改名前的身份随行保存，删除后导入同 ID 的条目可重新认领原身份。
const reservedRuleIds = computed(() => new Set(customRules.value.map(rule => rule[originalCustomRuleId])))
const reservedGroupNames = computed(() => new Set(filterRuleGroups.value.map(group => group[originalRuleGroupName])))

/** 只替换完整的字母数字规则 ID，保留表达式中的空白和其他语法。 */
function replaceRuleId(expression: string, oldId: string, newId: string): string {
  return expression.replace(/[A-Za-z0-9]+/g, token => (token === oldId ? newId : token))
}

/** 为服务端已有自定义规则附加不可序列化的原始身份。 */
function createCustomRuleDraft(rule: CustomRule, originalId?: string, existingKey?: string): CustomRuleDraft {
  const draft = copyCustomRule(rule) as CustomRuleDraft
  draft[draftKey] = existingKey ?? 'custom-' + ++draftKeySeed
  if (originalId) draft[originalCustomRuleId] = originalId
  return draft
}

/** 为服务端已有规则组附加不可序列化的原始身份。 */
function createFilterRuleGroupDraft(
  group: FilterRuleGroup,
  originalName?: string,
  existingKey?: string,
): FilterRuleGroupDraft {
  const draft = copyFilterRuleGroup(group) as FilterRuleGroupDraft
  draft[draftKey] = existingKey ?? 'group-' + ++draftKeySeed
  if (originalName) draft[originalRuleGroupName] = originalName
  return draft
}

/** 为排序列表返回不随用户改名变化的身份键。 */
function customRuleKey(rule: CustomRuleDraft): string {
  return rule[draftKey]
}

/** 为排序列表返回不随用户改名变化的身份键。 */
function filterRuleGroupKey(group: FilterRuleGroupDraft): string {
  return group[draftKey]
}

/** 完整检查快照使用最终规则 ID，原身份只用于事务映射。 */
const ruleSnapshot = computed<RuleDraftRequest>(() => ({
  revision: ruleRevision.value,
  custom_rules: customRules.value.map(rule => ({
    ...copyCustomRule(rule),
    original_id: rule[originalCustomRuleId],
  })),
  rule_groups: filterRuleGroups.value.map(group => ({
    ...copyFilterRuleGroup(group),
    original_name: group[originalRuleGroupName],
  })),
}))

// 选择顺序独立于保存顺序，以草稿行身份跟踪改名和排序，移除的组不再参与检查。
const checkGroupKeys = ref<string[]>([])
const checkGroupItems = computed(() =>
  filterRuleGroups.value.map(group => ({ title: group.name, value: group[draftKey] })),
)

/** 与服务端一致，保留已有组名的原文，只去除新增、改名后的首尾空白。 */
function checkedGroupName(name: string, originalName?: string) {
  return name === originalName ? name : name.trim()
}

const checkGroups = computed(() => {
  const names = new Map(
    filterRuleGroups.value.map(group => [group[draftKey], checkedGroupName(group.name, group[originalRuleGroupName])]),
  )
  return checkGroupKeys.value.flatMap(key => names.get(key) ?? [])
})
watch(checkGroupItems, items => {
  const keys = new Set(items.map(item => item.value))
  checkGroupKeys.value = checkGroupKeys.value.filter(key => keys.has(key))
})

const {
  analysis,
  checking,
  stale,
  ruleError,
  markInspected,
  check,
  clear: clearAnalysis,
} = useRuleDraftAnalysis(ruleSnapshot, checkGroups)
const chainUnsupported = computed(() => checkGroups.value.length > 1 && analysis.value && !analysis.value.warnings)

const ruleIdPattern = /^[0-9]*[A-Za-z][A-Za-z0-9]*$/
const numericRangePattern = /^\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?$/
const sizePattern = /^(?:[<>]\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)$/
const rangeFields = [
  ['size_range', sizePattern, 'setting.rule.invalidSizeRange'],
  ['seeders', /^\d+(?:\s*-\s*\d+)?$/, 'setting.rule.invalidSeeders'],
  ['publish_time', numericRangePattern, 'setting.rule.invalidPublishTime'],
] as const

function isOrderedRange(value: string) {
  const parts = value.split('-').map(part => Number(part.trim()))
  return parts.length < 2 || parts[0] <= parts[1]
}

/** 校验规则组表达式的运算符、括号和完整 ID token。 */
function isValidRuleExpression(expression: string) {
  if (!expression.trim()) return true
  return expression.split('>').every(level => {
    const tokens = level.match(/[A-Za-z0-9]+|[^ \t\r\n]/g) ?? []

    let expectingOperand = true
    let depth = 0
    for (const token of tokens) {
      if (expectingOperand && token === '!') continue
      if (expectingOperand && token === '(') {
        depth += 1
        continue
      }
      if (expectingOperand && ruleIdPattern.test(token)) {
        expectingOperand = false
        continue
      }
      if (!expectingOperand && (token === '&' || token === '|')) {
        expectingOperand = true
        continue
      }
      if (!expectingOperand && token === ')' && depth > 0) {
        depth -= 1
        continue
      }
      return false
    }
    return tokens.length > 0 && !expectingOperand && depth === 0
  })
}

/** 将可及时发现的字段、引用、重复和分类问题投影为本地诊断。 */
function customRuleIssues(rules: readonly CustomRuleDraft[]) {
  const issues: string[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  const builtinIds = new Set(builtinRules.value.map(rule => rule.id))
  for (const rule of rules) {
    const id = rule.id.trim()
    const name = rule.name.trim()
    const originalId = rule[originalCustomRuleId]
    const previous = originalId ? customBaselineById.value.get(originalId) : undefined
    if ((!ruleIdPattern.test(id) || id.length > 64) && rule.id !== previous?.id) {
      issues.push(t('setting.rule.invalidRuleId'))
    }
    if (ids.has(id)) issues.push(t('setting.rule.duplicateIdError'))
    if (id !== originalId && builtinIds.has(id)) issues.push(t('setting.rule.ruleIdOccupied'))
    if (id !== originalId && reservedRuleIds.value.has(id)) issues.push(t('setting.rule.ruleIdReserved', { id }))
    if (!name) issues.push(t('setting.rule.emptyNameError'))
    if (name.length > 256 && rule.name !== previous?.name) issues.push(t('setting.rule.invalidRuleName', { name }))
    if (names.has(name)) issues.push(t('setting.rule.duplicateNameError'))
    ids.add(id)
    names.add(name)

    // Python 与 JS 的正则方言不同，语法由后端在检查或保存时按实际执行方式校验。
    for (const [field, pattern, message] of rangeFields) {
      const value = rule[field]?.trim()
      if (value && rule[field] !== previous?.[field] && (!pattern.test(value) || !isOrderedRange(value))) {
        issues.push(id + ' · ' + t(message))
      }
    }
    const groups = (rule.conflict_groups ?? []).map(group => group.trim())
    if (
      JSON.stringify(rule.conflict_groups) !== JSON.stringify(previous?.conflict_groups) &&
      (groups.length > 32 ||
        groups.some(group => !group || group.length > 128) ||
        new Set(groups).size !== groups.length)
    ) {
      issues.push(t('setting.rule.invalidConflictGroups', { id }))
    }
  }
  return [...new Set(issues)]
}

function groupRuleIssues(groups: readonly FilterRuleGroupDraft[]) {
  const issues: string[] = []
  const names = new Set<string>()
  for (const group of groups) {
    const originalName = group[originalRuleGroupName]
    const name = checkedGroupName(group.name, originalName)
    if (!name.trim()) issues.push(t('setting.rule.emptyGroupNameError'))
    if (names.has(name)) issues.push(t('setting.rule.duplicateGroupNameError'))
    names.add(name)
    if (name.length > 256 && name !== originalName) issues.push(t('setting.rule.invalidGroupName', { name }))
    const previous = originalName ? groupBaselineByName.value.get(originalName) : undefined
    if (previous?.rule_string !== group.rule_string && !isValidRuleExpression(group.rule_string ?? '')) {
      issues.push(t('setting.rule.invalidRuleExpression', { name }))
    }
  }
  return [...new Set(issues)]
}

/** 检查不含 OR 和括号的简单 AND 档位，复杂表达式由服务端检查。 */
function localRuleConflicts(groups: readonly FilterRuleGroup[], rules: readonly CustomRule[]) {
  const definitions = new Map<string, Set<string>>()
  for (const rule of [...builtinRules.value, ...rules]) {
    definitions.set(rule.id, new Set(rule.conflict_groups ?? []))
  }

  const conflicts: string[] = []
  for (const group of groups) {
    for (const [index, level] of (group.rule_string ?? '').split('>').entries()) {
      if (/[|()]/.test(level)) continue
      const positive = new Set<string>()
      const negative = new Set<string>()
      const selectedGroups = new Map<string, string>()
      for (const rawCondition of level.split('&')) {
        const condition = rawCondition.trim()
        const negated = condition.startsWith('!')
        const id = condition.replace(/^!\s*/, '').trim()
        if (!ruleIdPattern.test(id)) continue
        if (negated) {
          negative.add(id)
          continue
        }
        positive.add(id)
        for (const conflictGroup of definitions.get(id) ?? []) {
          const previous = selectedGroups.get(conflictGroup)
          if (previous && previous !== id) {
            conflicts.push(
              t('setting.rule.localRuleConflict', {
                name: group.name,
                priority: index + 1,
                ruleIds: [previous, id].join(', '),
              }),
            )
          } else {
            selectedGroups.set(conflictGroup, id)
          }
        }
      }
      for (const id of positive) {
        if (negative.has(id)) {
          conflicts.push(
            t('setting.rule.localRuleConflict', {
              name: group.name,
              priority: index + 1,
              ruleIds: [id, '!' + id].join(', '),
            }),
          )
        }
      }
    }
  }
  return [...new Set(conflicts)]
}

// 内置声明不可用时，引用校验交给服务端。
function getBuiltinAndRuleIds(rules: readonly CustomRule[]) {
  if (!builtinRules.value.length) return null
  return new Set([...builtinRules.value.map(rule => rule.id), ...rules.map(rule => rule.id.trim())])
}

const inspection = computed(() =>
  inspectRuleGroups(ruleSnapshot.value.rule_groups, getBuiltinAndRuleIds(customRules.value), scopeCategories.value),
)

const customIssues = computed(() => customRuleIssues(customRules.value))
const groupIssues = computed(() => groupRuleIssues(filterRuleGroups.value))
const localConflicts = computed(() =>
  localRuleConflicts(ruleSnapshot.value.rule_groups, ruleSnapshot.value.custom_rules),
)
const customDirty = computed(
  () => JSON.stringify(customRules.value.map(copyCustomRule)) !== JSON.stringify(customRuleBaseline.value),
)
const groupsDirty = computed(
  () =>
    JSON.stringify(filterRuleGroups.value.map(copyFilterRuleGroup)) !== JSON.stringify(filterRuleGroupBaseline.value),
)

/** 只为引用校验计算原表达式改名后的值，草稿本身在用户确认改名时同步。 */
const savedGroupsAfterCustomChange = computed(() => {
  const changes = new Map<string, string>()
  for (const rule of customRules.value) {
    const originalId = rule[originalCustomRuleId]
    if (originalId && originalId !== rule.id) changes.set(originalId, rule.id)
  }
  if (!changes.size) return filterRuleGroupBaseline.value
  return filterRuleGroupBaseline.value.map(group => ({
    ...group,
    rule_string: group.rule_string?.replace(/[A-Za-z0-9]+/g, token => changes.get(token) ?? token),
  }))
})

/** 原组表达式没有变化时，允许保留其中已有的缺失引用。 */
function blockingMissingRules(missing: typeof inspection.value.missing, previous: readonly FilterRuleGroup[]) {
  const expressions = new Map(previous.map(group => [group.name, group.rule_string]))
  const unchanged = new Set<string>()
  for (const group of ruleSnapshot.value.rule_groups) {
    if (group.original_name && expressions.get(group.original_name) === group.rule_string) {
      unchanged.add(checkedGroupName(group.name, group.original_name))
    }
  }
  return missing.find(
    item =>
      customBaselineById.value.has(item.ruleId) || item.locations.some(location => !unchanged.has(location.groupName)),
  )
}

const hasNewMissingRules = computed(() =>
  Boolean(blockingMissingRules(inspection.value.missing, savedGroupsAfterCustomChange.value)),
)

const diagnosticSections = computed(() => {
  const result = analysis.value
  const conflicts = result?.conflicts ?? []
  const duplicatePriorities = new Set(
    inspection.value.warnings
      .filter(item => item.code === 'duplicatePriority')
      .map(item => JSON.stringify([item.groupName, item.priority])),
  )
  const warnings = (result?.warnings ?? []).filter(
    item =>
      item.code !== 'rule_logic_shadowed' ||
      !item.group_name ||
      !item.priority ||
      !duplicatePriorities.has(JSON.stringify([item.group_name, item.priority])),
  )
  const limits = result?.unknowns.filter(item => item.code === 'rule_chain_limit') ?? []
  return [
    { type: 'error' as const, title: 'setting.rule.conflictFound', items: conflicts.filter(item => !item.legacy) },
    { type: 'warning' as const, title: 'setting.rule.oldConflictFound', items: conflicts.filter(item => item.legacy) },
    { type: 'warning' as const, title: 'setting.rule.analysisWarnings', items: warnings },
    { type: 'info' as const, title: 'setting.rule.chainLimited', items: limits },
  ].filter(section => section.items.length)
})

const localIssues = computed(() => [...customIssues.value, ...groupIssues.value, ...localConflicts.value])

const noConflictVisible = computed(
  () =>
    !stale.value &&
    Boolean(
      analysis.value &&
      analysis.value.complete &&
      !localIssues.value.length &&
      !chainUnsupported.value &&
      !diagnosticSections.value.length &&
      !inspection.value.warnings.length &&
      !inspection.value.missing.length &&
      !inspection.value.scopes.length,
    ),
)

const hasDiagnostics = computed(() =>
  Boolean(
    localIssues.value.length ||
    ruleError.value ||
    inspection.value.missing.length ||
    chainUnsupported.value ||
    diagnosticSections.value.length ||
    inspection.value.scopes.length ||
    inspection.value.warnings.length ||
    (analysis.value && !analysis.value.complete) ||
    stale.value ||
    noConflictVisible.value,
  ),
)

/** 证据字段用于服务端比对新旧冲突，页面用组名、优先级和规则 ID 定位。 */
function diagnosticLocation(item: RuleDraftDiagnostic) {
  const priority = item.priority ? t('filterRule.priority') + ' ' + item.priority : ''
  return [item.group_name, priority, item.rule_ids?.join(', ')].filter(Boolean).join(' · ')
}

const hasRuleChanges = computed(() => customDirty.value || groupsDirty.value)

/** 读取配置后重建初始草稿及排序键。 */
function applyRuleState(state: RuleDraftState) {
  customRuleBaseline.value = state.custom_rules.map(copyCustomRule)
  filterRuleGroupBaseline.value = state.rule_groups.map(copyFilterRuleGroup)
  customRules.value = state.custom_rules.map(rule => createCustomRuleDraft(rule, rule.id))
  filterRuleGroups.value = state.rule_groups.map(group => createFilterRuleGroupDraft(group, group.name))
  ruleRevision.value = state.revision
  ruleError.value = ''
}

/** 手动检查双侧草稿，直接保存只校验会写入的那一侧及其引用。 */
function validateRuleDraft(): boolean {
  const issue = customIssues.value[0] ?? groupIssues.value[0]
  if (issue) {
    $toast.error(issue)
    return false
  }
  markInspected()
  return !hasNewMissingRules.value
}

function validateSide(side: 'custom' | 'groups') {
  if (side === 'custom') {
    if (customIssues.value.length) return customIssues.value[0]
    const available = getBuiltinAndRuleIds(customRules.value)
    const { missing } = inspectRuleGroups(savedGroupsAfterCustomChange.value, available)
    const removed = missing.find(item => customBaselineById.value.has(item.ruleId))
    return removed ? t('setting.rule.savedRuleReference', { id: removed.ruleId }) : ''
  }
  if (groupIssues.value.length) return groupIssues.value[0]
  const available = getBuiltinAndRuleIds(customRuleBaseline.value)
  const { missing } = inspectRuleGroups(ruleSnapshot.value.rule_groups, available)
  const blocked = blockingMissingRules(missing, filterRuleGroupBaseline.value)
  return blocked ? t('setting.rule.missingRuleReference', { id: blocked.ruleId }) : ''
}

/** 参数校验会给出数组下标，用请求中的规则 ID 或组名定位到具体条目。 */
function validationMessage(issue: { location: (string | number)[]; message: string }) {
  const [, collection, index, ...field] = issue.location
  const row =
    typeof index === 'number'
      ? collection === 'custom_rules'
        ? customRules.value[index]?.id
        : filterRuleGroups.value[index]?.name
      : collection
  return [row, field.join('.'), issue.message].filter(Boolean).join(' · ')
}

/** 从普通 API 错误中读取版本冲突、结构化字段错误或事务诊断。 */
function reportRuleFailure(error: unknown, operation: 'check' | 'save') {
  const payload = error instanceof ApiRequestError ? (error.payload ?? error.response?.data) : undefined
  const response = isApiResponse(payload) ? payload : undefined
  const detail = response?.data as { code?: string; diagnostics?: RuleDraftAnalysis } | undefined
  if (detail?.diagnostics) markInspected(detail.diagnostics)
  if (detail?.code === 'revision_conflict') {
    ruleError.value = t('setting.rule.versionConflict')
  } else if (Array.isArray(detail) && Array.isArray(detail[0]?.location)) {
    ruleError.value = validationMessage(detail[0])
  } else {
    ruleError.value =
      response?.message || t(operation === 'check' ? 'setting.rule.draftCheckFailed' : 'setting.rule.draftSaveFailed')
  }
  $toast.error(ruleError.value)
}

/** 只在显式点击时检查当前完整草稿，过期响应由 composable 丢弃。 */
async function checkRules() {
  if (!ruleDraftEditable.value || savingRules.value || checking.value || !validateRuleDraft()) return
  try {
    await check()
  } catch (error) {
    reportRuleFailure(error, 'check')
  }
}

/** 一次只写入一类完整草稿，保留另一侧的编辑及行键。 */
async function saveRules(side: 'custom' | 'groups') {
  if (!ruleDraftEditable.value || savingRules.value || checking.value) return
  const issue = validateSide(side)
  if (issue) {
    $toast.error(issue)
    return
  }
  savingSide.value = side
  clearAnalysis()
  const { revision, custom_rules, rule_groups } = ruleSnapshot.value
  const request: RuleDraftSaveRequest = side === 'custom' ? { revision, custom_rules } : { revision, rule_groups }
  try {
    const result = await saveRuleDraft(request)
    customRuleBaseline.value = result.custom_rules.map(copyCustomRule)
    filterRuleGroupBaseline.value = result.rule_groups.map(copyFilterRuleGroup)
    if (side === 'custom') {
      customRules.value = result.custom_rules.map((rule, index) =>
        createCustomRuleDraft(rule, rule.id, customRules.value[index]?.[draftKey]),
      )
    } else {
      filterRuleGroups.value = result.rule_groups.map((group, index) =>
        createFilterRuleGroupDraft(group, group.name, filterRuleGroups.value[index]?.[draftKey]),
      )
    }
    ruleRevision.value = result.revision
    // 等本次快照更新完成后再接收诊断。另一侧仍有编辑时，保存结果不能代表当前草稿。
    await nextTick()
    if (!hasRuleChanges.value) markInspected(result.diagnostics)
    $toast.success(t(side === 'custom' ? 'setting.rule.customRuleSaveSuccess' : 'setting.rule.ruleGroupSaveSuccess'))
  } catch (error) {
    reportRuleFailure(error, 'save')
  } finally {
    savingSide.value = null
  }
}

/** 读取原子快照；自动刷新不能覆盖未保存草稿或正在执行的操作。 */
async function queryRuleDraft() {
  if (hasRuleChanges.value || savingRules.value || checking.value) return
  if (ruleDraftLoading.value) return
  const before = ruleSnapshot.value
  ruleDraftLoading.value = true
  try {
    // 内置声明缺失时仅按正反条件和自定义声明置灰，仍允许编辑草稿。
    const [result, builtins] = await Promise.all([getRuleDraft(), listBuiltinRules().catch(() => [])])
    if (before === ruleSnapshot.value) {
      builtinRules.value = builtins
      // 切回标签页会静默刷新。同一版本保留草稿行身份、组合顺序及对应的检查结果。
      if (result.revision !== ruleRevision.value) applyRuleState(result)
      else ruleError.value = ''
    }
  } catch {
    ruleError.value = t('setting.rule.draftLoadFailed')
  } finally {
    ruleDraftLoading.value = false
  }
}

/** 自动编号跳过列表中的当前值和本批次尚未释放的原身份。 */
function nextName(prefix: string, current: string[], reserved: ReadonlySet<string | undefined> = new Set()) {
  const occupied = new Set(current)
  let index = current.length + 1
  while (occupied.has(prefix + index) || reserved.has(prefix + index)) index++
  return prefix + index
}

function addCustomRule() {
  if (!ruleDraftEditable.value || savingRules.value) return
  const id = nextName(
    'RULE',
    customRules.value.map(rule => rule.id),
    reservedRuleIds.value,
  )
  const name = nextName(
    '规则',
    customRules.value.map(rule => rule.name),
  )
  customRules.value.push(createCustomRuleDraft({ id, name }, customBaselineById.value.get(id)?.id))
}

// 移除自定义规则
function removeCustomRule(rule: CustomRuleDraft) {
  if (!ruleDraftEditable.value || savingRules.value) return
  const index = customRules.value.indexOf(rule)
  if (index !== -1) customRules.value.splice(index, 1)
}

// 添加规则组
function addFilterRuleGroup() {
  if (!ruleDraftEditable.value || savingRules.value) return
  const name = nextName(
    '规则组',
    filterRuleGroups.value.map(group => group.name),
    reservedGroupNames.value,
  )
  filterRuleGroups.value.push(
    createFilterRuleGroupDraft({ name, media_type: '', category: '' }, groupBaselineByName.value.get(name)?.name),
  )
}

// 分享规则
async function shareRules(rules: CustomRule[] | FilterRuleGroup[], type: string) {
  if (!rules || rules.length === 0) return

  // 将卡片规则接装为字符串
  const value = JSON.stringify(rules)

  // 复制到剪贴板
  try {
    const success = copyToClipboard(value)
    if (await success)
      $toast.success(
        type === 'custom' ? t('setting.rule.customRuleCopySuccess') : t('setting.rule.ruleGroupCopySuccess'),
      )
    else
      $toast.error(type === 'custom' ? t('setting.rule.customRuleCopyFailed') : t('setting.rule.ruleGroupCopyFailed'))
  } catch (e) {
    $toast.error(type === 'custom' ? t('setting.rule.customRuleCopyError') : t('setting.rule.ruleGroupCopyError'))
    console.error(e)
  }
}

// 打开弹窗
async function importRules(ruleType: string) {
  openSharedDialog(
    ImportCodeDialog,
    {
      title: ruleType === 'custom' ? t('setting.rule.importCustomRules') : t('setting.rule.importRuleGroups'),
      dataType: ruleType,
    },
    {
      save: saveCodeString,
    },
    { closeOn: ['close', 'save'] },
  )
}

// 保存导入的代码
function saveCodeString(type: string, codeString: { value: string }) {
  if (!ruleDraftEditable.value || savingRules.value) return false
  try {
    const parsedCode: unknown = JSON.parse(codeString.value)
    if (type === 'custom') {
      const newCustomRules = parseCustomRuleDraft(parsedCode)
      const ids = new Set(customRules.value.map(rule => rule.id.trim()))
      const names = new Set(customRules.value.map(rule => rule.name.trim()))
      for (const rule of newCustomRules) {
        const id = rule.id.trim()
        const name = rule.name.trim()
        if (!id || ids.has(id)) {
          $toast.error(t('setting.rule.duplicateIdError'))
          return false
        }
        if (!name || names.has(name)) {
          $toast.error(t('setting.rule.duplicateNameError'))
          return false
        }
        if (reservedRuleIds.value.has(id)) {
          $toast.error(t('setting.rule.ruleIdReserved', { id }))
          return false
        }
        rule.id = id
        rule.name = name
        ids.add(id)
        names.add(name)
      }
      customRules.value = [
        ...customRules.value,
        ...newCustomRules.map(rule => createCustomRuleDraft(rule, customBaselineById.value.get(rule.id)?.id)),
      ]
    } else if (type === 'group') {
      if (Array.isArray(parsedCode) && parsedCode.some(item => item && typeof item === 'object' && 'id' in item)) {
        $toast.error(t('setting.rule.importHasId'))
        return false
      }
      const newFilterRuleGroups = parseRuleGroupDraft(parsedCode)
      const names = new Set(filterRuleGroups.value.map(group => group.name.trim()))
      for (const group of newFilterRuleGroups) {
        const name = group.name.trim()
        if (!name || names.has(name)) {
          $toast.error(t('setting.rule.duplicateGroupNameError'))
          return false
        }
        if (reservedGroupNames.value.has(name)) {
          $toast.error(t('setting.rule.ruleGroupNameReserved', { name }))
          return false
        }
        group.name = name
        names.add(name)
      }
      filterRuleGroups.value = [
        ...filterRuleGroups.value,
        ...newFilterRuleGroups.map(group =>
          createFilterRuleGroupDraft(group, groupBaselineByName.value.get(group.name)?.name),
        ),
      ]
    } else {
      $toast.error(t('setting.rule.importUnknownType'))
      return false
    }
    return true
  } catch (e) {
    $toast.error(t('setting.rule.importFailed'))
    console.error(e)
    return false
  }
}

// 清空规则（组）
function deleteAllRules(dateType: string) {
  if (!ruleDraftEditable.value || savingRules.value || !dateType) return
  if (dateType === 'custom') {
    customRules.value = []
  } else if (dateType === 'group') {
    filterRuleGroups.value = []
  } else {
    console.error(`传入了不支持的类型！`)
  }
}

// 规则变化时赋值
function onRuleChange(rule: CustomRule, previousId: string, source: CustomRuleDraft) {
  if (!ruleDraftEditable.value || savingRules.value) return
  const index = customRules.value.indexOf(source)
  if (index === -1) return
  const nextId = rule.id === previousId ? previousId : rule.id.trim()
  const originalId = source[originalCustomRuleId]
  if (
    nextId !== previousId &&
    (customRules.value.some(item => item.id === nextId) ||
      (nextId !== originalId && builtinRules.value.some(item => item.id === nextId)))
  ) {
    $toast.error(t('setting.rule.ruleIdOccupied'))
    return
  }
  if (nextId !== originalId && reservedRuleIds.value.has(nextId)) {
    $toast.error(t('setting.rule.ruleIdReserved', { id: nextId }))
    return
  }
  const identity = originalId ?? customBaselineById.value.get(nextId)?.id
  customRules.value[index] = createCustomRuleDraft({ ...rule, id: nextId }, identity, source[draftKey])
  if (previousId && nextId && previousId !== nextId) {
    for (const group of filterRuleGroups.value) {
      if (group.rule_string == null) continue
      group.rule_string = replaceRuleId(group.rule_string, previousId, nextId)
    }
  }
}

// 移除规则组
function removeFilterRuleGroup(rule: FilterRuleGroupDraft) {
  if (!ruleDraftEditable.value || savingRules.value) return
  const index = filterRuleGroups.value.indexOf(rule)
  if (index !== -1) filterRuleGroups.value.splice(index, 1)
}

// 规则组变化时赋值
function changeRuleGroup(group: FilterRuleGroup, previousName: string, source: FilterRuleGroupDraft) {
  if (!ruleDraftEditable.value || savingRules.value) return
  const index = filterRuleGroups.value.indexOf(source)
  if (index === -1) return
  const originalName = source[originalRuleGroupName]
  const name = checkedGroupName(group.name, originalName)
  if (name !== previousName && filterRuleGroups.value.some(item => item.name === name)) {
    $toast.error(t('setting.rule.duplicateGroupNameError'))
    return
  }
  if (name !== originalName && reservedGroupNames.value.has(name)) {
    $toast.error(t('setting.rule.ruleGroupNameReserved', { name }))
    return
  }
  const identity = originalName ?? groupBaselineByName.value.get(name)?.name
  filterRuleGroups.value[index] = createFilterRuleGroupDraft({ ...group, name }, identity, source[draftKey])
}

// 查询种子优先规则
async function queryTorrentPriority() {
  try {
    const result = await api.get<{ value?: string[] }>('system/setting/TorrentsPriority')
    selectedTorrentPriority.value = result.value ?? []
  } catch (error) {
    console.log(error)
  }
}

// 保存种子优先规则
async function saveTorrentPriority() {
  try {
    await api.post('system/setting/TorrentsPriority', selectedTorrentPriority.value, { feedback: 'silent' })
    $toast.success('优先规则保存成功')
  } catch (error) {
    console.log(error)
    $toast.error('优先规则保存失败！')
  }
}

async function loadPageData() {
  await Promise.all([loadMediaCategories(), queryRuleDraft(), queryTorrentPriority()])
}

// 加载数据
onMounted(() => {
  loadPageData()
})

useSilentSettingRefresh(loadPageData, {
  active: computed(() => props.active),
})
</script>

<template>
  <VRow :inert="savingRules">
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.rule.customRules') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.rule.customRulesDesc') }}</VCardSubtitle>
          <template v-if="ruleDraftEditable" #append>
            <span class="mp-setting-count">{{ customRules.length }}</span>
          </template>
        </VCardItem>
        <VCardText>
          <VProgressLinear v-if="ruleDraftLoading" indeterminate color="primary" class="mb-3" />
          <Draggable
            v-if="ruleDraftEditable && customRules.length"
            v-model="customRules"
            :disabled="savingRules"
            handle=".cursor-move"
            :item-key="customRuleKey"
            tag="div"
            :component-data="{ 'class': 'grid gap-3 grid-customrule-card' }"
          >
            <template #item="{ element }">
              <CustomerRuleCard
                :rule="element"
                :rules="customRules"
                :builtin-rules="builtinRules"
                :disabled="savingRules"
                @close="removeCustomRule(element)"
                @change="(rule, id) => onRuleChange(rule, id, element)"
              />
            </template>
          </Draggable>
          <div v-else-if="ruleDraftEditable" class="mp-setting-empty">
            <VIcon icon="mdi-filter-variant-plus" size="18" />
            <span>{{ t('setting.rule.emptyCustomRules') }}</span>
          </div>
        </VCardText>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  color="primary"
                  class="mp-setting-toolbar__primary"
                  :loading="savingRules && savingSide === 'custom'"
                  :disabled="!ruleDraftEditable || savingRules || checking"
                  prepend-icon="mdi-content-save"
                  @click="saveRules('custom')"
                >
                  {{ t('setting.rule.saveCustomRules') }}
                </VBtn>
                <VBtn
                  color="success"
                  variant="tonal"
                  prepend-icon="mdi-plus"
                  :disabled="!ruleDraftEditable || savingRules"
                  @click="addCustomRule"
                >
                  {{ t('common.add') }}
                </VBtn>
              </div>
              <div class="mp-setting-toolbar__secondary rule-utility-actions">
                <VBtn
                  color="default"
                  variant="tonal"
                  class="rule-utility-btn rule-utility-btn--neutral"
                  prepend-icon="mdi-import"
                  :disabled="!ruleDraftEditable || savingRules"
                  @click="importRules('custom')"
                >
                  {{ t('setting.rule.importAction') }}
                </VBtn>
                <VBtn
                  color="default"
                  variant="tonal"
                  class="rule-utility-btn rule-utility-btn--neutral"
                  prepend-icon="mdi-share-variant-outline"
                  :disabled="!ruleDraftEditable || savingRules || !customRules.length"
                  @click="shareRules(customRules, 'custom')"
                >
                  {{ t('common.share') }}
                </VBtn>
                <VBtn
                  color="error"
                  variant="text"
                  class="rule-utility-btn rule-utility-btn--danger"
                  prepend-icon="mdi-delete-sweep-outline"
                  :disabled="!ruleDraftEditable || savingRules || !customRules.length"
                  @click="deleteAllRules('custom')"
                >
                  {{ t('setting.rule.clearAction') }}
                </VBtn>
              </div>
            </div>
          </VForm>
        </div>
      </VCard>
    </VCol>
  </VRow>
  <VRow :inert="savingRules">
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.rule.priorityRuleGroups') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.rule.priorityRuleGroupsDesc') }}</VCardSubtitle>
          <template v-if="ruleDraftEditable" #append>
            <span class="mp-setting-count">{{ filterRuleGroups.length }}</span>
          </template>
        </VCardItem>
        <VCardText>
          <Draggable
            v-if="ruleDraftEditable && filterRuleGroups.length"
            v-model="filterRuleGroups"
            :disabled="savingRules"
            handle=".cursor-move"
            :item-key="filterRuleGroupKey"
            tag="div"
            :component-data="{ 'class': 'grid gap-3 grid-app-card' }"
          >
            <template #item="{ element }">
              <FilterRuleGroupCard
                :group="element"
                :groups="filterRuleGroups"
                :custom_rules="customRules"
                :builtin-rules="builtinRules"
                :categories="mediaCategories"
                :disabled="savingRules"
                @close="removeFilterRuleGroup(element)"
                @change="(group, name) => changeRuleGroup(group, name, element)"
              />
            </template>
          </Draggable>
          <div v-else-if="ruleDraftEditable" class="mp-setting-empty">
            <VIcon icon="mdi-layers-plus" size="18" />
            <span>{{ t('setting.rule.emptyRuleGroups') }}</span>
          </div>
        </VCardText>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  color="primary"
                  class="mp-setting-toolbar__primary"
                  :loading="savingRules && savingSide === 'groups'"
                  :disabled="!ruleDraftEditable || savingRules || checking"
                  prepend-icon="mdi-content-save"
                  @click="saveRules('groups')"
                >
                  {{ t('setting.rule.saveRuleGroups') }}
                </VBtn>
                <VBtn
                  color="success"
                  variant="tonal"
                  prepend-icon="mdi-plus"
                  :disabled="!ruleDraftEditable || savingRules"
                  @click="addFilterRuleGroup"
                >
                  {{ t('common.add') }}
                </VBtn>
              </div>
              <div class="mp-setting-toolbar__secondary rule-utility-actions">
                <VBtn
                  color="default"
                  variant="tonal"
                  class="rule-utility-btn rule-utility-btn--neutral"
                  prepend-icon="mdi-import"
                  :disabled="!ruleDraftEditable || savingRules"
                  @click="importRules('group')"
                >
                  {{ t('setting.rule.importAction') }}
                </VBtn>
                <VBtn
                  color="default"
                  variant="tonal"
                  class="rule-utility-btn rule-utility-btn--neutral"
                  prepend-icon="mdi-share-variant-outline"
                  :disabled="!ruleDraftEditable || savingRules || !filterRuleGroups.length"
                  @click="shareRules(filterRuleGroups, 'group')"
                >
                  {{ t('common.share') }}
                </VBtn>
                <VBtn
                  color="error"
                  variant="text"
                  class="rule-utility-btn rule-utility-btn--danger"
                  prepend-icon="mdi-delete-sweep-outline"
                  :disabled="!ruleDraftEditable || savingRules || !filterRuleGroups.length"
                  @click="deleteAllRules('group')"
                >
                  {{ t('setting.rule.clearAction') }}
                </VBtn>
              </div>
            </div>
          </VForm>
        </div>
        <div class="rule-check-panel">
          <div class="rule-check-panel__header">
            <div class="rule-check-panel__heading">
              <span class="rule-check-panel__icon" aria-hidden="true">
                <VIcon icon="mdi-shield-check-outline" size="18" />
              </span>
              <div class="rule-check-panel__copy">
                <div class="rule-check-panel__title">{{ t('setting.rule.checkPanelTitle') }}</div>
                <div class="rule-check-panel__desc">
                  {{
                    checkGroupItems.length > 1
                      ? t('setting.rule.checkGroupHint')
                      : t('setting.rule.checkPanelSingleDesc')
                  }}
                </div>
              </div>
            </div>
            <div class="rule-check-panel__actions">
              <VBtn
                v-if="checkGroupItems.length > 1"
                variant="text"
                size="small"
                color="primary"
                class="rule-check-panel__select-all"
                :disabled="!ruleDraftEditable || savingRules"
                @click="checkGroupKeys = checkGroupItems.map(item => item.value)"
              >
                {{ t('setting.rule.selectAllGroups') }}
              </VBtn>
              <VBtn
                color="info"
                variant="tonal"
                density="comfortable"
                class="rule-check-panel__trigger"
                :loading="checking"
                :disabled="!ruleDraftEditable || checking || savingRules"
                prepend-icon="mdi-shield-search"
                @click="checkRules"
              >
                {{ t('setting.rule.checkRules') }}
              </VBtn>
            </div>
          </div>
          <div v-if="checkGroupItems.length > 1" class="rule-check-panel__selector">
            <VSelect
              v-model="checkGroupKeys"
              density="comfortable"
              hide-details
              :items="checkGroupItems"
              :label="t('setting.rule.checkGroupOrder')"
              :mobile-layout="false"
              :disabled="!ruleDraftEditable || savingRules"
              multiple
              chips
              closable-chips
              clearable
            />
          </div>
          <div v-if="hasDiagnostics" class="rule-diagnostics">
            <VAlert
              v-if="localIssues.length"
              type="warning"
              variant="tonal"
              density="compact"
              class="rule-diagnostic-alert text-break"
            >
              <div class="rule-diagnostic-alert__title">
                {{ t('setting.rule.localRuleIssues', { count: localIssues.length }) }}
              </div>
              <div v-for="(issue, index) in localIssues" :key="index" class="rule-diagnostic-alert__entry">
                {{ issue }}
              </div>
            </VAlert>
            <VAlert
              v-if="ruleError"
              type="error"
              variant="tonal"
              density="compact"
              class="rule-diagnostic-alert text-break"
            >
              {{ ruleError }}
            </VAlert>
            <VAlert
              v-if="inspection.missing.length"
              :type="hasNewMissingRules ? 'error' : 'warning'"
              variant="tonal"
              density="compact"
              class="rule-diagnostic-alert text-break"
            >
              <div class="rule-diagnostic-alert__title">
                {{ t(hasNewMissingRules ? 'setting.rule.missingRules' : 'setting.rule.legacyMissingRules') }}
              </div>
              <div v-for="item in inspection.missing" :key="item.ruleId" class="rule-diagnostic-alert__entry">
                <strong class="rule-diagnostic-alert__key">{{ item.ruleId }}</strong>
                <div
                  v-for="location in item.locations"
                  :key="location.groupName"
                  class="rule-diagnostic-alert__meta num"
                >
                  {{ location.groupName }} · P{{ location.priorities.join(', P') }}
                </div>
              </div>
            </VAlert>
            <VAlert
              v-if="chainUnsupported"
              type="info"
              variant="tonal"
              density="compact"
              class="rule-diagnostic-alert text-break"
            >
              {{ t('setting.rule.chainUnsupported') }}
            </VAlert>
            <VAlert
              v-for="section in diagnosticSections"
              :key="section.title"
              :type="section.type"
              variant="tonal"
              density="compact"
              class="rule-diagnostic-alert text-break"
            >
              <div class="rule-diagnostic-alert__title">{{ t(section.title, { count: section.items.length }) }}</div>
              <div v-for="(item, index) in section.items" :key="index" class="rule-diagnostic-alert__entry">
                <div>{{ item.message }}</div>
                <div v-if="diagnosticLocation(item)" class="rule-diagnostic-alert__meta num">
                  {{ diagnosticLocation(item) }}
                </div>
              </div>
            </VAlert>
            <VAlert
              v-if="inspection.scopes.length"
              type="warning"
              variant="tonal"
              density="compact"
              class="rule-diagnostic-alert text-break"
            >
              <div class="rule-diagnostic-alert__title">
                {{ t('setting.rule.scopeWarnings', { count: inspection.scopes.length }) }}
              </div>
              <div v-for="item in inspection.scopes" :key="item.groupName" class="rule-diagnostic-alert__entry">
                <strong class="rule-diagnostic-alert__key">{{ item.groupName }}</strong>
                <div class="rule-diagnostic-alert__meta">{{ t('setting.rule.' + item.code, { ...item }) }}</div>
              </div>
            </VAlert>
            <VAlert
              v-if="inspection.warnings.length"
              type="warning"
              variant="tonal"
              density="compact"
              class="rule-diagnostic-alert text-break"
            >
              <div class="rule-diagnostic-alert__title">
                {{ t('setting.rule.priorityWarnings', { count: inspection.warnings.length }) }}
              </div>
              <div v-for="(item, index) in inspection.warnings" :key="index" class="rule-diagnostic-alert__entry">
                <strong class="rule-diagnostic-alert__key num">{{ item.groupName }} · P{{ item.priority }}</strong>
                <div class="rule-diagnostic-alert__meta">{{ t('setting.rule.' + item.code, { ...item }) }}</div>
              </div>
            </VAlert>
            <div v-if="analysis && !analysis.complete" class="rule-diagnostic-footnote" role="status">
              <VIcon icon="mdi-information-outline" size="16" class="rule-diagnostic-footnote__icon" />
              <span>{{ t('setting.rule.analysisIncomplete') }}</span>
            </div>
            <VAlert
              v-if="stale"
              type="warning"
              variant="tonal"
              density="compact"
              class="rule-diagnostic-alert text-break"
            >
              {{ t('setting.rule.analysisStale') }}
            </VAlert>
            <VAlert
              v-else-if="noConflictVisible"
              type="success"
              variant="tonal"
              density="compact"
              class="rule-diagnostic-alert text-break"
            >
              {{ t('setting.rule.noConflictFound') }}
            </VAlert>
          </div>
        </div>
      </VCard>
    </VCol>
  </VRow>
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.rule.downloadRules') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.rule.downloadRulesDesc') }}</VCardSubtitle>
        </VCardItem>
        <VCardText>
          <VForm>
            <VRow>
              <VCol cols="12" md="6">
                <VSelect
                  v-model="selectedTorrentPriority"
                  :items="TorrentPriorityItems"
                  multiple
                  clearable
                  chips
                  :label="t('setting.rule.currentPriorityRules')"
                  :hint="t('setting.rule.currentPriorityRulesHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-priority-high"
                />
              </VCol>
            </VRow>
          </VForm>
        </VCardText>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  type="submit"
                  class="mp-setting-toolbar__primary"
                  prepend-icon="mdi-content-save"
                  @click="saveTorrentPriority"
                >
                  {{ t('common.save') }}
                </VBtn>
              </div>
            </div>
          </VForm>
        </div>
      </VCard>
    </VCol>
  </VRow>
</template>

<style scoped>
.rule-utility-actions {
  gap: 0.375rem;
}

.rule-utility-btn {
  font-size: var(--mp-text-subbody);
}

.rule-utility-btn--neutral {
  border: 1px solid var(--mp-border);
  background: var(--mp-list-group-bg) !important;
  color: var(--mp-fg) !important;
}

.rule-check-panel {
  display: flex;
  flex-direction: column;
  border-block-start: 1px solid var(--mp-border-subtle);
  background: var(--mp-list-group-bg);
  gap: 0.875rem;
  padding-block: 1rem;
  padding-inline: 1.25rem;
}

.rule-check-panel__header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem 1rem;
}

.rule-check-panel__heading {
  display: flex;
  flex: 1 1 16rem;
  align-items: flex-start;
  gap: 0.75rem;
  min-inline-size: 0;
}

.rule-check-panel__icon {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--mp-info-border);
  border-radius: 0.625rem;
  background: var(--mp-info-soft);
  block-size: 2rem;
  color: var(--mp-info-fg);
  inline-size: 2rem;
  margin-block-start: 0.125rem;
}

.rule-check-panel__copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.125rem;
  min-inline-size: 0;
}

.rule-check-panel__title {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.35;
}

.rule-check-panel__desc {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.45;
  overflow-wrap: break-word;
}

.rule-check-panel__actions {
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 0.5rem;
  min-inline-size: 0;
}

.rule-check-panel__actions :deep(.v-btn) {
  max-inline-size: 100%;
  min-inline-size: 0;
}

.rule-check-panel__actions :deep(.v-btn__content) {
  line-height: 1.25;
  white-space: normal;
}

.rule-check-panel__selector {
  min-inline-size: 0;
}

.rule-diagnostics {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.rule-diagnostic-alert {
  border: 1px solid var(--mp-border);
  border-radius: max(0.5rem, calc(var(--app-surface-radius) - 0.25rem));
  font-size: var(--mp-text-subbody);
}

.rule-diagnostic-alert__title {
  font-weight: 600;
  line-height: 1.4;
}

.rule-diagnostic-alert__entry {
  line-height: 1.45;
  margin-block-start: 0.375rem;
  padding-block-start: 0.375rem;
  border-block-start: 1px solid var(--mp-border-subtle);
}

.rule-diagnostic-alert__entry:first-of-type {
  border-block-start: none;
  padding-block-start: 0;
}

.rule-diagnostic-alert__key {
  font-weight: 600;
}

.rule-diagnostic-alert__meta {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  margin-block-start: 0.125rem;
  overflow-wrap: anywhere;
}

.rule-diagnostic-footnote {
  display: flex;
  align-items: flex-start;
  border: 1px solid var(--mp-info-border);
  border-radius: max(0.5rem, calc(var(--app-surface-radius) - 0.25rem));
  background: var(--mp-info-soft);
  color: var(--mp-info-fg);
  font-size: var(--mp-text-caption);
  gap: 0.5rem;
  line-height: 1.45;
  padding-block: 0.5625rem;
  padding-inline: 0.75rem;
}

.rule-diagnostic-footnote__icon {
  flex: 0 0 auto;
  margin-block-start: 0.125rem;
}

@media (width <= 600px) {
  .rule-utility-actions {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.375rem;
  }

  .rule-utility-btn {
    padding-inline: 0.5rem !important;
  }

  .rule-check-panel {
    padding-block: 0.875rem;
    padding-inline: 1rem;
  }

  .rule-check-panel__header {
    flex-direction: column;
    align-items: stretch;
  }

  .rule-check-panel__heading {
    flex: 0 0 auto;
  }

  .rule-check-panel__actions {
    flex-direction: column;
    align-items: stretch;
    inline-size: 100%;
  }

  .rule-check-panel__actions :deep(.v-btn) {
    inline-size: 100%;
  }
}
</style>
