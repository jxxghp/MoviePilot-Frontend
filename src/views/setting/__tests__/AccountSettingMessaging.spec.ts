import AccountSettingMessaging from '@/views/setting/AccountSettingMessaging.vue'
import { screen } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent } from 'vue'
import { describe, expect, it } from 'vitest'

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
  it('renders channel connections and global notification settings together at top level', async () => {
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

    await rerender({ active: false })
    expect(channelSettings).toHaveAttribute('data-active', 'false')
    expect(notificationSettings).toHaveAttribute('data-active', 'false')
  })
})
