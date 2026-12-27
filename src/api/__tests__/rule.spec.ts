import {
  checkRuleDraft,
  getRuleDraft,
  listBuiltinRules,
  listFilterRuleGroups,
  parseCustomRuleDraft,
  parseRuleGroupDraft,
  saveRuleDraft,
} from '@/api/rule'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: { get: mocks.apiGet, post: mocks.apiPost },
}))

describe('rule API adapters', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset().mockResolvedValue(null)
    mocks.apiPost.mockReset().mockResolvedValue(null)
  })

  it('reads declared groups from built-in rules without requiring a name or keeping regex fields', async () => {
    mocks.apiGet.mockResolvedValueOnce({
      rules: [
        { id: 'A', include: ['pattern'], conflict_groups: ['edition', 'format'], source: 'builtin' },
        { id: 'B', exclude: [] },
        { id: 'C', conflict_groups: [null, 'format'] },
        { id: '' },
        null,
      ],
    })

    await expect(listBuiltinRules()).resolves.toEqual([
      { id: 'A', conflict_groups: ['edition', 'format'] },
      { id: 'B' },
      { id: 'C', conflict_groups: ['format'] },
    ])
    expect(mocks.apiGet).toHaveBeenCalledWith('rule/builtin', { feedback: 'silent' })
  })

  it('queries and narrows rule group analysis fields', async () => {
    mocks.apiGet.mockResolvedValueOnce({
      rule_groups: [{ name: '默认', rule_string: '4K', media_type: '电影', syntax_valid: true, usage: {} }, null],
    })

    await expect(listFilterRuleGroups()).resolves.toEqual([
      { name: '默认', rule_string: '4K', media_type: '电影', category: undefined },
    ])
    expect(mocks.apiGet).toHaveBeenCalledWith('rule/groups', { feedback: 'silent', params: { include_usage: false } })
  })

  it('rejects malformed complete import collections instead of dropping bad entries', () => {
    expect(() =>
      parseCustomRuleDraft([
        { id: 'A', name: 'A' },
        { id: null, name: '坏项' },
      ]),
    ).toThrow()
    expect(() =>
      parseRuleGroupDraft([
        { name: '组', rule_string: 'A' },
        { name: '', rule_string: 4 },
      ]),
    ).toThrow()
  })

  it('keeps missing and null historical expressions empty and preserves explicit conflict group removal', () => {
    expect(parseRuleGroupDraft([{ name: '未设置' }, { name: '空值', rule_string: null }])).toEqual([
      { name: '未设置', rule_string: undefined },
      { name: '空值', rule_string: undefined },
    ])
    const rule = { id: 'A', name: '规则一', conflict_groups: [] }
    expect(parseCustomRuleDraft([rule])).toEqual([rule])
  })

  it('checks both collections together and sends one collection per versioned write', async () => {
    const state = {
      revision: 'r1',
      custom_rules: [{ id: 'RULE1', name: '规则一', conflict_groups: ['resolution'], ignored: true }],
      rule_groups: [{ name: '默认', rule_string: '4K & RULE1', media_type: '电影' }],
    }
    const request = {
      revision: 'r1',
      custom_rules: [{ id: 'RULE1', original_id: 'RULE1', name: '规则一', conflict_groups: ['resolution'] }],
      rule_groups: [{ name: '默认', original_name: '默认', rule_string: '4K & RULE1', media_type: '电影' }],
    }
    const diagnostics = {
      revision: 'r1',
      fingerprint: 'fingerprint',
      conflicts: [],
      unknowns: [],
      complete: true,
    }
    mocks.apiGet.mockResolvedValueOnce(state)
    mocks.apiPost
      .mockResolvedValueOnce(diagnostics)
      .mockResolvedValueOnce({ ...state, revision: 'r2', diagnostics })
      .mockResolvedValueOnce({ ...state, revision: 'r3', diagnostics })

    await expect(getRuleDraft()).resolves.toEqual({
      revision: 'r1',
      custom_rules: [{ id: 'RULE1', name: '规则一', conflict_groups: ['resolution'] }],
      rule_groups: [{ name: '默认', rule_string: '4K & RULE1', media_type: '电影', category: undefined }],
    })
    await expect(checkRuleDraft(request)).resolves.toEqual(diagnostics)
    const customSave = { revision: request.revision, custom_rules: request.custom_rules }
    const groupSave = { revision: 'r2', rule_groups: request.rule_groups }
    await expect(saveRuleDraft(customSave)).resolves.toEqual({
      revision: 'r2',
      custom_rules: [{ id: 'RULE1', name: '规则一', conflict_groups: ['resolution'] }],
      rule_groups: [{ name: '默认', rule_string: '4K & RULE1', media_type: '电影', category: undefined }],
      diagnostics,
    })

    await expect(saveRuleDraft(groupSave)).resolves.toMatchObject({ revision: 'r3', diagnostics })

    expect(mocks.apiGet).toHaveBeenCalledWith('rule/draft', { feedback: 'silent' })
    expect(mocks.apiPost.mock.calls).toEqual([
      ['rule/draft/check', request, { feedback: 'silent' }],
      ['rule/draft/save', customSave, { feedback: 'silent' }],
      ['rule/draft/save', groupSave, { feedback: 'silent' }],
    ])
  })
})
