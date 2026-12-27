import AccountSettingSystem from '@/views/setting/AccountSettingSystem.vue'
import type { GithubTokenStatus } from '@/composables/useGithubTokenAuth'
import { useGlobalSettingsStore } from '@/stores'
import vuetify from '@/plugins/vuetify'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, h } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { invalidateSharedData } from '@/utils/sharedDataCache'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  getApiBusinessErrorMessage: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastSuccess: vi.fn(),
  useSilentSettingRefresh: vi.fn(),
}))

vi.mock('colorthief', () => ({
  /** 提供不依赖真实图片的测试颜色。 */
  default: class ColorThief {
    /** 返回稳定测试色，避免设置页子组件加载原生图像依赖。 */
    getColor() {
      return [40, 169, 225]
    }
  },
}))

vi.mock('@/api', () => ({
  default: createDataApiMock({
    get: mocks.apiGet,
    post: mocks.apiPost,
  }),
  getApiBusinessErrorMessage: mocks.getApiBusinessErrorMessage,
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    error: mocks.toastError,
    info: mocks.toastInfo,
    success: mocks.toastSuccess,
  }),
}))

vi.mock('@/composables/useSilentSettingRefresh', () => ({
  useSilentSettingRefresh: mocks.useSilentSettingRefresh,
}))

vi.mock('@/components/cards/DownloaderCard.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'DownloaderCardStub',
      props: {
        downloader: { type: Object, required: true },
        downloaders: { type: Array, required: true },
        allowRefresh: { type: Boolean, default: true },
      },
      emits: ['change', 'close'],
      template: `
        <section :aria-label="'downloader-' + downloader.name">
          <span>{{ downloader.name }} / {{ downloader.type }} / {{ allowRefresh }}</span>
          <button
            :aria-label="'change-' + downloader.name"
            @click="$emit('change', { ...downloader, name: downloader.name + '-edited', enabled: true }, downloader.name)"
          >change</button>
          <button :aria-label="'remove-' + downloader.name" @click="$emit('close')">remove</button>
        </section>
      `,
    }),
  }
})

vi.mock('@/components/cards/MediaServerCard.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'MediaServerCardStub',
      props: {
        mediaserver: { type: Object, required: true },
        mediaservers: { type: Array, required: true },
        defaultSyncInterval: { type: Number, default: undefined },
      },
      emits: ['change', 'close'],
      template: `
        <section :aria-label="'mediaserver-' + mediaserver.name">
          <span>{{ mediaserver.name }} / {{ mediaserver.type }} / {{ defaultSyncInterval ?? 'none' }}</span>
          <button
            :aria-label="'change-' + mediaserver.name"
            @click="$emit('change', { ...mediaserver, name: mediaserver.name + '-edited', enabled: true }, mediaserver.name)"
          >change</button>
          <button :aria-label="'remove-' + mediaserver.name" @click="$emit('close')">remove</button>
        </section>
      `,
    }),
  }
})

vi.mock('vuedraggable', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      name: 'DraggableStub',
      props: { modelValue: { type: Array, default: () => [] } },
      emits: ['update:modelValue'],
      setup(props, { emit, slots }) {
        return () => {
          const items = props.modelValue as Array<{ name?: string }>
          return h('div', [
            h(
              'button',
              {
                'aria-label': `reverse-${items[0]?.name ?? 'empty'}`,
                onClick: () => emit('update:modelValue', [...items].reverse()),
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

/** 提供可手动完成或拒绝的请求，验证并发返回顺序。 */
function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
}

let systemEnv: Record<string, unknown>
let githubStatus: GithubTokenStatus

const downloadersFixture = [
  { name: '下载器1', type: 'qbittorrent', default: false, enabled: true, config: { host: 'qb.example' } },
  { name: '下载器3', type: 'transmission', default: false, enabled: false, config: { host: 'tr.example' } },
]

const mediaServersFixture = [
  { name: '服务器1', type: 'emby', enabled: true, config: { host: 'emby.example' } },
  { name: '服务器3', type: 'plex', enabled: false, config: { host: 'plex.example' } },
]

let downloadersSetting: Array<Record<string, unknown>>
let mediaServersSetting: Array<Record<string, unknown>>
let scrapingSetting: Record<string, boolean | string>

const BASIC_SETTING_KEYS = [
  'API_TOKEN',
  'APP_DOMAIN',
  'CUSTOMIZE_WALLPAPER_API_URL',
  'DB_TYPE',
  'WALLPAPER',
  'WALLPAPER_IMAGE_URL',
  'WALLPAPER_ROTATION_INTERVAL',
]

/** 用独立配置夹具响应设置页加载请求，阻止访问真实后端。 */
function mockLoadedSettings() {
  mocks.apiGet.mockImplementation((endpoint: string) => {
    if (endpoint === 'system/env') return { success: true, data: systemEnv }
    if (endpoint === 'github/auth/status') {
      return {
        success: true,
        data: structuredClone(githubStatus),
      }
    }
    if (endpoint === 'system/module-settings') {
      return {
        success: true,
        data: {
          modules: [
            {
              id: 'BackendDeclaredModule',
              name: 'backend-module',
              name_i18n: '后端动态模块',
              description_i18n: '测试模块说明',
              description_key: 'system.modules.BackendDeclaredModule.description',
              enabled: true,
            },
          ],
        },
      }
    }
    if (endpoint === 'system/module-catalog') {
      return {
        success: true,
        data: {
          modules: [
            {
              id: 'QbittorrentModule',
              name: 'Qbittorrent',
              name_i18n: 'Qbittorrent',
              type: 'downloader',
              subtype: 'Qbittorrent',
              option_value: 'qbittorrent',
              enabled: true,
              active: true,
            },
            {
              id: 'TransmissionModule',
              name: 'Transmission',
              name_i18n: 'Transmission',
              type: 'downloader',
              subtype: 'Transmission',
              option_value: 'transmission',
              enabled: true,
              active: true,
            },
            {
              id: 'EmbyModule',
              name: 'Emby',
              name_i18n: 'Emby',
              type: 'mediaserver',
              subtype: 'Emby',
              option_value: 'emby',
              enabled: true,
              active: true,
            },
            {
              id: 'JellyfinModule',
              name: 'Jellyfin',
              name_i18n: 'Jellyfin',
              type: 'mediaserver',
              subtype: 'Jellyfin',
              option_value: 'jellyfin',
              enabled: true,
              active: true,
            },
            {
              id: 'PlexModule',
              name: 'Plex',
              name_i18n: 'Plex',
              type: 'mediaserver',
              subtype: 'Plex',
              option_value: 'plex',
              enabled: true,
              active: true,
            },
          ],
        },
      }
    }
    if (endpoint === 'media/source') {
      return { success: true, data: [] }
    }
    if (endpoint === 'system/database/backups') return { success: true, data: [] }
    if (endpoint === 'system/setting/Downloaders')
      return { success: true, data: { value: structuredClone(downloadersSetting) } }
    if (endpoint === 'system/setting/MediaServers')
      return { success: true, data: { value: structuredClone(mediaServersSetting) } }
    if (endpoint === 'system/setting/ScrapingSwitchs')
      return { success: true, data: { value: structuredClone(scrapingSetting) } }
    throw new Error(`Unexpected GET ${endpoint}`)
  })
}

/** 为异步表单字段提供可真实回写 v-model 的测试边界。 */
function createModelFieldStub(name: string) {
  return defineComponent({
    name,
    inheritAttrs: false,
    props: {
      label: { type: String, default: '' },
      modelValue: { default: '' },
      placeholder: { type: String, default: '' },
      storage: { type: String, default: undefined },
    },
    emits: ['update:modelValue'],
    setup(props, { emit }) {
      return () =>
        h('label', [
          h('span', props.label),
          h('input', {
            'aria-label': props.label,
            'data-storage': props.storage,
            placeholder: props.placeholder,
            value: props.modelValue ?? '',
            onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value),
          }),
        ])
    },
  })
}

/** 保留选择值契约，排除 Vuetify 菜单动画和定位对设置业务测试的影响。 */
const SelectFieldStub = defineComponent({
  name: 'VSelectStub',
  props: {
    disabled: { type: Boolean, default: false },
    itemTitle: { type: String, default: 'title' },
    itemValue: { type: String, default: 'value' },
    items: { type: Array, default: () => [] },
    label: { type: String, default: '' },
    modelValue: { default: null },
    multiple: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const itemValue = (item: unknown) => {
      if (!item || typeof item !== 'object') return item
      return (item as Record<string, unknown>)[props.itemValue]
    }
    const itemTitle = (item: unknown) => {
      if (!item || typeof item !== 'object') return String(item ?? '')
      return String((item as Record<string, unknown>)[props.itemTitle] ?? '')
    }
    const findItemValue = (value: string) => props.items.map(itemValue).find(item => String(item) === value)

    return () =>
      h('label', [
        h('span', props.label),
        h(
          'select',
          {
            'aria-label': props.label,
            disabled: props.disabled,
            multiple: props.multiple,
            onChange: (event: Event) => {
              const select = event.target as HTMLSelectElement
              if (props.multiple) {
                const selectedValues = Array.from(select.selectedOptions, option => findItemValue(option.value))
                emit('update:modelValue', selectedValues)
                return
              }
              emit('update:modelValue', findItemValue(select.value))
            },
            ...(props.multiple ? {} : { value: String(props.modelValue ?? '') }),
          },
          props.items.map(item => {
            const value = itemValue(item)
            const selected = props.multiple
              ? (props.modelValue as unknown[] | null)?.some(modelValue => String(modelValue) === String(value))
              : String(props.modelValue ?? '') === String(value)
            return h('option', { selected, value: String(value) }, itemTitle(item))
          }),
        ),
      ])
  },
})

const CronFieldStub = createModelFieldStub('VCronFieldStub')
const PathFieldStub = createModelFieldStub('VPathFieldStub')

/** 用实际系统设置组件验证加载、编辑和保存。 */
async function renderSettings(props: { active?: boolean } = {}) {
  invalidateSharedData()
  const result = await renderWithProviders(AccountSettingSystem, {
    props,
    global: {
      components: { VCronField: CronFieldStub, VPathField: PathFieldStub },
      stubs: { VDialogCloseBtn: true, VSelect: SelectFieldStub },
    },
    stubActions: false,
  })
  await flushPromises()
  return result
}

/** 限定基础设置卡片，避免与高级设置中的控件重名。 */
function getBasicCard() {
  const card = screen.getByText('基础设置').closest('.v-card')
  expect(card).not.toBeNull()
  return within(card as HTMLElement)
}

/** 按标题限定当前要操作的设置卡片。 */
function getSettingsCard(title: string) {
  const card = screen.getByText(title, { selector: '.v-card-title' }).closest('.v-card')
  expect(card).not.toBeNull()
  return within(card as HTMLElement)
}

/** 从正式入口打开高级设置页签。 */
async function openAdvancedTab(tab: string) {
  await fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))
  await fireEvent.click(await screen.findByRole('tab', { name: tab }))
  return within(screen.getByRole('dialog'))
}

/** 兼容原生下拉替身与 Vuetify 菜单的选项操作。 */
async function selectOption(label: string, option: string) {
  const user = userEvent.setup()
  const control = screen.getByLabelText(label)
  if (control instanceof HTMLSelectElement) {
    if (control.multiple) {
      const nextOption = within(control).getByRole('option', { name: option }) as HTMLOptionElement
      await user.selectOptions(control, nextOption.value)
    } else {
      await user.selectOptions(control, option)
    }
    return
  }
  await user.click(control)
  await user.click(await screen.findByRole('option', { name: option }))
}

/** 按接口路径读取首个保存请求，验证持久化载荷。 */
function findPost(path: string) {
  return mocks.apiPost.mock.calls.find(call => call[0] === path)
}

describe('AccountSettingSystem', () => {
  beforeEach(() => {
    vuetify.theme.global.name.value = 'plain'
    vuetify.theme.themes.value.plain.dark = true
    vi.spyOn(console, 'log').mockImplementation(() => {})
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.toastError.mockReset()
    mocks.toastInfo.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.useSilentSettingRefresh.mockReset()
    systemEnv = {
      ACOUSTID_API_KEY: 'b1auxfOzAg',
      APP_DOMAIN: 'https://moviepilot.example',
      API_TOKEN: '1234567890abcdef',
      DB_TYPE: 'sqlite',
      RUST_ACCEL_AVAILABLE: false,
    }
    githubStatus = {
      configured: false,
      valid: null,
      source: null,
      login: null,
      masked_token: null,
      expires_at: null,
      needs_reauthorization: false,
    }
    downloadersSetting = structuredClone(downloadersFixture)
    mediaServersSetting = structuredClone(mediaServersFixture)
    scrapingSetting = {}
    mocks.apiPost.mockResolvedValue({ success: true })
    mockLoadedSettings()
  })

  it('loads and saves music provider settings from advanced media settings', async () => {
    systemEnv.AMLL_BASE_URL = 'https://loaded-amll.example'
    await renderSettings()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/env'))

    await fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))
    await fireEvent.click(await screen.findByRole('tab', { name: '媒体' }))

    const dialog = within(screen.getByRole('dialog'))
    const input = await dialog.findByLabelText('AcoustID API Key')
    expect(input).toHaveValue('b1auxfOzAg')
    await fireEvent.update(input, 'custom-acoustid-key')
    const amllInput = await dialog.findByLabelText('AMLL TTML 服务地址')
    expect(amllInput).toHaveValue('https://loaded-amll.example')
    await fireEvent.update(amllInput, 'https://custom-amll.example')
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'system/env',
        expect.objectContaining({
          ACOUSTID_API_KEY: 'custom-acoustid-key',
          AMLL_BASE_URL: 'https://custom-amll.example',
        }),
      )
    })
  })

  it('loads declared basic values, preserves defaults, and follows active refresh state', async () => {
    const { rerender } = await renderSettings()

    expect(await screen.findByLabelText('访问域名')).toHaveValue('https://moviepilot.example')
    expect(screen.getByLabelText('API令牌')).toHaveValue('1234567890abcdef')
    const wallpaperSelect = screen.getByLabelText('背景壁纸')
    expect(wallpaperSelect).toHaveValue('tmdb')
    expect(
      within(wallpaperSelect)
        .getAllByRole('option')
        .map(option => option.textContent),
    ).toEqual(['TMDB电影海报', 'Bing每日壁纸', '媒体服务器', '静态图片', '自定义', '无壁纸'])
    expect(screen.getByLabelText('壁纸轮换时间')).toHaveValue('60')

    const refreshOptions = mocks.useSilentSettingRefresh.mock.calls[0]?.[1]
    expect(refreshOptions.active.value).toBe(true)
    await rerender({ active: false })
    expect(refreshOptions.active.value).toBe(false)
  })

  it('keeps the GitHub section collapsed while exposing connection status', async () => {
    await renderSettings()

    expect(screen.getByRole('button', { name: 'GitHub Token' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('未连接')).toBeInTheDocument()
  })

  it('keeps manual GitHub Token input available after a successful connection', async () => {
    githubStatus = {
      configured: true,
      valid: true,
      source: 'oauth',
      login: 'octocat',
      masked_token: 'gho_****abcd',
      expires_at: null,
      needs_reauthorization: false,
    }
    await renderSettings()

    expect(screen.getByText('已连接')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'GitHub Token' }))
    expect(screen.getByText('octocat')).toBeInTheDocument()
    expect(screen.getByLabelText('GitHub PAT')).toBeInTheDocument()
  })

  it('saves basic settings and queues success before updating the global settings store', async () => {
    const { pinia } = await renderSettings()
    const globalSettings = useGlobalSettingsStore(pinia)
    const setGlobalSettings = vi.spyOn(globalSettings, 'setData')
    await screen.findByDisplayValue('https://moviepilot.example')
    await fireEvent.update(screen.getByLabelText('访问域名'), 'https://new.example')
    mocks.toastSuccess.mockClear()

    await fireEvent.click(getBasicCard().getByRole('button', { name: '保存' }))

    await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledWith('system/env', expect.any(Object)))
    const payload = mocks.apiPost.mock.calls.find(call => call[0] === 'system/env')?.[1]
    expect(Object.keys(payload).sort()).toEqual([...BASIC_SETTING_KEYS].sort())
    expect(payload).toEqual(
      expect.objectContaining({
        APP_DOMAIN: 'https://new.example',
        API_TOKEN: '1234567890abcdef',
        DB_TYPE: 'sqlite',
        WALLPAPER: 'tmdb',
        WALLPAPER_IMAGE_URL: null,
        WALLPAPER_ROTATION_INTERVAL: 60,
      }),
    )
    expect(globalSettings.getData).toEqual(expect.objectContaining({ APP_DOMAIN: 'https://new.example' }))
    expect(mocks.toastSuccess).toHaveBeenCalledWith('基础设置保存成功')
    expect(mocks.toastSuccess.mock.invocationCallOrder[0]).toBeLessThan(setGlobalSettings.mock.invocationCallOrder[0])
  })

  it('recovers after business and HTTP failures while preserving the edited value', async () => {
    mocks.apiPost
      .mockResolvedValueOnce({ success: false, message: 'save denied' })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ success: true })
    await renderSettings()
    await screen.findByDisplayValue('https://moviepilot.example')
    const domain = screen.getByLabelText('访问域名')
    const save = getBasicCard().getByRole('button', { name: '保存' })
    await fireEvent.update(domain, 'https://kept.example')

    await fireEvent.click(save)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('设置保存失败：请求失败！'))
    expect(domain).toHaveValue('https://kept.example')
    expect(save).toBeEnabled()

    await fireEvent.click(save)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(2))
    expect(domain).toHaveValue('https://kept.example')
    expect(mocks.toastSuccess).not.toHaveBeenCalled()

    await fireEvent.click(save)
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('基础设置保存成功'))
  })

  it('suppresses silent refresh while basic settings are being saved', async () => {
    const pendingSave = createDeferred<{ success: boolean }>()
    mocks.apiPost.mockImplementationOnce(() => pendingSave.promise)
    await renderSettings()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/env'))
    const refresh = mocks.useSilentSettingRefresh.mock.calls[0]?.[0] as () => Promise<void>
    mocks.apiGet.mockClear()

    await fireEvent.click(getBasicCard().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledWith('system/env', expect.any(Object)))
    await refresh()
    expect(mocks.apiGet).not.toHaveBeenCalled()

    pendingSave.resolve({ success: true })
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('基础设置保存成功'))
    await refresh()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/env'))
  })

  it('saves a manually entered GitHub PAT through the dedicated endpoint', async () => {
    await renderSettings()
    await screen.findByDisplayValue('https://moviepilot.example')
    await fireEvent.click(screen.getByRole('button', { name: 'GitHub Token' }))
    await fireEvent.update(screen.getByLabelText('GitHub PAT'), 'github-token')
    await fireEvent.click(screen.getByRole('button', { name: '保存 Token' }))
    await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledWith('github/auth/manual', { token: 'github-token' }))
    expect(findPost('github/auth/manual')?.[1]).toEqual({ token: 'github-token' })
  })

  it('round-trips the user-editable application and wallpaper settings', async () => {
    await renderSettings()
    await screen.findByDisplayValue('https://moviepilot.example')
    await selectOption('背景壁纸', '自定义')
    await fireEvent.update(screen.getByLabelText('自定义壁纸API地址'), 'https://wallpaper.example/api')

    await fireEvent.click(getBasicCard().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('基础设置保存成功'))
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({
        CUSTOMIZE_WALLPAPER_API_URL: 'https://wallpaper.example/api',
        WALLPAPER: 'customize',
      }),
    )
  })

  it('round-trips a static wallpaper address without showing rotation settings', async () => {
    await renderSettings()
    await screen.findByDisplayValue('https://moviepilot.example')
    await selectOption('背景壁纸', '静态图片')
    await fireEvent.update(screen.getByLabelText('静态壁纸地址'), '/local/wallpaper.jpg')
    expect(screen.queryByLabelText('壁纸轮换时间')).not.toBeInTheDocument()

    await fireEvent.click(getBasicCard().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('基础设置保存成功'))
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({
        WALLPAPER: 'static',
        WALLPAPER_IMAGE_URL: '/local/wallpaper.jpg',
        WALLPAPER_ROTATION_INTERVAL: 60,
      }),
    )
  })

  it('hides rotation settings when wallpaper is disabled', async () => {
    await renderSettings()
    await screen.findByDisplayValue('https://moviepilot.example')

    await selectOption('背景壁纸', '无壁纸')

    expect(screen.queryByLabelText('壁纸轮换时间')).not.toBeInTheDocument()
  })

  it('keeps wallpaper controls visible and editable in effective light mode', async () => {
    systemEnv = { ...systemEnv, WALLPAPER: 'static', WALLPAPER_IMAGE_URL: '/local/existing.jpg' }
    vuetify.theme.themes.value.plain.dark = false
    await renderSettings()
    await screen.findByDisplayValue('https://moviepilot.example')

    expect(screen.getByLabelText('背景壁纸')).toHaveValue('static')
    expect(screen.getByLabelText('静态壁纸地址')).toHaveValue('/local/existing.jpg')
    expect(screen.queryByLabelText('自定义壁纸API地址')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('壁纸轮换时间')).not.toBeInTheDocument()

    await fireEvent.update(screen.getByLabelText('静态壁纸地址'), '/local/daylight.jpg')
    await fireEvent.click(getBasicCard().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('基础设置保存成功'))
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({ WALLPAPER: 'static', WALLPAPER_IMAGE_URL: '/local/daylight.jpg' }),
    )
    expect(mocks.apiPost).toHaveBeenCalledTimes(1)
  })

  it('publishes the saved wallpaper configuration only after the save succeeds', async () => {
    await renderSettings()
    await screen.findByDisplayValue('https://moviepilot.example')
    const store = useGlobalSettingsStore()
    store.setData({ WALLPAPER: 'static', WALLPAPER_IMAGE_URL: '/local/old.jpg' })
    await selectOption('背景壁纸', '静态图片')
    await fireEvent.update(screen.getByLabelText('静态壁纸地址'), '/local/new.jpg')
    expect(store.get('WALLPAPER_IMAGE_URL')).toBe('/local/old.jpg')
    mocks.apiPost.mockRejectedValueOnce(new Error('Synthetic save failure'))
    await fireEvent.click(getBasicCard().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    expect(store.get('WALLPAPER_IMAGE_URL')).toBe('/local/old.jpg')

    await fireEvent.click(getBasicCard().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(store.get('WALLPAPER_IMAGE_URL')).toBe('/local/new.jpg'))
  })

  it('owns downloader creation, card changes, removal, ordering, default correction, and reload', async () => {
    const user = userEvent.setup()
    await renderSettings()
    expect(await screen.findByText('下载器1 / qbittorrent / true')).toBeInTheDocument()
    const card = getSettingsCard('下载器')

    await user.click(card.getAllByRole('button').at(-1)!)
    await user.click(await screen.findByText('Qbittorrent', { selector: '.v-list-item-title' }))
    expect(screen.getByText('下载器4 / qbittorrent / true')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'reverse-下载器1' }))
    await user.click(screen.getByRole('button', { name: 'change-下载器3' }))
    await user.click(screen.getByRole('button', { name: 'remove-下载器1' }))
    expect(screen.getByText('下载器3-edited / transmission / true')).toBeInTheDocument()
    expect(screen.queryByLabelText('downloader-下载器1')).not.toBeInTheDocument()

    await user.click(card.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('下载器设置保存成功'))
    expect(findPost('system/setting/Downloaders')?.[1]).toEqual([
      expect.objectContaining({ default: false, enabled: false, name: '下载器4', type: 'qbittorrent' }),
      expect.objectContaining({ default: true, enabled: true, name: '下载器3-edited', type: 'transmission' }),
    ])
    expect(mocks.toastInfo).toHaveBeenCalledWith('未设置默认下载器，已将【下载器3-edited】作为默认下载器')
    await waitFor(() => expect(screen.getByText('下载器1 / qbittorrent / true')).toBeInTheDocument())
    expect(screen.queryByText('下载器3-edited / transmission / true')).not.toBeInTheDocument()
  })

  it('owns media server creation, card changes, removal, ordering, legacy interval, and reload', async () => {
    const user = userEvent.setup()
    systemEnv.MEDIASERVER_SYNC_INTERVAL = 12
    await renderSettings()
    expect(await screen.findByText('服务器1 / emby / 12')).toBeInTheDocument()
    const card = getSettingsCard('媒体服务器')

    await user.click(card.getAllByRole('button').at(-1)!)
    await user.click(await screen.findByText('Emby', { selector: '.v-list-item-title' }))
    expect(screen.getByText('服务器4 / emby / 12')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'reverse-服务器1' }))
    await user.click(screen.getByRole('button', { name: 'change-服务器3' }))
    await user.click(screen.getByRole('button', { name: 'remove-服务器1' }))
    expect(screen.getByText('服务器3-edited / plex / 12')).toBeInTheDocument()

    await user.click(card.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('媒体服务器设置保存成功'))
    expect(findPost('system/setting/MediaServers')?.[1]).toEqual([
      expect.objectContaining({ enabled: false, name: '服务器4', type: 'emby' }),
      expect.objectContaining({ enabled: true, name: '服务器3-edited', type: 'plex' }),
    ])
    await waitFor(() => expect(screen.getByText('服务器1 / emby / 12')).toBeInTheDocument())
    expect(screen.queryByText('服务器3-edited / plex / 12')).not.toBeInTheDocument()
  })

  it('keeps disabled and newly added service types available for another configuration', async () => {
    const user = userEvent.setup()
    systemEnv.MEDIASERVER_SYNC_INTERVAL = 12
    await renderSettings()
    await screen.findByText('服务器1 / emby / 12')

    const downloaderCard = getSettingsCard('下载器')
    await user.click(downloaderCard.getAllByRole('button').at(-1)!)
    await user.click(await screen.findByText('Transmission', { selector: '.v-list-item-title' }))
    expect(screen.getByText('下载器4 / transmission / true')).toBeInTheDocument()
    await user.click(downloaderCard.getAllByRole('button').at(-1)!)
    expect(await screen.findByText('Transmission', { selector: '.v-list-item-title' })).toBeInTheDocument()

    const mediaCard = getSettingsCard('媒体服务器')
    await user.click(mediaCard.getAllByRole('button').at(-1)!)
    await user.click(await screen.findByText('Jellyfin', { selector: '.v-list-item-title' }))
    expect(screen.getByText('服务器4 / jellyfin / 12')).toBeInTheDocument()
    await user.click(mediaCard.getAllByRole('button').at(-1)!)
    await user.click(await screen.findByText('Jellyfin', { selector: '.v-list-item-title' }))
    expect(screen.getByText('服务器5 / jellyfin / 12')).toBeInTheDocument()
  })

  it('prevents duplicate media server saves while the request is pending', async () => {
    const pendingPost = createDeferred<{ success: boolean }>()
    mocks.apiPost.mockReturnValue(pendingPost.promise)
    await renderSettings()

    const saveButton = getSettingsCard('媒体服务器').getByRole('button', { name: '保存' })
    await fireEvent.click(saveButton)

    await waitFor(() => expect(findPost('system/setting/MediaServers')).toBeDefined())
    expect(saveButton).toBeDisabled()
    expect(saveButton).toHaveAttribute('aria-busy', 'true')

    await fireEvent.click(saveButton)
    expect(mocks.apiPost.mock.calls.filter(call => call[0] === 'system/setting/MediaServers')).toHaveLength(1)

    pendingPost.resolve({ success: true })
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('媒体服务器设置保存成功'))
    await waitFor(() => expect(saveButton).toBeEnabled())
  })

  it('round-trips representative advanced tabs and normalizes scraping and empty log values', async () => {
    systemEnv = {
      ...systemEnv,
      AUXILIARY_AUTH_ENABLE: true,
      TMDB_API_KEY: 'old-tmdb-key',
      LOG_FILE_FORMAT: '',
      PLUGIN_LOCAL_REPO_PATHS: '/plugins/old',
      RUST_ACCEL_AVAILABLE: true,
      RUST_ACCEL: true,
    }
    scrapingSetting = { movie_nfo: true, movie_poster: false, movie_backdrop: 'overwrite' }
    await renderSettings()

    const dialog = await openAdvancedTab('系统')
    expect(dialog.getByLabelText('用户辅助认证')).toBeChecked()
    await fireEvent.click(dialog.getByLabelText('用户辅助认证'))

    await fireEvent.click(dialog.getByRole('tab', { name: '媒体' }))
    expect(dialog.getByLabelText('TMDB API Key')).toHaveValue('old-tmdb-key')
    await fireEvent.update(dialog.getByLabelText('TMDB API Key'), 'new-tmdb-key')

    await fireEvent.click(dialog.getByRole('tab', { name: '日志' }))
    expect(dialog.getByLabelText('日志文件格式')).toHaveValue('')

    await fireEvent.click(dialog.getByRole('tab', { name: '实验室' }))
    expect(dialog.getByLabelText('Rust 加速')).toBeChecked()
    expect(dialog.getByLabelText('Rust 加速')).toHaveAttribute('aria-disabled', 'false')
    await fireEvent.update(dialog.getByLabelText('本地插件仓库路径'), '/plugins/new')

    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({
        AUXILIARY_AUTH_ENABLE: false,
        LOG_FILE_FORMAT: null,
        PLUGIN_LOCAL_REPO_PATHS: '/plugins/new',
        RUST_ACCEL: true,
        TMDB_API_KEY: 'new-tmdb-key',
      }),
    )
    expect(findPost('system/setting/ScrapingSwitchs')?.[1]).toEqual(
      expect.objectContaining({
        movie_backdrop: 'overwrite',
        movie_nfo: 'missingOnly',
        movie_poster: 'skip',
        music_lyrics: 'upgrade',
      }),
    )
    expect(mocks.toastSuccess).toHaveBeenCalledWith('高级设置保存成功')
  })

  // 通过可见开关验证旧配置默认值、显式状态和独立的环境配置保存边界。
  it.each([undefined, false, true])('loads season image root setting %s and saves the toggled value', async enabled => {
    if (enabled !== undefined) systemEnv.SCRAP_SEASON_IMAGE_TO_ROOT = enabled
    scrapingSetting = { season_poster: 'missingOnly', season_banner: 'skip' }
    await renderSettings()
    const dialog = await openAdvancedTab('媒体')
    await fireEvent.click(dialog.getByRole('button', { name: /刮削开关设置/ }))
    const rootSwitch = await dialog.findByLabelText('季图片同时写入剧集根目录')

    expect(rootSwitch).toHaveProperty('checked', enabled ?? true)
    await fireEvent.click(rootSwitch)
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({ SCRAP_SEASON_IMAGE_TO_ROOT: !(enabled ?? true) }),
    )
    expect(findPost('system/setting/ScrapingSwitchs')?.[1]).toEqual(
      expect.objectContaining({ season_poster: 'missingOnly', season_banner: 'skip' }),
    )
    expect(findPost('system/setting/ScrapingSwitchs')?.[1]).not.toHaveProperty('SCRAP_SEASON_IMAGE_TO_ROOT')
  })

  // 图片写入设置属于部署配置，不能混入按媒体类型存储的刮削策略。
  it.each([
    ['SCRAP_IMAGE_ALIAS', '写入图片兼容别名'],
    ['SCRAP_4K_BACKGROUND', '获取 Fanart 4K 背景图'],
  ])('loads and saves %s independently of scraping policies', async (key, label) => {
    systemEnv.FANART_ENABLE = true
    systemEnv[key] = false
    scrapingSetting = { movie_backdrop: 'missingOnly', movie_thumb: 'skip' }
    await renderSettings()
    const dialog = await openAdvancedTab('媒体')
    await fireEvent.click(dialog.getByRole('button', { name: /刮削开关设置/ }))
    const imageSwitch = await dialog.findByLabelText(label)

    expect(imageSwitch).not.toBeChecked()
    await fireEvent.click(imageSwitch)
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(expect.objectContaining({ [key]: true }))
    expect(findPost('system/setting/ScrapingSwitchs')?.[1]).toEqual(
      expect.objectContaining({ movie_backdrop: 'missingOnly', movie_thumb: 'skip' }),
    )
    expect(findPost('system/setting/ScrapingSwitchs')?.[1]).not.toHaveProperty(key)
  })

  it('keeps compatible defaults for new image settings on older backends', async () => {
    systemEnv.FANART_ENABLE = true
    await renderSettings()
    const dialog = await openAdvancedTab('媒体')
    await fireEvent.click(dialog.getByRole('button', { name: /刮削开关设置/ }))

    expect(await dialog.findByLabelText('写入图片兼容别名')).toBeChecked()
    expect(await dialog.findByLabelText('获取 Fanart 4K 背景图')).toBeChecked()
  })

  it('renders module switches from the backend catalog and saves their states', async () => {
    await renderSettings()
    const dialog = await openAdvancedTab('媒体')

    const moduleSwitch = dialog.getByLabelText('后端动态模块')
    expect(moduleSwitch).toBeChecked()
    await fireEvent.click(moduleSwitch)
    expect(moduleSwitch).not.toBeChecked()

    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({
        MODULE_ENABLE: { BackendDeclaredModule: false },
      }),
    )
  })

  it.each([{ modules: [] }, { modules: [{ id: 'MusicBrainzModule', name: 'MusicBrainz', enabled: true }] }])(
    'hides the entire media module section when no visible module remains (%j)',
    async ({ modules }) => {
      systemEnv.MUSIC_ENABLE = false
      const previous = mocks.apiGet.getMockImplementation()!
      mocks.apiGet.mockImplementation((endpoint: string) =>
        endpoint === 'system/module-settings' ? { success: true, data: { modules } } : previous(endpoint),
      )
      await renderSettings()
      const dialog = await openAdvancedTab('媒体')

      expect(dialog.queryByRole('region', { name: '媒体模块' })).not.toBeInTheDocument()
      expect(dialog.getByLabelText('音乐功能')).not.toBeChecked()
      expect(dialog.getByRole('region', { name: '通用识别' })).toBeInTheDocument()
      await fireEvent.click(dialog.getByLabelText('音乐功能'))
      expect(dialog.queryByRole('region', { name: '媒体模块' }) !== null).toBe(modules.length > 0)
    },
  )

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])('loads and saves independent update switches (%s, %s)', async (autoUpdate, updateDev) => {
    systemEnv.MOVIEPILOT_AUTO_UPDATE = autoUpdate
    systemEnv.MOVIEPILOT_UPDATE_DEV = updateDev
    await renderSettings()
    const dialog = await openAdvancedTab('系统')
    const autoSwitch = dialog.getByLabelText('自动检查版本更新')
    const devSwitch = dialog.getByLabelText('跟踪 Dev 开发版')
    expect((autoSwitch as HTMLInputElement).checked).toBe(autoUpdate)
    expect((devSwitch as HTMLInputElement).checked).toBe(updateDev)
    await fireEvent.click(autoSwitch)
    expect((devSwitch as HTMLInputElement).checked).toBe(updateDev)
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({ MOVIEPILOT_AUTO_UPDATE: !autoUpdate, MOVIEPILOT_UPDATE_DEV: updateDev }),
    )
  })

  it('round-trips all advanced system switches with independent boolean update settings', async () => {
    const { pinia } = await renderSettings()
    const dialog = await openAdvancedTab('系统')
    for (const label of [
      '用户辅助认证',
      '全局图片缓存',
      '分享订阅数据',
      '上报插件安装数据',
      '上报安装版本统计',
      '分享工作流数据',
      '社区勋章',
      '大内存模式',
      '数据库WAL模式',
      '自动检查版本更新',
      '跟踪 Dev 开发版',
      '自动更新站点资源',
    ]) {
      await fireEvent.click(dialog.getByLabelText(label))
    }
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({
        AUXILIARY_AUTH_ENABLE: true,
        AUTO_UPDATE_RESOURCE: false,
        BIG_MEMORY_MODE: true,
        DB_WAL_ENABLE: true,
        GLOBAL_IMAGE_CACHE: true,
        MOVIEPILOT_AUTO_UPDATE: true,
        MOVIEPILOT_UPDATE_DEV: true,
        PLUGIN_STATISTIC_SHARE: false,
        SUBSCRIBE_STATISTIC_SHARE: false,
        USAGE_STATISTIC_SHARE: false,
        WORKFLOW_STATISTIC_SHARE: false,
        COMMUNITY_MEDALS_ENABLE: false,
      }),
    )
    // 社区勋章开关保存后立即同步到全局设置，头像菜单不必重新登录即可隐藏入口。
    expect(useGlobalSettingsStore(pinia).globalSettings.COMMUNITY_MEDALS_ENABLED).toBe(false)
  })

  it('loads a disabled CUE setting and allows enabling it without online music modules', async () => {
    systemEnv.MUSIC_CUE_ENABLE = false
    systemEnv.MODULE_ENABLE = { MusicBrainzModule: false, TheAudioDbModule: false }
    await renderSettings()
    const dialog = await openAdvancedTab('媒体')
    const cueSwitch = dialog.getByLabelText('音乐 CUE 识别')
    expect(cueSwitch).not.toBeChecked()
    await fireEvent.click(cueSwitch)
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(expect.objectContaining({ MUSIC_CUE_ENABLE: true }))
  })

  it.each([undefined, true, false])('loads and saves local music covers with initial value %s', async initial => {
    if (initial !== undefined) systemEnv.MUSIC_LOCAL_COVER_ENABLE = initial
    systemEnv.MODULE_ENABLE = { MusicBrainzModule: false, TheAudioDbModule: false }
    await renderSettings()
    const dialog = await openAdvancedTab('媒体')
    const coverSwitch = dialog.getByLabelText('音乐本地封面')
    const enabled = initial ?? true
    expect(coverSwitch).toHaveProperty('checked', enabled)
    expect(coverSwitch.closest('section')).toHaveAccessibleName('音乐元数据')
    await fireEvent.click(coverSwitch)
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(expect.objectContaining({ MUSIC_LOCAL_COVER_ENABLE: !enabled }))
  })

  it.each([
    [undefined, 'strict', '严格校验失败时回落忽略时长', 'fallback_ignore_duration'],
    ['fallback_ignore_duration', 'fallback_ignore_duration', '忽略时长校验', 'ignore_duration'],
    ['ignore_duration', 'ignore_duration', '严格校验（默认）', 'strict'],
  ])(
    'loads and saves automatic music track alignment from %s to %s',
    async (initial, expectedInitial, targetLabel, expectedSaved) => {
      if (initial !== undefined) systemEnv.MUSIC_TRACK_MATCH = initial
      systemEnv.MODULE_ENABLE = { MusicBrainzModule: false, TheAudioDbModule: false }
      await renderSettings()
      const dialog = await openAdvancedTab('媒体')
      const trackMatchSelect = dialog.getByLabelText('自动整理曲目对齐方式')
      expect(trackMatchSelect).toHaveValue(expectedInitial)
      expect(trackMatchSelect.closest('section')).toHaveAccessibleName('音乐元数据')
      await selectOption('自动整理曲目对齐方式', targetLabel)
      await fireEvent.click(dialog.getByRole('button', { name: '保存' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(findPost('system/env')?.[1]).toEqual(expect.objectContaining({ MUSIC_TRACK_MATCH: expectedSaved }))
    },
  )

  it('shows artist canonical-name controls in advanced music settings and saves the selected fallback', async () => {
    systemEnv.MODULE_ENABLE = { MusicBrainzModule: true }
    await renderSettings()
    const dialog = await openAdvancedTab('媒体')
    const canonicalNameSwitch = dialog.getByLabelText('艺人规范名归一')

    expect(canonicalNameSwitch).not.toBeChecked()
    expect(dialog.queryByLabelText('非汉字艺人显示名回退策略')).not.toBeInTheDocument()
    await fireEvent.click(canonicalNameSwitch)

    const fallbackSelect = dialog.getByLabelText('非汉字艺人显示名回退策略')
    expect(fallbackSelect).toHaveValue('zh_then_latin')
    const firstMusicSwitch = dialog.getByLabelText('音乐媒体信息转简体中文')
    expect(fallbackSelect.compareDocumentPosition(firstMusicSwitch) & 4).toBe(4)
    await selectOption('非汉字艺人显示名回退策略', '优先拉丁别名，其次中文别名')
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({
        MUSIC_ARTIST_CANONICAL_NAME: true,
        MUSIC_ARTIST_NAME_FALLBACK: 'latin_then_zh',
      }),
    )
  })

  it('round-trips advanced media metadata, recognition, and Fanart settings', async () => {
    const user = userEvent.setup()
    await renderSettings()
    const dialog = await openAdvancedTab('媒体')
    expect(dialog.getByLabelText('音乐媒体信息转简体中文')).toBeChecked()
    expect(dialog.getByLabelText('音乐 CUE 识别')).toBeChecked()
    expect(dialog.getByLabelText('歌词正文转简体中文')).not.toBeChecked()
    expect(dialog.getByLabelText('音乐发行地区优先级')).toHaveValue(['CN', 'TW', 'HK'])
    expect(dialog.getByLabelText('音乐文字字形优先级')).toHaveValue(['Hans', 'Hant', 'Latn'])
    expect(dialog.getByLabelText('AMLL TTML 服务地址')).toHaveValue('https://api.amll.dev')
    await fireEvent.update(dialog.getByLabelText('TMDB API服务地址'), 'api.tmdb.org')
    await fireEvent.update(dialog.getByLabelText('TMDB API Key'), 'tmdb-key')
    await fireEvent.click(dialog.getByLabelText('Bangumi代理'))
    await fireEvent.update(dialog.getByLabelText('Bangumi 数据代理地址'), 'https://bangumi-api.example/base')
    await fireEvent.update(dialog.getByLabelText('Bangumi 图片代理地址'), 'https://bangumi-image.example/?url=')
    await fireEvent.update(dialog.getByLabelText('AcoustID API Key'), 'acoustid-key')
    await fireEvent.update(dialog.getByLabelText('TheAudioDB API Key'), 'audiodb-key')
    await fireEvent.update(dialog.getByLabelText('LRCLIB 服务地址'), 'https://lyrics.example')
    await fireEvent.update(dialog.getByLabelText('AMLL TTML 服务地址'), 'https://amll.example')
    await fireEvent.update(dialog.getByLabelText('歌词批次查询预算'), '90')
    await fireEvent.update(dialog.getByLabelText('歌词来源最大重试等待'), '3')
    await fireEvent.update(dialog.getByLabelText('TMDB 图片服务地址'), 'image.tmdb.org')
    await fireEvent.update(dialog.getByLabelText('音乐封面代理地址'), 'https://music.example')
    await selectOption('TMDB 元数据语言', '繁体中文')
    await fireEvent.update(dialog.getByLabelText('单条媒体元数据缓存有效期'), '48')
    for (const label of [
      '跟随TMDB识别整理',
      'TMDB 刮削原语种图片',
      '音乐媒体信息转简体中文',
      '歌词正文转简体中文',
      '音乐 CUE 识别',
      '优先使用插件识别',
      '共享使用媒体识别数据',
      'Fanart图片数据源',
    ]) {
      await fireEvent.click(dialog.getByLabelText(label))
    }
    await fireEvent.update(dialog.getByLabelText('Fanart 图片代理地址'), 'https://fanart-image.example/?url=')
    const fanartLanguages = dialog.getByLabelText('Fanart语言')
    expect(fanartLanguages).toHaveValue(['zh', 'en'])
    await selectOption('Fanart语言', '日文')
    await waitFor(() => expect(fanartLanguages).toHaveValue(['zh', 'en', 'ja']))
    await user.deselectOptions(fanartLanguages, 'en')
    await waitFor(() => expect(fanartLanguages).toHaveValue(['zh', 'ja']))
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({
        ACOUSTID_API_KEY: 'acoustid-key',
        AMLL_BASE_URL: 'https://amll.example',
        BANGUMI_PROXY_ENABLE: true,
        BANGUMI_API_DOMAIN: 'https://bangumi-api.example/base',
        BANGUMI_IMAGE_DOMAIN: 'https://bangumi-image.example/?url=',
        FANART_ENABLE: true,
        FANART_IMAGE_DOMAIN: 'https://fanart-image.example/?url=',
        FANART_LANG: 'zh,ja',
        MEDIA_RECOGNIZE_SHARE: false,
        META_CACHE_EXPIRE: '48',
        LRCLIB_BASE_URL: 'https://lyrics.example',
        LYRICS_BATCH_TIMEOUT: 90,
        LYRICS_PROVIDER_RETRY_MAX_WAIT: 3,
        MUSIC_COVER_PROXY: 'https://music.example',
        MUSIC_METADATA_TO_SIMPLIFIED: false,
        MUSIC_LYRICS_TO_SIMPLIFIED: true,
        MUSIC_CUE_ENABLE: false,
        MUSIC_RELEASE_REGION_PRIORITY: 'CN,TW,HK',
        MUSIC_RELEASE_SCRIPT_PRIORITY: 'Hans,Hant,Latn',
        RECOGNIZE_PLUGIN_FIRST: true,
        SCRAP_FOLLOW_TMDB: false,
        TMDB_API_DOMAIN: 'api.tmdb.org',
        TMDB_API_KEY: 'tmdb-key',
        TMDB_IMAGE_DOMAIN: 'image.tmdb.org',
        TMDB_LOCALE: 'zh-TW',
        TMDB_SCRAP_ORIGINAL_IMAGE: true,
        THEAUDIODB_API_KEY: 'audiodb-key',
      }),
    )
  })

  it('keeps the default zh TMDB locale and saves Simplified Chinese as zh-CN', async () => {
    systemEnv.TMDB_LOCALE = 'zh'
    await renderSettings()
    const dialog = await openAdvancedTab('媒体')
    expect(dialog.getByLabelText('TMDB 元数据语言')).toHaveDisplayValue('中文')

    await selectOption('TMDB 元数据语言', '简体中文')
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(expect.objectContaining({ TMDB_LOCALE: 'zh-CN' }))
  })

  it('shows Fanart image proxy between data source switch and language only when Fanart is enabled', async () => {
    await renderSettings()
    const dialog = await openAdvancedTab('媒体')

    expect(dialog.queryByLabelText('Fanart 图片代理地址')).not.toBeInTheDocument()
    const fanartSwitch = dialog.getByLabelText('Fanart图片数据源')
    await fireEvent.click(fanartSwitch)

    const fanartImageProxy = dialog.getByLabelText('Fanart 图片代理地址')
    const fanartLanguage = dialog.getByLabelText('Fanart语言')
    expect(fanartSwitch.compareDocumentPosition(fanartImageProxy) & 4).toBe(4)
    expect(fanartImageProxy.compareDocumentPosition(fanartLanguage) & 4).toBe(4)

    await fireEvent.click(fanartSwitch)
    expect(dialog.queryByLabelText('Fanart 图片代理地址')).not.toBeInTheDocument()
    expect(dialog.queryByLabelText('Fanart语言')).not.toBeInTheDocument()
  })

  it.each([false, true])(
    'loads lyrics simplification %s and saves it independently of music modules',
    async enabled => {
      systemEnv.MUSIC_LYRICS_TO_SIMPLIFIED = enabled
      systemEnv.MUSIC_METADATA_TO_SIMPLIFIED = true
      systemEnv.MODULE_ENABLE = { MusicBrainzModule: false, LrclibModule: false, AmllModule: false }
      await renderSettings()
      const dialog = await openAdvancedTab('媒体')
      const lyricsSwitch = dialog.getByLabelText('歌词正文转简体中文')
      expect((lyricsSwitch as HTMLInputElement).checked).toBe(enabled)
      await fireEvent.click(lyricsSwitch)
      await fireEvent.click(dialog.getByRole('button', { name: '保存' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(findPost('system/env')?.[1]).toEqual(
        expect.objectContaining({ MUSIC_LYRICS_TO_SIMPLIFIED: !enabled, MUSIC_METADATA_TO_SIMPLIFIED: true }),
      )
    },
  )

  it('round-trips advanced network fields and extends both image access lists', async () => {
    const user = userEvent.setup()
    await renderSettings()
    const dialog = await openAdvancedTab('网络')
    await fireEvent.update(dialog.getByLabelText('代理服务器'), 'socks5://proxy.example:1080')
    await fireEvent.update(dialog.getByLabelText('Github加速代理'), 'https://github-proxy.example')
    await fireEvent.update(dialog.getByLabelText('PIP加速代理'), 'https://pypi.example/simple')
    await fireEvent.click(dialog.getByLabelText('DNS Over HTTPS'))
    await fireEvent.update(dialog.getByLabelText('DOH 服务器'), 'https://dns.example/dns-query')
    await fireEvent.update(dialog.getByLabelText('DOH 域名'), 'example.com')
    await user.click(dialog.getByText('安全图片域名'))

    const domainInput = dialog.getByPlaceholderText('添加域名，如：image.tmdb.org')
    await fireEvent.update(domainInput, 'cdn.example.com')
    await user.click(domainInput.closest('.v-input')!.querySelector('button')!)
    const rangeInput = dialog.getByPlaceholderText('添加 CIDR，如：198.18.0.0/15')
    await fireEvent.update(rangeInput, '10.0.0.0/8')
    await user.click(rangeInput.closest('.v-input')!.querySelector('button')!)
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({
        DOH_DOMAINS: 'example.com',
        DOH_ENABLE: true,
        DOH_RESOLVERS: 'https://dns.example/dns-query',
        GITHUB_PROXY: 'https://github-proxy.example',
        IMAGE_PROXY_ALLOWED_PRIVATE_RANGES: ['10.0.0.0/8'],
        PIP_PROXY: 'https://pypi.example/simple',
        PROXY_HOST: 'socks5://proxy.example:1080',
        SECURITY_IMAGE_DOMAINS: ['cdn.example.com'],
      }),
    )
  })

  it('round-trips data cleanup boundaries and every advanced log field', async () => {
    const user = userEvent.setup()
    await renderSettings()
    const dialog = await openAdvancedTab('数据')
    await fireEvent.click(dialog.getByLabelText('启用数据清理'))
    await fireEvent.update(dialog.getByLabelText('消息表保留天数'), '0')
    await fireEvent.update(dialog.getByLabelText('下载历史表保留天数'), '30')
    await fireEvent.update(dialog.getByLabelText('站点数据表保留天数'), '60')
    await fireEvent.update(dialog.getByLabelText('整理历史表保留天数'), '90')
    await fireEvent.update(dialog.getByLabelText('下载失败记录保留天数'), '7')
    await fireEvent.update(dialog.getByLabelText('订阅历史表保留天数'), '365')
    await fireEvent.update(dialog.getByLabelText('Outbox 已完成记录保留天数'), '14')
    await fireEvent.update(dialog.getByLabelText('Outbox 死信记录保留天数'), '45')

    await user.click(dialog.getByRole('tab', { name: '日志' }))
    await selectOption('日志等级', 'ERROR - 错误')
    await fireEvent.update(dialog.getByLabelText('日志文件最大容量(MB)'), '20')
    await fireEvent.update(dialog.getByLabelText('日志文件最大备份数量'), '7')
    await fireEvent.update(dialog.getByLabelText('日志文件格式'), '')
    await fireEvent.click(dialog.getByLabelText('调试模式'))
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({
        DATA_CLEANUP_DOWNLOAD_HISTORY_DAYS: 30,
        DATA_CLEANUP_DOWNLOAD_FAILURE_DAYS: 7,
        DATA_CLEANUP_SUBSCRIBE_HISTORY_DAYS: 365,
        DATA_CLEANUP_ENABLE: true,
        DATA_CLEANUP_MESSAGE_DAYS: 0,
        DATA_CLEANUP_OUTBOX_COMPLETED_DAYS: 14,
        DATA_CLEANUP_OUTBOX_DEAD_DAYS: 45,
        DATA_CLEANUP_SITE_USERDATA_DAYS: 60,
        DATA_CLEANUP_TRANSFER_HISTORY_DAYS: 90,
        DEBUG: true,
        LOG_BACKUP_COUNT: '7',
        LOG_FILE_FORMAT: null,
        LOG_LEVEL: 'ERROR',
        LOG_MAX_FILE_SIZE: '20',
      }),
    )
  })

  it.each(['sqlite', 'postgresql'])('shows database backup defaults for %s', async databaseType => {
    systemEnv.DB_TYPE = databaseType
    await renderSettings()
    const dialog = await openAdvancedTab('数据')

    expect(dialog.getByLabelText('启用数据备份')).not.toBeChecked()
    expect(dialog.queryByLabelText('备份周期')).not.toBeInTheDocument()

    await fireEvent.click(dialog.getByLabelText('启用数据备份'))

    expect(dialog.getByLabelText('备份周期')).toHaveValue('0 3 * * *')
    expect(dialog.getByLabelText('备份目录')).toHaveValue('')
    expect(dialog.getByLabelText('备份目录')).toHaveAttribute('placeholder', '/config/database_backup')
    expect(dialog.getByLabelText('备份目录')).toHaveAttribute('data-storage', 'local')
    expect(dialog.getByLabelText('备份过期天数')).toHaveValue(30)
    expect(dialog.getByLabelText('最大保留份数')).toHaveValue(30)
    expect(dialog.getByLabelText('升级前自动备份')).toBeChecked()
  })

  it('loads, edits, and saves the database backup policy', async () => {
    systemEnv = {
      ...systemEnv,
      DB_BACKUP_CRON: '15 2 * * 1',
      DB_BACKUP_ENABLE: true,
      DB_BACKUP_MAX_COUNT: 12,
      DB_BACKUP_ON_UPGRADE: false,
      DB_BACKUP_PATH: '/data/backup',
      DB_BACKUP_RETENTION_DAYS: 45,
    }
    await renderSettings()
    const dialog = await openAdvancedTab('数据')

    expect(dialog.getByLabelText('备份周期')).toHaveValue('15 2 * * 1')
    expect(dialog.getByLabelText('备份目录')).toHaveValue('/data/backup')
    expect(dialog.getByLabelText('升级前自动备份')).not.toBeChecked()
    await fireEvent.update(dialog.getByLabelText('备份周期'), '30 4 * * *')
    await fireEvent.update(dialog.getByLabelText('备份目录'), '  relative/backup  ')
    await fireEvent.update(dialog.getByLabelText('备份过期天数'), '60')
    await fireEvent.update(dialog.getByLabelText('最大保留份数'), '20')
    await fireEvent.click(dialog.getByLabelText('升级前自动备份'))
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({
        DB_BACKUP_CRON: '30 4 * * *',
        DB_BACKUP_ENABLE: true,
        DB_BACKUP_MAX_COUNT: 20,
        DB_BACKUP_ON_UPGRADE: true,
        DB_BACKUP_PATH: 'relative/backup',
        DB_BACKUP_RETENTION_DAYS: 60,
      }),
    )
  })

  it('hides disabled backup fields while preserving their values', async () => {
    systemEnv = {
      ...systemEnv,
      DB_BACKUP_CRON: ' 15 2 * * 1 ',
      DB_BACKUP_ENABLE: true,
      DB_BACKUP_MAX_COUNT: '12',
      DB_BACKUP_ON_UPGRADE: false,
      DB_BACKUP_PATH: ' /data/backup ',
      DB_BACKUP_RETENTION_DAYS: '45',
    }
    await renderSettings()
    const dialog = await openAdvancedTab('数据')

    await fireEvent.click(dialog.getByLabelText('启用数据备份'))
    expect(dialog.queryByLabelText('备份周期')).not.toBeInTheDocument()
    expect(dialog.queryByLabelText('升级前自动备份')).not.toBeInTheDocument()
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({
        DB_BACKUP_CRON: '15 2 * * 1',
        DB_BACKUP_ENABLE: false,
        DB_BACKUP_MAX_COUNT: 12,
        DB_BACKUP_ON_UPGRADE: false,
        DB_BACKUP_PATH: '/data/backup',
        DB_BACKUP_RETENTION_DAYS: 45,
      }),
    )
  })

  it('rejects invalid hidden values while backup is disabled', async () => {
    systemEnv = { ...systemEnv, DB_BACKUP_ENABLE: true, DB_BACKUP_PATH: '/data/backup' }
    await renderSettings()
    const dialog = await openAdvancedTab('数据')

    await fireEvent.update(dialog.getByLabelText('备份周期'), '* * * *')
    await fireEvent.update(dialog.getByLabelText('备份目录'), '   ')
    await fireEvent.update(dialog.getByLabelText('备份过期天数'), '-1')
    await fireEvent.update(dialog.getByLabelText('最大保留份数'), '1.5')
    await fireEvent.click(dialog.getByLabelText('启用数据备份'))
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    expect(mocks.apiPost).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledWith('备份周期必须留空或使用有效的 Cron 表达式')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('accepts zero backup limits and normalizes a blank path to the backend default', async () => {
    systemEnv = { ...systemEnv, DB_BACKUP_ENABLE: true, DB_BACKUP_PATH: null }
    await renderSettings()
    const dialog = await openAdvancedTab('数据')

    expect(dialog.getByLabelText('备份目录')).toHaveValue('')
    await fireEvent.update(dialog.getByLabelText('备份周期'), '')
    await fireEvent.update(dialog.getByLabelText('备份目录'), '   ')
    await fireEvent.update(dialog.getByLabelText('备份过期天数'), '0')
    await fireEvent.update(dialog.getByLabelText('最大保留份数'), '0')
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({
        DB_BACKUP_CRON: '',
        DB_BACKUP_MAX_COUNT: 0,
        DB_BACKUP_ON_UPGRADE: true,
        DB_BACKUP_PATH: null,
        DB_BACKUP_RETENTION_DAYS: 0,
      }),
    )
  })

  it.each([
    ['备份周期', '* * * *', '备份周期必须留空或使用有效的 Cron 表达式'],
    ['备份过期天数', '-1', '备份过期天数必须是大于等于 0 的整数'],
    ['最大保留份数', '1.5', '最大保留份数必须是大于等于 0 的整数'],
  ])('rejects invalid database backup field %s before posting', async (label, value, message) => {
    systemEnv.DB_BACKUP_ENABLE = true
    await renderSettings()
    const dialog = await openAdvancedTab('数据')

    await fireEvent.update(dialog.getByLabelText(label), value)
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    expect(mocks.apiPost).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledWith(message)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('round-trips every advanced laboratory control when Rust is available', async () => {
    Object.assign(systemEnv, {
      RUST_ACCEL_AVAILABLE: true,
      TRANSFER_FAILURE_NOTIFICATION_AGGREGATION: true,
      TRANSFER_SUCCESS_NOTIFICATION_AGGREGATION: true,
    })
    await renderSettings()
    const dialog = await openAdvancedTab('实验室')
    await fireEvent.update(dialog.getByLabelText('本地插件仓库路径'), '/plugins/local')
    await fireEvent.update(dialog.getByLabelText('文件整理线程数'), '4')
    await fireEvent.update(dialog.getByLabelText('整理失败重试次数'), '6')
    await fireEvent.update(dialog.getByLabelText('文件操作超时（秒）'), '45')
    await fireEvent.update(dialog.getByLabelText('文件复制停滞超时（秒）'), '180')
    for (const label of [
      '插件热加载',
      '开放 API 文档',
      '按媒体聚合整理失败通知',
      '按批次聚合整理成功通知',
      '本地文件操作隔离',
      '编码探测性能模式',
      'Rust 加速',
      '网络存储快速监控',
      '复制优先写时复制 (Reflink)',
    ]) {
      await fireEvent.click(dialog.getByLabelText(label))
    }
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({
        ENCODING_DETECTION_PERFORMANCE_MODE: false,
        FS_PROXY_ENABLED: false,
        FS_PROXY_STALL_TIMEOUT: 180,
        FS_PROXY_TIMEOUT: 45,
        MONITOR_NETWORK_FAST_MODE: true,
        API_DOCS_ENABLE: true,
        PLUGIN_AUTO_RELOAD: true,
        PLUGIN_LOCAL_REPO_PATHS: '/plugins/local',
        RUST_ACCEL: true,
        TRANSFER_FAILURE_NOTIFICATION_AGGREGATION: false,
        TRANSFER_SUCCESS_NOTIFICATION_AGGREGATION: false,
        TRANSFER_COPY_TRY_REFLINK: false,
        TRANSFER_MAX_FAILED_RETRIES: 6,
        TRANSFER_THREADS: 4,
      }),
    )
  })

  it.each([true, false])('loads and saves copy try reflink switch (%s)', async copyTryReflink => {
    systemEnv.TRANSFER_COPY_TRY_REFLINK = copyTryReflink
    await renderSettings()
    const dialog = await openAdvancedTab('实验室')
    const reflinkSwitch = dialog.getByLabelText('复制优先写时复制 (Reflink)')
    expect((reflinkSwitch as HTMLInputElement).checked).toBe(copyTryReflink)
    await fireEvent.click(reflinkSwitch)
    expect((reflinkSwitch as HTMLInputElement).checked).toBe(!copyTryReflink)
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(expect.objectContaining({ TRANSFER_COPY_TRY_REFLINK: !copyTryReflink }))
  })

  it.each([{ RUST_ACCEL_AVAILABLE: true, RUST_ACCEL_ENABLED: false }, { RUST_ACCEL_ENABLED: true }])(
    'derives Rust availability from the supported capability fields %#',
    async capability => {
      delete systemEnv.RUST_ACCEL_AVAILABLE
      Object.assign(systemEnv, capability, { RUST_ACCEL: true })
      await renderSettings()

      const dialog = await openAdvancedTab('实验室')
      expect(dialog.getByLabelText('Rust 加速')).toHaveAttribute('aria-disabled', 'false')
      expect(dialog.getByLabelText('Rust 加速')).toBeChecked()
    },
  )

  it('disables unavailable Rust acceleration and forces its advanced payload off', async () => {
    systemEnv.RUST_ACCEL_AVAILABLE = false
    systemEnv.RUST_ACCEL_ENABLED = true
    systemEnv.RUST_ACCEL = true
    await renderSettings()

    const dialog = await openAdvancedTab('实验室')
    const rust = dialog.getByLabelText('Rust 加速')
    expect(rust).toBeDisabled()
    expect(rust).not.toBeChecked()
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(findPost('system/env')).toBeDefined())
    expect(findPost('system/env')?.[1]).toEqual(expect.objectContaining({ RUST_ACCEL: false }))
  })

  it('keeps Rust acceleration enabled and read-only when required by the runtime', async () => {
    systemEnv.RUST_ACCEL_AVAILABLE = true
    systemEnv.RUST_ACCEL_REQUIRED = true
    systemEnv.RUST_ACCEL = false
    await renderSettings()

    const dialog = await openAdvancedTab('实验室')
    const rust = dialog.getByLabelText('Rust 加速')
    expect(rust).toHaveAttribute('aria-disabled', 'false')
    expect(rust).toBeChecked()
    await fireEvent.click(rust)
    expect(rust).toBeChecked()
    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(findPost('system/env')).toBeDefined())
    expect(findPost('system/env')?.[1]).toEqual(expect.objectContaining({ RUST_ACCEL: true }))
  })

  it('suppresses silent refresh while the advanced dialog is open and resumes after save', async () => {
    await renderSettings()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/env'))
    const refresh = mocks.useSilentSettingRefresh.mock.calls[0]?.[0] as () => Promise<void>
    const dialog = await openAdvancedTab('系统')
    mocks.apiGet.mockClear()

    await refresh()
    expect(mocks.apiGet).not.toHaveBeenCalled()

    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await refresh()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/env'))
  })

  it.each([
    ['下载器', 'system/setting/Downloaders', '下载器设置保存失败！'],
    ['媒体服务器', 'system/setting/MediaServers', '媒体服务器设置保存失败！'],
  ])('reports an HTTP failure while saving %s settings', async (cardTitle, endpoint, message) => {
    let attempts = 0
    mocks.apiPost.mockImplementation((path: string) => {
      if (path === endpoint && attempts++ === 0) return Promise.reject(new Error('offline'))
      return Promise.resolve({ success: true })
    })
    await renderSettings()

    await fireEvent.click(getSettingsCard(cardTitle).getByRole('button', { name: '保存' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(message))
    expect(mocks.toastSuccess).not.toHaveBeenCalled()

    await fireEvent.click(getSettingsCard(cardTitle).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledOnce())
    expect(mocks.apiPost.mock.calls.filter(call => call[0] === endpoint)).toHaveLength(2)
  })

  it('reports an advanced environment save failure while keeping the dialog open', async () => {
    mocks.apiPost.mockImplementation((path: string) => {
      if (path === 'system/env') return Promise.reject(new Error('offline'))
      return Promise.resolve({ success: true })
    })
    await renderSettings()
    await fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))
    const dialog = within(screen.getByRole('dialog'))

    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('设置保存失败：请求失败！'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/ScrapingSwitchs', expect.any(Object))
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it('keeps the advanced dialog open when scraping save fails after the environment succeeds', async () => {
    mocks.apiPost.mockImplementation((path: string) => {
      if (path === 'system/setting/ScrapingSwitchs') return Promise.reject(new Error('offline'))
      return Promise.resolve({ success: true })
    })
    await renderSettings()
    const dialog = await openAdvancedTab('系统')

    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('刮削开关设置保存失败'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(findPost('system/env')).toBeDefined()
    expect(mocks.toastSuccess).not.toHaveBeenCalledWith('高级设置保存成功')
  })

  it.each([undefined, true, false])(
    'maintains the global music switch and retains hidden preferences (%s)',
    async enabled => {
      if (enabled !== undefined) systemEnv.MUSIC_ENABLE = enabled
      systemEnv.AMLL_BASE_URL = 'https://saved-lyrics.example'
      const { pinia } = await renderSettings()
      const dialog = await openAdvancedTab('媒体')
      const toggle = dialog.getByLabelText('音乐功能')
      expect(toggle).toHaveProperty('checked', enabled ?? true)
      if (enabled === false) await fireEvent.click(toggle)
      expect(await dialog.findByLabelText('AcoustID API Key')).toHaveValue('b1auxfOzAg')
      await fireEvent.click(toggle)
      expect(dialog.queryByLabelText('AcoustID API Key')).not.toBeInTheDocument()
      expect(dialog.queryByLabelText('AMLL TTML 服务地址')).not.toBeInTheDocument()
      await fireEvent.click(dialog.getByRole('button', { name: '保存' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(findPost('system/env')?.[1]).toEqual(
        expect.objectContaining({
          MUSIC_ENABLE: false,
          ACOUSTID_API_KEY: 'b1auxfOzAg',
          AMLL_BASE_URL: 'https://saved-lyrics.example',
        }),
      )
      expect(useGlobalSettingsStore(pinia).get('MUSIC_ENABLE')).toBe(false)
    },
  )

  it.each([false, true])('preserves independent site access while music stays off (%s)', async keepAccess => {
    systemEnv.MUSIC_ENABLE = false
    systemEnv.MUSIC_SITE_ACCESS_ENABLE = keepAccess
    const { pinia } = await renderSettings()
    const dialog = await openAdvancedTab('媒体')
    const accessToggle = dialog.getByLabelText('关闭音乐后保留站点访问')
    expect(accessToggle).toHaveProperty('checked', keepAccess)
    await fireEvent.click(accessToggle)
    await fireEvent.click(dialog.getByLabelText('音乐功能'))
    expect(dialog.queryByLabelText('关闭音乐后保留站点访问')).not.toBeInTheDocument()
    await fireEvent.click(dialog.getByLabelText('音乐功能'))
    expect(dialog.getByLabelText('关闭音乐后保留站点访问')).toHaveProperty('checked', !keepAccess)
    expect(dialog.queryByLabelText('AcoustID API Key')).not.toBeInTheDocument()

    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).toEqual(
      expect.objectContaining({ MUSIC_ENABLE: false, MUSIC_SITE_ACCESS_ENABLE: !keepAccess }),
    )
    expect(useGlobalSettingsStore(pinia).get('MUSIC_ENABLE')).toBe(false)
  })

  it('does not expose or submit site access settings to an older backend', async () => {
    systemEnv.MUSIC_ENABLE = false
    await renderSettings()
    const dialog = await openAdvancedTab('媒体')
    expect(dialog.queryByLabelText('关闭音乐后保留站点访问')).not.toBeInTheDocument()

    await fireEvent.click(dialog.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(findPost('system/env')?.[1]).not.toHaveProperty('MUSIC_SITE_ACCESS_ENABLE')
  })
})
