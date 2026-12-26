import FilterRuleGroupInfoDialog from '@/components/dialog/FilterRuleGroupInfoDialog.vue'
import userEvent from '@testing-library/user-event'
import { fireEvent, screen } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { describe, expect, it, vi } from 'vitest'

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: vi.fn(), success: vi.fn() }),
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: vi.fn(),
}))

describe('FilterRuleGroupInfoDialog', () => {
  it('preserves advanced expressions verbatim when changing group metadata', async () => {
    const user = userEvent.setup()
    const expression = ' (4K | 1080P) & !(HDR & RULE1) '
    const { emitted } = await renderWithProviders(FilterRuleGroupInfoDialog, {
      props: {
        modelValue: true,
        group: { name: '高级规则', rule_string: expression },
        groups: [],
        categories: {},
        custom_rules: [],
      },
      global: { stubs: { VDialogCloseBtn: true } },
    })

    expect(screen.getAllByRole('textbox').find(element => element.tagName === 'TEXTAREA')).toHaveValue(expression)
    await fireEvent.update(screen.getByRole('textbox', { name: '规则组名称' }), '改名规则')
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(emitted().change).toEqual([
      [expect.objectContaining({ name: '改名规则', rule_string: expression }), '高级规则'],
    ])
  })

  it('saves edits to advanced expressions without card serialization', async () => {
    const user = userEvent.setup()
    const { emitted } = await renderWithProviders(FilterRuleGroupInfoDialog, {
      props: {
        modelValue: true,
        group: { name: '高级规则', rule_string: '4K | 1080P' },
        groups: [],
        categories: {},
        custom_rules: [],
      },
      global: { stubs: { VDialogCloseBtn: true } },
    })

    const editor = screen.getAllByRole('textbox').find(element => element.tagName === 'TEXTAREA')
    expect(editor).toBeDefined()
    await fireEvent.update(editor as HTMLElement, '(4K | 1080P) & !HDR')
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(emitted().change).toEqual([[expect.objectContaining({ rule_string: '(4K | 1080P) & !HDR' }), '高级规则']])
  })

  it('preserves even simple expressions verbatim when their cards have not been edited', async () => {
    const user = userEvent.setup()
    const { emitted } = await renderWithProviders(FilterRuleGroupInfoDialog, {
      props: {
        modelValue: true,
        group: {
          name: '前置过滤',
          rule_string: '!720P & ! BLU &RULE1> 4K & HDR',
          media_type: '',
          category: '',
        },
        groups: [],
        categories: {},
        custom_rules: [{ id: 'RULE1', name: '自定义规则' }],
      },
      global: { stubs: { VDialogCloseBtn: true } },
    })

    expect(screen.getByRole('button', { name: '原文模式' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(emitted().change).toEqual([
      [expect.objectContaining({ rule_string: '!720P & ! BLU &RULE1> 4K & HDR' }), '前置过滤'],
    ])
  })

  it('offers music as a rule group media type', async () => {
    const user = userEvent.setup()
    await renderWithProviders(FilterRuleGroupInfoDialog, {
      props: {
        modelValue: true,
        group: { name: '音乐规则', rule_string: 'FLAC', media_type: '', category: '' },
        groups: [],
        categories: {},
        custom_rules: [],
      },
      global: {
        stubs: { VDialogCloseBtn: true },
      },
    })

    await user.click(screen.getByRole('textbox', { name: '媒体类型' }))

    expect(await screen.findByRole('option', { name: '音乐' })).toBeVisible()
  })
})
