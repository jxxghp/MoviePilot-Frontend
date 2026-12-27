import { innerFilterRules } from '@/api/constants'
import type { ClassificationMediaType } from '@/api/mediaClassificationTypes'
import { inspectRuleGroups, isCardRuleExpression, parseRuleCards, serializeRuleCards } from '@/utils/filterRuleGroup'
import { priorityCustomRuleIds, priorityRuleGroups } from '@tests/support/fixtures/filterRuleGroups'
import { describe, expect, it } from 'vitest'

describe('filter rule group editing', () => {
  it.each(['', ' !720P & RULE1 > 4K & HDR ', 'RULE1', '! BLU'])('accepts the complete card grammar: %s', expression => {
    expect(isCardRuleExpression(expression)).toBe(true)
  })

  it.each(['(4K | 1080P) & HDR', '4K OR 1080P', 'NOT HDR', '!!HDR', '4K && HDR', '4K >', '123'])(
    'keeps expressions outside the card grammar in raw mode: %s',
    expression => {
      expect(isCardRuleExpression(expression)).toBe(false)
    },
  )

  it('matches saved first and last tokens to preset titles across levels', () => {
    const cards = parseRuleCards('!720P & !BLU & RULE1 > 4K & HDR')
    const titles = new Map(innerFilterRules.map(rule => [rule.value, rule.title]))

    expect(innerFilterRules).toHaveLength(51)
    expect(innerFilterRules.every(rule => rule.value === rule.value.trim())).toBe(true)
    expect(cards).toEqual([
      { pri: '1', rules: ['!720P', '!BLU', 'RULE1'] },
      { pri: '2', rules: ['4K', 'HDR'] },
    ])
    expect(
      cards.map(card => card.rules.map(rule => titles.get(rule) ?? (rule === 'RULE1' ? '自定义规则' : rule))),
    ).toEqual([
      ['Exclude: 720P', 'Exclude: Blu-ray', '自定义规则'],
      ['Resolution: 4K', 'Effect: HDR'],
    ])
    expect(serializeRuleCards(cards)).toBe('!720P & !BLU & RULE1 > 4K & HDR')
  })

  it('normalizes legacy spaced values and API strings on the next save', () => {
    const cards = parseRuleCards(' !720P & ! BLU &RULE1> 4K & HDR ')
    expect(serializeRuleCards(cards)).toBe('!720P & !BLU & RULE1 > 4K & HDR')
  })
})

describe('priority rule group inspection', () => {
  const builtinIds = innerFilterRules.map(rule => rule.value).filter(id => !id.startsWith('!'))
  const availableIds = new Set([...builtinIds, ...priorityCustomRuleIds])

  function categoryOf(media_type: ClassificationMediaType, name: string, path = [name], enabled = true) {
    return { media_type, name, path, enabled }
  }

  it('resolves all 65 tiers including negations and mixed-case custom IDs', () => {
    const categories = priorityRuleGroups.flatMap(({ media_type, category }) =>
      media_type === '电影' || media_type === '电视剧' ? [categoryOf(media_type, category)] : [],
    )
    expect(inspectRuleGroups(priorityRuleGroups, availableIds, categories)).toEqual({
      missing: [],
      warnings: [],
      scopes: [],
    })
  })

  it('recognizes active category names and legacy paths, with same-type names taking precedence', () => {
    const categories = [
      categoryOf('电视剧', '日番', ['TV', 'Anime']),
      categoryOf('电视剧', '历史', ['TV']),
      categoryOf('电视剧', 'TV', ['Other'], false),
      categoryOf('电影', '历史', ['Movies']),
      categoryOf('音乐', '现场', ['Live']),
    ]
    const groups = [
      { name: '通用' },
      { name: '动画', media_type: ' TV ', category: '日番' },
      { name: '旧多层路径', media_type: 'series', category: 'TV/Anime' },
      { name: '旧单层路径', media_type: 'Film', category: 'Movies' },
      { name: '同名', media_type: '电影', category: '历史' },
      { name: '音乐', media_type: 'MUSIC', category: '现场' },
      { name: '错类', media_type: 'movie', category: ' 日番 ' },
      { name: '停用', media_type: 'show', category: 'TV' },
      { name: '缺失', media_type: '电视剧', category: '已删除' },
    ]
    expect(inspectRuleGroups(groups, null, categories).scopes).toEqual([
      { groupName: '错类', code: 'categoryTypeMismatch', mediaType: 'movie', category: '日番' },
      { groupName: '停用', code: 'categoryUnavailable', mediaType: 'show', category: 'TV' },
      { groupName: '缺失', code: 'categoryUnavailable', mediaType: '电视剧', category: '已删除' },
    ])
  })

  it('only checks the media type when category paths are unavailable', () => {
    const groups = [
      { name: '未知类型', media_type: '动漫', category: '国漫' },
      { name: '未选类型', media_type: ' ', category: '日番' },
      { name: '旧路径', media_type: '电视剧', category: 'TV' },
    ]
    expect(inspectRuleGroups(groups, null).scopes).toEqual([
      { groupName: '未知类型', code: 'unknownMediaType', mediaType: '动漫', category: '国漫' },
      { groupName: '未选类型', code: 'categoryRequiresType', mediaType: '', category: '日番' },
    ])
  })

  it('reports each repeated literal once per tier and skips malformed and complex conditions', () => {
    const groups = [
      { name: '电影', rule_string: '4K & ! BLU & 4K & !BLU & 4K > HDR & !HDR > (4K | HDR) & HDR > !3D & !\t3D' },
      { name: '剧集', rule_string: '4K && 4K > filterMovie & FilterMovie > 123 & 123' },
    ]
    expect(inspectRuleGroups(groups, null).warnings).toEqual([
      { code: 'duplicateCondition', groupName: '电影', priority: 1, ruleId: '4K' },
      { code: 'duplicateCondition', groupName: '电影', priority: 1, ruleId: '!BLU' },
      { code: 'duplicateCondition', groupName: '电影', priority: 4, ruleId: '!3D' },
    ])
  })

  it('locates the first equivalent tier in the same group regardless of order or repeated conditions', () => {
    const groups = [
      { name: '电影', rule_string: '4K & HDR > HDR & 4K > (4K | HDR) > 4K & 4K & HDR' },
      { name: '剧集', rule_string: 'HDR & 4K > ! BLU & Foo > Foo & BLU > foo & !BLU > > Foo & !BLU' },
    ]
    expect(inspectRuleGroups(groups, null).warnings).toEqual([
      { code: 'duplicatePriority', groupName: '电影', priority: 2, previousPriority: 1 },
      { code: 'duplicateCondition', groupName: '电影', priority: 4, ruleId: '4K' },
      { code: 'duplicatePriority', groupName: '电影', priority: 4, previousPriority: 1 },
      { code: 'duplicatePriority', groupName: '剧集', priority: 6, previousPriority: 2 },
    ])
  })

  it('reports every affected tier in both movie groups when filterMovie is removed', () => {
    const remainingIds = new Set(availableIds)
    remainingIds.delete('filterMovie')
    expect(inspectRuleGroups(priorityRuleGroups, remainingIds).missing).toEqual([
      {
        ruleId: 'filterMovie',
        locations: [
          { groupName: '动画电影', priorities: [1, 2, 3, 4, 5, 6] },
          { groupName: '外语电影', priorities: [1, 2, 3, 4, 5, 6, 7, 8, 9] },
        ],
      },
    ])
  })

  it('checks complete operands in raw expressions without splitting historical IDs or shifting positions', () => {
    const groups = [{ name: '电影', rule_string: '!(BLU | Foo) & Foo > Old Name > !FilterMovie & (Foo | 4K)' }]
    expect(inspectRuleGroups(groups, availableIds).missing).toEqual([
      { ruleId: 'Foo', locations: [{ groupName: '电影', priorities: [1, 3] }] },
      { ruleId: 'FilterMovie', locations: [{ groupName: '电影', priorities: [3] }] },
    ])
    expect(inspectRuleGroups(groups, null).missing).toEqual([])
  })
})
