import type { RuleTestLevel } from '@/api/types'
import RuleTestView from '@/views/system/RuleTestView.vue'
import userEvent from '@testing-library/user-event'
import { screen, waitFor, within } from '@testing-library/vue'
import { apiFailureJson, apiJson } from '@tests/support/msw/response'
import { server } from '@tests/support/msw/server'
import { renderWithProviders } from '@tests/support/render'
import { http } from 'msw'
import { describe, expect, it } from 'vitest'

const testEndpoint = '*/api/v1/system/ruletest'
const group = { name: '华语电影', rule_string: '4K & HDR > (1080P | 720P) & !BLU > CNSUB' }

/** 通过实际表单选取已保存规则组并提交资源。 */
async function testRelease() {
  server.use(http.get('*/api/v1/rule/groups', () => apiJson({ rule_groups: [group] })))
  await renderWithProviders(RuleTestView)
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('标题'), 'Movie.1080p')
  await user.click(screen.getByLabelText('规则组'))
  await user.click(await screen.findByRole('option', { name: group.name }))
  await user.type(screen.getByLabelText('副标题'), '中字')
  await user.click(screen.getByRole('button', { name: '测试' }))
  return user
}

describe('RuleTestView', () => {
  it('requests a trace and shows only the rules actually evaluated at each priority', async () => {
    const levels: RuleTestLevel[] = [
      { priority: 1, expression: '4K & HDR', status: 'failed', reason: '4K 未命中包含条件', rule_ids: ['4K'] },
      {
        priority: 2,
        expression: '(1080P | 720P) & !BLU',
        status: 'matched',
        reason: '表达式成立',
        rule_ids: ['1080P', 'BLU'],
      },
      { priority: 3, expression: 'CNSUB', status: 'skipped', reason: 'P2 已命中', rule_ids: [] },
    ]
    let query: Record<string, string> = {}
    server.use(
      http.get(testEndpoint, ({ request }) => {
        query = Object.fromEntries(new URL(request.url).searchParams)
        return apiJson({ rulegroup: group, priority: 2, matched: true, levels })
      }),
    )

    const user = await testRelease()
    const list = await screen.findByRole('list', { name: '逐档匹配' })
    expect(query).toEqual({ title: 'Movie.1080p', subtitle: '中字', rulegroup_name: group.name, trace: 'true' })
    const [first, second, third] = within(list).getAllByRole('listitem')
    expect(first).toHaveTextContent(/P1.*未命中.*4K & HDR.*4K 未命中包含条件/)
    expect(within(first).getByText('已检查 4K')).toBeVisible()
    expect(second).toHaveTextContent(/P2.*命中.*表达式成立/)
    expect(within(second).getByText(levels[1].expression)).toBeVisible()
    expect(within(second).getByText('已检查 1080P → BLU')).toBeVisible()
    expect(third).toHaveTextContent(/P3.*已跳过.*CNSUB.*P2 已命中/)
    expect(third).not.toHaveTextContent('已检查')

    await user.clear(screen.getByLabelText('副标题'))
    expect(screen.queryByRole('list', { name: '逐档匹配' })).not.toBeInTheDocument()
  })

  it('shows skipped levels and the scope reason when the media does not apply', async () => {
    const levels = group.rule_string.split('>').map((expression, index) => ({
      priority: index + 1,
      expression,
      status: 'skipped',
      reason: '媒体类型或分类不适用',
      rule_ids: [],
    }))
    server.use(http.get(testEndpoint, () => apiJson({ rulegroup: group, priority: null, matched: false, levels })))

    await testRelease()
    const list = await screen.findByRole('list', { name: '逐档匹配' })
    expect(within(list).getAllByText('媒体类型或分类不适用')).toHaveLength(levels.length)
    expect(screen.queryByText('未得到命中结果')).not.toBeInTheDocument()
    expect(screen.getByText('已跳过该规则组')).toBeVisible()
  })

  it('keeps legacy summaries and replaces them with a retryable error after a failed test', async () => {
    server.use(http.get(testEndpoint, () => apiJson({ rulegroup: group, matched: true, priority: 2 })))
    const user = await testRelease()
    expect(await screen.findByText('命中过滤规则')).toBeVisible()
    expect(screen.getByText('过滤命中').parentElement).toHaveTextContent('Movie.1080p')
    expect(screen.queryByRole('list', { name: '逐档匹配' })).not.toBeInTheDocument()

    server.use(http.get(testEndpoint, () => apiFailureJson('未识别到媒体信息！')))
    await user.click(screen.getByRole('button', { name: '重新测试' }))
    expect(await screen.findByText('未识别到媒体信息！')).toBeVisible()
    expect(screen.queryByText('命中过滤规则')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '测试' })).toBeEnabled()
  })

  it('discards an in-flight test after editing the resource and allows a fresh unmatched result', async () => {
    let finish!: () => void
    const pending = new Promise<void>(resolve => {
      finish = resolve
    })
    let started = false
    server.use(
      http.get(testEndpoint, async () => {
        started = true
        await pending
        return apiJson({ rulegroup: group, matched: true, priority: 2 })
      }),
    )

    const user = await testRelease()
    await waitFor(() => expect(started).toBe(true))
    await user.clear(screen.getByLabelText('标题'))
    expect(await screen.findByRole('button', { name: '测试' })).toBeEnabled()
    finish()
    await user.type(screen.getByLabelText('标题'), 'Movie.480p')
    expect(screen.getByText('等待规则测试结果')).toBeVisible()
    expect(screen.queryByText(/cancell?ed|规则测试请求失败/i)).not.toBeInTheDocument()

    const levels = [{ priority: 1, expression: '4K', status: 'failed', reason: '4K 未命中包含条件', rule_ids: ['4K'] }]
    server.use(http.get(testEndpoint, () => apiJson({ matched: false, priority: null, levels })))
    await user.click(screen.getByRole('button', { name: '测试' }))
    expect(await screen.findByText('未命中任何优先级规则！')).toBeVisible()
    expect(screen.getByText('4K 未命中包含条件')).toBeVisible()
  })
})
