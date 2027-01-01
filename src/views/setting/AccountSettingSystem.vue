<!-- eslint-disable sonarjs/no-duplicate-string -->
<script lang="ts" setup>
import { isMusicEnabled } from '@/utils/musicFeature'
import { invalidateSharedDataKey } from '@/utils/sharedDataCache'
import { getSharedConfiguration } from '@/api/configuration'
import type { NativeStandaloneMenuBinding } from '@/native/standalone'
import { useToast } from 'vue-toastification'
import api from '@/api'
import { isApiBusinessFailure, isApiResponse } from '@/api/client'
import { cloneDeep, isEqual } from 'lodash-es'
import type { VCardText } from 'vuetify/components'
import ConfirmDialog from '@/@core/components/ConfirmDialog.vue'
import tmdbLogo from '@images/logos/tmdb.png'
import bangumiLogo from '@images/logos/bangumi.png'
import fanartLogo from '@images/logos/fanart.webp'
import ScrapingPanel from './scraping/ScrapingPanel.vue'
import ScrapingPolicy from './scraping/ScrapingPolicy.vue'
import { envDefaults, musicPolicy, musicRules } from './scraping/rules'
import MediaQuickSettings from './MediaQuickSettings.vue'
import FittingSelection from './FittingSelection.vue'
import { useScrapingSettings } from './scraping/useScrapingSettings'
import { manageLlmProvider } from '@/api/manage'
import { useGlobalSettingsStore } from '@/stores'
import { DownloaderConf, MediaServerConf } from '@/api/types'
import DownloaderCard from '@/components/cards/DownloaderCard.vue'
import LocalLibrarySettings from '@/views/setting/LocalLibrarySettings.vue'
import MediaServerCard from '@/components/cards/MediaServerCard.vue'
import DatabaseBackupPanel from '@/components/system/DatabaseBackupPanel.vue'
import TransferHistoryMaintenancePanel from '@/components/system/TransferHistoryMaintenancePanel.vue'
import { copyToClipboard } from '@/@core/utils/navigator'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'
import { useLlmProviderDirectory } from '@/composables/useLlmProviderDirectory'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { loadMediaSources } from '@/composables/useMediaSources'
import { useModuleCatalog } from '@/composables/useModuleCatalog'
import { useGithubTokenAuth } from '@/composables/useGithubTokenAuth'
import GithubTokenAuthDialog from '@/components/github/GithubTokenAuthDialog.vue'
import GithubTokenSetupCard from '@/components/github/GithubTokenSetupCard.vue'
import CollapsibleSettingCard from '@/components/system/CollapsibleSettingCard.vue'
import { fetchAgentPetDeclarations, getAgentPetId } from '@/stores/agentPet'
import type { AgentPetDeclaration } from '@/types/agentHost'

const display = useDisplay()

const globalSettingsStore = useGlobalSettingsStore()

// 国际化
const { t } = useI18n()

const props = defineProps({
  active: {
    type: Boolean,
    default: true,
  },
})

// 下载器/媒体服务器排序按需加载，降低系统设置页入口解析量。
const Draggable = defineAsyncComponent(() => import('vuedraggable').then(module => module.default))
const LlmProviderAuthDialog = defineAsyncComponent(() => import('@/components/dialog/LlmProviderAuthDialog.vue'))
const AgentMcpSettingsDialog = defineAsyncComponent(() => import('@/components/dialog/AgentMcpSettingsDialog.vue'))

// 系统设置项
const systemSettingsDefaults = {
  // 基础设置
  Basic: {
    DB_TYPE: 'sqlite',
    APP_DOMAIN: null,
    API_TOKEN: null,
    WALLPAPER: 'tmdb',
    WALLPAPER_ROTATION_INTERVAL: 60,
    WALLPAPER_IMAGE_URL: null,
    GITHUB_TOKEN: null,
    CUSTOMIZE_WALLPAPER_API_URL: null,
    AI_AGENT_ENABLE: false,
    AI_AGENT_GLOBAL: false,
    AI_AGENT_HIDE_ENTRY: false,
    // 默认助手形象，`<plugin_id>:<key>`，空为内置机器人
    AI_AGENT_PET: '',
    AI_AGENT_OUTPUT_LANGUAGE: 'zh-CN',
    AI_AGENT_VERBOSE: false,
    AI_AGENT_JOB_INTERVAL: 24,
    LLM_PROVIDER: 'deepseek',
    LLM_MODEL: 'deepseek-chat',
    LLM_THINKING_LEVEL: 'off',
    LLM_API_PROTOCOL: 'auto',
    LLM_WEB_SEARCH_MODE: 'local',
    LLM_SUPPORT_IMAGE_INPUT: false,
    LLM_SUPPORT_AUDIO_INPUT: false,
    LLM_SUPPORT_AUDIO_OUTPUT: false,
    LLM_API_KEY: null,
    LLM_BASE_URL: 'https://api.deepseek.com',
    LLM_USE_PROXY: true,
    LLM_BASE_URL_PRESET: null,
    LLM_MAX_CONTEXT_TOKENS: 128,
    LLM_USER_AGENT: null,
    LLM_TEMPERATURE: null as number | null,
    AUDIO_INPUT_PROVIDER: 'openai',
    AUDIO_INPUT_API_KEY: null,
    AUDIO_INPUT_BASE_URL: null,
    AUDIO_INPUT_MODEL: 'gpt-4o-mini-transcribe',
    AUDIO_INPUT_LANGUAGE: 'zh',
    AUDIO_OUTPUT_PROVIDER: 'openai',
    AUDIO_OUTPUT_API_KEY: null,
    AUDIO_OUTPUT_BASE_URL: null,
    AUDIO_OUTPUT_MODEL: 'gpt-4o-mini-tts',
    AUDIO_OUTPUT_VOICE: 'alloy',
    AUDIO_OUTPUT_INCLUDE_TEXT: false,
    AI_AGENT_RETRY_TRANSFER: false,
    AI_RECOMMEND_ENABLED: false,
    AI_RECOMMEND_USER_PREFERENCE: null,
    AI_RECOMMEND_MAX_ITEMS: 50,
  },
  // 高级系统设置
  Advanced: {
    // 全局
    AUXILIARY_AUTH_ENABLE: false,
    GLOBAL_IMAGE_CACHE: false,
    SUBSCRIBE_STATISTIC_SHARE: true,
    PLUGIN_STATISTIC_SHARE: true,
    USAGE_STATISTIC_SHARE: true,
    WORKFLOW_STATISTIC_SHARE: true,
    // 社区勋章：关闭后不展示勋章，也不为此访问官方服务器与 Wiki
    COMMUNITY_MEDALS_ENABLE: true,
    BIG_MEMORY_MODE: false,
    DB_WAL_ENABLE: false,
    AUTO_UPDATE_RESOURCE: true,
    AI_AGENT_KNOWLEDGE_ENABLE: true,
    MOVIEPILOT_AUTO_UPDATE: false,
    MOVIEPILOT_UPDATE_DEV: false,
    DATA_CLEANUP_ENABLE: false,
    DATA_CLEANUP_MESSAGE_DAYS: 90,
    DATA_CLEANUP_DOWNLOAD_HISTORY_DAYS: 180,
    DATA_CLEANUP_SITE_USERDATA_DAYS: 180,
    DATA_CLEANUP_TRANSFER_HISTORY_DAYS: 365 * 3,
    DATA_CLEANUP_DOWNLOAD_FAILURE_DAYS: 7,
    DATA_CLEANUP_SUBSCRIBE_HISTORY_DAYS: 365 * 3,
    DATA_CLEANUP_AGENT_CHAT_DAYS: 180,
    DATA_CLEANUP_AGENT_TASK_RUN_DAYS: 180,
    DATA_CLEANUP_OUTBOX_COMPLETED_DAYS: 30,
    DATA_CLEANUP_OUTBOX_DEAD_DAYS: 90,
    // 本地数据库备份策略同时适用于 SQLite 与 PostgreSQL。
    DB_BACKUP_ENABLE: false,
    DB_BACKUP_CRON: '0 3 * * *',
    DB_BACKUP_PATH: null,
    DB_BACKUP_RETENTION_DAYS: 30,
    DB_BACKUP_MAX_COUNT: 30,
    DB_BACKUP_ON_UPGRADE: true,
    // 媒体
    RECOGNIZE_PLUGIN_FIRST: false,
    MEDIA_RECOGNIZE_SHARE: true,
    TMDB_API_DOMAIN: null,
    TMDB_API_KEY: null,
    BANGUMI_PROXY_ENABLE: false,
    BANGUMI_API_DOMAIN: null,
    BANGUMI_IMAGE_DOMAIN: null,
    ACOUSTID_API_KEY: null,
    THEAUDIODB_API_KEY: '123',
    LRCLIB_BASE_URL: 'https://lrclib.net',
    AMLL_BASE_URL: 'https://api.amll.dev',
    LYRICS_BATCH_TIMEOUT: 120,
    LYRICS_PROVIDER_RETRY_MAX_WAIT: 5,
    MUSIC_METADATA_TO_SIMPLIFIED: true,
    MUSIC_ARTIST_CANONICAL_NAME: false,
    MUSIC_ARTIST_NAME_FALLBACK: 'zh_then_latin',
    MUSIC_LYRICS_TO_SIMPLIFIED: false,
    MUSIC_ENABLE: true,
    MUSIC_SITE_ACCESS_ENABLE: false,
    MUSIC_CUE_ENABLE: true,
    MUSIC_TRACK_MATCH: 'strict',
    MUSIC_LOCAL_COVER_ENABLE: true,
    MUSIC_RELEASE_REGION_PRIORITY: 'CN,TW,HK',
    MUSIC_RELEASE_SCRIPT_PRIORITY: 'Hans,Hant,Latn',
    TMDB_IMAGE_DOMAIN: null,
    MUSIC_COVER_PROXY: null,
    ...envDefaults,
    META_CACHE_EXPIRE: 0,
    SCRAP_FOLLOW_TMDB: true,
    FANART_IMAGE_DOMAIN: null,
    // 网络
    PROXY_HOST: null,
    GITHUB_PROXY: null,
    PIP_PROXY: null,
    DOH_ENABLE: false,
    DOH_RESOLVERS: null,
    DOH_DOMAINS: null,
    SECURITY_IMAGE_DOMAINS: [] as string[],
    IMAGE_PROXY_ALLOWED_PRIVATE_RANGES: [] as string[],
    // 日志
    DEBUG: false,
    LOG_LEVEL: 'INFO',
    LOG_MAX_FILE_SIZE: '5',
    LOG_BACKUP_COUNT: '3',
    LOG_FILE_FORMAT: '【%(levelname)s】%(asctime)s - %(message)s',
    // 实验室
    PLUGIN_AUTO_RELOAD: false,
    API_DOCS_ENABLE: false,
    PLUGIN_LOCAL_REPO_PATHS: '',
    RUST_ACCEL: false,
    ENCODING_DETECTION_PERFORMANCE_MODE: true,
    TRANSFER_THREADS: 1,
    MONITOR_NETWORK_FAST_MODE: false,
    TRANSFER_MAX_FAILED_RETRIES: 3,
    TRANSFER_FAILURE_NOTIFICATION_AGGREGATION: false,
    TRANSFER_SUCCESS_NOTIFICATION_AGGREGATION: true,
    TRANSFER_COPY_TRY_REFLINK: true,
    FS_PROXY_ENABLED: true,
    FS_PROXY_TIMEOUT: 30,
    FS_PROXY_STALL_TIMEOUT: 120,
  },
}

/** 保留设置分组与字段类型，初始为空的文本配置允许输入字符串。 */
type EditableSettings<T> = {
  [Section in keyof T]: {
    [Key in keyof T[Section]]: T[Section][Key] extends null ? string | null : T[Section][Key]
  }
}

const SystemSettings = ref<EditableSettings<typeof systemSettingsDefaults>>(systemSettingsDefaults)

const audioProviderItems = computed(() => [
  { title: t('setting.system.audioProviderOpenAiAudio'), value: 'openai' },
  { title: t('setting.system.audioProviderChatAudio'), value: 'openai_chat_audio' },
  { title: t('setting.system.audioProviderMimo'), value: 'mimo' },
  { title: t('setting.system.audioProviderMinimax'), value: 'minimax' },
])

// 是否发送请求的总开关
const isRequest = ref(true)

// 选中的媒体服务器
const mediaServers = ref<MediaServerConf[]>([])
const savingMediaServerSetting = ref(false)

// 旧版全局媒体服务器同步间隔，仅用于未单独设置时的默认值提示
const legacyMediaServerSyncInterval = ref<number | null>(null)

// 下载器
const downloaders = ref<DownloaderConf[]>([])

const { catalog, moduleOptions, loadModuleCatalog, refreshModuleCatalog } = useModuleCatalog()
const downloaderCatalogOptions = moduleOptions('downloader')
const mediaServerCatalogOptions = moduleOptions('mediaserver')

// 服务目录中的类型可创建多个配置，已有卡片的启用状态不影响新增入口。
const availableDownloaderOptions = downloaderCatalogOptions
const availableMediaServerOptions = mediaServerCatalogOptions

// 提示框
const $toast = useToast()

// 高级设置对话框
const advancedDialog = ref(false)
// 前端可独立更新；旧后端未声明此设置时不展示或提交未知字段。
const knowledgeSettingAvailable = ref(false)
// 前端可独立升级；旧后端未声明保留站点访问时不展示或提交该字段。
const musicSiteAccessSettingAvailable = ref(false)

/** 模块开关接口提供的可编辑项，名称和说明使用后端本地化结果。 */
interface ModuleSettingInfo {
  id: string
  name: string
  name_i18n?: string
  name_key?: string
  description_i18n?: string
  description_key?: string
  enabled: boolean
}

const moduleSettings = ref<ModuleSettingInfo[]>([])
const moduleSettingsLoaded = ref(false)
// 核心模块由目录提供名称和说明，开关接口只负责可编辑项。
const coreModules = ['TheMovieDbModule', 'MusicBrainzModule']
const musicModules = ['MusicBrainzModule', 'ListenBrainzModule', 'TheAudioDbModule', 'AmllModule', 'LrclibModule']
const pendingModules = ref(new Map<string, boolean>())
const mediaModules = computed(() => {
  const items = [...catalog.value.filter(item => coreModules.includes(item.id)), ...moduleSettings.value]
  return items
    .filter(item => SystemSettings.value.Advanced.MUSIC_ENABLE || !musicModules.includes(item.id))
    .sort((a, b) => Number(musicModules.includes(a.id)) - Number(musicModules.includes(b.id)))
    .map(item => ({
      title: item.name_i18n || item.name,
      value: item.id,
      locked: coreModules.includes(item.id),
      props: {
        subtitle: item.description_i18n,
        disabled: coreModules.includes(item.id) || pendingModules.value.has(item.id),
      },
    }))
})
const selectedModules = computed(() => mediaModules.value.filter(item => isModuleEnabled(item.value)))
const selectedIds = computed(() => selectedModules.value.map(item => item.value))
let moduleToggleRequest: Promise<void> = Promise.resolve()

const savingBasic = ref(false)
const testingLlm = ref(false)
const rustAccelAvailable = ref(false)
const rustAccelRequired = ref(false)
const agentMcpDialog = ref(false)
const agentMcpServers = ref<AgentMcpServer[]>([])
const loadingAgentMcpServers = ref(false)
const githubAuthDialogVisible = ref(false)
const githubManualToken = ref('')
const savingGithubManualToken = ref(false)
const githubAuth = useGithubTokenAuth('settings')

// 智能助手配置项较多，默认收起以降低基础设置页的视觉占用。
const aiAgentSettingsCollapsed = ref(true)

type LlmSettingsSnapshot = {
  AI_AGENT_ENABLE: boolean
  LLM_PROVIDER: string
  LLM_MODEL: string
  LLM_THINKING_LEVEL: string
  LLM_API_PROTOCOL: string
  LLM_WEB_SEARCH_MODE: string
  LLM_API_KEY: string
  LLM_BASE_URL: string
  LLM_USE_PROXY: boolean
  LLM_BASE_URL_PRESET: string
  LLM_USER_AGENT: string
  LLM_TEMPERATURE: number | null
}

type AgentMcpTransport = 'stdio' | 'sse' | 'http' | 'streamable_http'

interface AgentMcpServer {
  id: string
  name: string
  enabled: boolean
  transport: AgentMcpTransport
  description?: string | null
  command?: string | null
  args: string[]
  env: Record<string, string>
  url?: string | null
  headers: Record<string, string>
  timeout: number
  tool_prefix?: string | null
  require_admin: boolean
}

let llmTestRequestId = 0
let llmTestAbortController: AbortController | null = null

const llmProviderRef = computed({
  get: () => String(SystemSettings.value.Basic.LLM_PROVIDER ?? ''),
  set: value => {
    SystemSettings.value.Basic.LLM_PROVIDER = value || ''
  },
})

const llmApiKeyRef = computed({
  get: () => String(SystemSettings.value.Basic.LLM_API_KEY ?? ''),
  set: value => {
    SystemSettings.value.Basic.LLM_API_KEY = value || ''
  },
})

const llmBaseUrlRef = computed({
  get: () => String(SystemSettings.value.Basic.LLM_BASE_URL ?? ''),
  set: value => {
    SystemSettings.value.Basic.LLM_BASE_URL = value || ''
  },
})

const llmBaseUrlPresetRef = computed({
  get: () => String(SystemSettings.value.Basic.LLM_BASE_URL_PRESET ?? ''),
  set: value => {
    SystemSettings.value.Basic.LLM_BASE_URL_PRESET = value || ''
  },
})

const llmUseProxyRef = computed({
  get: () => Boolean(SystemSettings.value.Basic.LLM_USE_PROXY),
  set: value => {
    SystemSettings.value.Basic.LLM_USE_PROXY = Boolean(value)
  },
})

const llmUserAgentRef = computed({
  get: () => String(SystemSettings.value.Basic.LLM_USER_AGENT ?? ''),
  set: value => {
    SystemSettings.value.Basic.LLM_USER_AGENT = value || ''
  },
})

const llmApiProtocolRef = computed({
  get: () => String(SystemSettings.value.Basic.LLM_API_PROTOCOL ?? 'auto'),
  set: value => {
    SystemSettings.value.Basic.LLM_API_PROTOCOL = value || 'auto'
  },
})

const llmModelRef = computed({
  get: () => String(SystemSettings.value.Basic.LLM_MODEL ?? ''),
  set: value => {
    SystemSettings.value.Basic.LLM_MODEL = value || ''
  },
})

const llmMaxContextRef = computed({
  get: () => Number(SystemSettings.value.Basic.LLM_MAX_CONTEXT_TOKENS ?? 0),
  set: value => {
    SystemSettings.value.Basic.LLM_MAX_CONTEXT_TOKENS = value || 0
  },
})

const {
  providerItems: llmProviderItems,
  baseUrlPresetItems: llmBaseUrlPresetItems,
  models: llmModels,
  selectedProvider: selectedLlmProvider,
  selectedModel: selectedLlmModel,
  loadingProviders: loadingLlmProviders,
  loadingModels,
  providerConnected,
  showBaseUrlField,
  showApiKeyField,
  showApiProtocolField: showLlmApiProtocolField,
  supportsBuiltinWebSearch,
  canRefreshModels,
  setBaseUrlPreset,
  authDialogVisible,
  authPolling,
  authPopupBlocked,
  authSession,
  handleProviderSelection,
  applyModelMetadata,
  loadProviders: loadLlmProviders,
  loadModels: loadLlmModels,
  openAuthPage,
  startAuth: startLlmProviderAuth,
  pollAuthSession,
  disconnectAuth: disconnectLlmProviderAuth,
  closeAuthDialog,
} = useLlmProviderDirectory({
  provider: llmProviderRef,
  apiKey: llmApiKeyRef,
  baseUrl: llmBaseUrlRef,
  baseUrlPreset: llmBaseUrlPresetRef,
  useProxy: llmUseProxyRef,
  userAgent: llmUserAgentRef,
  apiProtocol: llmApiProtocolRef,
  model: llmModelRef,
  maxContextTokens: llmMaxContextRef,
})

let authDialogController: ReturnType<typeof openSharedDialog> | null = null

// 生成 LLM 授权共享弹窗所需的最新状态。
function getProviderAuthDialogProps() {
  return {
    authSession: authSession.value,
    polling: authPolling.value,
    popupBlocked: authPopupBlocked.value,
  }
}

// 打开或刷新 LLM 授权共享弹窗。
function openProviderAuthDialog() {
  const dialogProps = getProviderAuthDialogProps()
  if (authDialogController) {
    authDialogController.updateProps(dialogProps)
    return
  }

  authDialogController = openSharedDialog(
    LlmProviderAuthDialog,
    dialogProps,
    {
      close: () => {
        closeAuthDialog()
        authDialogController = null
      },
      openAuthPage,
      poll: () => {
        void pollAuthSession()
      },
      'update:modelValue': (value: boolean) => {
        if (!value) {
          closeAuthDialog()
          authDialogController = null
        }
      },
    },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

// 关闭 LLM 授权共享弹窗控制器。
function closeProviderAuthDialog() {
  authDialogController?.close()
  authDialogController = null
}

/** 留空使用模型默认温度，显式填写的 0 仍保留。 */
function normalizeLlmTemperature(value: unknown): number | null {
  if (value == null || (typeof value === 'string' && value.trim() === '')) return null
  const temperature = Number(value)
  return Number.isFinite(temperature) ? temperature : null
}

/** 冻结连接测试需要的配置，避免异步结果覆盖编辑后的状态。 */
function buildLlmSnapshot(): LlmSettingsSnapshot {
  return {
    AI_AGENT_ENABLE: Boolean(SystemSettings.value.Basic.AI_AGENT_ENABLE),
    LLM_PROVIDER: String(SystemSettings.value.Basic.LLM_PROVIDER ?? ''),
    LLM_MODEL: String(SystemSettings.value.Basic.LLM_MODEL ?? ''),
    LLM_THINKING_LEVEL: String(SystemSettings.value.Basic.LLM_THINKING_LEVEL ?? 'off'),
    LLM_API_PROTOCOL: String(SystemSettings.value.Basic.LLM_API_PROTOCOL ?? 'auto'),
    LLM_WEB_SEARCH_MODE: String(SystemSettings.value.Basic.LLM_WEB_SEARCH_MODE ?? 'local'),
    LLM_API_KEY: String(SystemSettings.value.Basic.LLM_API_KEY ?? ''),
    LLM_BASE_URL: String(SystemSettings.value.Basic.LLM_BASE_URL ?? ''),
    LLM_USE_PROXY: Boolean(SystemSettings.value.Basic.LLM_USE_PROXY),
    LLM_BASE_URL_PRESET: String(SystemSettings.value.Basic.LLM_BASE_URL_PRESET ?? ''),
    LLM_USER_AGENT: String(SystemSettings.value.Basic.LLM_USER_AGENT ?? ''),
    LLM_TEMPERATURE: normalizeLlmTemperature(SystemSettings.value.Basic.LLM_TEMPERATURE),
  }
}

/** 生成配置快照的稳定标识，用于识别过期的测试结果。 */
function buildLlmSnapshotKey(snapshot: LlmSettingsSnapshot) {
  return JSON.stringify(snapshot)
}

/** 将表单快照转换为服务商连接测试参数。 */
function buildLlmTestPayload(snapshot: LlmSettingsSnapshot) {
  return {
    enabled: snapshot.AI_AGENT_ENABLE,
    provider: snapshot.LLM_PROVIDER.trim(),
    model: snapshot.LLM_MODEL.trim(),
    thinking_level: snapshot.LLM_THINKING_LEVEL.trim(),
    api_protocol: snapshot.LLM_API_PROTOCOL.trim() || 'auto',
    web_search_mode: snapshot.LLM_WEB_SEARCH_MODE.trim() || 'local',
    api_key: snapshot.LLM_API_KEY.trim(),
    base_url: snapshot.LLM_BASE_URL.trim(),
    use_proxy: snapshot.LLM_USE_PROXY,
    base_url_preset: snapshot.LLM_BASE_URL_PRESET.trim(),
    user_agent: snapshot.LLM_USER_AGENT.trim(),
    temperature: snapshot.LLM_TEMPERATURE,
  }
}

/** 将历史思考等级别名统一为当前配置值。 */
function normalizeThinkingLevelValue(value?: unknown) {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase()
  if (!normalized) return ''

  const aliasMap: Record<string, string> = {
    none: 'off',
    disabled: 'off',
    disable: 'off',
    enabled: 'auto',
    enable: 'auto',
    default: 'auto',
    dynamic: 'auto',
  }

  return aliasMap[normalized] || normalized
}

/** 优先读取当前思考等级，兼容旧版推理强度与禁用开关。 */
function resolveThinkingLevelValue(data?: Record<string, unknown>) {
  const explicit = normalizeThinkingLevelValue(data?.LLM_THINKING_LEVEL)
  if (explicit) return explicit

  const legacyEffort = normalizeThinkingLevelValue(data?.LLM_REASONING_EFFORT)
  if (data?.LLM_DISABLE_THINKING === true) return 'off'
  if (data?.LLM_DISABLE_THINKING === false) return legacyEffort || 'auto'
  return legacyEffort || 'off'
}

/** 优先展示服务端失败原因，空消息使用通用提示。 */
function showLlmTestFailedToast(message?: string) {
  const normalizedMessage = String(message ?? '').trim()
  if (normalizedMessage) {
    $toast.error(t('setting.system.llmTestFailedToastWithMessage', { message: normalizedMessage }))
    return
  }
  $toast.error(t('setting.system.llmTestFailedToast'))
}

/** 中断未完成的连接测试，并使在途结果失效。 */
function invalidateLlmTestState() {
  llmTestRequestId += 1
  if (llmTestAbortController) {
    llmTestAbortController.abort()
    llmTestAbortController = null
  }
  testingLlm.value = false
}

const currentLlmSnapshot = computed(() => buildLlmSnapshot())
const currentLlmSnapshotKey = computed(() => buildLlmSnapshotKey(currentLlmSnapshot.value))
const llmProviderAuthMethods = computed(() => selectedLlmProvider.value?.oauth_methods || [])
const llmProviderAuthLabel = computed(() => selectedLlmProvider.value?.auth_status?.label || '')
const aiAgentStatus = computed(() =>
  SystemSettings.value.Basic.AI_AGENT_ENABLE
    ? {
        color: 'success',
        icon: 'mdi-check-circle-outline',
        label: t('setting.system.aiAgentStatusEnabled'),
      }
    : {
        color: 'secondary',
        icon: 'mdi-power-sleep',
        label: t('setting.system.aiAgentStatusDisabled'),
      },
)
const selectedLlmModelInfo = computed(() => {
  if (!selectedLlmModel.value?.context_tokens_k) return ''
  return t('setting.system.llmModelResolvedHint', {
    context: selectedLlmModel.value.context_tokens_k,
    source: selectedLlmModel.value.source || 'models.dev',
  })
})
const agentMcpEnabledCount = computed(() => agentMcpServers.value.filter(server => server.enabled).length)
const agentMcpServerPreview = computed(() => agentMcpServers.value.slice(0, 3))

const canTestLlm = computed(() => {
  const snapshot = currentLlmSnapshot.value
  return (
    snapshot.AI_AGENT_ENABLE &&
    Boolean(snapshot.LLM_PROVIDER.trim()) &&
    (Boolean(snapshot.LLM_API_KEY.trim()) || providerConnected.value) &&
    Boolean(snapshot.LLM_MODEL.trim()) &&
    !savingBasic.value &&
    !testingLlm.value
  )
})

const rustAccelHint = computed(() =>
  rustAccelRequired.value
    ? t('setting.system.rustAccelRequiredHint')
    : rustAccelAvailable.value
      ? t('setting.system.rustAccelHint')
      : t('setting.system.rustAccelUnavailableHint'),
)
const thinkingLevelItems = computed(() => [
  { title: t('setting.system.llmThinkingLevelOff'), value: 'off' },
  { title: t('setting.system.llmThinkingLevelAuto'), value: 'auto' },
  { title: t('setting.system.llmThinkingLevelMinimal'), value: 'minimal' },
  { title: t('setting.system.llmThinkingLevelLow'), value: 'low' },
  { title: t('setting.system.llmThinkingLevelMedium'), value: 'medium' },
  { title: t('setting.system.llmThinkingLevelHigh'), value: 'high' },
  { title: t('setting.system.llmThinkingLevelMax'), value: 'max' },
  { title: t('setting.system.llmThinkingLevelXhigh'), value: 'xhigh' },
])

const apiProtocolItems = computed(() => [
  { title: t('setting.system.llmApiProtocolAuto'), value: 'auto' },
  { title: t('setting.system.llmApiProtocolChatCompletions'), value: 'chat_completions' },
  { title: t('setting.system.llmApiProtocolResponses'), value: 'responses' },
])

const webSearchModeItems = computed(() => [
  { title: t('setting.system.llmWebSearchModeLocal'), value: 'local' },
  {
    title: t('setting.system.llmWebSearchModeBuiltin'),
    value: 'builtin',
    disabled: !supportsBuiltinWebSearch.value,
  },
  { title: t('setting.system.llmWebSearchModeAuto'), value: 'auto' },
  { title: t('setting.system.llmWebSearchModeDisabled'), value: 'disabled' },
])

const webSearchModeHint = computed(() =>
  supportsBuiltinWebSearch.value
    ? t('setting.system.llmWebSearchModeBuiltinSupportedHint')
    : t('setting.system.llmWebSearchModeHint'),
)

const agentOutputLanguageItems = computed(() => [
  { title: t('setting.system.aiAgentLanguageZhCN'), value: 'zh-CN' },
  { title: t('setting.system.aiAgentLanguageZhTW'), value: 'zh-TW' },
  { title: t('setting.system.aiAgentLanguageEn'), value: 'en-US' },
  { title: t('setting.system.aiAgentLanguageJa'), value: 'ja-JP' },
  { title: t('setting.system.aiAgentLanguageKo'), value: 'ko-KR' },
])

const activeTab = ref('system')
const mediaIcons = {
  recognition: 'mdi-text-box-search-outline',
  movie: 'mdi-database-outline',
  scraping: 'mdi-movie-open-outline',
  music: 'mdi-music-note-outline',
  lyrics: 'mdi-text-box-outline',
}
/** 各面板独立展开，收起后仍共用当前对话框的草稿。 */
type MediaPanel = keyof typeof mediaIcons
const expandedPanels = ref(new Set<MediaPanel>())
const advancedBody = ref<InstanceType<typeof VCardText>>()
const savedAdvanced = ref(cloneDeep(SystemSettings.value.Advanced))
const envChanges = computed(() =>
  Object.fromEntries(
    Object.entries(SystemSettings.value.Advanced).filter(
      ([key, value]) => !isEqual(value, savedAdvanced.value[key as keyof typeof savedAdvanced.value]),
    ),
  ),
)
const loadingSettings = ref(false)
const settingsError = ref(false)
const savingAdvanced = ref(false)
const confirmDiscard = ref(false)
const scraping = shallowRef<ReturnType<typeof useScrapingSettings>>()
const advancedDirty = computed(() => Object.keys(envChanges.value).length > 0 || !!scraping.value?.dirty)

const mediaEntries = computed(() => {
  const env = SystemSettings.value.Advanced
  const msg = (key: string) => t('setting.system.mediaMenu.' + key)
  const hours = Number(env.META_CACHE_EXPIRE)
  const cache =
    hours > 0
      ? t(hours % 24 ? 'setting.system.mediaMenu.hours' : 'setting.system.mediaMenu.days', {
          count: hours % 24 ? hours : hours / 24,
        })
      : msg('defaultCache')
  const join = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' · ')
  const summary = {
    recognition: join(msg(env.RECOGNIZE_PLUGIN_FIRST ? 'plugin' : 'normal'), cache),
    movie: join('TMDB', isModuleEnabled('BangumiModule') && 'Bangumi', env.FANART_ENABLE && 'Fanart'),
    scraping: t('setting.scraping.description'),
    music: env.MUSIC_ENABLE ? join(msg('on'), 'MusicBrainz') : msg('off'),
    lyrics: !env.MUSIC_ENABLE
      ? msg('needMusic')
      : Number(env.LYRICS_BATCH_TIMEOUT) === 0
        ? msg('local')
        : join(isModuleEnabled('LrclibModule') && 'LRCLIB', isModuleEnabled('AmllModule') && 'AMLL') || msg('none'),
  }
  return (Object.keys(mediaIcons) as MediaPanel[]).map(id => ({
    id,
    icon: mediaIcons[id],
    title: id === 'scraping' ? t('setting.scraping.title') : t('setting.system.mediaGroups.' + id + '.title'),
    summary: summary[id],
    disabled: (id === 'lyrics' || id === 'music') && !env.MUSIC_ENABLE,
  }))
})

async function expandPanel(id: MediaPanel) {
  expandedPanels.value.add(id)
  if ((id === 'scraping' || id === 'music') && !scraping.value) {
    scraping.value = useScrapingSettings()
    await scraping.value.load()
  }
  await nextTick()
  const body = advancedBody.value?.$el as HTMLElement | undefined
  const panel = body?.querySelector<HTMLElement>('[data-panel="' + id + '"]')
  if (!body || !panel || !expandedPanels.value.has(id) || activeTab.value !== 'media') return
  const bounds = body.getBoundingClientRect()
  const area = panel.getBoundingClientRect()
  if (area.top < bounds.top || area.bottom > bounds.bottom) body.scrollTop += area.top - bounds.top - 6
}

watch(
  () => SystemSettings.value.Advanced.MUSIC_ENABLE,
  enabled => {
    if (enabled) return
    expandedPanels.value.delete('music')
    expandedPanels.value.delete('lyrics')
  },
)
watch(activeTab, () => {
  if (advancedBody.value) advancedBody.value.$el.scrollTop = 0
})

// 日志等级
const logLevelItems = [
  { title: t('setting.system.logLevelItems.debug'), value: 'DEBUG' },
  { title: t('setting.system.logLevelItems.info'), value: 'INFO' },
  { title: t('setting.system.logLevelItems.warning'), value: 'WARNING' },
  { title: t('setting.system.logLevelItems.error'), value: 'ERROR' },
  { title: t('setting.system.logLevelItems.critical'), value: 'CRITICAL' },
]

const dataCleanupFieldRules = [
  (value: unknown) => value === 0 || !!value || t('setting.system.dataCleanupDaysRequired'),
  (value: unknown) => Number(value) >= 0 || t('setting.system.dataCleanupDaysMin'),
]

const dbBackupPath = computed({
  get: () => String(SystemSettings.value.Advanced.DB_BACKUP_PATH ?? ''),
  set: (value: string) => {
    SystemSettings.value.Advanced.DB_BACKUP_PATH = value
  },
})

/** 检查备份周期是否使用后端支持的五段 Cron 格式。 */
function hasValidCronFieldCount(value: string) {
  return value.trim().split(/\s+/).length === 5
}

/** 校验备份保留天数与份数，拒绝留空和非整数值。 */
function isNonNegativeInteger(value: unknown) {
  if (value === '' || value === null || value === undefined) return false
  const numberValue = Number(value)
  return Number.isInteger(numberValue) && numberValue >= 0
}

const dbBackupCronRules = [
  (value: unknown) => {
    const cron = String(value ?? '').trim()
    return !cron || hasValidCronFieldCount(cron) || t('setting.system.dbBackupCronInvalid')
  },
]
const dbBackupRetentionRules = [
  (value: unknown) => isNonNegativeInteger(value) || t('setting.system.dbBackupRetentionDaysInvalid'),
]
const dbBackupMaxCountRules = [
  (value: unknown) => isNonNegativeInteger(value) || t('setting.system.dbBackupMaxCountInvalid'),
]

// 安全域名添加变量
const newSecurityDomain = ref('')
// 图片代理允许非公网网段添加变量
const newImageProxyAllowedPrivateRange = ref('')

// 加载 LLM 模型列表与 provider 目录
async function refreshLlmModels(forceRefresh = true) {
  try {
    await loadLlmModels(forceRefresh)
  } catch (error) {
    $toast.error(error instanceof Error ? error.message : String(error))
    console.log(error)
  }
}

/** 切换服务商后同步默认配置，并按能力刷新模型目录。 */
async function handleLlmProviderChanged() {
  handleProviderSelection(true)
  if (canRefreshModels.value) {
    await refreshLlmModels(false)
  }
}

/** 切换模型后应用其能力与默认参数。 */
function handleLlmModelChanged() {
  applyModelMetadata()
}

/** 启动选定的服务商授权方式，并提示启动失败原因。 */
async function startProviderAuth(methodId: string) {
  try {
    await startLlmProviderAuth(methodId)
  } catch (error) {
    $toast.error(error instanceof Error ? error.message : String(error))
  }
}

/** 断开服务商授权，并反馈操作结果。 */
async function disconnectProviderAuth() {
  try {
    await disconnectLlmProviderAuth()
    $toast.success(t('setting.system.llmProviderDisconnected'))
  } catch (error) {
    $toast.error(error instanceof Error ? error.message : String(error))
  }
}

// 添加安全域名
function addSecurityDomain() {
  if (
    newSecurityDomain.value &&
    !SystemSettings.value.Advanced.SECURITY_IMAGE_DOMAINS.includes(newSecurityDomain.value)
  ) {
    SystemSettings.value.Advanced.SECURITY_IMAGE_DOMAINS.push(newSecurityDomain.value)
    newSecurityDomain.value = ''
  }
}

// 添加图片代理允许访问的非公网网段
function addImageProxyAllowedPrivateRange() {
  if (
    newImageProxyAllowedPrivateRange.value &&
    !SystemSettings.value.Advanced.IMAGE_PROXY_ALLOWED_PRIVATE_RANGES.includes(newImageProxyAllowedPrivateRange.value)
  ) {
    SystemSettings.value.Advanced.IMAGE_PROXY_ALLOWED_PRIVATE_RANGES.push(newImageProxyAllowedPrivateRange.value)
    newImageProxyAllowedPrivateRange.value = ''
  }
}

// 调用API查询下载器设置
async function loadDownloaderSetting() {
  try {
    const result = await api.get<{ value?: DownloaderConf[] }>('system/setting/Downloaders')
    downloaders.value = result.value ?? []
  } catch (error) {
    console.log(error)
  }
}

// 调用API保存下载器设置
async function saveDownloaderSetting() {
  try {
    // 提取启用的下载器
    const enabledDownloaders = downloaders.value.filter(item => item.enabled)
    // 有启动的下载器时
    if (enabledDownloaders.length > 0) {
      downloaders.value = handleDefaultDownloaders(enabledDownloaders, downloaders.value)
    }
    await api.post('system/setting/Downloaders', downloaders.value, { feedback: 'silent' })
    $toast.success(t('setting.system.downloaderSaveSuccess'))

    await loadDownloaderSetting()
    await refreshModuleCatalog()
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.system.downloaderSaveFailed'))
  }
}

// 处理默认下载器状态
function handleDefaultDownloaders(enabledDownloaders: DownloaderConf[], currentDownloaders: DownloaderConf[]) {
  const enabledDefaultDownloader = enabledDownloaders.find(item => item.default)
  if (enabledDownloaders.length > 0 && !enabledDefaultDownloader) {
    return currentDownloaders.map(item => {
      if (item === enabledDownloaders[0]) {
        $toast.info(t('setting.system.defaultDownloaderNotice', { name: item.name }))
        return { ...item, default: true }
      }
      // 清除其他下载器的默认下载器状态
      return { ...item, default: false }
    })
  }
  return currentDownloaders
}

// 调用API查询媒体服务器设置
async function loadMediaServerSetting() {
  try {
    const result = await api.get<{ value?: MediaServerConf[] }>('system/setting/MediaServers')
    mediaServers.value = result.value ?? []
  } catch (error) {
    console.log(error)
  }
}

/** 保存媒体服务器设置，并阻止请求处理中重复提交。 */
async function saveMediaServerSetting() {
  if (savingMediaServerSetting.value) return

  savingMediaServerSetting.value = true
  try {
    await api.post('system/setting/MediaServers', mediaServers.value, { feedback: 'silent' })
    $toast.success(t('setting.system.mediaServerSaveSuccess'))

    await loadMediaServerSetting()
    await refreshModuleCatalog()
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.system.mediaServerSaveFailed'))
  } finally {
    savingMediaServerSetting.value = false
  }
}

// 加载系统设置
/** 共享初次读取，页面刷新时重新取回配置并与并发面板合并。 */
async function loadSystemSettings(refresh = false) {
  loadingSettings.value = true
  invalidateLlmTestState()
  try {
    const result = await getSharedConfiguration<Record<string, unknown>>('system/env', refresh)
    knowledgeSettingAvailable.value = typeof result.AI_AGENT_KNOWLEDGE_ENABLE === 'boolean'
    musicSiteAccessSettingAvailable.value = typeof result.MUSIC_SITE_ACCESS_ENABLE === 'boolean'
    const defaultSyncInterval = Number(result.MEDIASERVER_SYNC_INTERVAL ?? Number.NaN)
    legacyMediaServerSyncInterval.value = Number.isFinite(defaultSyncInterval) ? defaultSyncInterval : null
    // 刷新时缺少的刮削字段沿用后端默认值，避免复用前一次读取的状态。
    Object.assign(SystemSettings.value.Advanced, envDefaults)
    for (const sectionKey of Object.keys(SystemSettings.value) as Array<keyof typeof SystemSettings.value>) {
      Object.keys(SystemSettings.value[sectionKey]).forEach((key: string) => {
        if (key in envDefaults && result[key] == null) return
        if (Object.prototype.hasOwnProperty.call(result, key))
          (SystemSettings.value[sectionKey] as Record<string, unknown>)[key] = result[key]
      })
    }
    const accelAvailable = Boolean(result.RUST_ACCEL_AVAILABLE ?? result.RUST_ACCEL_ENABLED)
    rustAccelAvailable.value = accelAvailable
    rustAccelRequired.value = Boolean(result.RUST_ACCEL_REQUIRED)
    if (rustAccelRequired.value) SystemSettings.value.Advanced.RUST_ACCEL = true
    else if (!accelAvailable) SystemSettings.value.Advanced.RUST_ACCEL = false
    SystemSettings.value.Basic.LLM_THINKING_LEVEL = resolveThinkingLevelValue(result)
    savedAdvanced.value = cloneDeep(SystemSettings.value.Advanced)
    settingsError.value = false
  } catch (error) {
    settingsError.value = true
    console.log(error)
  } finally {
    loadingSettings.value = false
  }
  if (!settingsError.value) await loadLlmProviders()
  await loadAgentMcpServers()
}

/** 从设置页启动统一的 GitHub Device Flow，并尽量自动打开验证页面。 */
async function startGithubAuthorization() {
  githubAuthDialogVisible.value = true
  const started = await githubAuth.startAuth()
  if (started) {
    githubAuth.openAuthPage()
    void githubAuth.pollAuth()
  }
}

/** 关闭 GitHub 授权弹窗时停止前端轮询。 */
function cancelGithubAuthorization() {
  githubAuth.cancelAuth()
  githubAuthDialogVisible.value = false
}

/** 保存手动 PAT，并让后端清理旧 OAuth 刷新元数据。 */
async function saveGithubManualToken() {
  const token = githubManualToken.value.trim()
  if (!token) return
  savingGithubManualToken.value = true
  const saved = await githubAuth.saveManualToken(token)
  savingGithubManualToken.value = false
  if (saved) {
    githubManualToken.value = ''
    $toast.success(t('githubToken.saved'))
  }
}

/** 清除当前 GitHub Token，保留页面状态与后端一致。 */
async function disconnectGithubToken() {
  if (await githubAuth.disconnect()) $toast.success(t('githubToken.disconnected'))
}

/** 加载后端声明的可手动开关模块，前端不维护模块名称或清单副本。 */
async function loadModuleSettings() {
  try {
    const result = await api.get<{ modules?: ModuleSettingInfo[] }>('system/module-settings')
    moduleSettings.value = (result.modules ?? []).filter(item => !coreModules.includes(item.id))
    moduleSettingsLoaded.value = true
  } catch (error) {
    moduleSettingsLoaded.value = false
    console.log(error)
  }
}

/** 判断模块设置是否开启；目录尚未返回时保持默认开启，避免设置页闪烁关闭相关项。 */
function isModuleEnabled(moduleId: string): boolean {
  return pendingModules.value.get(moduleId) ?? moduleSettings.value.find(item => item.id === moduleId)?.enabled ?? true
}

/** 依次用已确认的状态构造全量开关，避免快速多选时将失败的更改带入下一次请求。 */
function updateModules(ids: string[]) {
  for (const option of mediaModules.value) {
    const id = option.value
    const enabled = ids.includes(id)
    if (option.props.disabled || enabled === isModuleEnabled(id)) continue
    const item = moduleSettings.value.find(module => module.id === id)
    if (!item) continue
    pendingModules.value.set(id, enabled)
    moduleToggleRequest = moduleToggleRequest.then(async () => {
      const states = Object.fromEntries(moduleSettings.value.map(module => [module.id, module.enabled]))
      const saved = await saveSystemSetting({ MODULE_ENABLE: { ...states, [id]: enabled } })
      if (saved) item.enabled = enabled
      pendingModules.value.delete(id)
      if (saved) await Promise.allSettled([refreshModuleCatalog(), loadMediaSources(true)])
      else $toast.error(t('setting.system.saveFailed', { message: t('common.apiRequestFailed') }))
    })
  }
}

/** 加载 Agent 的 MCP 服务配置，并维护加载状态。 */
async function loadAgentMcpServers() {
  loadingAgentMcpServers.value = true
  try {
    const result = await api.get<{ servers?: AgentMcpServer[] }>('message/agent/mcp/servers')
    agentMcpServers.value = result.servers || []
  } catch (error) {
    console.log(error)
  } finally {
    loadingAgentMcpServers.value = false
  }
}

/** 将 MCP 弹窗保存后的服务列表同步回设置页。 */
function handleAgentMcpSaved(servers: AgentMcpServer[]) {
  agentMcpServers.value = servers
}

// 调用API保存设置
async function saveSystemSetting(value: Record<string, unknown>) {
  try {
    await api.post('system/env', value, { feedback: 'silent' })
    return true
  } catch (error) {
    console.log(error)
  }
  return false
}

/** 保存基础设置时先排入反馈，再传播可能触发应用外壳更新的全局状态。 */
async function saveBasicSettings() {
  savingBasic.value = true
  try {
    SystemSettings.value.Basic.LLM_TEMPERATURE = normalizeLlmTemperature(SystemSettings.value.Basic.LLM_TEMPERATURE)
    const basicSettings: Record<string, unknown> = { ...SystemSettings.value.Basic }
    // Token 已由专用接口托管，基础设置保存不能把脱敏占位值写回服务端。
    delete basicSettings.GITHUB_TOKEN
    if (await saveSystemSetting(basicSettings)) {
      $toast.success(t('setting.system.basicSaveSuccess'))
      // 更新全局设置store，使Web Agent图标实时生效
      globalSettingsStore.setData({ ...globalSettingsStore.getData, ...SystemSettings.value.Basic })
    } else {
      $toast.error(t('setting.system.saveFailed', { message: t('common.apiRequestFailed') }))
    }
  } finally {
    savingBasic.value = false
  }
}

/** 测试当前 LLM 配置，仅采纳尚未过期的请求结果。 */
async function testLlmConnection() {
  if (!canTestLlm.value) return

  const snapshot = buildLlmSnapshot()
  const snapshotKey = buildLlmSnapshotKey(snapshot)
  const { provider: testProvider, ...testParams } = buildLlmTestPayload(snapshot)
  const requestId = ++llmTestRequestId
  if (llmTestAbortController) llmTestAbortController.abort()
  const abortController = new AbortController()
  llmTestAbortController = abortController

  testingLlm.value = true
  try {
    await manageLlmProvider(testProvider, 'test', testParams, {
      feedback: 'silent',
      signal: abortController.signal,
    })
    if (
      requestId !== llmTestRequestId ||
      abortController.signal.aborted ||
      currentLlmSnapshotKey.value !== snapshotKey
    ) {
      return
    }

    $toast.success(t('setting.system.llmTestSuccessToast'))
  } catch (error) {
    if (
      requestId !== llmTestRequestId ||
      abortController.signal.aborted ||
      currentLlmSnapshotKey.value !== snapshotKey
    ) {
      return
    }
    showLlmTestFailedToast(error instanceof Error ? error.message : String(error))
    console.log(error)
  } finally {
    if (requestId === llmTestRequestId) {
      if (llmTestAbortController === abortController) llmTestAbortController = null
      testingLlm.value = false
    }
  }
}

function undoAdvanced() {
  SystemSettings.value.Advanced = cloneDeep(savedAdvanced.value)
  newSecurityDomain.value = ''
  newImageProxyAllowedPrivateRange.value = ''
  scraping.value?.undo()
  $toast.info(t('setting.system.undone'))
}

function closeAdvanced() {
  advancedDialog.value = false
  expandedPanels.value.clear()
  scraping.value = undefined
  newSecurityDomain.value = ''
  newImageProxyAllowedPrivateRange.value = ''
  SystemSettings.value.Advanced = cloneDeep(savedAdvanced.value)
}

function dismissAdvanced() {
  if (savingAdvanced.value || !advancedDialog.value) return
  if (advancedDirty.value) confirmDiscard.value = true
  else closeAdvanced()
}

/** 服务可能在部分字段成功时返回业务失败，此时请求层不会自动清理读取缓存。 */
function applyPartialEnvironment(error: unknown, changes: Record<string, unknown>) {
  if (!isApiBusinessFailure(error) || !isApiResponse<{ success_updates?: Record<string, unknown> }>(error.payload)) {
    return false
  }
  const keys = Object.keys(error.payload.data?.success_updates ?? {})
  if (!keys.length) return false
  invalidateSharedDataKey('configuration:system/env')
  for (const key of keys) {
    if (Object.hasOwn(changes, key)) Object.assign(savedAdvanced.value, { [key]: cloneDeep(changes[key]) })
  }
  return true
}

/** 按已修改字段提交，部分成功后更新基准，重试只发送剩余草稿。 */
async function saveAdvancedEnvironment() {
  const changes = envChanges.value
  const advancedSettings: Record<string, unknown> = { ...changes }
  if (!knowledgeSettingAvailable.value) delete advancedSettings.AI_AGENT_KNOWLEDGE_ENABLE
  if (!musicSiteAccessSettingAvailable.value) delete advancedSettings.MUSIC_SITE_ACCESS_ENABLE
  if (!Object.keys(advancedSettings).length) return true
  cleanEmptyFields(advancedSettings, ['LOG_FILE_FORMAT'])
  let complete = false
  try {
    await api.post('system/env', advancedSettings, { feedback: 'silent' })
    savedAdvanced.value = cloneDeep(SystemSettings.value.Advanced)
    complete = true
  } catch (error) {
    $toast.error(t('setting.system.saveFailed', { message: t('common.apiRequestFailed') }))
    if (!applyPartialEnvironment(error, changes)) return false
  }
  const saved = savedAdvanced.value
  globalSettingsStore.setData({
    ...globalSettingsStore.getData,
    MUSIC_ENABLE: saved.MUSIC_ENABLE,
    BANGUMI_PROXY_ENABLE: saved.BANGUMI_PROXY_ENABLE,
    BANGUMI_IMAGE_DOMAIN: saved.BANGUMI_IMAGE_DOMAIN,
    FANART_IMAGE_DOMAIN: saved.FANART_IMAGE_DOMAIN,
    // 头像菜单的社区勋章入口读这个开关，保存后立即生效，不必重新登录
    COMMUNITY_MEDALS_ENABLED: Boolean(saved.COMMUNITY_MEDALS_ENABLE),
  })
  await Promise.all([refreshModuleCatalog(), loadMediaSources(true)])
  return complete
}

/** 高级设置统一保存环境、刮削策略和图片偏好，失败的分组保留草稿。 */
async function saveAdvancedSettings() {
  if (savingAdvanced.value || scraping.value?.blocked || loadingSettings.value || settingsError.value) return
  const backupChanged = Object.keys(envChanges.value).some(key => key.startsWith('DB_BACKUP_'))
  if (backupChanged && !normalizeDbBackupSettings()) return
  if (rustAccelRequired.value) SystemSettings.value.Advanced.RUST_ACCEL = true
  else if (!rustAccelAvailable.value) SystemSettings.value.Advanced.RUST_ACCEL = false
  savingAdvanced.value = true
  try {
    await moduleToggleRequest
    const advancedResult = await saveAdvancedEnvironment()
    const failed = (await scraping.value?.save()) ?? []
    if (failed.length) {
      const groups = failed.map(key => t(key)).join(', ')
      $toast.error(t('setting.system.advancedSaveFailed', { groups }))
    }
    if (scraping.value?.dirty) {
      activeTab.value = 'media'
      await expandPanel('scraping')
    } else if (advancedResult) {
      closeAdvanced()
      $toast.success(t('setting.system.advancedSaveSuccess'))
    }
  } finally {
    savingAdvanced.value = false
  }
}

/** 规范化备份策略，并在请求前阻止后端无法执行的配置。 */
function normalizeDbBackupSettings() {
  const settings = SystemSettings.value.Advanced
  const path = String(settings.DB_BACKUP_PATH ?? '').trim()
  settings.DB_BACKUP_PATH = path || null

  const cron = String(settings.DB_BACKUP_CRON ?? '').trim()
  const retentionDays = Number(settings.DB_BACKUP_RETENTION_DAYS)
  const maxCount = Number(settings.DB_BACKUP_MAX_COUNT)

  if (cron && !hasValidCronFieldCount(cron)) {
    $toast.error(t('setting.system.dbBackupCronInvalid'))
    return false
  }
  if (!isNonNegativeInteger(settings.DB_BACKUP_RETENTION_DAYS)) {
    $toast.error(t('setting.system.dbBackupRetentionDaysInvalid'))
    return false
  }
  if (!isNonNegativeInteger(settings.DB_BACKUP_MAX_COUNT)) {
    $toast.error(t('setting.system.dbBackupMaxCountInvalid'))
    return false
  }

  settings.DB_BACKUP_CRON = cron
  settings.DB_BACKUP_RETENTION_DAYS = retentionDays
  settings.DB_BACKUP_MAX_COUNT = maxCount
  return true
}

// 当字段为空时，将其设置为 null 提交，以便后端恢复为默认值
function cleanEmptyFields(settings: Record<string, unknown>, fields: string[]) {
  fields.forEach(field => {
    const value = settings[field]
    if (typeof value === 'string' && value.trim() === '') {
      settings[field] = null
    }
  })
}

// 快捷复制到剪贴板
async function copyValue(value: string) {
  try {
    const success = copyToClipboard(value)
    if (await success) $toast.success(t('setting.system.copySuccess'))
    else $toast.error(t('setting.system.copyFailed'))
  } catch (error) {
    $toast.error(t('setting.system.copyError'))
    console.log(error)
  }
}

// 登录首页壁纸来源
const wallpaperItems = [
  { title: t('setting.system.wallpaperItems.tmdb'), value: 'tmdb' },
  { title: t('setting.system.wallpaperItems.bing'), value: 'bing' },
  { title: t('setting.system.wallpaperItems.mediaserver'), value: 'mediaserver' },
  { title: t('setting.system.wallpaperItems.static'), value: 'static' },
  { title: t('setting.system.wallpaperItems.customize'), value: 'customize' },
  { title: t('setting.system.wallpaperItems.none'), value: '' },
]

// 壁纸轮换间隔统一以秒提交给后端，0 表示保持当前壁纸。
const wallpaperRotationIntervalItems = [
  { title: t('setting.system.wallpaperRotationItems.never'), value: 0 },
  { title: t('setting.system.wallpaperRotationItems.seconds15'), value: 15 },
  { title: t('setting.system.wallpaperRotationItems.minute1'), value: 60 },
  { title: t('setting.system.wallpaperRotationItems.minutes5'), value: 300 },
  { title: t('setting.system.wallpaperRotationItems.minutes10'), value: 600 },
  { title: t('setting.system.wallpaperRotationItems.minutes30'), value: 1800 },
  { title: t('setting.system.wallpaperRotationItems.hour1'), value: 3600 },
  { title: t('setting.system.wallpaperRotationItems.hours6'), value: 21600 },
  { title: t('setting.system.wallpaperRotationItems.hours12'), value: 43200 },
  { title: t('setting.system.wallpaperRotationItems.day1'), value: 86400 },
]

// 预设部分Github加速站
const githubMirrorsItems: string[] = [
  // str: 'https://mirror.ghproxy.com/', // GitHub Proxy
  // str: 'https://ghp.ci/', // GitHub Proxy 子站
]

// 预设部分PIP镜像站
const pipMirrorsItems = [
  'https://mirrors.tuna.tsinghua.edu.cn/pypi/web/simple', // 清华大学
  'https://pypi.mirrors.ustc.edu.cn/simple', // 中国科技大学
  'https://mirrors.pku.edu.cn/pypi/web/simple', // 北京大学
  'https://mirrors.aliyun.com/pypi/simple', // 阿里云
  'https://mirrors.cloud.tencent.com/pypi/simple', // 腾讯云
  'https://mirrors.163.com/pypi/simple', // 网易云
  'https://pypi.doubanio.com/simple', // 豆瓣
  'https://mirrors.hust.edu.cn/pypi/web/simple', // 华中理工大学
  'https://mirrors.bfsu.edu.cn/pypi/web/simple', // 北京外国语大学
]

// Github加速代理显示处理
const githubProxyDisplay = computed({
  get: () => {
    return SystemSettings.value.Advanced.GITHUB_PROXY || null
  },
  set: val => {
    SystemSettings.value.Advanced.GITHUB_PROXY = val === null ? '' : val
  },
})

// PIP加速代理显示处理
const pipProxyDisplay = computed({
  get: () => {
    return SystemSettings.value.Advanced.PIP_PROXY || null
  },
  set: val => {
    SystemSettings.value.Advanced.PIP_PROXY = val === null ? '' : val
  },
})

// 创建随机字符串
function createRandomString() {
  const charset = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_'
  const array = new Uint8Array(32)
  window.crypto.getRandomValues(array)
  SystemSettings.value.Basic.API_TOKEN = Array.from(array, byte => charset[byte % charset.length]).join('')
}

/** 根据原下载器类型创建待保存项，沿用页面的名称去重和默认设置。 */
function addDownloader(downloader: string) {
  let name = `下载器${downloaders.value.length + 1}`
  while (downloaders.value.some(item => item.name === name)) {
    name = `下载器${parseInt(name.split('下载器')[1]) + 1}`
  }
  downloaders.value.push({
    name: name,
    type: downloader,
    default: false,
    enabled: false,
    config: {},
  })
}

// 删除下载器
function removeDownloader(ele: DownloaderConf) {
  const index = downloaders.value.indexOf(ele)
  downloaders.value.splice(index, 1)
}

// 下载器变化
function onDownloaderChange(downloader: DownloaderConf, name: string) {
  const index = downloaders.value.findIndex(item => item.name === name)
  if (index !== -1) downloaders.value[index] = downloader
}

/** 根据原媒体服务器类型创建待保存项，沿用页面的名称去重和默认设置。 */
function addMediaServer(mediaserver: string) {
  let name = `服务器${mediaServers.value.length + 1}`
  while (mediaServers.value.some(item => item.name === name)) {
    name = `服务器${parseInt(name.split('服务器')[1]) + 1}`
  }
  mediaServers.value.push({
    name: name,
    type: mediaserver,
    enabled: false,
    config: {},
  })
}

// 删除媒体服务器
function removeMediaServer(ele: MediaServerConf) {
  const index = mediaServers.value.indexOf(ele)
  if (index !== -1) mediaServers.value.splice(index, 1)
}

// 变更媒体服务器
function onMediaServerChange(mediaserver: MediaServerConf, name: string) {
  const index = mediaServers.value.findIndex(item => item.name === name)
  if (index !== -1) mediaServers.value[index] = mediaserver
}

const musicReleaseRegionItems = computed(() => [
  { title: t('setting.system.musicRegionChina'), value: 'CN' },
  { title: t('setting.system.musicRegionTaiwan'), value: 'TW' },
  { title: t('setting.system.musicRegionHongKong'), value: 'HK' },
  { title: t('setting.system.musicRegionWorldwide'), value: 'XW' },
  { title: t('setting.system.musicRegionJapan'), value: 'JP' },
  { title: t('setting.system.musicRegionUnitedStates'), value: 'US' },
  { title: t('setting.system.musicRegionUnitedKingdom'), value: 'GB' },
  { title: t('setting.system.musicRegionSouthKorea'), value: 'KR' },
])

const musicReleaseScriptItems = computed(() => [
  { title: t('setting.system.musicScriptSimplified'), value: 'Hans' },
  { title: t('setting.system.musicScriptTraditional'), value: 'Hant' },
  { title: t('setting.system.musicScriptLatin'), value: 'Latn' },
  { title: t('setting.system.musicScriptJapanese'), value: 'Jpan' },
  { title: t('setting.system.musicScriptKorean'), value: 'Kore' },
])

/** 在多选顺序与逗号分隔配置间转换，最多保存三个偏好。 */
function preferenceSelection(setting: 'MUSIC_RELEASE_REGION_PRIORITY' | 'MUSIC_RELEASE_SCRIPT_PRIORITY') {
  return computed({
    get: () =>
      String(SystemSettings.value.Advanced[setting] ?? '')
        .split(',')
        .map(item => item.trim())
        .filter(Boolean),
    set: (values: string[]) => {
      SystemSettings.value.Advanced[setting] = values.slice(0, 3).join(',')
    },
  })
}

const musicReleaseRegionSelection = preferenceSelection('MUSIC_RELEASE_REGION_PRIORITY')
const musicReleaseScriptSelection = preferenceSelection('MUSIC_RELEASE_SCRIPT_PRIORITY')

// 艺人规范名的脚本回退值与后端配置 Literal 保持一致。
const MUSIC_ARTIST_NAME_FALLBACK_VALUES = ['none', 'zh_then_latin', 'latin_then_zh'] as const
type MusicArtistNameFallback = (typeof MUSIC_ARTIST_NAME_FALLBACK_VALUES)[number]

/** 非汉字或拉丁规范名的显示名回退选项。 */
const musicArtistNameFallbackItems = computed<Array<{ title: string; value: MusicArtistNameFallback }>>(() => [
  { title: t('setting.system.musicArtistNameFallbackNone'), value: 'none' },
  { title: t('setting.system.musicArtistNameFallbackZhFirst'), value: 'zh_then_latin' },
  { title: t('setting.system.musicArtistNameFallbackLatinFirst'), value: 'latin_then_zh' },
])

/** 将未知或空的回退策略恢复为默认的中文优先策略。 */
const musicArtistNameFallbackSelection = computed<MusicArtistNameFallback>({
  get: () => {
    const raw = String(SystemSettings.value.Advanced.MUSIC_ARTIST_NAME_FALLBACK ?? '')
      .trim()
      .toLowerCase()
    return (MUSIC_ARTIST_NAME_FALLBACK_VALUES as readonly string[]).includes(raw)
      ? (raw as MusicArtistNameFallback)
      : 'zh_then_latin'
  },
  set: (value: MusicArtistNameFallback) => {
    SystemSettings.value.Advanced.MUSIC_ARTIST_NAME_FALLBACK = value || 'zh_then_latin'
  },
})

// 自动整理音乐专辑允许的曲目对齐策略，与后端 MUSIC_TRACK_MATCH 保持一致
const MUSIC_TRACK_MATCH_VALUES = ['strict', 'fallback_ignore_duration', 'ignore_duration'] as const
type MusicTrackMatchMode = (typeof MUSIC_TRACK_MATCH_VALUES)[number]

/** 自动整理曲目对齐方式下拉选项。 */
const musicTrackMatchItems = computed<Array<{ title: string; value: MusicTrackMatchMode }>>(() => [
  { title: t('setting.system.musicTrackMatchStrict'), value: 'strict' },
  { title: t('setting.system.musicTrackMatchFallback'), value: 'fallback_ignore_duration' },
  { title: t('setting.system.musicTrackMatchIgnoreDuration'), value: 'ignore_duration' },
])

/** 规范化自动整理曲目对齐配置，空值或未知取值回退为严格校验。 */
const musicTrackMatchSelection = computed<MusicTrackMatchMode>({
  get: () => {
    const raw = String(SystemSettings.value.Advanced.MUSIC_TRACK_MATCH ?? '')
      .trim()
      .toLowerCase()
    return (MUSIC_TRACK_MATCH_VALUES as readonly string[]).includes(raw) ? (raw as MusicTrackMatchMode) : 'strict'
  },
  set: (value: MusicTrackMatchMode) => {
    SystemSettings.value.Advanced.MUSIC_TRACK_MATCH = value || 'strict'
  },
})

// 插件提供的助手形象声明，供“默认助手形象”选择
const agentPetDeclarations = ref<AgentPetDeclaration[]>([])

/** 读取可选助手形象；失败时只保留内置机器人和当前值。 */
async function loadAgentPetDeclarations() {
  try {
    agentPetDeclarations.value = await fetchAgentPetDeclarations()
  } catch (error) {
    console.log(error)
    agentPetDeclarations.value = []
  }
}

/** 默认助手形象选项：内置机器人、全部可用形象，以及已保存但当前不可用的值。 */
const agentPetItems = computed(() => {
  const items: Array<{
    title: string
    value: string
    subtitle?: string
    prependAvatar?: string
    prependIcon?: string
  }> = [{ title: t('agentAssistant.pet.builtin'), value: '', prependIcon: 'mdi-robot-happy-outline' }]
  agentPetDeclarations.value.forEach(pet => {
    items.push({
      title: pet.name,
      value: getAgentPetId(pet),
      subtitle: `${pet.plugin_name} · ${t(pet.mode === 'stage' ? 'agentAssistant.pet.modeStage' : 'agentAssistant.pet.modeRenderer')}`,
      prependAvatar: pet.preview_url || undefined,
      prependIcon: pet.preview_url ? undefined : 'mdi-puzzle-outline',
    })
  })
  const current = SystemSettings.value.Basic.AI_AGENT_PET
  if (current && !items.some(item => item.value === current)) {
    items.push({
      title: current,
      value: current,
      subtitle: t('agentAssistant.pet.unavailable'),
      prependIcon: 'mdi-alert-outline',
    })
  }
  return items
})

/** 把选项字段映射为列表项 props，展示插件名、模式和预览图。 */
function agentPetItemProps(item: { subtitle?: string; prependAvatar?: string; prependIcon?: string }) {
  return { subtitle: item.subtitle, prependAvatar: item.prependAvatar, prependIcon: item.prependIcon }
}

// 加载数据
/** 成组加载当前面板数据，刷新时保留原有重新读取语义。 */
async function loadPageData(refresh = false) {
  await Promise.all([
    loadModuleCatalog(),
    loadDownloaderSetting(),
    loadMediaServerSetting(),
    loadSystemSettings(refresh),
    githubAuth.refreshStatus(),
    loadModuleSettings(),
    loadAgentPetDeclarations(),
  ])
}

onMounted(loadPageData)

onActivated(async () => {
  isRequest.value = true
})

onDeactivated(() => {
  isRequest.value = false
})

onBeforeUnmount(() => {
  invalidateLlmTestState()
})

watch(authDialogVisible, visible => {
  if (visible) {
    openProviderAuthDialog()
    return
  }

  closeProviderAuthDialog()
})

watch([authSession, authPolling, authPopupBlocked], () => {
  authDialogController?.updateProps(getProviderAuthDialogProps())
})

useSilentSettingRefresh(
  async () => {
    if (advancedDialog.value || testingLlm.value || savingBasic.value) return
    await loadPageData(true)
  },
  {
    active: computed(() => props.active),
  },
)

watch(currentLlmSnapshotKey, (snapshotKey, previousSnapshotKey) => {
  if (snapshotKey !== previousSnapshotKey) invalidateLlmTestState()
})
/** 下载器菜单只使用原可用类型，末尾保留自定义入口。 */
const nativeAddDownloaderMenu = computed<NativeStandaloneMenuBinding>(() => ({
  key: 'add-downloader',
  title: t('setting.system.downloaders'),
  items: action => [
    ...availableDownloaderOptions.value.map(item =>
      action(item.value, { title: item.title, invoke: () => addDownloader(item.value) }),
    ),
    action('custom', { title: t('setting.system.custom'), invoke: () => addDownloader('custom') }),
  ],
}))

/** 媒体服务器菜单保留原列表、顺序与配置回调。 */
const nativeAddMediaServerMenu = computed<NativeStandaloneMenuBinding>(() => ({
  key: 'add-media-server',
  title: t('setting.system.mediaServers'),
  items: action => [
    ...availableMediaServerOptions.value.map(item =>
      action(item.value, { title: item.title, invoke: () => addMediaServer(item.value) }),
    ),
    action('custom', { title: t('setting.system.custom'), invoke: () => addMediaServer('custom') }),
  ],
}))
</script>

<template>
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.system.basicSettings') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.system.basicSettingsDesc') }}</VCardSubtitle>
        </VCardItem>
        <VCardText>
          <VForm @submit.prevent="() => {}">
            <VRow>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="SystemSettings.Basic.APP_DOMAIN"
                  :label="t('setting.system.appDomain')"
                  :hint="t('setting.system.appDomainHint')"
                  placeholder="http://localhost:3000"
                  persistent-hint
                  prepend-inner-icon="mdi-web"
                />
              </VCol>

              <VCol cols="12" md="6">
                <VSelect
                  v-model="SystemSettings.Basic.WALLPAPER"
                  :label="t('setting.system.wallpaper')"
                  :hint="t('setting.system.wallpaperHint')"
                  persistent-hint
                  :items="wallpaperItems"
                  prepend-inner-icon="mdi-image"
                />
              </VCol>

              <VCol v-if="SystemSettings.Basic.WALLPAPER === 'customize'" cols="12" md="6">
                <VTextField
                  v-model="SystemSettings.Basic.CUSTOMIZE_WALLPAPER_API_URL"
                  :label="t('setting.system.customizeWallpaperApi')"
                  :hint="t('setting.system.customizeWallpaperApiHint')"
                  :placeholder="t('setting.system.customizeWallpaperApi')"
                  persistent-hint
                  :rules="[v => !!v || t('setting.system.customizeWallpaperApiRequired')]"
                  prepend-inner-icon="mdi-api"
                />
              </VCol>

              <VCol v-if="SystemSettings.Basic.WALLPAPER === 'static'" cols="12" md="6">
                <VTextField
                  v-model="SystemSettings.Basic.WALLPAPER_IMAGE_URL"
                  :label="t('setting.system.wallpaperImageUrl')"
                  :hint="t('setting.system.wallpaperImageUrlHint')"
                  :placeholder="t('setting.system.wallpaperImageUrlPlaceholder')"
                  persistent-hint
                  :rules="[v => !!v || t('setting.system.wallpaperImageUrlRequired')]"
                  prepend-inner-icon="mdi-image-outline"
                />
              </VCol>

              <VCol v-if="!['static', ''].includes(SystemSettings.Basic.WALLPAPER)" cols="12" md="6">
                <VSelect
                  v-model="SystemSettings.Basic.WALLPAPER_ROTATION_INTERVAL"
                  :label="t('setting.system.wallpaperRotationInterval')"
                  :hint="t('setting.system.wallpaperRotationIntervalHint')"
                  persistent-hint
                  :items="wallpaperRotationIntervalItems"
                  prepend-inner-icon="mdi-timer-outline"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="SystemSettings.Basic.API_TOKEN"
                  :label="t('setting.system.apiToken')"
                  :hint="t('setting.system.apiTokenHint')"
                  :placeholder="t('setting.system.apiTokenMinChars')"
                  persistent-hint
                  prepend-inner-icon="mdi-key"
                  :append-inner-icon="SystemSettings.Basic.API_TOKEN ? 'mdi-content-copy' : 'mdi-reload'"
                  @click:append-inner="
                    SystemSettings.Basic.API_TOKEN ? copyValue(SystemSettings.Basic.API_TOKEN) : createRandomString()
                  "
                  :rules="[
                    (v: string) => !!v || t('setting.system.apiTokenRequired'),
                    (v: string) => v.length >= 16 || t('setting.system.apiTokenLength'),
                  ]"
                />
              </VCol>
              <VCol cols="12">
                <GithubTokenSetupCard
                  mode="settings"
                  :status="githubAuth.status.value"
                  :error="githubAuth.error.value"
                  :manual-token="githubManualToken"
                  :saving-manual="savingGithubManualToken"
                  :disabled="savingBasic"
                  @update:manual-token="githubManualToken = $event"
                  @authorize="startGithubAuthorization"
                  @disconnect="disconnectGithubToken"
                  @save-manual="saveGithubManualToken"
                />
              </VCol>
            </VRow>
            <CollapsibleSettingCard
              v-model:collapsed="aiAgentSettingsCollapsed"
              class="mt-6"
              :title="t('setting.system.aiAgentSectionTitle')"
              :subtitle="t('setting.system.aiAgentSectionDesc')"
              icon="mdi-robot-outline"
            >
              <template #status>
                <VChip size="small" :color="aiAgentStatus.color" variant="tonal" :prepend-icon="aiAgentStatus.icon">
                  {{ aiAgentStatus.label }}
                </VChip>
              </template>

              <VRow>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Basic.AI_AGENT_ENABLE"
                    :label="t('setting.system.aiAgentEnable')"
                    :hint="t('setting.system.aiAgentEnableHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Basic.AI_AGENT_GLOBAL"
                    :label="t('setting.system.aiAgentGlobal')"
                    :hint="t('setting.system.aiAgentGlobalHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Basic.AI_AGENT_VERBOSE"
                    :label="t('setting.system.aiAgentVerbose')"
                    :hint="t('setting.system.aiAgentVerboseHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Basic.AI_AGENT_HIDE_ENTRY"
                    :label="t('setting.system.aiAgentHideEntry')"
                    :hint="t('setting.system.aiAgentHideEntryHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && !SystemSettings.Basic.AI_AGENT_HIDE_ENTRY"
                  cols="12"
                  md="6"
                >
                  <VSelect
                    :model-value="SystemSettings.Basic.AI_AGENT_PET || ''"
                    :label="t('setting.system.aiAgentPet')"
                    :hint="t('setting.system.aiAgentPetHint')"
                    :items="agentPetItems"
                    :item-props="agentPetItemProps"
                    persistent-hint
                    prepend-inner-icon="mdi-robot-happy-outline"
                    @update:model-value="SystemSettings.Basic.AI_AGENT_PET = $event || ''"
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VSelect
                    v-model="SystemSettings.Basic.AI_AGENT_OUTPUT_LANGUAGE"
                    :label="t('setting.system.aiAgentOutputLanguage')"
                    :hint="t('setting.system.aiAgentOutputLanguageHint')"
                    :items="agentOutputLanguageItems"
                    persistent-hint
                    prepend-inner-icon="mdi-translate"
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VAutocomplete
                    v-model="SystemSettings.Basic.LLM_PROVIDER"
                    :label="t('setting.system.llmProvider')"
                    :hint="t('setting.system.llmProviderHint')"
                    persistent-hint
                    :items="llmProviderItems"
                    :loading="loadingLlmProviders"
                    prepend-inner-icon="mdi-robot"
                    @update:model-value="handleLlmProviderChanged"
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE && showLlmApiProtocolField" cols="12" md="6">
                  <VSelect
                    v-model="SystemSettings.Basic.LLM_API_PROTOCOL"
                    :label="t('setting.system.llmApiProtocol')"
                    :hint="t('setting.system.llmApiProtocolHint')"
                    persistent-hint
                    :items="apiProtocolItems"
                    prepend-inner-icon="mdi-swap-horizontal"
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE && showBaseUrlField" cols="12" md="6">
                  <VCombobox
                    :model-value="SystemSettings.Basic.LLM_BASE_URL || null"
                    @update:model-value="
                      (value: any) => {
                        if (typeof value === 'object' && value !== null) {
                          setBaseUrlPreset(value.id, value.value)
                        } else {
                          setBaseUrlPreset('', value || '')
                        }
                      }
                    "
                    :label="t('setting.system.llmBaseUrl')"
                    :hint="t('setting.system.llmBaseUrlHint')"
                    :placeholder="selectedLlmProvider?.default_base_url || t('setting.system.llmBaseUrlPlaceholder')"
                    :items="llmBaseUrlPresetItems"
                    item-title="title"
                    item-value="value"
                    persistent-hint
                    persistent-placeholder
                    prepend-inner-icon="mdi-link"
                  >
                    <template #item="{ props, item }">
                      <VListItem v-bind="props" :subtitle="item.raw.subtitle" />
                    </template>
                  </VCombobox>
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE && showApiKeyField" cols="12" md="6">
                  <VTextField
                    v-model="SystemSettings.Basic.LLM_API_KEY"
                    :label="selectedLlmProvider?.api_key_label || t('setting.system.llmApiKey')"
                    :hint="selectedLlmProvider?.api_key_hint || t('setting.system.llmApiKeyHint')"
                    :placeholder="t('setting.system.llmApiKeyPlaceholder')"
                    persistent-hint
                    persistent-placeholder
                    type="password"
                    prepend-inner-icon="mdi-key-variant"
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE && llmProviderAuthMethods.length > 0" cols="12">
                  <VAlert type="info" variant="tonal">
                    <div class="d-flex flex-column flex-md-row justify-space-between ga-3">
                      <div>
                        <div class="text-subtitle-2">{{ t('setting.system.llmProviderAuth') }}</div>
                        <div class="text-body-2">
                          {{ selectedLlmProvider?.description || t('setting.system.llmProviderAuthHint') }}
                        </div>
                        <div v-if="providerConnected" class="text-body-2 mt-2">
                          {{
                            t('setting.system.llmProviderConnectedAs', {
                              label: llmProviderAuthLabel || selectedLlmProvider?.name,
                            })
                          }}
                        </div>
                      </div>

                      <div class="d-flex flex-wrap ga-2">
                        <VBtn
                          v-for="method in llmProviderAuthMethods"
                          :key="method.id"
                          color="primary"
                          variant="tonal"
                          prepend-icon="mdi-account-arrow-right-outline"
                          @click="startProviderAuth(method.id)"
                        >
                          {{ method.label }}
                        </VBtn>

                        <VBtn
                          v-if="providerConnected"
                          color="error"
                          variant="text"
                          prepend-icon="mdi-link-off"
                          @click="disconnectProviderAuth"
                        >
                          {{ t('setting.system.llmProviderDisconnect') }}
                        </VBtn>
                      </div>
                    </div>
                  </VAlert>
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <div>
                    <VCombobox
                      :model-value="SystemSettings.Basic.LLM_MODEL || null"
                      @update:model-value="
                        (val: any) => {
                          SystemSettings.Basic.LLM_MODEL = typeof val === 'object' && val !== null ? val.id : val
                          handleLlmModelChanged()
                        }
                      "
                      :label="t('setting.system.llmModel')"
                      :hint="t('setting.system.llmModelHint')"
                      :placeholder="t('setting.system.llmModelPlaceholder')"
                      persistent-hint
                      persistent-placeholder
                      :items="llmModels"
                      item-title="name"
                      item-value="id"
                      :loading="loadingModels"
                      prepend-inner-icon="mdi-brain"
                    >
                      <template #append-inner>
                        <VBtn
                          variant="text"
                          icon="mdi-refresh"
                          size="small"
                          @click="refreshLlmModels(true)"
                          :disabled="!canRefreshModels"
                        />
                      </template>
                    </VCombobox>

                    <VAlert v-if="selectedLlmModelInfo" type="info" variant="tonal" density="compact" class="mt-2">
                      {{ selectedLlmModelInfo }}
                    </VAlert>

                    <div class="d-flex justify-end mt-2">
                      <VBtn
                        color="info"
                        variant="tonal"
                        density="comfortable"
                        prepend-icon="mdi-connection"
                        :disabled="!canTestLlm"
                        :loading="testingLlm"
                        class="llm-test-trigger"
                        @click="testLlmConnection"
                      >
                        {{ t('setting.system.llmTestAction') }}
                      </VBtn>
                    </div>
                  </div>
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VSelect
                    v-model="SystemSettings.Basic.LLM_WEB_SEARCH_MODE"
                    :label="t('setting.system.llmWebSearchMode')"
                    :hint="webSearchModeHint"
                    persistent-hint
                    :items="webSearchModeItems"
                    prepend-inner-icon="mdi-web"
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VTextField
                    v-model.number="SystemSettings.Basic.LLM_MAX_CONTEXT_TOKENS"
                    :label="t('setting.system.llmMaxContextTokens')"
                    :hint="t('setting.system.llmMaxContextTokensHint')"
                    persistent-hint
                    type="number"
                    prepend-inner-icon="mdi-counter"
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VTextField
                    v-model.number="SystemSettings.Basic.LLM_TEMPERATURE"
                    :label="t('setting.system.llmTemperature')"
                    :hint="t('setting.system.llmTemperatureHint')"
                    persistent-hint
                    type="number"
                    min="0"
                    max="2"
                    step="0.1"
                    prepend-inner-icon="mdi-thermometer"
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE && showBaseUrlField" cols="12" md="6">
                  <VTextField
                    v-model="SystemSettings.Basic.LLM_USER_AGENT"
                    :label="t('setting.system.llmUserAgent')"
                    :hint="t('setting.system.llmUserAgentHint')"
                    :placeholder="t('setting.system.llmUserAgentPlaceholder')"
                    persistent-hint
                    persistent-placeholder
                    prepend-inner-icon="mdi-card-account-details-outline"
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VSelect
                    v-model="SystemSettings.Basic.LLM_THINKING_LEVEL"
                    :label="t('setting.system.llmThinking')"
                    :hint="t('setting.system.llmThinkingHint')"
                    :items="thinkingLevelItems"
                    persistent-hint
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VSelect
                    v-model="SystemSettings.Basic.AI_AGENT_JOB_INTERVAL"
                    :label="t('setting.system.aiAgentJobInterval')"
                    :hint="t('setting.system.aiAgentJobIntervalHint')"
                    persistent-hint
                    :items="[
                      { title: t('setting.system.aiAgentJobIntervalDisabled'), value: 0 },
                      { title: t('setting.system.aiAgentJobInterval1h'), value: 1 },
                      { title: t('setting.system.aiAgentJobInterval3h'), value: 3 },
                      { title: t('setting.system.aiAgentJobInterval6h'), value: 6 },
                      { title: t('setting.system.aiAgentJobInterval12h'), value: 12 },
                      { title: t('setting.system.aiAgentJobInterval24h'), value: 24 },
                      { title: t('setting.system.aiAgentJobInterval1w'), value: 168 },
                      { title: t('setting.system.aiAgentJobInterval1M'), value: 720 },
                    ]"
                    prepend-inner-icon="mdi-timer-outline"
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12">
                  <VAlert type="info" variant="tonal" class="agent-mcp-summary">
                    <div class="agent-mcp-summary__content">
                      <div>
                        <div class="text-subtitle-2">{{ t('setting.system.aiAgentMcpTitle') }}</div>
                        <div class="text-body-2">
                          {{
                            t('setting.system.aiAgentMcpSummary', {
                              enabled: agentMcpEnabledCount,
                              total: agentMcpServers.length,
                            })
                          }}
                        </div>
                        <div v-if="agentMcpServers.length" class="agent-mcp-summary__chips mt-2">
                          <VChip
                            v-for="server in agentMcpServerPreview"
                            :key="server.id"
                            size="small"
                            variant="tonal"
                            :color="server.enabled ? 'success' : 'default'"
                          >
                            {{ server.name }}
                          </VChip>
                          <VChip v-if="agentMcpServers.length > 3" size="small" variant="tonal" class="num">
                            +{{ agentMcpServers.length - 3 }}
                          </VChip>
                        </div>
                      </div>
                      <VBtn
                        color="primary"
                        variant="tonal"
                        prepend-icon="mdi-server-network"
                        :loading="loadingAgentMcpServers"
                        @click="agentMcpDialog = true"
                      >
                        {{ t('setting.system.aiAgentMcpSettings') }}
                      </VBtn>
                    </div>
                  </VAlert>
                </VCol>
              </VRow>
              <VRow>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Basic.LLM_USE_PROXY"
                    :label="t('setting.system.llmUseProxy')"
                    :hint="t('setting.system.llmUseProxyHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Basic.LLM_SUPPORT_IMAGE_INPUT"
                    :label="t('setting.system.llmSupportImageInput')"
                    :hint="t('setting.system.llmSupportImageInputHint')"
                    persistent-hint
                  />
                </VCol>
              </VRow>
              <VRow>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Basic.LLM_SUPPORT_AUDIO_INPUT"
                    :label="t('setting.system.llmSupportAudioInput')"
                    :hint="t('setting.system.llmSupportAudioInputHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Basic.LLM_SUPPORT_AUDIO_OUTPUT"
                    :label="t('setting.system.llmSupportAudioOutput')"
                    :hint="t('setting.system.llmSupportAudioOutputHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && SystemSettings.Basic.LLM_SUPPORT_AUDIO_INPUT"
                  cols="12"
                  md="6"
                >
                  <VSelect
                    v-model="SystemSettings.Basic.AUDIO_INPUT_PROVIDER"
                    :label="t('setting.system.audioInputProvider')"
                    :hint="t('setting.system.audioInputProviderHint')"
                    :items="audioProviderItems"
                    persistent-hint
                    prepend-inner-icon="mdi-microphone-message"
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && SystemSettings.Basic.LLM_SUPPORT_AUDIO_INPUT"
                  cols="12"
                  md="6"
                >
                  <VTextField
                    v-model="SystemSettings.Basic.AUDIO_INPUT_MODEL"
                    :label="t('setting.system.audioInputModel')"
                    :hint="t('setting.system.audioInputModelHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-waveform"
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && SystemSettings.Basic.LLM_SUPPORT_AUDIO_INPUT"
                  cols="12"
                  md="6"
                >
                  <VTextField
                    v-model="SystemSettings.Basic.AUDIO_INPUT_API_KEY"
                    :label="t('setting.system.audioInputApiKey')"
                    :hint="t('setting.system.audioInputApiKeyHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-key-variant"
                    type="password"
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && SystemSettings.Basic.LLM_SUPPORT_AUDIO_INPUT"
                  cols="12"
                  md="6"
                >
                  <VTextField
                    v-model="SystemSettings.Basic.AUDIO_INPUT_BASE_URL"
                    :label="t('setting.system.audioInputBaseUrl')"
                    :hint="t('setting.system.audioInputBaseUrlHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-link-variant"
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && SystemSettings.Basic.LLM_SUPPORT_AUDIO_INPUT"
                  cols="12"
                  md="6"
                >
                  <VTextField
                    v-model="SystemSettings.Basic.AUDIO_INPUT_LANGUAGE"
                    :label="t('setting.system.audioInputLanguage')"
                    :hint="t('setting.system.audioInputLanguageHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-translate"
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && SystemSettings.Basic.LLM_SUPPORT_AUDIO_OUTPUT"
                  cols="12"
                  md="6"
                >
                  <VSelect
                    v-model="SystemSettings.Basic.AUDIO_OUTPUT_PROVIDER"
                    :label="t('setting.system.audioOutputProvider')"
                    :hint="t('setting.system.audioOutputProviderHint')"
                    :items="audioProviderItems"
                    persistent-hint
                    prepend-inner-icon="mdi-account-voice"
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && SystemSettings.Basic.LLM_SUPPORT_AUDIO_OUTPUT"
                  cols="12"
                  md="6"
                >
                  <VTextField
                    v-model="SystemSettings.Basic.AUDIO_OUTPUT_MODEL"
                    :label="t('setting.system.audioOutputModel')"
                    :hint="t('setting.system.audioOutputModelHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-waveform"
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && SystemSettings.Basic.LLM_SUPPORT_AUDIO_OUTPUT"
                  cols="12"
                  md="6"
                >
                  <VTextField
                    v-model="SystemSettings.Basic.AUDIO_OUTPUT_API_KEY"
                    :label="t('setting.system.audioOutputApiKey')"
                    :hint="t('setting.system.audioOutputApiKeyHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-key-variant"
                    type="password"
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && SystemSettings.Basic.LLM_SUPPORT_AUDIO_OUTPUT"
                  cols="12"
                  md="6"
                >
                  <VTextField
                    v-model="SystemSettings.Basic.AUDIO_OUTPUT_BASE_URL"
                    :label="t('setting.system.audioOutputBaseUrl')"
                    :hint="t('setting.system.audioOutputBaseUrlHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-link-variant"
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && SystemSettings.Basic.LLM_SUPPORT_AUDIO_OUTPUT"
                  cols="12"
                  md="6"
                >
                  <VTextField
                    v-model="SystemSettings.Basic.AUDIO_OUTPUT_VOICE"
                    :label="t('setting.system.audioOutputVoice')"
                    :hint="t('setting.system.audioOutputVoiceHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-account-voice"
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && SystemSettings.Basic.LLM_SUPPORT_AUDIO_OUTPUT"
                  cols="12"
                >
                  <VSwitch
                    v-model="SystemSettings.Basic.AUDIO_OUTPUT_INCLUDE_TEXT"
                    :label="t('setting.system.audioOutputIncludeText')"
                    :hint="t('setting.system.audioOutputIncludeTextHint')"
                    persistent-hint
                  />
                </VCol>
              </VRow>
              <VRow>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12">
                  <VSwitch
                    v-model="SystemSettings.Basic.AI_AGENT_RETRY_TRANSFER"
                    :label="t('setting.system.aiAgentRetryTransfer')"
                    :hint="t('setting.system.aiAgentRetryTransferHint')"
                    persistent-hint
                  />
                </VCol>
              </VRow>
              <VRow>
                <VCol v-if="SystemSettings.Basic.AI_AGENT_ENABLE" cols="12">
                  <VSwitch
                    v-model="SystemSettings.Basic.AI_RECOMMEND_ENABLED"
                    :label="t('setting.system.aiRecommendEnabled')"
                    :hint="t('setting.system.aiRecommendEnabledHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && SystemSettings.Basic.AI_RECOMMEND_ENABLED"
                  cols="12"
                  md="6"
                >
                  <VTextarea
                    v-model="SystemSettings.Basic.AI_RECOMMEND_USER_PREFERENCE"
                    :label="t('setting.system.aiRecommendUserPreference')"
                    :hint="t('setting.system.aiRecommendUserPreferenceHint')"
                    persistent-hint
                    rows="1"
                    auto-grow
                    prepend-inner-icon="mdi-account-heart"
                  />
                </VCol>
                <VCol
                  v-if="SystemSettings.Basic.AI_AGENT_ENABLE && SystemSettings.Basic.AI_RECOMMEND_ENABLED"
                  cols="12"
                  md="6"
                >
                  <VTextField
                    v-model.number="SystemSettings.Basic.AI_RECOMMEND_MAX_ITEMS"
                    :label="t('setting.system.aiRecommendMaxItems')"
                    :hint="t('setting.system.aiRecommendMaxItemsHint')"
                    persistent-hint
                    type="number"
                    prepend-inner-icon="mdi-format-list-numbered"
                  />
                </VCol>
              </VRow>
            </CollapsibleSettingCard>
          </VForm>
        </VCardText>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  type="submit"
                  class="mp-setting-toolbar__primary"
                  prepend-icon="mdi-content-save"
                  :loading="savingBasic"
                  :disabled="testingLlm"
                  @click="saveBasicSettings"
                >
                  {{ t('common.save') }}
                </VBtn>
              </div>
              <div class="mp-setting-toolbar__secondary mp-setting-toolbar__secondary--stack">
                <VBtn
                  color="error"
                  variant="tonal"
                  prepend-icon="mdi-cog"
                  append-icon="mdi-dots-horizontal"
                  @click="advancedDialog = true"
                >
                  {{ t('setting.system.advancedSettings') }}
                </VBtn>
              </div>
            </div>
          </VForm>
        </div>
      </VCard>
    </VCol>
  </VRow>

  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.system.downloaders') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.system.downloadersDesc') }}</VCardSubtitle>
          <template #append>
            <span class="mp-setting-count">{{ downloaders.length }}</span>
          </template>
        </VCardItem>
        <VCardText>
          <Draggable
            v-if="downloaders.length"
            v-model="downloaders"
            handle=".cursor-move"
            item-key="name"
            tag="div"
            :component-data="{ 'class': 'grid gap-3 grid-app-card' }"
          >
            <template #item="{ element }">
              <DownloaderCard
                :downloader="element"
                :downloaders="downloaders"
                @close="removeDownloader(element)"
                @change="onDownloaderChange"
                :allow-refresh="isRequest"
              />
            </template>
          </Draggable>
          <div v-else class="mp-setting-empty">
            <VIcon icon="mdi-download-network-outline" size="18" />
            <span>{{ t('common.noData') }}</span>
          </div>
        </VCardText>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  type="submit"
                  class="mp-setting-toolbar__primary"
                  prepend-icon="mdi-content-save"
                  @click="saveDownloaderSetting"
                >
                  {{ t('common.save') }}
                </VBtn>
                <VBtn color="success" variant="tonal" :aria-label="t('common.add')">
                  <VIcon icon="mdi-plus" />
                  <VMenu activator="parent" close-on-content-click :native-menu="nativeAddDownloaderMenu">
                    <VList>
                      <VListItem
                        v-for="item in availableDownloaderOptions"
                        :key="item.value"
                        @click="addDownloader(item.value)"
                      >
                        <VListItemTitle>{{ item.title }}</VListItemTitle>
                      </VListItem>
                      <VListItem @click="addDownloader('custom')">
                        <VListItemTitle>{{ t('setting.system.custom') }}</VListItemTitle>
                      </VListItem>
                    </VList>
                  </VMenu>
                </VBtn>
              </div>
            </div>
          </VForm>
        </div>
      </VCard>
    </VCol>
  </VRow>
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.system.mediaServers') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.system.mediaServersDesc') }}</VCardSubtitle>
          <template #append>
            <span class="mp-setting-count">
              {{ mediaServers.filter(item => isMusicEnabled() || item.type !== 'navidrome').length }}
            </span>
          </template>
        </VCardItem>
        <VCardText>
          <Draggable
            v-if="mediaServers.some(item => isMusicEnabled() || item.type !== 'navidrome')"
            v-model="mediaServers"
            handle=".cursor-move"
            item-key="name"
            tag="div"
            :component-data="{ 'class': 'grid gap-3 grid-app-card' }"
          >
            <template #item="{ element }">
              <MediaServerCard
                v-if="isMusicEnabled() || element.type !== 'navidrome'"
                :mediaserver="element"
                :mediaservers="mediaServers"
                :default-sync-interval="legacyMediaServerSyncInterval ?? undefined"
                @close="removeMediaServer(element)"
                @change="onMediaServerChange"
              />
            </template>
          </Draggable>
          <div v-else class="mp-setting-empty">
            <VIcon icon="mdi-server-outline" size="18" />
            <span>{{ t('common.noData') }}</span>
          </div>
        </VCardText>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar media-server-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  type="submit"
                  class="mp-setting-toolbar__primary"
                  :loading="savingMediaServerSetting"
                  :disabled="savingMediaServerSetting"
                  prepend-icon="mdi-content-save"
                  @click="saveMediaServerSetting"
                >
                  {{ t('common.save') }}
                </VBtn>
                <VBtn color="success" variant="tonal" :aria-label="t('common.add')">
                  <VIcon icon="mdi-plus" />
                  <VMenu activator="parent" close-on-content-click :native-menu="nativeAddMediaServerMenu">
                    <VList>
                      <VListItem
                        v-for="item in availableMediaServerOptions"
                        :key="item.value"
                        @click="addMediaServer(item.value)"
                      >
                        <VListItemTitle>{{ item.title }}</VListItemTitle>
                      </VListItem>
                      <VListItem @click="addMediaServer('custom')">
                        <VListItemTitle>{{ t('setting.system.custom') }}</VListItemTitle>
                      </VListItem>
                    </VList>
                  </VMenu>
                </VBtn>
              </div>
              <div class="mp-setting-toolbar__secondary ms-auto">
                <LocalLibrarySettings />
              </div>
            </div>
          </VForm>
        </div>
      </VCard>
    </VCol>
  </VRow>

  <AgentMcpSettingsDialog
    v-if="agentMcpDialog"
    v-model="agentMcpDialog"
    :servers="agentMcpServers"
    @saved="handleAgentMcpSaved"
  />

  <!-- 高级系统设置 -->
  <VDialog
    v-if="advancedDialog"
    :model-value="advancedDialog"
    :persistent="savingAdvanced"
    @update:model-value="!$event && dismissAdvanced()"
    scrollable
    max-width="60rem"
    :height="display.mdAndUp.value ? 900 : undefined"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard class="advanced-settings">
      <VCardItem class="advanced-head">
        <template #prepend>
          <VAvatar color="primary" rounded variant="tonal" size="38">
            <VIcon icon="mdi-cog-outline" size="23" />
          </VAvatar>
        </template>
        <VCardTitle>{{ t('setting.system.advancedSettings') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.system.advancedSettingsDesc') }}</VCardSubtitle>
      </VCardItem>
      <VDialogCloseBtn :aria-label="t('common.close')" @click="dismissAdvanced" />
      <VTabs v-model="activeTab" class="advanced-tabs" :show-arrows="false" :disabled="savingAdvanced">
        <VTab value="system">
          <div>{{ t('setting.system.system') }}</div>
        </VTab>
        <VTab value="media">
          <div>{{ t('setting.system.media') }}</div>
        </VTab>
        <VTab value="network">
          <div>{{ t('setting.system.network') }}</div>
        </VTab>
        <VTab value="data">{{ t('setting.system.data') }}</VTab>
        <VTab value="log">
          <div>{{ t('setting.system.log') }}</div>
        </VTab>
        <VTab value="dev">
          <div>{{ t('setting.system.lab') }}</div>
        </VTab>
      </VTabs>
      <VCardText ref="advancedBody" class="advanced-body" :inert="savingAdvanced || undefined">
        <VProgressLinear v-if="loadingSettings" indeterminate />
        <VAlert v-else-if="settingsError" type="error" variant="tonal">
          {{ t('setting.system.loadFailed') }}
          <VBtn variant="text" @click="loadSystemSettings(true)">{{ t('common.retry') }}</VBtn>
        </VAlert>
        <VWindow v-else v-model="activeTab" class="disable-tab-transition" :touch="false">
          <VWindowItem value="system">
            <div>
              <VRow>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.AUXILIARY_AUTH_ENABLE"
                    :label="t('setting.system.auxAuthEnable')"
                    :hint="t('setting.system.auxAuthEnableHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.GLOBAL_IMAGE_CACHE"
                    :label="t('setting.system.globalImageCache')"
                    :hint="t('setting.system.globalImageCacheHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.SUBSCRIBE_STATISTIC_SHARE"
                    :label="t('setting.system.subscribeStatisticShare')"
                    :hint="t('setting.system.subscribeStatisticShareHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.PLUGIN_STATISTIC_SHARE"
                    :label="t('setting.system.pluginStatisticShare')"
                    :hint="t('setting.system.pluginStatisticShareHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.USAGE_STATISTIC_SHARE"
                    :label="t('setting.system.usageStatisticShare')"
                    :hint="t('setting.system.usageStatisticShareHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.WORKFLOW_STATISTIC_SHARE"
                    :label="t('setting.system.workflowStatisticShare')"
                    :hint="t('setting.system.workflowStatisticShareHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.COMMUNITY_MEDALS_ENABLE"
                    :label="t('setting.system.communityMedalsEnable')"
                    :hint="t('setting.system.communityMedalsEnableHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.BIG_MEMORY_MODE"
                    :label="t('setting.system.bigMemoryMode')"
                    :hint="t('setting.system.bigMemoryModeHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol v-if="SystemSettings.Basic.DB_TYPE === 'sqlite'" cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.DB_WAL_ENABLE"
                    :label="t('setting.system.dbWalEnable')"
                    :hint="t('setting.system.dbWalEnableHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.MOVIEPILOT_AUTO_UPDATE"
                    :label="t('setting.system.moviePilotAutoUpdate')"
                    :hint="t('setting.system.moviePilotAutoUpdateHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.MOVIEPILOT_UPDATE_DEV"
                    :label="t('setting.system.moviePilotDevUpdate')"
                    :hint="t('setting.system.moviePilotDevUpdateHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.AUTO_UPDATE_RESOURCE"
                    :label="t('setting.system.autoUpdateResource')"
                    :hint="t('setting.system.autoUpdateResourceHint')"
                    persistent-hint
                  />
                </VCol>
              </VRow>
            </div>
          </VWindowItem>
          <VWindowItem value="media" class="media-settings">
            <VAlert v-if="!moduleSettingsLoaded" type="warning" variant="tonal">
              {{ t('setting.system.modulesLoadFailed') }}
              <VBtn variant="text" @click="loadModuleSettings">{{ t('common.retry') }}</VBtn>
            </VAlert>
            <VSelect
              v-else-if="mediaModules.length"
              class="media-modules"
              multiple
              :mobile-layout="false"
              :label="t('setting.system.mediaGroups.modules.title')"
              :hint="t('setting.system.mediaGroups.modules.description')"
              persistent-hint
              :items="mediaModules"
              :model-value="selectedIds"
              :loading="pendingModules.size > 0"
              @update:model-value="updateModules"
            >
              <template #item="{ item, props: option }">
                <VListItem
                  v-bind="option"
                  role="option"
                  :aria-selected="isModuleEnabled(item.value)"
                  :aria-disabled="item.props.disabled"
                  :class="{ 'locked-module': item.raw.locked }"
                >
                  <template #prepend>
                    <VCheckboxBtn
                      :model-value="isModuleEnabled(item.value)"
                      :disabled="item.props.disabled"
                      tabindex="-1"
                    />
                  </template>
                  <template v-if="item.raw.locked" #append
                    ><small>{{ t('setting.system.mediaMenu.locked') }}</small></template
                  >
                </VListItem>
              </template>
              <template #selection="{ index }">
                <FittingSelection v-if="!index" :items="selectedModules">
                  <template #default="{ item }">
                    <VChip
                      size="small"
                      :color="item.locked ? 'default' : 'primary'"
                      :prepend-icon="item.locked ? 'mdi-lock-outline' : undefined"
                      :closable="!item.props.disabled"
                      close-icon="mdi-close"
                      :close-label="t('setting.scraping.remove', { name: item.title })"
                      @mousedown.stop.prevent
                      @click:close.stop="updateModules(selectedIds.filter(id => id !== item.value))"
                    >
                      {{ item.title }}
                    </VChip>
                  </template>
                </FittingSelection>
              </template>
            </VSelect>
            <MediaQuickSettings
              v-model="SystemSettings.Advanced"
              :site-access-available="musicSiteAccessSettingAvailable"
            />
            <div class="media-panels">
              <div v-for="entry in mediaEntries" :key="entry.id" :data-panel="entry.id">
                <button
                  type="button"
                  class="media-toggle"
                  :id="'toggle-' + entry.id"
                  :aria-controls="'panel-' + entry.id"
                  :aria-expanded="expandedPanels.has(entry.id)"
                  :disabled="entry.disabled"
                  @click="expandedPanels.has(entry.id) ? expandedPanels.delete(entry.id) : expandPanel(entry.id)"
                >
                  <VAvatar
                    size="var(--media-icon)"
                    :color="entry.disabled ? 'default' : 'primary'"
                    rounded="lg"
                    variant="tonal"
                  >
                    <VIcon :icon="entry.icon" size="19" />
                  </VAvatar>
                  <strong>{{ entry.title }}</strong
                  ><small>{{ entry.summary }}</small>
                  <VIcon :icon="expandedPanels.has(entry.id) ? 'mdi-chevron-up' : 'mdi-chevron-down'" size="20" />
                </button>
                <div
                  v-if="expandedPanels.has(entry.id)"
                  :id="'panel-' + entry.id"
                  class="media-content"
                  role="region"
                  :aria-labelledby="'toggle-' + entry.id"
                >
                  <template v-if="entry.id === 'recognition'">
                    <VRow>
                      <VCol cols="12" md="6">
                        <VSwitch
                          v-model="SystemSettings.Advanced.RECOGNIZE_PLUGIN_FIRST"
                          :label="t('setting.system.recognizePluginFirst')"
                          :hint="t('setting.system.recognizePluginFirstHint')"
                          persistent-hint
                        />
                      </VCol>
                      <VCol cols="12" md="6">
                        <VSwitch
                          v-model="SystemSettings.Advanced.MEDIA_RECOGNIZE_SHARE"
                          :label="t('setting.system.mediaRecognizeShare')"
                          :hint="t('setting.system.mediaRecognizeShareHint')"
                          persistent-hint
                        />
                      </VCol>
                    </VRow>
                    <VRow>
                      <VCol cols="12" md="6">
                        <VTextField
                          v-model="SystemSettings.Advanced.META_CACHE_EXPIRE"
                          :label="t('setting.system.metaCacheExpire')"
                          :hint="t('setting.system.metaCacheExpireHint')"
                          persistent-hint
                          min="0"
                          type="number"
                          :suffix="t('setting.system.hour')"
                          :rules="[
                            (v: any) => v === 0 || !!v || t('setting.system.metaCacheExpireRequired'),
                            (v: any) => v >= 0 || t('setting.system.metaCacheExpireMin'),
                          ]"
                          prepend-inner-icon="mdi-timer"
                        />
                      </VCol>
                    </VRow>
                  </template>
                  <template v-else-if="entry.id === 'movie'">
                    <section aria-labelledby="group-TheMovieDb">
                      <h3 id="group-TheMovieDb">
                        <VAvatar :image="tmdbLogo" size="22" rounded="sm" class="me-2" />TheMovieDb
                      </h3>
                      <VRow>
                        <VCol cols="12" md="6">
                          <VCombobox
                            v-model="SystemSettings.Advanced.TMDB_API_DOMAIN"
                            :label="t('setting.system.tmdbApiDomain')"
                            :hint="t('setting.system.tmdbApiDomainHint')"
                            persistent-hint
                            :placeholder="t('setting.system.tmdbApiDomainPlaceholder')"
                            :items="['api.themoviedb.org', 'api.tmdb.org']"
                            :rules="[(v: string) => !!v || t('setting.system.tmdbApiDomainRequired')]"
                            prepend-inner-icon="mdi-api"
                          />
                        </VCol>
                        <VCol cols="12" md="6">
                          <VTextField
                            v-model="SystemSettings.Advanced.TMDB_API_KEY"
                            :label="t('setting.system.tmdbApiKey')"
                            :hint="t('setting.system.tmdbApiKeyHint')"
                            persistent-hint
                            :placeholder="t('setting.system.tmdbApiKeyPlaceholder')"
                            :rules="[(v: string) => !!v || t('setting.system.tmdbApiKeyRequired')]"
                            prepend-inner-icon="mdi-key-variant"
                          />
                        </VCol>
                        <VCol cols="12" md="6">
                          <VCombobox
                            v-model="SystemSettings.Advanced.TMDB_IMAGE_DOMAIN"
                            :label="t('setting.system.tmdbImageDomain')"
                            :hint="t('setting.system.tmdbImageDomainHint')"
                            persistent-hint
                            :placeholder="t('setting.system.tmdbImageDomainPlaceholder')"
                            :items="['image.tmdb.org']"
                            :rules="[(v: string) => !!v || t('setting.system.tmdbImageDomainRequired')]"
                            prepend-inner-icon="mdi-image"
                          />
                        </VCol>
                      </VRow>
                    </section>
                    <section v-if="isModuleEnabled('BangumiModule')" aria-labelledby="group-Bangumi">
                      <h3 id="group-Bangumi">
                        <VAvatar :image="bangumiLogo" size="22" rounded="sm" class="me-2" />Bangumi
                      </h3>
                      <VRow>
                        <VCol cols="12" md="6">
                          <VSwitch
                            v-model="SystemSettings.Advanced.BANGUMI_PROXY_ENABLE"
                            :label="t('setting.system.bangumiProxyEnable')"
                            :hint="t('setting.system.bangumiProxyEnableHint')"
                            persistent-hint
                          />
                        </VCol>
                        <VCol cols="12" md="6">
                          <VTextField
                            v-model="SystemSettings.Advanced.BANGUMI_API_DOMAIN"
                            :label="t('setting.system.bangumiApiDomain')"
                            :hint="t('setting.system.bangumiApiDomainHint')"
                            persistent-hint
                            :placeholder="t('setting.system.bangumiApiDomainPlaceholder')"
                            :disabled="!SystemSettings.Advanced.BANGUMI_PROXY_ENABLE"
                            prepend-inner-icon="mdi-api"
                          />
                        </VCol>
                        <VCol cols="12" md="6">
                          <VTextField
                            v-model="SystemSettings.Advanced.BANGUMI_IMAGE_DOMAIN"
                            :label="t('setting.system.bangumiImageDomain')"
                            :hint="t('setting.system.bangumiImageDomainHint')"
                            persistent-hint
                            :placeholder="t('setting.system.bangumiImageDomainPlaceholder')"
                            :disabled="!SystemSettings.Advanced.BANGUMI_PROXY_ENABLE"
                            prepend-inner-icon="mdi-image"
                          />
                        </VCol>
                      </VRow>
                    </section>
                    <section v-if="SystemSettings.Advanced.FANART_ENABLE" aria-labelledby="group-Fanart">
                      <h3 id="group-Fanart">
                        <VAvatar :image="fanartLogo" size="22" rounded="sm" class="me-2" />Fanart
                      </h3>
                      <VRow>
                        <VCol cols="12" md="6">
                          <VTextField
                            v-model="SystemSettings.Advanced.FANART_IMAGE_DOMAIN"
                            :label="t('setting.system.fanartImageDomain')"
                            :hint="t('setting.system.fanartImageDomainHint')"
                            persistent-hint
                            :placeholder="t('setting.system.fanartImageDomainPlaceholder')"
                            prepend-inner-icon="mdi-image"
                          />
                        </VCol>
                      </VRow>
                    </section>
                  </template>
                  <template v-else-if="entry.id === 'scraping' && scraping">
                    <VProgressLinear v-if="scraping.loading" indeterminate color="primary" />
                    <VAlert v-else-if="scraping.loadFailed" type="error" variant="tonal">
                      {{ t('setting.scraping.loadFailed') }}
                      <VBtn variant="text" @click="scraping.load">{{ t('common.retry') }}</VBtn>
                    </VAlert>
                    <template v-else>
                      <VAlert v-if="scraping.conflict" type="warning" variant="tonal" class="mb-3">
                        {{ t('setting.scraping.conflict') }}
                        <VBtn variant="text" @click="scraping.load">{{ t('setting.scraping.refresh') }}</VBtn>
                      </VAlert>
                      <VAlert v-if="scraping.artworkStatus !== 'ready'" type="info" variant="tonal" class="mb-3">
                        {{
                          t(
                            scraping.artworkStatus === 'error'
                              ? 'setting.scraping.artworkError'
                              : 'setting.scraping.unsupported',
                          )
                        }}
                        <VBtn v-if="scraping.artworkStatus === 'error'" variant="text" @click="scraping.load">
                          {{ t('common.retry') }}
                        </VBtn>
                      </VAlert>
                      <ScrapingPanel
                        v-model:media="scraping.media"
                        v-model:env="SystemSettings.Advanced"
                        v-model:artwork="scraping.artwork"
                        :switches="scraping.switches"
                        :artwork-status="scraping.artworkStatus"
                        @policy="scraping.setPolicy"
                      />
                    </template>
                  </template>
                  <template v-else-if="entry.id === 'music'">
                    <section aria-labelledby="group-matching">
                      <h3 id="group-matching">{{ t('setting.system.mediaMenu.matching') }}</h3>
                      <VRow>
                        <VCol cols="12" md="6">
                          <VTextField
                            v-model="SystemSettings.Advanced.ACOUSTID_API_KEY"
                            :label="t('setting.system.acoustIdApiKey')"
                            :hint="t('setting.system.acoustIdApiKeyHint')"
                            persistent-hint
                            :placeholder="t('setting.system.acoustIdApiKeyPlaceholder')"
                            :rules="[(v: string) => !!v || t('setting.system.acoustIdApiKeyRequired')]"
                            prepend-inner-icon="mdi-music-box-multiple-outline"
                          />
                        </VCol>
                        <VCol v-if="isModuleEnabled('TheAudioDbModule')" cols="12" md="6">
                          <VTextField
                            v-model="SystemSettings.Advanced.THEAUDIODB_API_KEY"
                            :label="t('setting.system.theAudioDbApiKey')"
                            :hint="t('setting.system.theAudioDbApiKeyHint')"
                            persistent-hint
                            prepend-inner-icon="mdi-key-variant"
                          />
                        </VCol>
                        <VCol cols="12" md="6">
                          <VSelect
                            v-model="musicTrackMatchSelection"
                            :items="musicTrackMatchItems"
                            :label="t('setting.system.musicTrackMatch')"
                            :hint="t('setting.system.musicTrackMatchHint')"
                            persistent-hint
                            prepend-inner-icon="mdi-playlist-check"
                          />
                        </VCol>
                        <VCol cols="12" md="6">
                          <VSwitch
                            v-model="SystemSettings.Advanced.MUSIC_CUE_ENABLE"
                            :label="t('setting.system.musicCueEnable')"
                            :hint="t('setting.system.musicCueEnableHint')"
                            persistent-hint
                          />
                        </VCol>
                        <VCol cols="12" md="6">
                          <VSwitch
                            v-model="SystemSettings.Advanced.MUSIC_LOCAL_COVER_ENABLE"
                            :label="t('setting.system.musicLocalCoverEnable')"
                            :hint="t('setting.system.musicLocalCoverEnableHint')"
                            persistent-hint
                          />
                        </VCol>
                      </VRow>
                    </section>
                    <section aria-labelledby="group-metadata">
                      <h3 id="group-metadata">{{ t('setting.system.mediaMenu.metadata') }}</h3>
                      <VRow>
                        <VCol cols="12" md="6">
                          <VSelect
                            v-model="musicReleaseRegionSelection"
                            :items="musicReleaseRegionItems"
                            :label="t('setting.system.musicReleaseRegionPriority')"
                            :hint="t('setting.system.musicReleaseRegionPriorityHint')"
                            multiple
                            chips
                            closable-chips
                            persistent-hint
                            prepend-inner-icon="mdi-earth"
                          />
                        </VCol>
                        <VCol cols="12" md="6">
                          <VSelect
                            v-model="musicReleaseScriptSelection"
                            :items="musicReleaseScriptItems"
                            :label="t('setting.system.musicReleaseScriptPriority')"
                            :hint="t('setting.system.musicReleaseScriptPriorityHint')"
                            multiple
                            chips
                            closable-chips
                            persistent-hint
                            prepend-inner-icon="mdi-translate"
                          />
                        </VCol>
                        <VCol cols="12" md="6">
                          <VTextField
                            v-model="SystemSettings.Advanced.MUSIC_COVER_PROXY"
                            :label="t('setting.system.musicCoverProxy')"
                            :hint="t('setting.system.musicCoverProxyHint')"
                            persistent-hint
                            :placeholder="t('setting.system.musicCoverProxyPlaceholder')"
                            prepend-inner-icon="mdi-music"
                          />
                        </VCol>
                        <VCol v-if="SystemSettings.Advanced.MUSIC_ARTIST_CANONICAL_NAME" cols="12" md="6">
                          <VSelect
                            v-model="musicArtistNameFallbackSelection"
                            :items="musicArtistNameFallbackItems"
                            :label="t('setting.system.musicArtistNameFallback')"
                            :hint="t('setting.system.musicArtistNameFallbackHint')"
                            persistent-hint
                            prepend-inner-icon="mdi-account-music-outline"
                          />
                        </VCol>
                        <VCol cols="12" md="6">
                          <VSwitch
                            v-model="SystemSettings.Advanced.MUSIC_METADATA_TO_SIMPLIFIED"
                            :label="t('setting.system.musicMetadataToSimplified')"
                            :hint="t('setting.system.musicMetadataToSimplifiedHint')"
                            persistent-hint
                          />
                        </VCol>
                        <VCol cols="12" md="6">
                          <VSwitch
                            v-model="SystemSettings.Advanced.MUSIC_ARTIST_CANONICAL_NAME"
                            :label="t('setting.system.musicArtistCanonicalName')"
                            :hint="t('setting.system.musicArtistCanonicalNameHint')"
                            persistent-hint
                          />
                        </VCol>
                      </VRow>
                    </section>
                    <section v-if="scraping">
                      <h3>{{ t('setting.scraping.musicTitle') }}</h3>
                      <VProgressLinear v-if="scraping.loading" indeterminate />
                      <VAlert v-else-if="scraping.loadFailed" type="error" variant="tonal">
                        {{ t('setting.scraping.loadFailed') }}
                        <VBtn variant="text" @click="scraping.load">{{ t('common.retry') }}</VBtn>
                      </VAlert>
                      <VRow v-else>
                        <VCol v-for="item in musicRules" :key="item.key" cols="12" md="4">
                          <div class="mb-1">{{ t('setting.system.' + item.label) }}</div>
                          <ScrapingPolicy
                            :label="t('setting.system.' + item.label)"
                            :options="item.policies"
                            :model-value="musicPolicy(scraping.switches, item.key)"
                            @update:model-value="scraping.setMusicPolicy(item.key, $event)"
                          />
                        </VCol>
                      </VRow>
                    </section>
                  </template>
                  <template v-else-if="entry.id === 'lyrics'">
                    <section
                      v-if="isModuleEnabled('LrclibModule') || isModuleEnabled('AmllModule')"
                      aria-labelledby="group-providers"
                    >
                      <h3 id="group-providers">{{ t('setting.system.mediaMenu.providers') }}</h3>
                      <VRow>
                        <VCol v-if="isModuleEnabled('LrclibModule')" cols="12" md="6">
                          <VTextField
                            v-model="SystemSettings.Advanced.LRCLIB_BASE_URL"
                            :label="t('setting.system.lrclibBaseUrl')"
                            :hint="t('setting.system.lrclibBaseUrlHint')"
                            persistent-hint
                            prepend-inner-icon="mdi-music-note-plus"
                          />
                        </VCol>
                        <VCol v-if="isModuleEnabled('AmllModule')" cols="12" md="6">
                          <VTextField
                            v-model="SystemSettings.Advanced.AMLL_BASE_URL"
                            :label="t('setting.system.amllBaseUrl')"
                            :hint="t('setting.system.amllBaseUrlHint')"
                            persistent-hint
                            prepend-inner-icon="mdi-music-note-plus"
                          />
                        </VCol>
                      </VRow>
                    </section>
                    <section aria-labelledby="group-processing">
                      <h3 id="group-processing">{{ t('setting.system.mediaMenu.processing') }}</h3>
                      <VRow>
                        <VCol cols="12" md="6">
                          <VTextField
                            v-model.number="SystemSettings.Advanced.LYRICS_BATCH_TIMEOUT"
                            :label="t('setting.system.lyricsBatchTimeout')"
                            :hint="t('setting.system.lyricsBatchTimeoutHint')"
                            persistent-hint
                            min="0"
                            type="number"
                            :suffix="t('setting.system.secondUnit')"
                            prepend-inner-icon="mdi-timer-outline"
                          />
                        </VCol>
                        <VCol cols="12" md="6">
                          <VTextField
                            v-model.number="SystemSettings.Advanced.LYRICS_PROVIDER_RETRY_MAX_WAIT"
                            :label="t('setting.system.lyricsRetryMaxWait')"
                            :hint="t('setting.system.lyricsRetryMaxWaitHint')"
                            persistent-hint
                            min="0"
                            type="number"
                            :suffix="t('setting.system.secondUnit')"
                            prepend-inner-icon="mdi-timer-sand"
                          />
                        </VCol>
                        <VCol cols="12" md="6">
                          <VSwitch
                            v-model="SystemSettings.Advanced.MUSIC_LYRICS_TO_SIMPLIFIED"
                            :label="t('setting.system.musicLyricsToSimplified')"
                            :hint="t('setting.system.musicLyricsToSimplifiedHint')"
                            persistent-hint
                          />
                        </VCol>
                      </VRow>
                    </section>
                  </template>
                </div>
              </div>
            </div>
          </VWindowItem>
          <VWindowItem value="network">
            <div>
              <VRow>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="SystemSettings.Advanced.PROXY_HOST"
                    :label="t('setting.system.proxyHost')"
                    placeholder="http://127.0.0.1:7890"
                    :hint="t('setting.system.proxyHostHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-server-network"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VCombobox
                    v-model="githubProxyDisplay"
                    :label="t('setting.system.githubProxy')"
                    :placeholder="t('setting.system.githubProxyPlaceholder')"
                    :hint="t('setting.system.githubProxyHint')"
                    persistent-hint
                    :items="githubMirrorsItems"
                    clearable
                    prepend-inner-icon="mdi-github"
                  />
                </VCol>
                <VCol cols="12">
                  <VCombobox
                    v-model="pipProxyDisplay"
                    :label="t('setting.system.pipProxy')"
                    :placeholder="t('setting.system.pipProxyPlaceholder')"
                    :hint="t('setting.system.pipProxyHint')"
                    persistent-hint
                    :items="pipMirrorsItems"
                    clearable
                    prepend-inner-icon="mdi-package"
                  />
                </VCol>
              </VRow>
              <VRow>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.DOH_ENABLE"
                    :label="t('setting.system.dohEnable')"
                    :hint="t('setting.system.dohEnableHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" v-show="SystemSettings.Advanced.DOH_ENABLE">
                  <VTextarea
                    v-model="SystemSettings.Advanced.DOH_RESOLVERS"
                    :label="t('setting.system.dohResolvers')"
                    :placeholder="t('setting.system.dohResolversPlaceholder')"
                    :hint="t('setting.system.dohResolversHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-dns"
                  />
                </VCol>
                <VCol cols="12" v-show="SystemSettings.Advanced.DOH_ENABLE">
                  <VTextarea
                    v-model="SystemSettings.Advanced.DOH_DOMAINS"
                    :label="t('setting.system.dohDomains')"
                    :placeholder="t('setting.system.dohDomainsPlaceholder')"
                    :hint="t('setting.system.dohDomainsHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-domain"
                  />
                </VCol>
              </VRow>
              <VRow>
                <VCol cols="12">
                  <VExpansionPanels>
                    <VExpansionPanel>
                      <VExpansionPanelTitle class="text-lg">
                        <template #default>
                          <VIcon icon="mdi-shield-check" class="me-2" />
                          {{ t('setting.system.securityImageDomains') }}
                        </template>
                      </VExpansionPanelTitle>
                      <VExpansionPanelText>
                        <div class="d-flex flex-wrap gap-2 mb-3">
                          <VChip
                            v-for="(domain, index) in SystemSettings.Advanced.SECURITY_IMAGE_DOMAINS"
                            :key="index"
                            closable
                            @click:close="SystemSettings.Advanced.SECURITY_IMAGE_DOMAINS.splice(index, 1)"
                          >
                            {{ domain }}
                          </VChip>
                          <VChip v-if="SystemSettings.Advanced.SECURITY_IMAGE_DOMAINS.length === 0" color="warning">
                            {{ t('setting.system.noSecurityImageDomains') }}
                          </VChip>
                        </div>
                        <div class="d-flex align-center gap-2">
                          <VTextField
                            v-model="newSecurityDomain"
                            :placeholder="t('setting.system.securityImageDomainAdd')"
                            hide-details
                            density="compact"
                            prepend-inner-icon="mdi-shield-check"
                          >
                            <template #append>
                              <VBtn icon color="primary" @click="addSecurityDomain" :disabled="!newSecurityDomain">
                                <VIcon icon="mdi-plus" />
                              </VBtn>
                            </template>
                          </VTextField>
                        </div>
                        <VDivider class="my-4" />
                        <div class="text-subtitle-2 mb-1">
                          {{ t('setting.system.imageProxyAllowedPrivateRanges') }}
                        </div>
                        <div class="text-caption text-medium-emphasis mb-3">
                          {{ t('setting.system.imageProxyAllowedPrivateRangesHint') }}
                        </div>
                        <div class="d-flex flex-wrap gap-2 mb-3">
                          <VChip
                            v-for="(range, index) in SystemSettings.Advanced.IMAGE_PROXY_ALLOWED_PRIVATE_RANGES"
                            :key="index"
                            closable
                            @click:close="SystemSettings.Advanced.IMAGE_PROXY_ALLOWED_PRIVATE_RANGES.splice(index, 1)"
                          >
                            {{ range }}
                          </VChip>
                          <VChip
                            v-if="SystemSettings.Advanced.IMAGE_PROXY_ALLOWED_PRIVATE_RANGES.length === 0"
                            color="warning"
                          >
                            {{ t('setting.system.noImageProxyAllowedPrivateRanges') }}
                          </VChip>
                        </div>
                        <div class="d-flex align-center gap-2">
                          <VTextField
                            v-model="newImageProxyAllowedPrivateRange"
                            :placeholder="t('setting.system.imageProxyAllowedPrivateRangeAdd')"
                            hide-details
                            density="compact"
                            prepend-inner-icon="mdi-ip-network"
                          >
                            <template #append>
                              <VBtn
                                icon
                                color="primary"
                                @click="addImageProxyAllowedPrivateRange"
                                :disabled="!newImageProxyAllowedPrivateRange"
                              >
                                <VIcon icon="mdi-plus" />
                              </VBtn>
                            </template>
                          </VTextField>
                        </div>
                      </VExpansionPanelText>
                    </VExpansionPanel>
                  </VExpansionPanels>
                </VCol>
              </VRow>
            </div>
          </VWindowItem>
          <VWindowItem value="data">
            <div>
              <VRow>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.DB_BACKUP_ENABLE"
                    :label="t('setting.system.dbBackupEnable')"
                    :hint="t('setting.system.dbBackupEnableHint')"
                    persistent-hint
                  />
                </VCol>
                <template v-if="SystemSettings.Advanced.DB_BACKUP_ENABLE">
                  <VCol cols="12" md="6">
                    <VSwitch
                      v-model="SystemSettings.Advanced.DB_BACKUP_ON_UPGRADE"
                      :label="t('setting.system.dbBackupOnUpgrade')"
                      :hint="t('setting.system.dbBackupOnUpgradeHint')"
                      persistent-hint
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VCronField
                      v-model="SystemSettings.Advanced.DB_BACKUP_CRON"
                      :label="t('setting.system.dbBackupCron')"
                      :hint="t('setting.system.dbBackupCronHint')"
                      persistent-hint
                      clearable
                      :rules="dbBackupCronRules"
                      prepend-inner-icon="mdi-clock-outline"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VPathField
                      v-model="dbBackupPath"
                      storage="local"
                      :label="t('setting.system.dbBackupPath')"
                      :placeholder="t('setting.system.dbBackupPathPlaceholder')"
                      :hint="t('setting.system.dbBackupPathHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-folder-outline"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model.number="SystemSettings.Advanced.DB_BACKUP_RETENTION_DAYS"
                      :label="t('setting.system.dbBackupRetentionDays')"
                      :hint="t('setting.system.dbBackupRetentionDaysHint')"
                      persistent-hint
                      min="0"
                      step="1"
                      type="number"
                      :suffix="t('setting.system.day')"
                      :rules="dbBackupRetentionRules"
                      prepend-inner-icon="mdi-calendar-remove-outline"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model.number="SystemSettings.Advanced.DB_BACKUP_MAX_COUNT"
                      :label="t('setting.system.dbBackupMaxCount')"
                      :hint="t('setting.system.dbBackupMaxCountHint')"
                      persistent-hint
                      min="0"
                      step="1"
                      type="number"
                      :rules="dbBackupMaxCountRules"
                      prepend-inner-icon="mdi-backup-restore"
                    />
                  </VCol>
                </template>
                <VCol cols="12">
                  <DatabaseBackupPanel :active="activeTab === 'data'" />
                </VCol>
                <VCol cols="12">
                  <VSwitch
                    v-model="SystemSettings.Advanced.DATA_CLEANUP_ENABLE"
                    :label="t('setting.system.dataCleanupEnable')"
                    :hint="t('setting.system.dataCleanupEnableHint')"
                    persistent-hint
                  />
                </VCol>
                <template v-if="SystemSettings.Advanced.DATA_CLEANUP_ENABLE">
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model.number="SystemSettings.Advanced.DATA_CLEANUP_MESSAGE_DAYS"
                      :label="t('setting.system.dataCleanupMessageDays')"
                      :hint="t('setting.system.dataCleanupMessageDaysHint')"
                      persistent-hint
                      min="0"
                      type="number"
                      :suffix="t('setting.system.day')"
                      :rules="dataCleanupFieldRules"
                      prepend-inner-icon="mdi-email-outline"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model.number="SystemSettings.Advanced.DATA_CLEANUP_DOWNLOAD_HISTORY_DAYS"
                      :label="t('setting.system.dataCleanupDownloadHistoryDays')"
                      :hint="t('setting.system.dataCleanupDownloadHistoryDaysHint')"
                      persistent-hint
                      min="0"
                      type="number"
                      :suffix="t('setting.system.day')"
                      :rules="dataCleanupFieldRules"
                      prepend-inner-icon="mdi-download-circle-outline"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model.number="SystemSettings.Advanced.DATA_CLEANUP_SITE_USERDATA_DAYS"
                      :label="t('setting.system.dataCleanupSiteUserDataDays')"
                      :hint="t('setting.system.dataCleanupSiteUserDataDaysHint')"
                      persistent-hint
                      min="0"
                      type="number"
                      :suffix="t('setting.system.day')"
                      :rules="dataCleanupFieldRules"
                      prepend-inner-icon="mdi-chart-line"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model.number="SystemSettings.Advanced.DATA_CLEANUP_TRANSFER_HISTORY_DAYS"
                      :label="t('setting.system.dataCleanupTransferHistoryDays')"
                      :hint="t('setting.system.dataCleanupTransferHistoryDaysHint')"
                      persistent-hint
                      min="0"
                      type="number"
                      :suffix="t('setting.system.day')"
                      :rules="dataCleanupFieldRules"
                      prepend-inner-icon="mdi-swap-horizontal"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model.number="SystemSettings.Advanced.DATA_CLEANUP_DOWNLOAD_FAILURE_DAYS"
                      :label="t('setting.system.dataCleanupDownloadFailureDays')"
                      :hint="t('setting.system.dataCleanupDownloadFailureDaysHint')"
                      persistent-hint
                      min="0"
                      type="number"
                      :suffix="t('setting.system.day')"
                      :rules="dataCleanupFieldRules"
                      prepend-inner-icon="mdi-alert-circle-outline"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model.number="SystemSettings.Advanced.DATA_CLEANUP_SUBSCRIBE_HISTORY_DAYS"
                      :label="t('setting.system.dataCleanupSubscribeHistoryDays')"
                      :hint="t('setting.system.dataCleanupSubscribeHistoryDaysHint')"
                      persistent-hint
                      min="0"
                      type="number"
                      :suffix="t('setting.system.day')"
                      :rules="dataCleanupFieldRules"
                      prepend-inner-icon="mdi-calendar-check-outline"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model.number="SystemSettings.Advanced.DATA_CLEANUP_AGENT_CHAT_DAYS"
                      :label="t('setting.system.dataCleanupAgentChatDays')"
                      :hint="t('setting.system.dataCleanupAgentChatDaysHint')"
                      persistent-hint
                      min="0"
                      type="number"
                      :suffix="t('setting.system.day')"
                      :rules="dataCleanupFieldRules"
                      prepend-inner-icon="mdi-message-text-clock-outline"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model.number="SystemSettings.Advanced.DATA_CLEANUP_AGENT_TASK_RUN_DAYS"
                      :label="t('setting.system.dataCleanupAgentTaskRunDays')"
                      :hint="t('setting.system.dataCleanupAgentTaskRunDaysHint')"
                      persistent-hint
                      min="0"
                      type="number"
                      :suffix="t('setting.system.day')"
                      :rules="dataCleanupFieldRules"
                      prepend-inner-icon="mdi-robot-outline"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model.number="SystemSettings.Advanced.DATA_CLEANUP_OUTBOX_COMPLETED_DAYS"
                      :label="t('setting.system.dataCleanupOutboxCompletedDays')"
                      :hint="t('setting.system.dataCleanupOutboxCompletedDaysHint')"
                      persistent-hint
                      min="0"
                      type="number"
                      :suffix="t('setting.system.day')"
                      :rules="dataCleanupFieldRules"
                      prepend-inner-icon="mdi-check-circle-outline"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model.number="SystemSettings.Advanced.DATA_CLEANUP_OUTBOX_DEAD_DAYS"
                      :label="t('setting.system.dataCleanupOutboxDeadDays')"
                      :hint="t('setting.system.dataCleanupOutboxDeadDaysHint')"
                      persistent-hint
                      min="0"
                      type="number"
                      :suffix="t('setting.system.day')"
                      :rules="dataCleanupFieldRules"
                      prepend-inner-icon="mdi-alert-octagon-outline"
                    />
                  </VCol>
                </template>
                <VCol cols="12">
                  <TransferHistoryMaintenancePanel />
                </VCol>
              </VRow>
            </div>
          </VWindowItem>
          <VWindowItem value="log">
            <div>
              <VRow>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.DEBUG"
                    :label="t('setting.system.debug')"
                    :hint="t('setting.system.debugHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSelect
                    v-if="!SystemSettings.Advanced.DEBUG"
                    v-model="SystemSettings.Advanced.LOG_LEVEL"
                    :label="t('setting.system.logLevel')"
                    :hint="t('setting.system.logLevelHint')"
                    persistent-hint
                    :items="logLevelItems"
                    prepend-inner-icon="mdi-format-list-bulleted"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="SystemSettings.Advanced.LOG_MAX_FILE_SIZE"
                    :label="t('setting.system.logMaxFileSize')"
                    :hint="t('setting.system.logMaxFileSizeHint')"
                    persistent-hint
                    min="1"
                    type="number"
                    :suffix="t('setting.system.mb')"
                    :rules="[
                      (v: any) => v === 0 || !!v || t('setting.system.logMaxFileSizeRequired'),
                      (v: any) => v >= 1 || t('setting.system.logMaxFileSizeMin'),
                    ]"
                    prepend-inner-icon="mdi-file-document"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="SystemSettings.Advanced.LOG_BACKUP_COUNT"
                    :label="t('setting.system.logBackupCount')"
                    :hint="t('setting.system.logBackupCountHint')"
                    persistent-hint
                    min="1"
                    type="number"
                    :rules="[
                      (v: any) => v === 0 || !!v || t('setting.system.logBackupCountRequired'),
                      (v: any) => v >= 1 || t('setting.system.logBackupCountMin'),
                    ]"
                    prepend-inner-icon="mdi-backup-restore"
                  />
                </VCol>
                <VCol cols="12">
                  <VTextField
                    v-model="SystemSettings.Advanced.LOG_FILE_FORMAT"
                    :label="t('setting.system.logFileFormat')"
                    :hint="t('setting.system.logFileFormatHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-format-text"
                  />
                </VCol>
              </VRow>
            </div>
          </VWindowItem>
          <VWindowItem value="dev">
            <div>
              <VRow>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="SystemSettings.Advanced.PLUGIN_LOCAL_REPO_PATHS"
                    :label="t('setting.system.pluginLocalRepoPaths')"
                    :hint="t('setting.system.pluginLocalRepoPathsHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-folder"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model.number="SystemSettings.Advanced.TRANSFER_THREADS"
                    :label="t('setting.system.transferThreads')"
                    :hint="t('setting.system.transferThreadsHint')"
                    persistent-hint
                    type="number"
                    min="1"
                    prepend-inner-icon="mdi-swap-horizontal"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model.number="SystemSettings.Advanced.TRANSFER_MAX_FAILED_RETRIES"
                    :label="t('setting.system.transferMaxFailedRetries')"
                    :hint="t('setting.system.transferMaxFailedRetriesHint')"
                    persistent-hint
                    type="number"
                    min="1"
                    max="10"
                    prepend-inner-icon="mdi-refresh-alert"
                  />
                </VCol>
                <VCol v-if="SystemSettings.Advanced.FS_PROXY_ENABLED" cols="12" md="6">
                  <VTextField
                    v-model.number="SystemSettings.Advanced.FS_PROXY_TIMEOUT"
                    :label="t('setting.system.fsProxyTimeout')"
                    :hint="t('setting.system.fsProxyTimeoutHint')"
                    persistent-hint
                    type="number"
                    min="5"
                    prepend-inner-icon="mdi-timer-outline"
                  />
                </VCol>
                <VCol v-if="SystemSettings.Advanced.FS_PROXY_ENABLED" cols="12" md="6">
                  <VTextField
                    v-model.number="SystemSettings.Advanced.FS_PROXY_STALL_TIMEOUT"
                    :label="t('setting.system.fsProxyStallTimeout')"
                    :hint="t('setting.system.fsProxyStallTimeoutHint')"
                    persistent-hint
                    type="number"
                    min="10"
                    prepend-inner-icon="mdi-timer-alert-outline"
                  />
                </VCol>
              </VRow>
              <VRow>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.TRANSFER_FAILURE_NOTIFICATION_AGGREGATION"
                    :label="t('setting.system.transferFailureNotificationAggregation')"
                    :hint="t('setting.system.transferFailureNotificationAggregationHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.TRANSFER_SUCCESS_NOTIFICATION_AGGREGATION"
                    :label="t('setting.system.transferSuccessNotificationAggregation')"
                    :hint="t('setting.system.transferSuccessNotificationAggregationHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.PLUGIN_AUTO_RELOAD"
                    :label="t('setting.system.pluginAutoReload')"
                    :hint="t('setting.system.pluginAutoReloadHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.API_DOCS_ENABLE"
                    :label="t('setting.system.apiDocsEnable')"
                    :hint="t('setting.system.apiDocsEnableHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.FS_PROXY_ENABLED"
                    :label="t('setting.system.fsProxyEnabled')"
                    :hint="t('setting.system.fsProxyEnabledHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.ENCODING_DETECTION_PERFORMANCE_MODE"
                    :label="t('setting.system.encodingDetectionPerformanceMode')"
                    :hint="t('setting.system.encodingDetectionPerformanceModeHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.RUST_ACCEL"
                    :label="t('setting.system.rustAccel')"
                    :hint="rustAccelHint"
                    :disabled="!rustAccelAvailable"
                    :readonly="rustAccelRequired"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.MONITOR_NETWORK_FAST_MODE"
                    :label="t('setting.system.monitorNetworkFastMode')"
                    :hint="t('setting.system.monitorNetworkFastModeHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.TRANSFER_COPY_TRY_REFLINK"
                    :label="t('setting.system.transferCopyTryReflink')"
                    :hint="t('setting.system.transferCopyTryReflinkHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol v-if="knowledgeSettingAvailable" cols="12" md="6">
                  <VSwitch
                    v-model="SystemSettings.Advanced.AI_AGENT_KNOWLEDGE_ENABLE"
                    :label="t('setting.system.aiAgentKnowledgeEnable')"
                    :hint="t('setting.system.aiAgentKnowledgeEnableHint')"
                    persistent-hint
                  />
                </VCol>
              </VRow>
            </div>
          </VWindowItem>
        </VWindow>
      </VCardText>
      <VCardActions class="app-dialog-actions advanced-actions justify-end">
        <VBtn
          v-if="activeTab === 'media' || advancedDirty"
          prepend-icon="mdi-undo"
          variant="text"
          color="default"
          :disabled="savingAdvanced"
          @click="undoAdvanced"
        >
          {{ t('setting.system.undo') }}
        </VBtn>
        <VBtn
          color="primary"
          variant="flat"
          prepend-icon="mdi-content-save-outline"
          :loading="savingAdvanced"
          :disabled="savingAdvanced || loadingSettings || settingsError || scraping?.blocked"
          class="px-5"
          @click="saveAdvancedSettings"
        >
          {{ t('common.save') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
  <ConfirmDialog
    v-if="confirmDiscard"
    v-model="confirmDiscard"
    type="warn"
    :title="t('setting.system.discardTitle')"
    :content="t('setting.system.discardHint')"
    :cancel-text="t('setting.system.keepEditing')"
    :confirm-text="t('setting.system.discard')"
    @confirm="closeAdvanced"
  />
  <GithubTokenAuthDialog
    v-model="githubAuthDialogVisible"
    :session="githubAuth.session.value"
    :status="githubAuth.status.value"
    :loading="githubAuth.loading.value"
    :polling="githubAuth.polling.value"
    :error="githubAuth.error.value"
    :popup-blocked="githubAuth.popupBlocked.value"
    @open="githubAuth.openAuthPage"
    @poll="githubAuth.pollAuth"
    @cancel="cancelGithubAuthorization"
  />
</template>

<style scoped>
.media-server-toolbar {
  flex-direction: row;
  align-items: center;
  gap: 0.625rem;
}

.media-server-toolbar > .mp-setting-toolbar__group,
.media-server-toolbar > .mp-setting-toolbar__secondary {
  inline-size: auto;
}

.llm-test-trigger {
  min-inline-size: 0;
}

.agent-mcp-summary__content {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.agent-mcp-summary__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

@media (max-width: 600px) {
  .agent-mcp-summary__content {
    align-items: stretch;
    flex-direction: column;
  }
}
</style>

<style lang="scss">
.locked-module.v-list-item--disabled {
  opacity: 1;
  background: var(--mp-muted);
  color: var(--mp-muted-fg);
}
.advanced-settings {
  --inset: 24px;

  --divider: var(--mp-border);

  .media-modules .v-select__selection {
    inline-size: 100%;
    margin: 0;
  }
  .media-modules .v-field__input {
    flex-wrap: nowrap;
  }
  .media-panels {
    margin-block-end: 18px;
    > div + div {
      border-block-start: 1px solid var(--mp-border);
    }
  }
  .media-toggle {
    --media-icon: 34px;
    display: flex;
    align-items: center;
    gap: 13px;
    inline-size: 100%;
    min-block-size: 62px;
    // 图标贴齐表单外沿，末端箭头与原生字段的 24px 图标中心对齐。
    padding: 10px 14px 10px 0;
    border-radius: 10px;
    text-align: start;
    color: var(--mp-fg);
    strong {
      flex: 1;
      font-size: var(--mp-text-title);
      font-weight: 600;
    }
    small {
      font-size: var(--mp-text-subbody);
    }
    small,
    > .v-icon {
      color: var(--mp-muted-fg);
    }
    &:enabled:hover,
    &[aria-expanded='true'] {
      color: var(--mp-primary-fg);
      background: rgba(var(--v-theme-primary), 0.06);
      > .v-icon {
        color: inherit;
      }
    }
    &:disabled {
      opacity: 0.55;
      cursor: default;
    }
    &:focus-visible {
      outline-offset: -3px;
    }
  }
  .media-content {
    padding: 20px;
    color: var(--mp-fg);
    section + section {
      margin-block-start: 24px;
      padding-block-start: 24px;
      border-block-start: 1px solid var(--mp-border);
    }
    h3 {
      font-size: var(--mp-text-title);
      font-weight: 600;
      margin-block-end: 18px;
    }
  }
  #panel-scraping {
    padding: 14px 15px 20px;
  }
  @media (width <= 760px) {
    .media-toggle {
      --media-icon: 30px;
      min-block-size: 48px;
      padding-block: 6px;
      gap: 10px;
      strong {
        font-size: var(--mp-text-title);
      }
      small {
        display: none;
      }
    }
    .media-content {
      padding: 14px 12px;
    }
    #panel-scraping {
      padding: 12px 6px;
    }
    #panel-scraping section + section {
      padding-inline: 6px;
    }
    .advanced-actions.app-dialog-actions {
      > .v-btn--variant-text {
        flex: 0 0 auto;
      }
      > .v-btn--variant-flat {
        flex: 1;
        min-inline-size: 0;
      }
    }
  }
  .advanced-head {
    flex: none;
    padding: 16px var(--inset) 5px !important;
  }
  .advanced-tabs.v-tabs {
    --v-tabs-height: 46px;

    flex: none;
    margin-inline: var(--inset);

    .v-tab {
      text-transform: none;
      min-block-size: 46px;
    }
  }
  .advanced-body {
    overflow: auto;
    min-block-size: 0;
    overflow-anchor: none;
    overscroll-behavior: contain;
    padding: 22px var(--inset) 4px !important;
    scrollbar-width: thin;
  }
  .advanced-body > .v-window {
    padding-block-start: 12px;
  }
  .advanced-actions {
    flex: none;
    gap: 8px;
    border-block-start: 1px solid var(--divider);
    min-block-size: 0;
    padding: 12px var(--inset) 16px !important;

    .v-btn {
      min-inline-size: 94px;
    }
  }
}

@media (width < 960px) {
  .advanced-settings {
    --inset: 18px;

    .advanced-head {
      padding-block: 12px 4px !important;
    }
    .advanced-actions {
      padding-block: 10px calc(10px + env(safe-area-inset-bottom)) !important;
    }
  }
}

@media (width <= 760px) {
  .advanced-settings {
    --inset: clamp(11px, 3.6vw, 14px);

    .v-card-subtitle {
      display: none;
    }
    .advanced-tabs .v-tab {
      flex: 1 0 auto;
      font-size: var(--mp-text-body);
      min-inline-size: 0;
      padding-inline: 4px;
    }
    .advanced-body {
      padding-block: 0 14px !important;
    }
    .advanced-body > .v-window {
      overflow: clip;
      padding-block-start: 20px;
    }
  }
}

@media (width <= 620px) {
  .advanced-settings .advanced-tabs .v-tab {
    flex: 1 0 auto;
    font-size: var(--mp-text-subbody);
    padding-inline: 3px;

    &:lang(en) {
      font-size: clamp(var(--mp-text-micro), 3.3vw, var(--mp-text-subbody));
    }
  }
}
</style>
