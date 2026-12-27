import CustomRuleInfoDialog from '@/components/dialog/CustomRuleInfoDialog.vue'
import userEvent from '@testing-library/user-event'
import { screen } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { describe, expect, it, vi } from 'vitest'

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: vi.fn() }),
}))

describe('CustomRuleInfoDialog', () => {
  it('allows editing a historical custom rule that already uses a built-in ID', async () => {
    const user = userEvent.setup()
    const rule = { id: 'SPECSUB', name: '旧版规则', include: 'WEB', conflict_groups: [] }
    const { emitted } = await renderWithProviders(CustomRuleInfoDialog, {
      props: { modelValue: true, rule, rules: [rule] },
      global: { stubs: { VDialogCloseBtn: true } },
    })

    await user.click(screen.getByRole('button', { name: '确定' }))

    expect(emitted().change).toEqual([[expect.objectContaining({ id: 'SPECSUB', name: '旧版规则' }), 'SPECSUB']])
  })

  it('suggests the distinct group names declared by the server and the current draft', async () => {
    const user = userEvent.setup()
    const rule = { id: 'RULE1', name: '自定义规则' }
    await renderWithProviders(CustomRuleInfoDialog, {
      props: {
        modelValue: true,
        rule,
        rules: [rule, { id: 'RULE2', name: '规则二', conflict_groups: ['edition', 'format'] }],
        builtinRules: [{ id: 'A', conflict_groups: ['format', 'audio'] }],
      },
      global: { stubs: { VDialogCloseBtn: true } },
    })

    await user.click(screen.getByRole('combobox'))
    expect(await screen.findByRole('option', { name: 'audio' })).toBeVisible()
    expect(screen.getByRole('option', { name: 'format' })).toBeVisible()
    expect(screen.getByRole('option', { name: 'edition' })).toBeVisible()
    expect(screen.queryByRole('option', { name: 'resolution' })).not.toBeInTheDocument()
  })

  it('retains declared groups and adds a trimmed group through the editor', async () => {
    const user = userEvent.setup()
    const rule = { id: 'RULE1', name: '自定义规则', conflict_groups: ['resolution'] }
    const { emitted } = await renderWithProviders(CustomRuleInfoDialog, {
      props: { modelValue: true, rule, rules: [rule] },
      global: { stubs: { VDialogCloseBtn: true } },
    })

    expect(screen.getByText('resolution')).toBeVisible()
    await user.type(screen.getByRole('combobox'), ' audio {Enter}')
    await user.click(screen.getByRole('button', { name: '确定' }))

    expect(emitted().change).toEqual([[expect.objectContaining({ conflict_groups: ['resolution', 'audio'] }), 'RULE1']])
    expect(rule.conflict_groups).toEqual(['resolution'])
  })
})
