import { CanceledError } from 'axios'
import { invalidateSharedData } from '@/utils/sharedDataCache'
import AccountSettingAgent from '@/views/setting/AccountSettingAgent.vue'
import AccountSettingGeneral from '@/views/setting/AccountSettingGeneral.vue'
import AccountSettingMaintenance from '@/views/setting/AccountSettingMaintenance.vue'
import AccountSettingMedia from '@/views/setting/AccountSettingMedia.vue'
import AccountSettingNetwork from '@/views/setting/AccountSettingNetwork.vue'
import AccountSettingServices from '@/views/setting/AccountSettingServices.vue'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  manageLlmProvider: vi.fn(),
  fetchAgentPetDeclarations: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: (url: string, config?: unknown) => mocks.apiGet(url, config),
    post: (url: string, data?: unknown, config?: unknown) => mocks.apiPost(url, data, config),
  },
}))

vi.mock('@/api/manage', () => ({
  manageLlmProvider: (...args: unknown[]) => mocks.manageLlmProvider(...args),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: mocks.toastInfo,
  }),
}))

vi.mock('@/composables/useSilentSettingRefresh', () => ({
  useSilentSettingRefresh: vi.fn(),
}))

vi.mock('@/composables/useGithubTokenAuth', () => ({
  useGithubTokenAuth: () => ({
    status: ref({ configured: false, mode: 'none' }),
    session: ref(null),
    loading: ref(false),
    polling: ref(false),
    error: ref(''),
    popupBlocked: ref(false),
    refreshStatus: vi.fn().mockResolvedValue(undefined),
    startAuth: vi.fn().mockResolvedValue(false),
    openAuthPage: vi.fn(),
    pollAuth: vi.fn(),
    cancelAuth: vi.fn(),
    saveManualToken: vi.fn().mockResolvedValue(true),
    disconnect: vi.fn().mockResolvedValue(true),
  }),
}))

vi.mock('@/stores/agentPet', () => ({
  fetchAgentPetDeclarations: (...args: unknown[]) => mocks.fetchAgentPetDeclarations(...args),
  getAgentPetId: (pet: { plugin_id: string; key: string }) => `${pet.plugin_id}:${pet.key}`,
}))

vi.mock('@/composables/useLlmProviderDirectory', () => ({
  useLlmProviderDirectory: () => ({
    providerItems: ref([{ title: 'DeepSeek', value: 'deepseek' }]),
    baseUrlPresetItems: ref([]),
    models: ref([{ id: 'deepseek-chat', name: 'DeepSeek Chat' }]),
    selectedProvider: ref({ id: 'deepseek', name: 'DeepSeek', default_base_url: 'https://api.deepseek.com' }),
    selectedModel: ref(null),
    loadingProviders: ref(false),
    loadingModels: ref(false),
    providerConnected: ref(false),
    showBaseUrlField: ref(true),
    showApiKeyField: ref(true),
    showApiProtocolField: ref(false),
    supportsBuiltinWebSearch: ref(false),
    canRefreshModels: ref(true),
    setBaseUrlPreset: () => {},
    authDialogVisible: ref(false),
    authPolling: ref(false),
    authPopupBlocked: ref(false),
    authSession: ref(null),
    handleProviderSelection: () => {},
    applyModelMetadata: () => {},
    loadProviders: () => Promise.resolve(undefined),
    loadModels: () => Promise.resolve(undefined),
    openAuthPage: () => {},
    startAuth: () => {},
    pollAuthSession: () => {},
    disconnectAuth: () => {},
    closeAuthDialog: () => {},
  }),
}))

const CronFieldStub = defineComponent({
  name: 'VCronField',
  props: {
    modelValue: { type: String, default: '' },
    label: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  template:
    '<label>{{ label }}<input :aria-label="label" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" /></label>',
})

const PathFieldStub = defineComponent({
  name: 'VPathField',
  props: {
    modelValue: { type: String, default: '' },
    label: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  template:
    '<label>{{ label }}<input :aria-label="label" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" /></label>',
})

const globalTestComponents = {
  VCronField: CronFieldStub,
  VPathField: PathFieldStub,
}

const globalTestStubs = {
  VDialogCloseBtn: true,
}

const defaultEnv = {
  DB_TYPE: 'sqlite',
  APP_DOMAIN: 'https://mp.example.com',
  WALLPAPER: 'tmdb',
  WALLPAPER_ROTATION_INTERVAL: 60,
  API_TOKEN: '0123456789abcdef',
  AUXILIARY_AUTH_ENABLE: false,
  MOVIEPILOT_AUTO_UPDATE: true,
  MOVIEPILOT_UPDATE_DEV: false,
  AUTO_UPDATE_RESOURCE: true,
  COMMUNITY_MEDALS_ENABLE: true,
  SUBSCRIBE_STATISTIC_SHARE: true,
  WORKFLOW_STATISTIC_SHARE: true,
  PLUGIN_STATISTIC_SHARE: true,
  USAGE_STATISTIC_SHARE: true,
  AI_AGENT_ENABLE: false,
  AI_AGENT_KNOWLEDGE_ENABLE: true,
  LLM_PROVIDER: 'deepseek',
  LLM_MODEL: 'deepseek-chat',
  LLM_API_KEY: 'sk-test-key',
  LLM_TEMPERATURE: null,
  SCRAP_SOURCE: 'themoviedb',
  GLOBAL_IMAGE_CACHE: false,
  MUSIC_ENABLE: true,
  MUSIC_SITE_ACCESS_ENABLE: false,
  TMDB_LOCALE: 'zh',
  FANART_ENABLE: true,
  FANART_LANG: 'zh,en',
  PROXY_HOST: 'http://127.0.0.1:7890',
  GITHUB_PROXY: '',
  PIP_PROXY: '',
  DOH_ENABLE: false,
  SECURITY_IMAGE_DOMAINS: ['image.tmdb.org'],
  IMAGE_PROXY_ALLOWED_PRIVATE_RANGES: [],
  DB_BACKUP_ENABLE: true,
  DB_BACKUP_CRON: '0 3 * * *',
  DB_BACKUP_PATH: '',
  DB_BACKUP_RETENTION_DAYS: 30,
  DB_BACKUP_MAX_COUNT: 30,
  DB_BACKUP_ON_UPGRADE: true,
  DATA_CLEANUP_ENABLE: false,
  DEBUG: false,
  LOG_LEVEL: 'INFO',
  LOG_MAX_FILE_SIZE: '5',
  LOG_BACKUP_COUNT: '3',
  LOG_FILE_FORMAT: '【%(levelname)s】%(asctime)s - %(message)s',
  BIG_MEMORY_MODE: false,
  DB_WAL_ENABLE: false,
  RUST_ACCEL: false,
  RUST_ACCEL_AVAILABLE: true,
  RUST_ACCEL_REQUIRED: false,
  ENCODING_DETECTION_PERFORMANCE_MODE: true,
  PLUGIN_LOCAL_REPO_PATHS: '',
  PLUGIN_AUTO_RELOAD: false,
  API_DOCS_ENABLE: false,
}

function setupDefaultApi(envOverride: Record<string, unknown> = {}) {
  const env = { ...defaultEnv, ...envOverride }
  mocks.apiGet.mockImplementation((url: string) => {
    if (url === 'system/env') return Promise.resolve(env)
    if (url === 'system/setting/Downloaders') return Promise.resolve({ value: [] })
    if (url === 'system/setting/MediaServers') return Promise.resolve({ value: [] })
    if (url === 'system/module-settings') {
      return Promise.resolve({
        modules: [{ id: 'BangumiModule', name: 'Bangumi', name_i18n: 'Bangumi', enabled: true }],
      })
    }
    if (url === 'system/modules') {
      return Promise.resolve([
        { id: 'TheMovieDbModule', name: 'TheMovieDb', name_i18n: 'TheMovieDb', type: 'media', active: true },
      ])
    }
    if (url === 'media/sources') {
      return Promise.resolve([{ media_source: 'themoviedb', name: 'TheMovieDb', types: ['media'] }])
    }
    if (url === 'message/agent/mcp/servers') return Promise.resolve({ servers: [] })
    if (url === 'system/settings/describe/ScrapingSwitchs') {
      return Promise.resolve({ setting_key: 'ScrapingSwitchs', revision: 'rev-1', value: {} })
    }
    if (url === 'system/settings/describe/ScrapingArtwork') {
      return Promise.resolve({ setting_key: 'ScrapingArtwork', revision: 'rev-2', value: { sources: {}, names: {} } })
    }
    if (url === 'system/database/backups') return Promise.resolve([])
    return Promise.resolve({})
  })
  mocks.apiPost.mockResolvedValue({ success: true })
}

function getSectionCard(title: string) {
  const heading = screen.getByRole('heading', { name: title })
  const card = heading.closest('.v-card')
  expect(card).not.toBeNull()
  return within(card as HTMLElement)
}

describe('split settings domain views', () => {
  beforeEach(() => {
    invalidateSharedData('configuration')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.toastError.mockReset()
    mocks.toastInfo.mockReset()
    mocks.manageLlmProvider.mockReset().mockResolvedValue({})
    mocks.fetchAgentPetDeclarations.mockReset().mockResolvedValue([])
    setupDefaultApi()
  })

  it('AccountSettingGeneral 仅按当前卡片差量保存，且绝不提交 GITHUB_TOKEN', async () => {
    const user = userEvent.setup()
    await renderWithProviders(AccountSettingGeneral)
    await screen.findByRole('heading', { name: '社区与匿名统计' })

    await user.click(screen.getByRole('checkbox', { name: '社区勋章' }))
    await user.click(getSectionCard('社区与匿名统计').getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'system/env',
        { COMMUNITY_MEDALS_ENABLE: false },
        { feedback: 'silent' },
      )
    })
    expect(mocks.toastSuccess).toHaveBeenCalledWith('基础设置保存成功')
  })

  it('AccountSettingServices 渲染下载器、媒体服务器与内置本地媒体库入口', async () => {
    await renderWithProviders(AccountSettingServices)
    expect(await screen.findByRole('heading', { name: '下载器' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '媒体服务器' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '本地媒体库' })).toBeInTheDocument()
  })

  it('AccountSettingAgent 启用后展示模型、语音与自动化区块，并按差量保存中心知识开关', async () => {
    const user = userEvent.setup()
    await renderWithProviders(AccountSettingAgent)
    await screen.findByRole('heading', { name: '智能助手配置' })

    await user.click(screen.getByRole('checkbox', { name: '启用智能助手' }))
    expect(await screen.findByRole('heading', { name: '模型提供商与连接' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '多模态与语音' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '扩展工具与自动化' })).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: 'Agent 使用中心知识' }))
    await user.click(getSectionCard('智能助手配置').getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'system/env',
        expect.objectContaining({
          AI_AGENT_ENABLE: true,
          AI_AGENT_KNOWLEDGE_ENABLE: false,
        }),
        { feedback: 'silent' },
      )
    })
  })

  it('AccountSettingMedia 全宽渲染刮削工作台，并在关闭音乐功能时隐藏音乐与歌词卡片', async () => {
    const user = userEvent.setup()
    await renderWithProviders(AccountSettingMedia, {
      global: {
        components: globalTestComponents,
        stubs: {
          ...globalTestStubs,
          ScrapingPanel: { template: '<div data-testid="scraping-panel-stub" />' },
        },
      },
    })

    expect(await screen.findByTestId('scraping-panel-stub')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '音乐设置' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '歌词服务' })).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: '音乐功能' }))
    expect(screen.queryByRole('heading', { name: '音乐设置' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '歌词服务' })).not.toBeInTheDocument()
  })

  it('AccountSettingMedia 在配置或刮削请求被取消时不误报读取失败提示', async () => {
    mocks.apiGet.mockImplementation((url: string) => {
      if (
        url === 'system/env' ||
        url === 'system/module-settings' ||
        url === 'system/settings/describe/ScrapingSwitchs' ||
        url === 'system/settings/describe/ScrapingArtwork'
      ) {
        return Promise.reject(new CanceledError('Navigation aborted'))
      }
      if (url === 'system/modules') return Promise.resolve([])
      if (url === 'media/sources') return Promise.resolve([])
      return Promise.resolve({})
    })

    await renderWithProviders(AccountSettingMedia, {
      global: {
        components: globalTestComponents,
        stubs: {
          ...globalTestStubs,
          ScrapingPanel: { template: '<div data-testid="scraping-panel-stub" />' },
        },
      },
    })

    await waitFor(() => {
      expect(mocks.apiGet).toHaveBeenCalledWith('system/env', undefined)
      expect(mocks.apiGet).toHaveBeenCalledWith('system/module-settings', undefined)
      expect(mocks.apiGet).toHaveBeenCalledWith('system/settings/describe/ScrapingSwitchs', expect.anything())
    })
    expect(screen.queryByText('无法读取系统设置，请重试。')).not.toBeInTheDocument()
    expect(screen.queryByText('无法读取刮削设置，请重试。')).not.toBeInTheDocument()
    expect(screen.queryByText('模块列表加载失败，请刷新后重试。')).not.toBeInTheDocument()
  })

  it('AccountSettingNetwork 支持直接添加安全图片域名并差量保存', async () => {
    const user = userEvent.setup()
    await renderWithProviders(AccountSettingNetwork)
    await screen.findByRole('heading', { name: '图片代理安全白名单' })

    const input = screen.getByPlaceholderText('添加域名，如：image.tmdb.org')
    await fireEvent.update(input, 'cdn.example.com')
    await fireEvent.keyDown(input, { key: 'Enter' })

    expect(screen.getByText('cdn.example.com')).toBeInTheDocument()
    await user.click(getSectionCard('图片代理安全白名单').getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'system/env',
        { SECURITY_IMAGE_DOMAINS: ['image.tmdb.org', 'cdn.example.com'] },
        { feedback: 'silent' },
      )
    })
  })

  it('AccountSettingMaintenance 拦截非法备份 Cron 并支持将空日志格式归一化为 null', async () => {
    const user = userEvent.setup()
    await renderWithProviders(AccountSettingMaintenance, {
      global: {
        components: globalTestComponents,
        stubs: {
          ...globalTestStubs,
          DatabaseBackupPanel: { template: '<div data-testid="backup-panel-stub" />' },
          TransferHistoryMaintenancePanel: { template: '<div data-testid="transfer-maint-stub" />' },
        },
      },
    })

    expect(await screen.findByTestId('backup-panel-stub')).toBeInTheDocument()

    const cronInput = await screen.findByLabelText('备份周期')
    await fireEvent.update(cronInput, 'invalid cron')
    await user.click(getSectionCard('数据库备份').getByRole('button', { name: '保存' }))
    expect(mocks.toastError).toHaveBeenCalledWith('备份周期必须留空或使用有效的 Cron 表达式')
    expect(mocks.apiPost).not.toHaveBeenCalled()

    const formatInput = screen.getByLabelText('日志文件格式')
    await fireEvent.update(formatInput, '   ')
    await user.click(getSectionCard('日志记录').getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith('system/env', { LOG_FILE_FORMAT: null }, { feedback: 'silent' })
    })
  })
})
