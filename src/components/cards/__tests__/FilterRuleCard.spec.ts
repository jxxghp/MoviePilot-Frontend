import FilterRuleCard from '@/components/cards/FilterRuleCard.vue'
import { innerFilterRules } from '@/api/constants'
import type { CustomRule } from '@/api/types'
import { parseRuleCards } from '@/utils/filterRuleGroup'
import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

const builtinRules = ['4K', '1080P', '720P'].map(id => ({ id, conflict_groups: ['resolution'] }))

async function searchRules(query: string, rules: string[], customRules: CustomRule[] = []) {
  const user = userEvent.setup()
  const view = await renderWithProviders(FilterRuleCard, {
    props: { pri: '1', rules, custom_rules: customRules, builtinRules },
    global: { stubs: { VDialogCloseBtn: true } },
  })
  await user.type(screen.getByRole('textbox', { name: '规则' }), query)
  return { ...view, user }
}

function builtInOption(id: string) {
  const name = innerFilterRules.find(rule => rule.value === id)!.title
  return screen.getByRole('option', { name })
}

describe('FilterRuleCard', () => {
  it('renders saved built-in and custom rule IDs as selection titles', async () => {
    const [card] = parseRuleCards('!720P & !BLU & RULE1')
    await renderWithProviders(FilterRuleCard, {
      props: {
        pri: card.pri,
        rules: card.rules,
        custom_rules: [{ id: 'RULE1', name: '自定义规则' }],
      },
      global: { stubs: { VDialogCloseBtn: true } },
    })

    expect(screen.getByText(innerFilterRules.find(rule => rule.value === '!720P')!.title)).toBeVisible()
    expect(screen.getByText(innerFilterRules.find(rule => rule.value === '!BLU')!.title)).toBeVisible()
    expect(screen.getByText('自定义规则')).toBeVisible()
    expect(screen.queryByText('!720P')).not.toBeInTheDocument()
  })

  it('blocks a second resolution until the selected resolution is removed', async () => {
    const { emitted, rerender, user } = await searchRules('720P', ['4K'])
    expect(builtInOption('720P')).toHaveClass('v-list-item--disabled')
    expect(builtInOption('!720P')).not.toHaveClass('v-list-item--disabled')
    await fireEvent.click(builtInOption('720P'))
    expect(emitted().changed).toBeUndefined()

    await rerender({ rules: [] })
    await user.click(builtInOption('720P'))
    expect(emitted().changed).toEqual([['1', ['720P']]])
  })

  it('blocks the built-in Chinese dubbing opposite after either literal is selected', async () => {
    const first = await searchRules(innerFilterRules.find(rule => rule.value === 'CNVOI')!.title, ['CNVOI'])
    expect(builtInOption('!CNVOI')).toHaveAttribute('aria-disabled', 'true')

    await first.rerender({ rules: ['!CNVOI'] })
    expect(builtInOption('CNVOI')).toHaveAttribute('aria-disabled', 'true')
  })

  it('follows changes to server declarations even for a new built-in ID and group name', async () => {
    const { rerender } = await searchRules('1080P', ['4K'])
    await rerender({ builtinRules: [] })
    expect(builtInOption('1080P')).not.toHaveClass('v-list-item--disabled')

    await rerender({
      rules: ['NEW'],
      builtinRules: [
        { id: 'NEW', conflict_groups: ['serverGroup'] },
        { id: '1080P', conflict_groups: ['serverGroup'] },
      ],
    })
    expect(builtInOption('1080P')).toHaveClass('v-list-item--disabled')
  })

  it('blocks opposite rules in both directions and allows removing a saved conflict', async () => {
    const { emitted, rerender, user } = await searchRules('H265', ['H265'])
    expect(builtInOption('!H265')).toHaveAttribute('aria-disabled', 'true')
    await rerender({ rules: ['!H265'] })
    expect(builtInOption('H265')).toHaveAttribute('aria-disabled', 'true')

    await rerender({ rules: ['H265', '!H265'] })
    await user.click(builtInOption('H265'))
    expect(emitted().changed).toEqual([['1', ['!H265']]])
  })

  it('matches any shared group across custom and built-in rules, ignoring negated members', async () => {
    const { rerender } = await searchRules(
      '规则二',
      ['RULE1'],
      [
        { id: 'RULE1', name: '规则一', conflict_groups: ['format'] },
        { id: 'RULE2', name: '规则二', conflict_groups: ['resolution', 'format'] },
      ],
    )
    const option = () => screen.getByRole('option', { name: '规则二' })
    expect(option()).toHaveClass('v-list-item--disabled')
    await rerender({ rules: ['1080P'] })
    expect(option()).toHaveClass('v-list-item--disabled')
    await rerender({ rules: ['!RULE1', '!720P'] })
    expect(option()).not.toHaveClass('v-list-item--disabled')
  })

  it('uses a legacy custom definition in place of the built-in rule with the same ID', async () => {
    await searchRules('1080P', ['4K'], [{ id: '4K', name: '旧自定义规则' }])
    expect(screen.getByText('旧自定义规则')).toBeVisible()
    expect(builtInOption('1080P')).not.toHaveClass('v-list-item--disabled')
  })
})
