import ChannelManagementSwitch from '@/components/dialog/ChannelManagementSwitch.vue'
import { fireEvent, screen, within } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { describe, expect, it, vi } from 'vitest'

describe('ChannelManagementSwitch', () => {
  it('提供常驻可见的「管理」文案，而不仅是图标与悬停提示', async () => {
    await renderWithProviders(ChannelManagementSwitch, {
      props: { current: 'connection', notification: true, interaction: false },
    })

    // aria-label 仍保留完整语义，供读屏与既有定位使用。
    const trigger = screen.getByRole('button', { name: '切换管理页面' })
    expect(trigger).toBeInTheDocument()
    // 可见文案不再只依赖 tooltip。
    expect(within(trigger).getByText('管理')).toBeInTheDocument()
    expect(trigger).toHaveAttribute('title', '切换管理页面')
  })

  it('打开菜单并选择管理页时抛出 select 事件', async () => {
    const onSelect = vi.fn()
    await renderWithProviders(ChannelManagementSwitch, {
      props: {
        current: 'connection',
        notification: true,
        interaction: true,
        onSelect,
      },
    })

    await fireEvent.click(screen.getByRole('button', { name: '切换管理页面' }))
    await fireEvent.click(await screen.findByText('通知管理', { selector: '.v-list-item-title' }))

    expect(onSelect).toHaveBeenCalledWith('notification')
  })
})
