import { invalidateSharedData } from '@/utils/sharedDataCache'
import AccountSettingMessaging from '@/views/setting/AccountSettingMessaging.vue'
import { screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: (url: string, config?: unknown) => mocks.apiGet(url, config),
    post: (url: string, data?: unknown, config?: unknown) => mocks.apiPost(url, data, config),
  },
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    success: mocks.toastSuccess,
    error: mocks.toastError,
  }),
}))

const ChannelFeatureSettingsStub = defineComponent({
  name: 'ChannelFeatureSettings',
  props: {
    active: { type: Boolean, required: true },
    feature: { type: String, required: true },
  },
  template: '<div data-testid="channel-feature-settings" :data-feature="feature" :data-active="String(active)" />',
})

const AccountSettingNotificationStub = defineComponent({
  name: 'AccountSettingNotification',
  props: {
    active: { type: Boolean, required: true },
  },
  template: '<div data-testid="account-setting-notification" :data-active="String(active)" />',
})

describe('AccountSettingMessaging', () => {
  beforeEach(() => {
    invalidateSharedData('configuration')
    mocks.apiGet.mockReset().mockResolvedValue({
      TRANSFER_SUCCESS_NOTIFICATION_AGGREGATION: false,
      TRANSFER_FAILURE_NOTIFICATION_AGGREGATION: false,
    })
    mocks.apiPost.mockReset().mockResolvedValue({ success: true })
    mocks.toastSuccess.mockReset()
    mocks.toastError.mockReset()
  })

  it('renders channel connections, aggregation toggles, and global notification settings together at top level', async () => {
    const user = userEvent.setup()
    const { rerender } = await renderWithProviders(AccountSettingMessaging, {
      props: { active: true },
      global: {
        stubs: {
          AccountSettingNotification: AccountSettingNotificationStub,
          ChannelFeatureSettings: ChannelFeatureSettingsStub,
        },
      },
    })

    const channelSettings = screen.getByTestId('channel-feature-settings')
    const notificationSettings = screen.getByTestId('account-setting-notification')

    expect(channelSettings).toHaveAttribute('data-feature', 'connection')
    expect(channelSettings).toHaveAttribute('data-active', 'true')
    expect(notificationSettings).toHaveAttribute('data-active', 'true')

    await user.click(await screen.findByRole('checkbox', { name: '按批次聚合整理成功通知' }))
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'system/env',
        { TRANSFER_SUCCESS_NOTIFICATION_AGGREGATION: true },
        { feedback: 'silent' },
      )
    })

    await rerender({ active: false })
    expect(channelSettings).toHaveAttribute('data-active', 'false')
    expect(notificationSettings).toHaveAttribute('data-active', 'false')
  })
})
