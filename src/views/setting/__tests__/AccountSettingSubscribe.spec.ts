import type { AxiosResponse } from 'axios'
import AccountSettingSubscribe from '@/views/setting/AccountSettingSubscribe.vue'
import { ApiRequestError } from '@/api/client'
import userEvent from '@testing-library/user-event'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  useSilentSettingRefresh: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: createDataApiMock({ get: mocks.apiGet, post: mocks.apiPost }),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, success: mocks.toastSuccess }),
}))

vi.mock('@/composables/useSilentSettingRefresh', () => ({
  useSilentSettingRefresh: mocks.useSilentSettingRefresh,
}))

/** 旧版本缺少音乐订阅键，当前版本提供独立的选站值与能力目录。 */
function mockLoadedSettings(available = true) {
  mocks.apiGet.mockImplementation((endpoint: string) => {
    if (endpoint === 'system/setting/MusicRssSites') {
      if (!available)
        return Promise.reject(new ApiRequestError('旧服务端', { response: { status: 404 } as AxiosResponse }))
      return { success: true, data: { value: [5] } }
    }
    if (endpoint === 'site/media/music')
      return [
        { id: 5, name: 'Music RSS', is_active: true },
        { id: 6, name: 'Off', is_active: false },
      ]
    if (endpoint === 'site/') {
      return [
        { id: 3, name: 'RSS Alpha', is_active: true },
        { id: 4, name: 'RSS Disabled', is_active: false },
      ]
    }
    if (endpoint === 'rule/groups') {
      return { count: 2, rule_groups: [{ name: 'HDR' }, { name: 'Remux' }] }
    }
    if (endpoint === 'system/setting/RssSites') return { success: true, data: { value: [3] } }
    if (endpoint === 'system/setting/SubscribeFilterRuleGroups') {
      return { success: true, data: { value: ['HDR'] } }
    }
    if (endpoint === 'system/setting/BestVersionFilterRuleGroups') {
      return { success: true, data: { value: ['Remux'] } }
    }
    if (endpoint === 'system/env') {
      return {
        success: true,
        data: {
          SUBSCRIBE_SEARCH: true,
          SUBSCRIBE_SEARCH_INTERVAL: 72,
          SUBSCRIBE_RSS_INTERVAL: 20,
          LOCAL_EXISTS_SEARCH: true,
          UNRELATED: 'ignored',
        },
      }
    }
    if (endpoint === 'system/setting/SubscribeSearchStrategy') return { success: true, data: { value: null } }
    throw new Error(`Unexpected GET ${endpoint}`)
  })
}

/** 挂载真实订阅设置面板。 */
async function renderSettings() {
  return renderWithProviders(AccountSettingSubscribe)
}

/** 限定卡片范围，避免同名保存按钮干扰测试。 */
function getCard(title: string) {
  const card = screen.getByText(title).closest('.v-card')
  expect(card).not.toBeNull()
  return within(card as HTMLElement)
}

describe('AccountSettingSubscribe', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.useSilentSettingRefresh.mockReset()
    mockLoadedSettings()
    mocks.apiPost.mockResolvedValue({ success: true })
  })

  it('只保存音乐订阅范围，清空后保留常规订阅选择', async () => {
    await renderSettings()
    const chip = (await screen.findByText('Music RSS')).closest('.v-chip') as HTMLElement
    const card = getCard('音乐订阅站点')
    expect(card.queryByText('RSS Alpha')).not.toBeInTheDocument()
    expect(card.queryByText('Off')).not.toBeInTheDocument()
    await waitFor(() => expect(chip).toHaveClass('v-chip--selected'))
    await fireEvent.click(chip)
    await fireEvent.click(card.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/MusicRssSites', []))
    expect(mocks.apiPost).toHaveBeenCalledTimes(1)
    expect(screen.getByText('RSS Alpha').closest('.v-chip')).toHaveClass('v-chip--selected')
  })

  it('旧后端不显示音乐卡片，也不读取管理站点目录', async () => {
    mockLoadedSettings(false)
    await renderSettings()
    await screen.findByText('RSS Alpha')
    expect(screen.queryByText('音乐订阅站点')).not.toBeInTheDocument()
    expect(mocks.apiGet).not.toHaveBeenCalledWith('site/media/music')
  })

  it('loads owned settings, filters inactive sites, and follows active refresh state', async () => {
    const { rerender } = await renderSettings()

    expect(await screen.findByText('RSS Alpha')).toBeInTheDocument()
    expect(screen.queryByText('RSS Disabled')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('checkbox', { name: '订阅定时搜索' })).toBeChecked())
    expect(screen.getByRole('checkbox', { name: '检查文件系统资源' })).toBeChecked()
    expect(screen.getByLabelText('补全搜索策略')).toHaveValue('smart')
    expect(screen.getByText('智能搜索（默认）')).toBeInTheDocument()
    expect(
      screen.getByText('用于补找缺失资源，日常追更按订阅模式运行；全量搜索耗时较长，单页可能漏集。'),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('订阅模式')).toBeInTheDocument()
    expect(screen.getByLabelText('订阅搜索时间间隔')).toBeInTheDocument()

    const refreshOptions = mocks.useSilentSettingRefresh.mock.calls[0]?.[1]
    expect(refreshOptions.active.value).toBe(true)
    await rerender({ active: false })
    expect(refreshOptions.active.value).toBe(false)
  })

  it('saves rule groups and only the owned subscription environment keys', async () => {
    const user = userEvent.setup()
    await renderSettings()
    await screen.findByText('RSS Alpha')

    await user.click(screen.getByRole('checkbox', { name: '订阅定时搜索' }))
    await user.click(screen.getByRole('checkbox', { name: '检查文件系统资源' }))

    await user.click(screen.getByLabelText('订阅模式'))
    await user.click(await screen.findByText('自动'))
    await user.click(screen.getByLabelText('站点RSS周期'))
    await user.click(await screen.findByText('半小时'))
    await user.click(screen.getByLabelText('订阅优先级规则组'))
    await user.click(await screen.findByRole('option', { name: 'Remux' }))

    await user.click(getCard('基础设置').getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenNthCalledWith(1, 'system/setting/SubscribeFilterRuleGroups', ['HDR', 'Remux'])
      expect(mocks.apiPost).toHaveBeenNthCalledWith(2, 'system/setting/BestVersionFilterRuleGroups', ['Remux'])
      expect(mocks.apiPost).toHaveBeenNthCalledWith(3, 'system/setting/SubscribeSearchStrategy', 'smart')
      expect(mocks.apiPost).toHaveBeenNthCalledWith(4, 'system/env', {
        SUBSCRIBE_MODE: 'spider',
        SUBSCRIBE_SEARCH: false,
        SUBSCRIBE_SEARCH_INTERVAL: 72,
        SUBSCRIBE_RSS_INTERVAL: 30,
        LOCAL_EXISTS_SEARCH: false,
      })
    })
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('订阅基础设置保存成功'))
  })

  it.each([
    ['全量搜索（耗时较长）', 'full'],
    ['仅搜索第一页', 'single_page'],
  ])('saves %s without replacing the single fixed explanation', async (label, value) => {
    const user = userEvent.setup()
    await renderSettings()
    await screen.findByText('RSS Alpha')
    const hint = screen.getByText('用于补找缺失资源，日常追更按订阅模式运行；全量搜索耗时较长，单页可能漏集。')
    await user.click(screen.getByLabelText('补全搜索策略'))
    await user.click(await screen.findByRole('option', { name: label }))
    expect(screen.getByLabelText('补全搜索策略')).toHaveValue(value)
    expect(screen.getByText(hint.textContent!)).toBe(hint)
    expect(hint.closest('.v-messages')?.children).toHaveLength(1)
    await user.click(getCard('基础设置').getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/SubscribeSearchStrategy', value))
  })

  it.each(['full', 'single_page'])('loads the stored %s strategy', async value => {
    const loaded = mocks.apiGet.getMockImplementation()!
    mocks.apiGet.mockImplementation((endpoint: string) =>
      endpoint === 'system/setting/SubscribeSearchStrategy' ? { success: true, data: { value } } : loaded(endpoint),
    )
    await renderSettings()
    await screen.findByText('RSS Alpha')
    await waitFor(() => expect(screen.getByLabelText('补全搜索策略')).toHaveValue(value))
  })

  it('reports environment business and HTTP failures from the combined settings save', async () => {
    mocks.apiPost
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false })
    await renderSettings()
    const save = getCard('基础设置').getByRole('button', { name: '保存' })

    await fireEvent.click(save)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('订阅基础设置保存失败！'))
    expect(mocks.apiPost).toHaveBeenNthCalledWith(4, 'system/env', expect.objectContaining({ SUBSCRIBE_MODE: 'auto' }))
    expect(mocks.toastSuccess).not.toHaveBeenCalled()

    mocks.apiPost.mockReset()
    mocks.toastError.mockReset()
    mocks.apiPost.mockRejectedValueOnce(new Error('offline'))
    await fireEvent.click(save)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('订阅基础设置保存失败！'))
  })

  it('saves selected RSS sites and exposes business and HTTP failures', async () => {
    await renderSettings()
    await screen.findByText('RSS Alpha')
    const saveSites = getCard('订阅站点').getByRole('button', { name: '保存' })

    await fireEvent.click(screen.getByText('RSS Alpha'))

    await fireEvent.click(saveSites)
    await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/RssSites', []))
    expect(mocks.toastSuccess).toHaveBeenCalledWith('订阅站点保存成功')

    mocks.apiPost.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.apiPost.mockResolvedValueOnce({ success: false })
    await fireEvent.click(saveSites)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('订阅站点保存失败！'))

    mocks.apiPost.mockReset()
    mocks.toastError.mockReset()
    mocks.apiPost.mockRejectedValueOnce(new Error('offline'))
    await fireEvent.click(saveSites)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('订阅站点保存失败！'))
  })
})
