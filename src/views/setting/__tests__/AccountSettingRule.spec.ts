import AccountSettingRule from '@/views/setting/AccountSettingRule.vue'
import { ApiRequestError } from '@/api/client'
import type { RuleDraftAnalysis } from '@/api/rule'
import userEvent from '@testing-library/user-event'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { priorityCustomRuleIds, priorityRuleGroups } from '@tests/support/fixtures/filterRuleGroups'
import { innerFilterRules } from '@/api/constants'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiDelete: vi.fn(),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  copyToClipboard: vi.fn(),
  openSharedDialog: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  useSilentSettingRefresh: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: createDataApiMock({
    delete: mocks.apiDelete,
    get: mocks.apiGet,
    post: mocks.apiPost,
    put: mocks.apiPut,
  }),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, success: mocks.toastSuccess, warning: mocks.toastWarning }),
}))
vi.mock('@/@core/utils/navigator', () => ({ copyToClipboard: mocks.copyToClipboard }))
vi.mock('@/composables/useSharedDialog', () => ({ openSharedDialog: mocks.openSharedDialog }))
vi.mock('@/composables/useSilentSettingRefresh', () => ({ useSilentSettingRefresh: mocks.useSilentSettingRefresh }))

vi.mock('@/components/cards/CustomRuleCard.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      name: 'CustomRuleCardStub',
      props: { rule: { type: Object, required: true }, disabled: Boolean },
      emits: ['close', 'change'],
      setup(props, { emit }) {
        return () => {
          const rule = props.rule as { id: string; name: string }
          return h('section', { 'aria-label': 'custom-' + rule.id, inert: props.disabled }, [
            h('span', {}, rule.id + ' / ' + rule.name),
            h('input', {
              'aria-label': 'custom-id-' + rule.id,
              value: rule.id,
              disabled: props.disabled,
              onInput: event => {
                if (!props.disabled) emit('change', { ...rule, id: (event.target as HTMLInputElement).value }, rule.id)
              },
            }),
            h('input', {
              'aria-label': 'custom-name-' + rule.id,
              value: rule.name,
              disabled: props.disabled,
              onInput: event => {
                if (!props.disabled)
                  emit('change', { ...rule, name: (event.target as HTMLInputElement).value }, rule.id)
              },
            }),
            h(
              'button',
              {
                'aria-label': 'remove-custom-' + rule.id,
                disabled: props.disabled,
                onClick: () => emit('close'),
              },
              'remove',
            ),
          ])
        }
      },
    }),
  }
})

vi.mock('@/components/cards/FilterRuleGroupCard.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      name: 'FilterRuleGroupCardStub',
      props: { group: { type: Object, required: true }, disabled: Boolean },
      emits: ['close', 'change'],
      setup(props, { emit }) {
        return () => {
          const group = props.group as { name: string; rule_string?: string }
          return h('section', { 'aria-label': 'group-' + group.name, inert: props.disabled }, [
            h('span', {}, group.name),
            h('input', {
              'aria-label': 'group-name-' + group.name,
              value: group.name,
              disabled: props.disabled,
              onInput: event => {
                if (!props.disabled)
                  emit('change', { ...group, name: (event.target as HTMLInputElement).value }, group.name)
              },
            }),
            h('input', {
              'aria-label': 'group-expression-' + group.name,
              value: group.rule_string ?? '',
              disabled: props.disabled,
              onInput: event => {
                if (!props.disabled) {
                  emit('change', { ...group, rule_string: (event.target as HTMLInputElement).value }, group.name)
                }
              },
            }),
            h(
              'button',
              {
                'aria-label': 'remove-group-' + group.name,
                disabled: props.disabled,
                onClick: () => emit('close'),
              },
              'remove',
            ),
          ])
        }
      },
    }),
  }
})

vi.mock('vuedraggable', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      name: 'DraggableStub',
      props: { modelValue: { type: Array, default: () => [] }, disabled: Boolean },
      emits: ['update:modelValue'],
      setup(props, { emit, slots }) {
        const reverse = () => {
          if (!props.disabled) emit('update:modelValue', [...props.modelValue].reverse())
        }
        return () => {
          const items = props.modelValue as Array<{ name?: string }>
          return h('div', [
            h(
              'button',
              {
                'aria-label': 'reverse-' + (items[0]?.name ?? 'empty'),
                disabled: props.disabled,
                onClick: reverse,
              },
              'reverse',
            ),
            ...items.map(element => slots.item?.({ element })),
          ])
        }
      },
    }),
  }
})

const customRulesFixture = [
  { id: 'RULE1', name: '规则1', include: 'WEB-DL' },
  { id: 'RULE3', name: '规则3', exclude: 'CAM' },
]
const groupsFixture = [
  { name: '规则组1', rule_string: 'RULE1', media_type: '电影', category: '' },
  { name: '规则组3', rule_string: 'RULE3', media_type: '', category: '' },
]
const clearAnalysis = {
  revision: 'revision-1',
  fingerprint: 'fingerprint-1',
  conflicts: [],
  unknowns: [],
  complete: true,
}

function mockLoadedRules(groups = groupsFixture) {
  let revision = 1
  let persistedCustomRules: Array<Record<string, unknown>> = structuredClone(customRulesFixture)
  let persistedGroups: Array<Record<string, unknown>> = structuredClone(groups)
  mocks.apiGet.mockImplementation((endpoint: string) => {
    if (endpoint === 'media/classification/policy') {
      return { categories: [{ media_type: '电影', name: '华语', path: ['Movies'], enabled: true }] }
    }
    if (endpoint === 'media/category') return { 电影: ['华语'] }
    if (endpoint === 'rule/builtin') {
      return { rules: innerFilterRules.filter(rule => !rule.value.startsWith('!')).map(rule => ({ id: rule.value })) }
    }
    if (endpoint === 'rule/draft') {
      return {
        revision: 'revision-' + revision,
        custom_rules: structuredClone(persistedCustomRules),
        rule_groups: structuredClone(persistedGroups),
      }
    }
    if (endpoint === 'system/setting/TorrentsPriority') return { success: true, data: { value: ['site', 'seeder'] } }
    throw new Error('Unexpected GET ' + endpoint)
  })
  mocks.apiDelete.mockResolvedValue({ success: true })
  mocks.apiPost.mockImplementation((endpoint: string, payload?: Record<string, unknown>) => {
    if (endpoint === 'rule/draft/check') return { ...clearAnalysis, revision: 'revision-' + revision }
    if (endpoint === 'rule/draft/save') {
      const savedRules = Array.isArray(payload?.custom_rules)
        ? (payload.custom_rules as Array<Record<string, unknown>>)
        : structuredClone(persistedCustomRules)
      const savedGroups = Array.isArray(payload?.rule_groups)
        ? (payload.rule_groups as Array<Record<string, unknown>>)
        : structuredClone(persistedGroups)
      const idChanges = new Map<string, string>()
      for (const rule of savedRules) {
        if (typeof rule.original_id === 'string' && typeof rule.id === 'string' && rule.original_id !== rule.id) {
          idChanges.set(rule.original_id, rule.id)
        }
      }
      const custom_rules = savedRules.map(rule => {
        const { original_id, ...savedRule } = rule
        void original_id
        return savedRule
      })
      const rule_groups = savedGroups.map(group => {
        const { original_name, ...savedGroup } = group
        void original_name
        return {
          ...savedGroup,
          rule_string:
            typeof savedGroup.rule_string === 'string'
              ? savedGroup.rule_string.replace(/[A-Za-z0-9]+/g, token => idChanges.get(token) ?? token)
              : savedGroup.rule_string,
        }
      })
      persistedCustomRules = custom_rules
      persistedGroups = rule_groups
      revision += 1
      return {
        revision: 'revision-' + revision,
        custom_rules: structuredClone(custom_rules),
        rule_groups: structuredClone(rule_groups),
        diagnostics: { ...clearAnalysis, revision: 'revision-' + revision },
      }
    }
    return { success: true }
  })
  mocks.apiPut.mockResolvedValue({ success: true })
}

async function renderRuleSettings() {
  return renderWithProviders(AccountSettingRule)
}

function getCard(title: string) {
  const card = screen.getByText(title).closest('.v-card')
  expect(card).not.toBeNull()
  return within(card as HTMLElement)
}

function getCommandButtons(title: string) {
  const card = getCard(title)
  return [
    card.getByRole('button', { name: '添加' }),
    card.getByRole('button', { name: '导入' }),
    card.getByRole('button', { name: '分享' }),
    card.getByRole('button', { name: '清空' }),
  ] as HTMLButtonElement[]
}

function getImportSave(callIndex: number) {
  return mocks.openSharedDialog.mock.calls[callIndex]?.[2]?.save as (type: string, value: { value: string }) => void
}

describe('AccountSettingRule', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.apiDelete.mockReset()
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.apiPut.mockReset()
    mocks.copyToClipboard.mockReset()
    mocks.openSharedDialog.mockReset()
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.toastWarning.mockReset()
    mocks.useSilentSettingRefresh.mockReset()
    mocks.copyToClipboard.mockResolvedValue(true)
    mockLoadedRules()
  })

  it('loads a consistent rule snapshot, priority, and follows active refresh state', async () => {
    const { rerender } = await renderRuleSettings()

    expect(await screen.findByText('RULE1 / 规则1')).toBeInTheDocument()
    expect(screen.getByText('规则组1')).toBeInTheDocument()
    expect(screen.getByLabelText('当前使用下载优先规则')).toHaveValue('site, seeder')
    expect(mocks.apiGet).toHaveBeenCalledWith('rule/draft')
    expect(mocks.apiGet).toHaveBeenCalledWith('rule/builtin')

    const refreshOptions = mocks.useSilentSettingRefresh.mock.calls[0]?.[1]
    expect(refreshOptions.active.value).toBe(true)
    await rerender({ active: false })
    expect(refreshOptions.active.value).toBe(false)
  })

  it('waits for the initial snapshot but allows edits when built-in metadata is unavailable', async () => {
    const user = userEvent.setup()
    let resolveDraft!: (value: unknown) => void
    const pendingDraft = new Promise<unknown>(resolve => (resolveDraft = resolve))
    mocks.apiGet.mockImplementation((endpoint: string) => {
      if (endpoint === 'rule/draft') return pendingDraft
      if (endpoint === 'rule/builtin') throw new Error('Unavailable')
      if (endpoint === 'media/classification/policy') throw new Error('Unavailable')
      if (endpoint === 'media/category') return { 电影: ['华语'] }
      if (endpoint === 'system/setting/TorrentsPriority') return { value: [] }
      throw new Error('Unexpected GET ' + endpoint)
    })

    await renderRuleSettings()

    const customButtons = getCommandButtons('自定义规则')
    customButtons.forEach(button => expect(button).toBeDisabled())
    const groups = getCard('优先级规则组')
    expect(groups.getByRole('button', { name: '检查互斥与冲突' })).toBeDisabled()
    expect(groups.getByRole('button', { name: '保存优先级规则组' })).toBeDisabled()
    expect(getCard('自定义规则').getByRole('button', { name: '保存自定义规则' })).toBeDisabled()
    getCommandButtons('优先级规则组').forEach(button => expect(button).toBeDisabled())
    await user.click(customButtons[0])
    expect(screen.queryByText(/RULE\d+ \/ 规则\d+/)).not.toBeInTheDocument()

    resolveDraft({
      revision: 'revision-1',
      custom_rules: structuredClone(customRulesFixture),
      rule_groups: [{ name: '内置规则', rule_string: '4K & HDR', media_type: '电影', category: 'Movies' }],
    })
    await screen.findByText('RULE1 / 规则1')

    await user.click(getCommandButtons('自定义规则')[0])
    expect(screen.getByText('RULE4 / 规则4')).toBeInTheDocument()
    await user.click(groups.getByRole('button', { name: '检查互斥与冲突' }))
    expect(mocks.apiPost).toHaveBeenCalledWith('rule/draft/check', expect.anything())
    expect(groups.queryByText(/缺失的规则/)).not.toBeInTheDocument()
    expect(mocks.apiGet).toHaveBeenCalledWith('media/category')
    expect(groups.queryByText(/适用范围提示/)).not.toBeInTheDocument()
  })

  it('saves custom rules and rule groups with separate complete requests', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')

    await fireEvent.update(screen.getByLabelText('custom-id-RULE1'), 'RULE2')
    await fireEvent.update(screen.getByLabelText('custom-name-RULE2'), '规则二')
    await fireEvent.update(screen.getByLabelText('group-name-规则组1'), '规则组一')
    await user.click(screen.getByRole('button', { name: 'remove-group-规则组3' }))
    await user.click(screen.getByRole('button', { name: 'reverse-规则二' }))
    await user.click(getCard('自定义规则').getByRole('button', { name: '保存自定义规则' }))

    expect(mocks.apiPost).toHaveBeenCalledWith('rule/draft/save', {
      revision: 'revision-1',
      custom_rules: expect.arrayContaining([
        expect.objectContaining({ id: 'RULE2', name: '规则二', original_id: 'RULE1' }),
      ]),
    })
    expect(mocks.apiPost.mock.calls[0][1]).not.toHaveProperty('rule_groups')
    expect(screen.getByLabelText('group-name-规则组一')).toBeInTheDocument()
    await user.click(getCard('优先级规则组').getByRole('button', { name: '保存优先级规则组' }))
    expect(mocks.apiPost).toHaveBeenNthCalledWith(2, 'rule/draft/save', {
      revision: 'revision-2',
      rule_groups: [
        { name: '规则组一', rule_string: 'RULE2', media_type: '电影', category: '', original_name: '规则组1' },
      ],
    })
    await user.click(screen.getByRole('button', { name: 'remove-custom-RULE3' }))
    await user.click(getCard('自定义规则').getByRole('button', { name: '保存自定义规则' }))
    expect(mocks.apiPost).toHaveBeenNthCalledWith(3, 'rule/draft/save', {
      revision: 'revision-3',
      custom_rules: expect.arrayContaining([expect.objectContaining({ id: 'RULE2', name: '规则二' })]),
    })
    expect(mocks.apiDelete).not.toHaveBeenCalled()
    expect(mocks.apiPut).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).toHaveBeenNthCalledWith(1, '自定义规则保存成功')
    expect(mocks.toastSuccess).toHaveBeenNthCalledWith(2, '优先级规则组保存成功')
  })

  it('skips reserved IDs and group names when creating rows and keeps deletions local', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')

    await fireEvent.update(screen.getByLabelText('custom-id-RULE3'), 'RENAMED')
    await fireEvent.update(screen.getByLabelText('group-name-规则组3'), '已改名')
    await user.click(getCommandButtons('自定义规则')[0])
    expect(screen.getByText('RULE4 / 规则4')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'remove-custom-RULE1' }))
    expect(screen.queryByText('RULE1 / 规则1')).not.toBeInTheDocument()

    await user.click(getCommandButtons('优先级规则组')[0])
    expect(screen.getByText('规则组4')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'remove-group-规则组1' }))
    expect(screen.queryByText('规则组1')).not.toBeInTheDocument()
    expect(mocks.apiDelete).not.toHaveBeenCalled()
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('updates complete ID tokens across edited groups through successive renames and a revert', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')

    await user.click(getCommandButtons('自定义规则')[1])
    getImportSave(0)('custom', { value: JSON.stringify([{ id: 'RULE10', name: '长 ID' }]) })
    await fireEvent.update(screen.getByLabelText('group-name-规则组1'), '自定义编辑')
    await fireEvent.update(screen.getByLabelText('group-expression-自定义编辑'), ' ! RULE1 & RULE10 > RULE1 ')
    await fireEvent.update(screen.getByLabelText('group-expression-规则组3'), 'RULE1 | RULE3')
    await fireEvent.update(screen.getByLabelText('custom-id-RULE1'), 'A1')
    await fireEvent.update(screen.getByLabelText('custom-id-A1'), 'B2')
    expect(screen.getByLabelText('group-expression-自定义编辑')).toHaveValue(' ! B2 & RULE10 > B2 ')
    expect(screen.getByLabelText('group-expression-规则组3')).toHaveValue('B2 | RULE3')
    await fireEvent.update(screen.getByLabelText('custom-id-B2'), 'RULE1')
    expect(screen.getByLabelText('group-expression-自定义编辑')).toHaveValue(' ! RULE1 & RULE10 > RULE1 ')
    expect(screen.getByLabelText('group-expression-规则组3')).toHaveValue('RULE1 | RULE3')
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('checks an unsaved rule together with its group but requires the rule to be saved first', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')
    await user.click(getCommandButtons('自定义规则')[0])
    await fireEvent.update(screen.getByLabelText('group-expression-规则组1'), 'RULE4 & RULE1')
    const groups = getCard('优先级规则组')
    const saveGroups = groups.getByRole('button', { name: '保存优先级规则组' })
    await user.click(saveGroups)
    expect(mocks.apiPost).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringMatching(/RULE4.*先保存自定义规则/))

    await user.click(groups.getByRole('button', { name: '检查互斥与冲突' }))
    expect(mocks.apiPost).toHaveBeenCalledWith(
      'rule/draft/check',
      expect.objectContaining({
        custom_rules: expect.arrayContaining([expect.objectContaining({ id: 'RULE4' })]),
        rule_groups: expect.arrayContaining([expect.objectContaining({ rule_string: 'RULE4 & RULE1' })]),
      }),
    )
    await user.click(getCard('自定义规则').getByRole('button', { name: '保存自定义规则' }))
    expect(groups.queryByText(/未发现冲突/)).not.toBeInTheDocument()
    await user.click(saveGroups)
    expect(mocks.apiPost).toHaveBeenNthCalledWith(3, 'rule/draft/save', {
      revision: 'revision-2',
      rule_groups: expect.arrayContaining([expect.objectContaining({ rule_string: 'RULE4 & RULE1' })]),
    })
  })

  it('rejects a same-batch custom ID swap because original IDs stay reserved', async () => {
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')

    await fireEvent.update(screen.getByLabelText('custom-id-RULE3'), 'RULE1')
    await fireEvent.update(screen.getByLabelText('custom-id-RULE1'), 'RULE3')
    expect(mocks.toastError).toHaveBeenCalled()
    expect(screen.getByText('RULE1 / 规则1')).toBeVisible()
    expect(screen.getByText('RULE3 / 规则3')).toBeVisible()
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('reuses an unclaimed original custom rule ID when the deleted rule is imported again', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')

    await user.click(screen.getByRole('button', { name: 'remove-custom-RULE1' }))
    await user.click(getCommandButtons('自定义规则')[1])
    getImportSave(0)('custom', {
      value: JSON.stringify([{ id: 'RULE1', name: '重建规则', conflict_groups: ['audio'], ignored: true }]),
    })
    expect(await screen.findByText('RULE1 / 重建规则')).toBeInTheDocument()
    await user.click(getCard('自定义规则').getByRole('button', { name: '保存自定义规则' }))

    expect(mocks.apiPost).toHaveBeenCalledWith(
      'rule/draft/save',
      expect.objectContaining({
        custom_rules: expect.arrayContaining([
          expect.objectContaining({ id: 'RULE1', name: '重建规则', original_id: 'RULE1', conflict_groups: ['audio'] }),
        ]),
      }),
    )
    expect(mocks.apiPost.mock.calls[0][1]).not.toHaveProperty('rule_groups')
  })

  it('blocks importing an original custom ID still reserved by a renamed row', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')

    await fireEvent.update(screen.getByLabelText('custom-id-RULE1'), 'RULE2')
    await user.click(getCommandButtons('自定义规则')[1])
    getImportSave(0)('custom', { value: JSON.stringify([{ id: 'RULE1', name: '新规则' }]) })
    expect(screen.queryByText('RULE1 / 新规则')).not.toBeInTheDocument()
    expect(mocks.toastError).toHaveBeenCalled()
    await user.click(getCard('自定义规则').getByRole('button', { name: '保存自定义规则' }))

    const request = mocks.apiPost.mock.calls.find(([endpoint]) => endpoint === 'rule/draft/save')?.[1]
    expect(request.custom_rules).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'RULE2', original_id: 'RULE1' })]),
    )
    expect(request).not.toHaveProperty('rule_groups')
  })

  it('reuses an unclaimed original group name when the deleted group is imported again', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('规则组1')

    await user.click(screen.getByRole('button', { name: 'remove-group-规则组1' }))
    await user.click(getCommandButtons('优先级规则组')[1])
    getImportSave(0)('group', {
      value: JSON.stringify([{ name: '规则组1', rule_string: 'RULE3', media_type: '电影', unexpected: true }]),
    })
    await screen.findByText('规则组1')
    await user.click(getCard('优先级规则组').getByRole('button', { name: '保存优先级规则组' }))

    expect(mocks.apiPost).toHaveBeenCalledWith(
      'rule/draft/save',
      expect.objectContaining({
        rule_groups: expect.arrayContaining([
          expect.objectContaining({ name: '规则组1', rule_string: 'RULE3', original_name: '规则组1' }),
        ]),
      }),
    )
  })

  it('blocks importing a group name reserved by a renamed group', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('规则组1')

    await fireEvent.update(screen.getByLabelText('group-name-规则组1'), '新组名')
    await user.click(getCommandButtons('优先级规则组')[1])
    getImportSave(0)('group', { value: JSON.stringify([{ name: '规则组1', rule_string: 'RULE3' }]) })
    expect(screen.queryByLabelText('group-name-规则组1')).not.toBeInTheDocument()
    expect(mocks.toastError).toHaveBeenCalled()
    await user.click(getCard('优先级规则组').getByRole('button', { name: '保存优先级规则组' }))

    const request = mocks.apiPost.mock.calls.find(([endpoint]) => endpoint === 'rule/draft/save')?.[1]
    expect(request.rule_groups).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: '新组名', original_name: '规则组1' })]),
    )
    expect(request).not.toHaveProperty('custom_rules')
  })

  it('rejects same-batch group name swaps while preserving the original rows', async () => {
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')

    await fireEvent.update(screen.getByLabelText('group-name-规则组1'), '规则组3')
    expect(mocks.toastError).toHaveBeenCalled()
    expect(screen.getByText('规则组1')).toBeVisible()
    expect(screen.getByText('规则组3')).toBeVisible()
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('blocks invalid identifiers and rejects duplicate IDs while editing', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')
    const save = getCard('自定义规则').getByRole('button', { name: '保存自定义规则' })

    await fireEvent.update(screen.getByLabelText('custom-id-RULE1'), '')
    await user.click(save)
    expect(mocks.toastError).toHaveBeenCalledWith('规则 ID 须为 64 个字符以内的字母和数字，且至少含一个英文字母。')

    await fireEvent.update(screen.getByLabelText('custom-id-'), 'RULE3')
    expect(mocks.toastError).toHaveBeenCalledWith('此规则 ID 已被其他规则或内置规则占用。')
    expect(screen.getByText('/ 规则1')).toBeVisible()
    await user.click(save)
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('saves a Python regex and numeric limits while the other editor contains an unfinished expression', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('规则组1')

    const rule = {
      id: 'RULE9',
      name: '规则9',
      include: '(?i)HDR',
      size_range: '500',
      seeders: '1-10',
      conflict_groups: ['resolution'],
    }
    await fireEvent.update(screen.getByLabelText('group-expression-规则组1'), 'RULE1 &')
    await user.click(getCommandButtons('自定义规则')[1])
    getImportSave(0)('custom', {
      value: JSON.stringify([{ ...rule, unexpected: 'ignored' }]),
    })
    expect(await screen.findByText('RULE9 / 规则9')).toBeInTheDocument()
    expect(mocks.apiPost).not.toHaveBeenCalled()
    await user.click(getCard('自定义规则').getByRole('button', { name: '保存自定义规则' }))

    expect(mocks.apiPost).toHaveBeenCalledTimes(1)
    expect(mocks.apiPost).toHaveBeenCalledWith('rule/draft/save', {
      revision: 'revision-1',
      custom_rules: expect.arrayContaining([expect.objectContaining(rule)]),
    })
    expect(mocks.apiPost.mock.calls[0][1].custom_rules.at(-1)).not.toHaveProperty('unexpected')
    expect(screen.getByLabelText('group-expression-规则组1')).toHaveValue('RULE1 &')
    expect(screen.queryByText(/未发现冲突/)).not.toBeInTheDocument()
  })

  it('flags reversed seeder bounds locally and blocks the write', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('规则组1')
    await user.click(getCommandButtons('自定义规则')[1])
    getImportSave(0)('custom', { value: JSON.stringify([{ id: 'RULE9', name: '人数', seeders: '10-1' }]) })
    expect(await screen.findByText(/做种人数/)).toBeVisible()
    await user.click(getCard('自定义规则').getByRole('button', { name: '保存自定义规则' }))
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('做种人数'))
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('keeps missing references local until the imported rules are available', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('规则组1')
    const groups = getCard('优先级规则组')
    const check = groups.getByRole('button', { name: '检查互斥与冲突' })
    const save = groups.getByRole('button', { name: '保存优先级规则组' })
    await user.click(getCommandButtons('优先级规则组')[1])
    getImportSave(0)('group', { value: JSON.stringify(priorityRuleGroups) })
    await user.click(check)
    expect(groups.getByText('filterMovie')).toBeVisible()
    expect(groups.getByText('动画电影 · P1, P2, P3, P4, P5, P6')).toBeVisible()
    expect(groups.getByText('外语电影 · P1, P2, P3, P4, P5, P6, P7, P8, P9')).toBeVisible()
    expect(groups.getByText('filterSeries')).toBeVisible()
    await user.click(save)
    expect(mocks.apiPost).not.toHaveBeenCalled()

    await user.click(getCommandButtons('自定义规则')[1])
    getImportSave(1)('custom', { value: JSON.stringify(priorityCustomRuleIds.map(id => ({ id, name: id }))) })
    expect(await groups.findByText(/草稿已变化/)).toBeVisible()
    expect(groups.queryByText('filterMovie')).not.toBeInTheDocument()
    await user.click(getCard('自定义规则').getByRole('button', { name: '保存自定义规则' }))
    await user.click(check)
    await user.click(save)
    expect(mocks.apiPost.mock.calls.map(([endpoint]) => endpoint)).toEqual([
      'rule/draft/save',
      'rule/draft/check',
      'rule/draft/save',
    ])
    expect(mocks.apiPost.mock.calls[0][1].custom_rules).toEqual(
      expect.arrayContaining(priorityCustomRuleIds.map(id => expect.objectContaining({ id }))),
    )
    expect(mocks.apiPost.mock.calls[1][1].rule_groups.slice(groupsFixture.length)).toEqual(priorityRuleGroups)
    expect(mocks.apiPost.mock.calls[2][1]).toEqual({
      revision: 'revision-2',
      rule_groups: expect.arrayContaining(priorityRuleGroups.map(group => expect.objectContaining(group))),
    })
    expect(mocks.apiPost.mock.calls[2][1]).not.toHaveProperty('custom_rules')
  })

  it('allows unchanged historical references and blocks deleting a saved referenced rule', async () => {
    const user = userEvent.setup()
    mockLoadedRules([{ ...groupsFixture[0], rule_string: 'HISTORICAL & RULE1 > ! BLU & !BLU' }])
    await renderRuleSettings()
    await fireEvent.update(await screen.findByLabelText('group-name-规则组1'), '旧组')
    const groups = getCard('优先级规则组')
    await user.click(groups.getByRole('button', { name: '检查互斥与冲突' }))
    expect(groups.getByText(/原有规则组仍引用/)).toBeVisible()
    expect(groups.getByText('旧组 · P1')).toBeVisible()
    expect(mocks.apiPost).toHaveBeenCalledWith('rule/draft/check', expect.anything())
    await user.click(screen.getByRole('button', { name: 'remove-custom-RULE1' }))
    await user.click(getCard('自定义规则').getByRole('button', { name: '保存自定义规则' }))
    expect(groups.getByText('RULE1')).toBeVisible()
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringMatching(/仍引用 RULE1.*最后删除旧规则/))
    expect(groups.getByText(/请补齐或移除引用/)).toBeVisible()
    expect(groups.getByText(/条件 !BLU 重复出现/)).toBeVisible()
    expect(groups.queryByText(/仍可保存/)).not.toBeInTheDocument()
    expect(mocks.apiPost).toHaveBeenCalledTimes(1)
  })

  it('imports only contract fields and rejects malformed imports before adding rows', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('规则组1')

    await user.click(getCommandButtons('自定义规则')[1])
    getImportSave(0)('custom', { value: '{bad json' })
    expect(mocks.toastError).toHaveBeenCalledWith('导入规则失败！无法解析输入的数据！')
    getImportSave(0)('unknown', { value: JSON.stringify([{ id: 'RULE9', name: '未知类型' }]) })
    expect(mocks.toastError).toHaveBeenCalledWith('导入规则失败！未知的数据类型！')
    getImportSave(0)('custom', { value: JSON.stringify([{ name: '缺少ID' }]) })
    expect(mocks.toastError).toHaveBeenCalledWith('导入规则失败！无法解析输入的数据！')
    getImportSave(0)('custom', { value: JSON.stringify([{ id: 9, name: '无效ID类型' }]) })
    expect(mocks.toastError).toHaveBeenCalledWith('导入规则失败！无法解析输入的数据！')
    expect(screen.queryByText('9 / 无效ID类型')).not.toBeInTheDocument()

    await user.click(getCommandButtons('优先级规则组')[1])
    getImportSave(1)('group', { value: JSON.stringify([{ id: 'RULE1', name: '不合法规则组' }]) })
    expect(mocks.toastError).toHaveBeenCalledWith('导入失败！发现有规则存在相同ID，可能属于自定义规则！')
    getImportSave(1)('group', { value: JSON.stringify([{ name: 4, rule_string: 'RULE1' }]) })
    expect(mocks.toastError).toHaveBeenCalledWith('导入规则失败！无法解析输入的数据！')
    expect(screen.queryByText('4')).not.toBeInTheDocument()
  })

  it('reclaims original identities when restoring shared collections after clearing both editors', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')

    await user.click(getCommandButtons('自定义规则')[2])
    await waitFor(() => expect(mocks.copyToClipboard).toHaveBeenCalledWith(JSON.stringify(customRulesFixture)))
    await user.click(getCommandButtons('自定义规则')[3])
    expect(screen.queryByText('RULE1 / 规则1')).not.toBeInTheDocument()

    await user.click(getCommandButtons('优先级规则组')[2])
    await waitFor(() => expect(mocks.copyToClipboard).toHaveBeenLastCalledWith(JSON.stringify(groupsFixture)))
    await user.click(getCommandButtons('优先级规则组')[3])
    expect(screen.queryByText('规则组1')).not.toBeInTheDocument()
    await user.click(getCommandButtons('自定义规则')[1])
    getImportSave(0)('custom', { value: JSON.stringify(customRulesFixture) })
    await user.click(getCommandButtons('优先级规则组')[1])
    getImportSave(1)('group', { value: JSON.stringify(groupsFixture) })
    expect(mocks.apiPost).not.toHaveBeenCalled()
    await user.click(getCard('优先级规则组').getByRole('button', { name: '检查互斥与冲突' }))
    expect(mocks.apiPost).toHaveBeenCalledWith('rule/draft/check', {
      revision: 'revision-1',
      custom_rules: customRulesFixture.map(rule => ({ ...rule, original_id: rule.id })),
      rule_groups: groupsFixture.map(group => ({ ...group, original_name: group.name })),
    })
  })

  it('shows scope warnings while editing and saves the group side independently', async () => {
    const user = userEvent.setup()
    const group = { ...groupsFixture[0], media_type: '电视剧', category: '华语' }
    mockLoadedRules([group])
    await renderRuleSettings()
    await screen.findByText(group.name)
    const groups = getCard('优先级规则组')
    expect(groups.getByText(/分类“华语”仅在其他媒体类型下启用/)).toBeVisible()
    await user.click(groups.getByRole('button', { name: '保存优先级规则组' }))
    expect(mocks.apiPost).toHaveBeenCalledWith(
      'rule/draft/save',
      expect.objectContaining({ rule_groups: [{ ...group, original_name: group.name }] }),
    )
    expect(groups.getByText(/分类“华语”仅在其他媒体类型下启用/)).toBeVisible()
    expect(groups.queryByText(/未发现冲突/)).not.toBeInTheDocument()
    await fireEvent.update(screen.getByLabelText('group-name-规则组1'), '改名')
    expect(groups.getByText(/分类“华语”仅在其他媒体类型下启用/)).toBeVisible()
    await user.click(groups.getByRole('button', { name: '检查互斥与冲突' }))
    const alert = groups.getByRole('alert')
    expect(alert).toHaveTextContent('改名')
    expect(alert).toHaveTextContent('电视剧')
  })

  it.each([
    { expression: '4K & 4K > 1080P', priority: 1, warning: /条件 4K 重复出现/ },
    { expression: '4K & HDR > HDR & 4K', priority: 2, warning: /与 P1 重复/ },
  ])('warns without rewriting or blocking a save for $expression', async ({ expression, priority, warning }) => {
    const user = userEvent.setup()
    const group = { ...groupsFixture[0], rule_string: expression }
    mockLoadedRules([group])
    await renderRuleSettings()
    await screen.findByText(group.name)
    const groups = getCard('优先级规则组')
    expect(groups.getByText(warning)).toBeVisible()
    await user.click(groups.getByRole('button', { name: '检查互斥与冲突' }))
    expect(groups.getByText('规则组1 · P' + priority)).toBeVisible()
    expect(groups.getByText(warning)).toBeVisible()
    await user.click(groups.getByRole('button', { name: '保存优先级规则组' }))
    expect(mocks.apiPost).toHaveBeenLastCalledWith(
      'rule/draft/save',
      expect.objectContaining({
        rule_groups: [{ ...group, original_name: group.name }],
      }),
    )
    expect(groups.getByText(warning)).toBeVisible()
    await fireEvent.update(screen.getByLabelText('group-name-规则组1'), '新名字')
    expect(groups.getByText(warning)).toBeVisible()
    expect(groups.getByText(/草稿已变化/)).toBeVisible()
  })

  it('shows backend shadow warnings without local cross-priority shadow analysis', async () => {
    const user = userEvent.setup()
    mockLoadedRules([
      { ...groupsFixture[0], rule_string: '4K > 4K > 4K & HDR > 4K & (HDR | H265)' },
      { ...groupsFixture[1], rule_string: '(4K | HDR) > HDR > 4K & 4K' },
    ])
    const covered = { code: 'rule_logic_shadowed', group_name: '电影' }
    mocks.apiPost.mockResolvedValueOnce({
      ...clearAnalysis,
      warnings: [
        { ...covered, priority: 2, message: '重复档被覆盖' },
        { ...covered, priority: 3, message: '简单条件被覆盖' },
        { ...covered, priority: 4, message: '复杂条件被覆盖' },
        { ...covered, group_name: '规则组3', priority: 2, message: '其他组的同档被覆盖' },
        { ...covered, group_name: '规则组3', priority: 3, message: '含重复条件的档位被覆盖' },
        { code: 'rule_chain_conflict', group_name: '电影', priority: 2, message: '与前置组冲突' },
      ],
    })
    await renderRuleSettings()
    await fireEvent.update(await screen.findByLabelText('group-name-规则组1'), ' 电影 ')
    const groups = getCard('优先级规则组')
    expect(groups.getByText(/与 P1 重复/)).toBeVisible()
    expect(groups.queryByText(/遮蔽|被覆盖/)).not.toBeInTheDocument()
    expect(mocks.apiPost).not.toHaveBeenCalled()
    await user.click(groups.getByRole('button', { name: '检查互斥与冲突' }))
    expect(await groups.findByText('复杂条件被覆盖')).toBeVisible()
    expect(groups.getByText(/与 P1 重复/)).toBeVisible()
    expect(groups.queryByText('重复档被覆盖')).not.toBeInTheDocument()
    expect(groups.getByText('简单条件被覆盖')).toBeVisible()
    expect(groups.getByText('其他组的同档被覆盖')).toBeVisible()
    expect(groups.getByText('含重复条件的档位被覆盖')).toBeVisible()
    expect(groups.getByText('与前置组冲突')).toBeVisible()
  })

  it('simulates the selected order using final group names and keeps it out of saves', async () => {
    const user = userEvent.setup()
    mocks.apiPost.mockResolvedValueOnce({
      ...clearAnalysis,
      warnings: [
        {
          code: 'rule_chain_conflict',
          message: '经过前置组后两项冲突',
          group_name: '影片',
          priority: 2,
          rule_ids: ['RULE1'],
        },
      ],
      unknowns: [{ code: 'rule_chain_limit', message: '部分组合超限', group_name: '影片', priority: 0 }],
      complete: false,
    })
    await renderRuleSettings()
    const groups = getCard('优先级规则组')
    await user.click(await groups.findByRole('button', { name: '按列表顺序全选' }))
    await user.click(screen.getByLabelText('reverse-规则组1'))
    await fireEvent.update(screen.getByLabelText('group-name-规则组3'), '影片')
    await user.click(groups.getByRole('button', { name: '检查互斥与冲突' }))
    expect(await groups.findByText('经过前置组后两项冲突')).toBeVisible()
    expect(groups.getByText('影片 · 优先级 2 · RULE1')).toBeVisible()
    expect(groups.getByText('部分组合超限')).toBeVisible()
    expect(groups.queryByText(/优先级 0|未发现冲突/)).not.toBeInTheDocument()
    expect(mocks.apiPost.mock.calls[0][1].check_groups).toEqual(['规则组1', '影片'])
    await user.click(groups.getByRole('button', { name: '按列表顺序全选' }))
    expect(groups.queryByText('经过前置组后两项冲突')).not.toBeInTheDocument()
    expect(groups.getByText(/已失效/)).toBeVisible()
    await user.click(groups.getByRole('button', { name: '保存优先级规则组' }))
    expect(mocks.apiPost.mock.calls[1][1]).not.toHaveProperty('check_groups')
    expect(mocks.apiPost.mock.calls[1][1].rule_groups.map((group: { name: string }) => group.name)).toEqual([
      '影片',
      '规则组1',
    ])
  })

  it('retains the selected group order and diagnostics when refreshing the same revision', async () => {
    const user = userEvent.setup()
    mocks.apiPost.mockResolvedValue({
      ...clearAnalysis,
      warnings: [{ code: 'rule_chain_conflict', message: '前置过滤未通过', group_name: '规则组3', priority: 1 }],
    })
    await renderRuleSettings()
    const groups = getCard('优先级规则组')
    await user.click(await groups.findByRole('button', { name: '按列表顺序全选' }))
    const check = groups.getByRole('button', { name: '检查互斥与冲突' })
    await user.click(check)
    expect(await groups.findByText('前置过滤未通过')).toBeVisible()
    const refresh = mocks.useSilentSettingRefresh.mock.calls[0][0]
    await refresh()
    expect(groups.getByText('前置过滤未通过')).toBeVisible()
    expect(groups.queryByText(/已失效/)).not.toBeInTheDocument()
    await user.click(check)
    expect(mocks.apiPost.mock.calls[1][1].check_groups).toEqual(['规则组1', '规则组3'])
  })

  it('distinguishes an older server from a clean combination check and drops removed selections', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    const groups = getCard('优先级规则组')
    await user.click(await groups.findByRole('button', { name: '按列表顺序全选' }))
    await user.click(groups.getByRole('button', { name: '检查互斥与冲突' }))
    expect(await groups.findByText(/当前服务端仅支持逐组检查/)).toBeVisible()
    expect(groups.queryByText(/未发现冲突/)).not.toBeInTheDocument()
    await user.click(screen.getByLabelText('remove-group-规则组1'))
    await user.click(groups.getByRole('button', { name: '检查互斥与冲突' }))
    expect(mocks.apiPost.mock.calls[1][1]).not.toHaveProperty('check_groups')
    expect(groups.getByText(/未发现冲突/)).toBeVisible()
  })

  it('checks the full draft from priority groups and shows only definite conflicts', async () => {
    const user = userEvent.setup()
    mocks.apiPost.mockImplementation((endpoint: string) => {
      if (endpoint !== 'rule/draft/check') return { success: true }
      return {
        ...clearAnalysis,
        conflicts: [
          {
            code: 'declared_group',
            message: '同优先级同时选择同组规则',
            group_name: '默认',
            priority: 1,
            rule_ids: ['4K', '1080P'],
          },
          {
            code: 'legacy_group',
            message: '旧配置中的冲突',
            group_name: '旧规则组',
            rule_ids: ['RULE1', 'RULE3'],
            legacy: true,
          },
        ],
        unknowns: [
          {
            code: 'rule_analysis_limit',
            message: '分析达到上限',
            group_name: '前置过滤',
            priority: 1,
            evidence: 'budget',
          },
          ...[1, 2].map(priority => ({
            code: 'rule_analysis_unknown',
            message: '表达式无法判断',
            group_name: '动画电影',
            priority,
            rule_ids: [priority === 1 ? '4K' : '1080P', 'H265'],
            evidence: 'unsupported_semantics',
          })),
        ],
        complete: false,
      }
    })

    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')
    await fireEvent.update(screen.getByLabelText('custom-name-RULE1'), '已修改')
    expect(mocks.apiPost).not.toHaveBeenCalled()

    const groups = getCard('优先级规则组')
    expect(getCard('自定义规则').queryByRole('button', { name: '检查互斥与冲突' })).not.toBeInTheDocument()
    await user.click(groups.getByRole('button', { name: '检查互斥与冲突' }))
    expect(await groups.findByText('发现 1 个确定冲突，无法保存')).toBeVisible()
    expect(groups.getByText('当前配置中有 1 个原有冲突')).toBeVisible()
    expect(groups.getByText('同优先级同时选择同组规则')).toBeVisible()
    expect(groups.getByText('默认 · 优先级 1 · 4K, 1080P')).toBeVisible()
    expect(groups.getByText('旧配置中的冲突')).toBeVisible()
    expect(groups.getByText('部分条件超出了检查范围，已列出能确定的问题。')).toBeVisible()
    expect(groups.queryByText('分析达到上限')).not.toBeInTheDocument()
    expect(groups.queryByText('表达式无法判断')).not.toBeInTheDocument()
    expect(mocks.apiPost).toHaveBeenCalledTimes(1)
    expect(mocks.apiPost).toHaveBeenCalledWith(
      'rule/draft/check',
      expect.objectContaining({
        revision: 'revision-1',
        custom_rules: expect.arrayContaining([expect.objectContaining({ id: 'RULE1', name: '已修改' })]),
        rule_groups: expect.arrayContaining([expect.objectContaining({ name: '规则组1', rule_string: 'RULE1' })]),
      }),
    )
    await fireEvent.update(screen.getByLabelText('group-name-规则组1'), '新规则组')
    expect(groups.queryByText('同优先级同时选择同组规则')).not.toBeInTheDocument()
    expect(groups.getByText(/草稿已变化/)).toBeVisible()
  })

  it('shows a single summary when the check only returns unknowns', async () => {
    const user = userEvent.setup()
    mocks.apiPost.mockResolvedValueOnce({
      ...clearAnalysis,
      complete: false,
      unknowns: [{ code: 'rule_analysis_unknown', message: '表达式无法判断', evidence: 'unsupported_semantics' }],
    })
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')
    const groups = getCard('优先级规则组')
    await user.click(groups.getByRole('button', { name: '检查互斥与冲突' }))
    expect(await groups.findByText('部分条件超出了检查范围，已列出能确定的问题。')).toBeVisible()
    expect(groups.queryByText(/未发现冲突|表达式无法判断|unsupported_semantics/)).not.toBeInTheDocument()
  })

  it('drops a late check result after the draft changes', async () => {
    const user = userEvent.setup()
    let finishCheck: (value: RuleDraftAnalysis) => void = () => {}
    mocks.apiPost.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finishCheck = resolve as typeof finishCheck
        }),
    )
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')

    await user.click(getCard('优先级规则组').getByRole('button', { name: '检查互斥与冲突' }))
    await fireEvent.update(screen.getByLabelText('custom-name-RULE1'), '新内容')
    finishCheck({ ...clearAnalysis, conflicts: [{ code: 'late', message: '迟到结果' }] })

    await waitFor(() => expect(screen.queryByText('迟到结果')).not.toBeInTheDocument())
    expect(screen.getByText(/草稿已变化/)).toBeInTheDocument()
  })

  it('locks both editors during save and syncs later ID edits into imported expressions', async () => {
    const user = userEvent.setup()
    const rule = { id: 'TempFilm', name: '电影过滤' }
    const group = { name: '电影', rule_string: ' 4K & TempFilm > 1080P & TempFilm ' }
    let finishSave!: () => void
    const pending = new Promise<void>(resolve => {
      finishSave = resolve
    })
    mocks.apiPost.mockImplementationOnce(async () => {
      await pending
      return {
        revision: 'revision-2',
        custom_rules: [...customRulesFixture, rule],
        rule_groups: structuredClone(groupsFixture),
        diagnostics: { ...clearAnalysis, revision: 'revision-2' },
      }
    })
    await renderRuleSettings()
    await screen.findByText('规则组1')
    await user.click(getCommandButtons('自定义规则')[1])
    getImportSave(0)('custom', { value: JSON.stringify([rule]) })
    await user.click(getCommandButtons('优先级规则组')[1])
    getImportSave(1)('group', { value: JSON.stringify([group]) })
    const groups = getCard('优先级规则组')
    await user.click(getCard('自定义规则').getByRole('button', { name: '保存自定义规则' }))
    expect(screen.getByLabelText('custom-id-TempFilm')).toBeDisabled()
    expect(screen.getByLabelText('group-name-电影')).toBeDisabled()
    expect(screen.getByLabelText('reverse-规则1')).toBeDisabled()
    expect(screen.getByLabelText('reverse-规则组1')).toBeDisabled()
    expect(groups.getByRole('button', { name: '检查互斥与冲突' })).toBeDisabled()
    expect(groups.getByRole('button', { name: '保存优先级规则组' })).toBeDisabled()
    expect(getCard('下载规则').getByRole('button', { name: '保存' })).toBeEnabled()
    expect(mocks.apiPost).toHaveBeenCalledTimes(1)
    finishSave()
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('自定义规则保存成功'))

    await fireEvent.update(screen.getByLabelText('custom-id-TempFilm'), 'FinalFilm')
    await fireEvent.update(screen.getByLabelText('group-name-电影'), '电影终稿')
    await user.click(groups.getByRole('button', { name: '检查互斥与冲突' }))
    expect(groups.queryByText(/引用了缺失的规则/)).not.toBeInTheDocument()
    const [endpoint, checked] = mocks.apiPost.mock.calls[1]
    expect(endpoint).toBe('rule/draft/check')
    expect(checked.revision).toBe('revision-2')
    expect(checked.custom_rules.at(-1)).toMatchObject({ id: 'FinalFilm', original_id: 'TempFilm' })
    expect(checked.rule_groups.at(-1)).toMatchObject({
      name: '电影终稿',
      rule_string: ' 4K & FinalFilm > 1080P & FinalFilm ',
    })
    expect(checked.rule_groups.at(-1).original_name).toBeUndefined()
  })

  it('keeps edits when a single-side save is rejected with conflict diagnostics', async () => {
    const user = userEvent.setup()
    const diagnostics = {
      ...clearAnalysis,
      conflicts: [{ code: 'declared_group', message: '发现同组冲突', legacy: false }],
      complete: true,
    }
    mocks.apiPost.mockRejectedValueOnce(
      new ApiRequestError('规则存在冲突', {
        payload: { success: false, message: '规则存在冲突', data: { code: 'rule_conflicts', diagnostics } },
      }),
    )
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')
    await fireEvent.update(screen.getByLabelText('custom-name-RULE1'), '保留此编辑')
    await user.click(getCard('自定义规则').getByRole('button', { name: '保存自定义规则' }))

    expect(await getCard('优先级规则组').findByText('发现同组冲突')).toBeVisible()
    expect(screen.getByLabelText('custom-name-RULE1')).toHaveValue('保留此编辑')
    expect(mocks.toastError).toHaveBeenCalledWith('规则存在冲突')
  })

  it('locates a rejected field by rule ID and allows retrying the same unsaved draft', async () => {
    const user = userEvent.setup()
    mocks.apiPost.mockRejectedValueOnce(
      new ApiRequestError('参数错误', {
        payload: {
          success: false,
          message: '参数错误',
          data: [{ location: ['body', 'custom_rules', 0, 'conflict_groups'], message: '上限为 32' }],
        },
      }),
    )
    await renderRuleSettings()
    await fireEvent.update(await screen.findByLabelText('custom-name-RULE1'), '保留草稿')
    const save = getCard('自定义规则').getByRole('button', { name: '保存自定义规则' })
    await user.click(save)
    expect(await screen.findByText('RULE1 · conflict_groups · 上限为 32')).toBeVisible()
    expect(screen.getByLabelText('custom-name-RULE1')).toBeEnabled()
    expect(screen.getByLabelText('group-name-规则组1')).toBeEnabled()
    await user.click(save)
    expect(mocks.apiPost).toHaveBeenNthCalledWith(2, 'rule/draft/save', {
      revision: 'revision-1',
      custom_rules: expect.arrayContaining([expect.objectContaining({ id: 'RULE1', name: '保留草稿' })]),
    })
    expect(screen.queryByText(/上限为 32/)).not.toBeInTheDocument()
  })

  it('explains that a stale version requires refreshing the page after a check conflict', async () => {
    const user = userEvent.setup()
    mocks.apiPost.mockRejectedValueOnce(
      new ApiRequestError('规则配置已被其他请求修改，请重新读取后再试', {
        payload: {
          success: false,
          message: '规则配置已被其他请求修改，请重新读取后再试',
          data: { code: 'revision_conflict' },
        },
      }),
    )
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')
    await fireEvent.update(screen.getByLabelText('custom-name-RULE1'), '保留当前草稿')

    await user.click(getCard('优先级规则组').getByRole('button', { name: '检查互斥与冲突' }))

    const message = '规则已被其他入口修改，请刷新页面后重试；如需保留当前编辑，请先导出或手动合并'
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(mocks.toastError).toHaveBeenCalledWith(message)
    expect(screen.getByLabelText('custom-name-RULE1')).toHaveValue('保留当前草稿')
  })

  it('shows the backend reason for an invalid draft while retaining edits', async () => {
    const user = userEvent.setup()
    mocks.apiPost.mockRejectedValueOnce(
      new ApiRequestError('规则 ID 格式无效', {
        payload: {
          success: false,
          message: '规则 ID 格式无效',
          data: { code: 'invalid_draft' },
        },
      }),
    )
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')
    await fireEvent.update(screen.getByLabelText('custom-name-RULE1'), '待校验的草稿')

    await user.click(getCard('自定义规则').getByRole('button', { name: '保存自定义规则' }))

    expect(await screen.findByText('规则 ID 格式无效')).toBeInTheDocument()
    expect(mocks.toastError).toHaveBeenCalledWith('规则 ID 格式无效')
    expect(screen.getByLabelText('custom-name-RULE1')).toHaveValue('待校验的草稿')
  })

  it('saves torrent priority separately from the rule editors', async () => {
    const user = userEvent.setup()
    await renderRuleSettings()
    await screen.findByText('RULE1 / 规则1')

    await user.click(getCard('下载规则').getByRole('button', { name: '保存' }))

    expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/TorrentsPriority', ['site', 'seeder'])
    expect(mocks.apiPost).not.toHaveBeenCalledWith('rule/draft/save', expect.anything())
  })
})
