import ChannelRuleSummaryCard from '@/components/cards/ChannelRuleSummaryCard.vue'
import { screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { describe, expect, it, vi } from 'vitest'

describe('ChannelRuleSummaryCard', () => {
  it('点击卡片主体触发编辑，切换开关和移除按钮不误触发编辑', async () => {
    const user = userEvent.setup()
    const onEdit = vi.fn()
    const onToggle = vi.fn()
    const onRemove = vi.fn()

    await renderWithProviders(ChannelRuleSummaryCard, {
      props: {
        name: '投递白名单',
        icon: 'mdi-bell-outline',
        enabled: true,
        badge: '已绑定用户',
        subtitle: '管理员通知',
        detail: '全天生效',
        tags: [
          { key: 'a', label: '订阅' },
          { key: 'b', label: '资源下载' },
          { key: 'c', label: '整理入库' },
          { key: 'd', label: '站点' },
          { key: 'e', label: '插件' },
        ],
        onEdit,
        onToggle,
        onRemove,
      },
    })

    expect(screen.getByText('已绑定用户')).toBeVisible()
    expect(screen.getByText('订阅')).toBeVisible()
    expect(screen.getByText('资源下载')).toBeVisible()
    expect(screen.getByText('整理入库')).toBeVisible()
    expect(screen.queryByText('站点')).toBeNull()
    expect(screen.getByText('+2').closest('.mp-setting-card__chip')).toHaveAttribute('title', '站点、插件')

    await user.click(screen.getByLabelText('启用规则 投递白名单'))
    expect(onToggle).toHaveBeenCalledExactlyOnceWith(false)
    expect(onEdit).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '移除规则 投递白名单' }))
    expect(onRemove).toHaveBeenCalledOnce()
    expect(onEdit).not.toHaveBeenCalled()

    await user.click(screen.getByText('投递白名单'))
    expect(onEdit).toHaveBeenCalledOnce()
  })

  it('关闭状态应用停用样式且仍保留编辑入口', async () => {
    const user = userEvent.setup()
    const onEdit = vi.fn()

    const { container } = await renderWithProviders(ChannelRuleSummaryCard, {
      props: {
        name: '已停用规则',
        icon: 'mdi-shield-account-outline',
        enabled: false,
        disabled: true,
        badge: '指定用户',
        subtitle: '42',
        onEdit,
      },
    })

    expect(container.querySelector('.mp-setting-card--inactive')).not.toBeNull()
    expect(screen.getByLabelText('启用规则 已停用规则')).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '编辑规则 已停用规则' }))
    expect(onEdit).toHaveBeenCalledOnce()
  })
})
