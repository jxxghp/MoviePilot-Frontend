<!-- eslint-disable sonarjs/no-duplicate-string -->
<script lang="ts" setup>
import { isMusicEnabled } from '@/utils/musicFeature'
import { getSharedConfiguration } from '@/api/configuration'
import type { NativeStandaloneMenuBinding } from '@/native/standalone'
import { useToast } from 'vue-toastification'
import api from '@/api'
import { useGlobalSettingsStore } from '@/stores'
import { DownloaderConf, MediaServerConf } from '@/api/types'
import DownloaderCard from '@/components/cards/DownloaderCard.vue'
import MediaServerCard from '@/components/cards/MediaServerCard.vue'
import DatabaseBackupPanel from '@/components/system/DatabaseBackupPanel.vue'
import TransferHistoryMaintenancePanel from '@/components/system/TransferHistoryMaintenancePanel.vue'
import { copyToClipboard } from '@/@core/utils/navigator'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { loadMediaSources } from '@/composables/useMediaSources'
import { useModuleCatalog } from '@/composables/useModuleCatalog'
import { useGithubTokenAuth } from '@/composables/useGithubTokenAuth'
import GithubTokenAuthDialog from '@/components/github/GithubTokenAuthDialog.vue'
import GithubTokenSetupCard from '@/components/github/GithubTokenSetupCard.vue'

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
  },
  // 高级系统设置
  Advanced: {
    // 无其它配置项的内置模块开关
    MODULE_ENABLE: {} as Record<string, boolean>,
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
    MOVIEPILOT_AUTO_UPDATE: false,
    MOVIEPILOT_UPDATE_DEV: false,
    DATA_CLEANUP_ENABLE: false,
    DATA_CLEANUP_MESSAGE_DAYS: 90,
    DATA_CLEANUP_DOWNLOAD_HISTORY_DAYS: 180,
    DATA_CLEANUP_SITE_USERDATA_DAYS: 180,
    DATA_CLEANUP_TRANSFER_HISTORY_DAYS: 365 * 3,
    DATA_CLEANUP_DOWNLOAD_FAILURE_DAYS: 7,
    DATA_CLEANUP_SUBSCRIBE_HISTORY_DAYS: 365 * 3,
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
    TMDB_LOCALE: null,
    META_CACHE_EXPIRE: 0,
    SCRAP_FOLLOW_TMDB: true,
    SCRAP_SEASON_IMAGE_TO_ROOT: true,
    SCRAP_IMAGE_ALIAS: true,
    SCRAP_4K_BACKGROUND: true,
    FANART_ENABLE: false,
    FANART_IMAGE_DOMAIN: null,
    FANART_LANG: 'zh,en',
    TMDB_SCRAP_ORIGINAL_IMAGE: null,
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

// 刮削配置
const scrapingConfig = [
  {
    section: 'movie',
    items: [
      { key: 'movie_nfo', label: 'setting.system.movieNfo' },
      { key: 'movie_poster', label: 'setting.system.moviePoster' },
      { key: 'movie_backdrop', label: 'setting.system.movieBackdrop' },
      { key: 'movie_logo', label: 'setting.system.movieLogo' },
      { key: 'movie_disc', label: 'setting.system.movieDisc' },
      { key: 'movie_banner', label: 'setting.system.movieBanner' },
      { key: 'movie_thumb', label: 'setting.system.movieThumb' },
    ],
  },
  {
    section: 'tv',
    items: [
      { key: 'tv_nfo', label: 'setting.system.tvNfo' },
      { key: 'tv_poster', label: 'setting.system.tvPoster' },
      { key: 'tv_backdrop', label: 'setting.system.tvBackdrop' },
      { key: 'tv_banner', label: 'setting.system.tvBanner' },
      { key: 'tv_logo', label: 'setting.system.tvLogo' },
      { key: 'tv_thumb', label: 'setting.system.tvThumb' },
    ],
  },
  {
    section: 'season',
    items: [
      { key: 'season_nfo', label: 'setting.system.seasonNfo' },
      { key: 'season_poster', label: 'setting.system.seasonPoster' },
      { key: 'season_banner', label: 'setting.system.seasonBanner' },
      { key: 'season_thumb', label: 'setting.system.seasonThumb' },
    ],
  },
  {
    section: 'episode',
    items: [
      { key: 'episode_nfo', label: 'setting.system.episodeNfo' },
      { key: 'episode_thumb', label: 'setting.system.episodeThumb' },
    ],
  },
  {
    section: 'music',
    items: [
      { key: 'music_nfo', label: 'setting.system.musicNfo' },
      { key: 'music_poster', label: 'setting.system.musicPoster' },
      { key: 'music_lyrics', label: 'setting.system.musicLyrics' },
    ],
  },
]

// 刮削策略设置
type ScrapingPolicy = 'skip' | 'missingOnly' | 'overwrite' | 'upgrade'

const ScrapingPolicies = ref<Record<string, ScrapingPolicy>>(
  Object.fromEntries(
    scrapingConfig.flatMap(section =>
      section.items.map(item => [item.key, item.key === 'music_lyrics' ? 'upgrade' : 'missingOnly']),
    ),
  ),
)

// 是否发送请求的总开关
const isRequest = ref(true)

// 选中的媒体服务器
const mediaServers = ref<MediaServerConf[]>([])
const savingMediaServerSetting = ref(false)

// 旧版全局媒体服务器同步间隔，仅用于未单独设置时的默认值提示
const legacyMediaServerSyncInterval = ref<number | null>(null)

// 下载器
const downloaders = ref<DownloaderConf[]>([])

const { moduleOptions, loadModuleCatalog, refreshModuleCatalog } = useModuleCatalog()
const downloaderCatalogOptions = moduleOptions('downloader')
const mediaServerCatalogOptions = moduleOptions('mediaserver')

// 服务目录中的类型可创建多个配置，已有卡片的启用状态不影响新增入口。
const availableDownloaderOptions = downloaderCatalogOptions
const availableMediaServerOptions = mediaServerCatalogOptions

// 提示框
const $toast = useToast()

// 高级设置对话框
const advancedDialog = ref(false)
// 前端可独立升级；旧后端未声明保留站点访问时不展示或提交该字段。
const musicSiteAccessSettingAvailable = ref(false)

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
/** 关闭音乐后移除专属模块；空列表不保留标题和说明。 */
const visibleModuleSettings = computed(() =>
  moduleSettings.value.filter(
    item =>
      SystemSettings.value.Advanced.MUSIC_ENABLE ||
      !['MusicBrainzModule', 'ListenBrainzModule', 'TheAudioDbModule', 'AmllModule', 'LrclibModule'].includes(item.id),
  ),
)
const savingModuleIds = ref(new Set<string>())
let moduleToggleRequest: Promise<void> = Promise.resolve()

const savingBasic = ref(false)
const rustAccelAvailable = ref(false)
const rustAccelRequired = ref(false)
const githubAuthDialogVisible = ref(false)
const githubManualToken = ref('')
const savingGithubManualToken = ref(false)
const githubAuth = useGithubTokenAuth('settings')

const rustAccelHint = computed(() =>
  rustAccelRequired.value
    ? t('setting.system.rustAccelRequiredHint')
    : rustAccelAvailable.value
      ? t('setting.system.rustAccelHint')
      : t('setting.system.rustAccelUnavailableHint'),
)
const activeTab = ref('system')

// 元数据语言：zh 不区分简繁，标题图可能选到港台版本，需要简体时使用 zh-CN
const tmdbLanguageItems = [
  { title: t('setting.system.tmdbLanguage.zh'), value: 'zh' },
  { title: t('setting.system.tmdbLanguage.zhCN'), value: 'zh-CN' },
  { title: t('setting.system.tmdbLanguage.zhTW'), value: 'zh-TW' },
  { title: t('setting.system.tmdbLanguage.en'), value: 'en' },
]

// Fanart语言选项
const fanartLanguageItems = [
  { title: t('setting.system.fanartLanguage.zh'), value: 'zh' },
  { title: t('setting.system.fanartLanguage.en'), value: 'en' },
  { title: t('setting.system.fanartLanguage.ja'), value: 'ja' },
  { title: t('setting.system.fanartLanguage.ko'), value: 'ko' },
  { title: t('setting.system.fanartLanguage.de'), value: 'de' },
  { title: t('setting.system.fanartLanguage.fr'), value: 'fr' },
  { title: t('setting.system.fanartLanguage.es'), value: 'es' },
  { title: t('setting.system.fanartLanguage.it'), value: 'it' },
  { title: t('setting.system.fanartLanguage.pt'), value: 'pt' },
  { title: t('setting.system.fanartLanguage.ru'), value: 'ru' },
]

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
  try {
    const result = await getSharedConfiguration<Record<string, unknown>>('system/env', refresh)
    musicSiteAccessSettingAvailable.value = typeof result.MUSIC_SITE_ACCESS_ENABLE === 'boolean'
    const defaultSyncInterval = Number(result.MEDIASERVER_SYNC_INTERVAL ?? Number.NaN)
    legacyMediaServerSyncInterval.value = Number.isFinite(defaultSyncInterval) ? defaultSyncInterval : null
    // 将API返回的值赋值给SystemSettings
    for (const sectionKey of Object.keys(SystemSettings.value) as Array<keyof typeof SystemSettings.value>) {
      Object.keys(SystemSettings.value[sectionKey]).forEach((key: string) => {
        if (Object.prototype.hasOwnProperty.call(result, key))
          (SystemSettings.value[sectionKey] as Record<string, unknown>)[key] = result[key]
      })
    }
    const accelAvailable = Boolean(result.RUST_ACCEL_AVAILABLE ?? result.RUST_ACCEL_ENABLED)
    rustAccelAvailable.value = accelAvailable
    rustAccelRequired.value = Boolean(result.RUST_ACCEL_REQUIRED)
    if (rustAccelRequired.value) SystemSettings.value.Advanced.RUST_ACCEL = true
    else if (!accelAvailable) SystemSettings.value.Advanced.RUST_ACCEL = false
  } catch (error) {
    console.log(error)
  }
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
    moduleSettings.value = Array.isArray(result.modules) ? result.modules : []
    moduleSettingsLoaded.value = true
  } catch (error) {
    moduleSettingsLoaded.value = false
    console.log(error)
  }
}

/** 判断模块设置是否开启；目录尚未返回时保持默认开启，避免设置页闪烁关闭相关项。 */
function isModuleEnabled(moduleId: string): boolean {
  return moduleSettings.value.find(item => item.id === moduleId)?.enabled ?? true
}

/** 保存单个模块开关并刷新来源目录，使关闭状态立即影响运行时和页面入口。 */
function handleModuleToggle(item: ModuleSettingInfo, enabled: boolean) {
  moduleToggleRequest = moduleToggleRequest.then(async () => {
    savingModuleIds.value = new Set(savingModuleIds.value).add(item.id)
    const moduleEnable = Object.fromEntries(moduleSettings.value.map(module => [module.id, module.enabled]))
    const saved = await saveSystemSetting({ MODULE_ENABLE: moduleEnable })
    if (!saved) {
      if (item.enabled === enabled) item.enabled = !enabled
      $toast.error(t('setting.system.saveFailed', { message: t('common.apiRequestFailed') }))
    } else {
      SystemSettings.value.Advanced.MODULE_ENABLE = moduleEnable
      await Promise.all([refreshModuleCatalog(), loadMediaSources(true)])
    }
    const nextSavingModuleIds = new Set(savingModuleIds.value)
    nextSavingModuleIds.delete(item.id)
    savingModuleIds.value = nextSavingModuleIds
  })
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
    const basicSettings: Record<string, unknown> = { ...SystemSettings.value.Basic }
    // Token 已由专用接口托管，基础设置保存不能把脱敏占位值写回服务端。
    delete basicSettings.GITHUB_TOKEN
    if (await saveSystemSetting(basicSettings)) {
      $toast.success(t('setting.system.basicSaveSuccess'))
      globalSettingsStore.setData({ ...globalSettingsStore.getData, ...SystemSettings.value.Basic })
    } else {
      $toast.error(t('setting.system.saveFailed', { message: t('common.apiRequestFailed') }))
    }
  } finally {
    savingBasic.value = false
  }
}

/** 保存高级设置及刮削偏好，兼容未声明新选项的旧后端。 */
async function saveAdvancedSettings() {
  if (!normalizeDbBackupSettings()) return
  if (rustAccelRequired.value) SystemSettings.value.Advanced.RUST_ACCEL = true
  else if (!rustAccelAvailable.value) SystemSettings.value.Advanced.RUST_ACCEL = false
  cleanEmptyFields(SystemSettings.value.Advanced, ['LOG_FILE_FORMAT'])
  if (moduleSettingsLoaded.value) {
    SystemSettings.value.Advanced.MODULE_ENABLE = Object.fromEntries(
      moduleSettings.value.map(item => [item.id, item.enabled]),
    )
  }

  // 同时保存高级设置和刮削开关设置
  const advancedSettings: Record<string, unknown> = { ...SystemSettings.value.Advanced }
  if (!musicSiteAccessSettingAvailable.value) delete advancedSettings.MUSIC_SITE_ACCESS_ENABLE
  const advancedResult = await saveSystemSetting(advancedSettings)
  const scrapingResult = await saveScrapingSwitchs()

  if (advancedResult) {
    globalSettingsStore.setData({
      ...globalSettingsStore.getData,
      MUSIC_ENABLE: SystemSettings.value.Advanced.MUSIC_ENABLE,
      BANGUMI_PROXY_ENABLE: SystemSettings.value.Advanced.BANGUMI_PROXY_ENABLE,
      BANGUMI_IMAGE_DOMAIN: SystemSettings.value.Advanced.BANGUMI_IMAGE_DOMAIN,
      FANART_IMAGE_DOMAIN: SystemSettings.value.Advanced.FANART_IMAGE_DOMAIN,
      // 头像菜单的社区勋章入口读这个开关，保存后立即生效，不必重新登录
      COMMUNITY_MEDALS_ENABLED: Boolean(SystemSettings.value.Advanced.COMMUNITY_MEDALS_ENABLE),
    })
    await Promise.all([refreshModuleCatalog(), loadMediaSources(true)])
  }

  if (!advancedResult) {
    $toast.error(t('setting.system.saveFailed', { message: t('common.apiRequestFailed') }))
  }

  if (advancedResult && scrapingResult) {
    advancedDialog.value = false
    $toast.success(t('setting.system.advancedSaveSuccess'))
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

// Fanart语言多选处理
const fanartLanguageSelection = computed({
  get: () => {
    if (!SystemSettings.value.Advanced.FANART_LANG) return []
    return (SystemSettings.value.Advanced.FANART_LANG.split(',') as string[]).filter(Boolean).map(lang => lang.trim())
  },
  set: (val: string[]) => {
    SystemSettings.value.Advanced.FANART_LANG = val.join(',')
  },
})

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

// 加载刮削开关设置
async function loadScrapingSwitchs() {
  try {
    const result = await api.get<{ value?: Record<string, boolean | ScrapingPolicy> }>('system/setting/ScrapingSwitchs')
    if (result.value) {
      const loadedSwitches = Object.fromEntries(
        Object.entries(result.value).map(([key, value]) => [
          key,
          typeof value === 'boolean' ? (value ? 'missingOnly' : 'skip') : value,
        ]),
      ) as Record<string, ScrapingPolicy>
      ScrapingPolicies.value = { ...ScrapingPolicies.value, ...loadedSwitches }
    }
  } catch (error) {
    console.log(error)
  }
}

// 保存刮削开关设置
async function saveScrapingSwitchs() {
  try {
    await api.post('system/setting/ScrapingSwitchs', ScrapingPolicies.value, { feedback: 'silent' })
    return true
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.system.scrapingSwitchSaveError'))
    return false
  }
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
    loadScrapingSwitchs(),
    loadModuleSettings(),
  ])
}

onMounted(loadPageData)

onActivated(async () => {
  isRequest.value = true
})

onDeactivated(() => {
  isRequest.value = false
})

useSilentSettingRefresh(
  async () => {
    if (advancedDialog.value || savingBasic.value) return
    await loadPageData(true)
  },
  {
    active: computed(() => props.active),
  },
)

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
            <div class="mp-setting-toolbar">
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
            </div>
          </VForm>
        </div>
      </VCard>
    </VCol>
  </VRow>

  <!-- 高级系统设置 -->
  <VDialog
    v-if="advancedDialog"
    v-model="advancedDialog"
    scrollable
    max-width="60rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard>
      <VCardItem class="py-2">
        <template #prepend>
          <VIcon icon="mdi-cog" class="me-2" />
        </template>
        <VCardTitle>{{ t('setting.system.advancedSettings') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.system.advancedSettingsDesc') }}</VCardSubtitle>
      </VCardItem>
      <VDialogCloseBtn @click="advancedDialog = false" />
      <VCardText>
        <VTabs v-model="activeTab" show-arrows>
          <VTab value="system">
            <div>{{ t('setting.system.system') }}</div>
          </VTab>
          <VTab value="media">
            <div>{{ t('setting.system.media') }}</div>
          </VTab>
          <VTab value="network">
            <div>{{ t('setting.system.network') }}</div>
          </VTab>
          <VTab value="data">
            <div>{{ t('setting.system.data') }}</div>
          </VTab>
          <VTab value="log">
            <div>{{ t('setting.system.log') }}</div>
          </VTab>
          <VTab value="dev">
            <div>{{ t('setting.system.lab') }}</div>
          </VTab>
        </VTabs>
        <VWindow v-model="activeTab" class="mt-5 disable-tab-transition" :touch="false">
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
          <VWindowItem value="media">
            <div>
              <VRow class="music-feature-setting">
                <VCol cols="12">
                  <VSwitch
                    v-model="SystemSettings.Advanced.MUSIC_ENABLE"
                    :label="t('setting.system.musicEnable')"
                    :hint="t('setting.system.musicEnableHint')"
                    persistent-hint
                  />
                </VCol>
                <VCol v-if="musicSiteAccessSettingAvailable && !SystemSettings.Advanced.MUSIC_ENABLE" cols="12">
                  <VSwitch
                    v-model="SystemSettings.Advanced.MUSIC_SITE_ACCESS_ENABLE"
                    :label="t('setting.system.musicSiteAccessEnable')"
                    :hint="t('setting.system.musicSiteAccessEnableHint')"
                    persistent-hint
                  />
                </VCol>
              </VRow>
              <section
                v-if="!moduleSettingsLoaded || visibleModuleSettings.length"
                class="media-settings-section"
                aria-labelledby="media-settings-modules"
              >
                <div class="mb-5">
                  <h3 id="media-settings-modules" class="text-subtitle-1 font-weight-medium d-flex align-center mb-1">
                    <VIcon icon="mdi-puzzle-outline" size="20" class="me-2" aria-hidden="true" />
                    {{ t('setting.system.mediaGroups.modules.title') }}
                  </h3>
                  <p class="text-body-2 text-medium-emphasis mb-0">
                    {{ t('setting.system.mediaGroups.modules.description') }}
                  </p>
                </div>
                <VAlert v-if="!moduleSettingsLoaded" type="warning" variant="tonal" class="mb-4">
                  {{ t('setting.system.modulesLoadFailed') }}
                </VAlert>
                <VRow v-else>
                  <VCol v-for="item in visibleModuleSettings" :key="item.id" cols="12" md="6">
                    <VSwitch
                      v-model="item.enabled"
                      :label="item.name_i18n || item.name"
                      :loading="savingModuleIds.has(item.id)"
                      :disabled="savingModuleIds.has(item.id)"
                      @update:model-value="handleModuleToggle(item, Boolean($event))"
                    />
                    <div v-if="item.description_i18n" class="text-caption text-medium-emphasis mt-n2">
                      {{ item.description_i18n }}
                    </div>
                  </VCol>
                </VRow>
              </section>

              <section class="media-settings-section" aria-labelledby="media-settings-recognition">
                <div class="mb-5">
                  <h3
                    id="media-settings-recognition"
                    class="text-subtitle-1 font-weight-medium d-flex align-center mb-1"
                  >
                    <VIcon icon="mdi-text-box-search-outline" size="20" class="me-2" aria-hidden="true" />
                    {{ t('setting.system.mediaGroups.recognition.title') }}
                  </h3>
                  <p class="text-body-2 text-medium-emphasis mb-0">
                    {{ t('setting.system.mediaGroups.recognition.description') }}
                  </p>
                </div>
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
              </section>

              <section class="media-settings-section" aria-labelledby="media-settings-movie">
                <div class="mb-5">
                  <h3 id="media-settings-movie" class="text-subtitle-1 font-weight-medium d-flex align-center mb-1">
                    <VIcon icon="mdi-movie-outline" size="20" class="me-2" aria-hidden="true" />
                    {{ t('setting.system.mediaGroups.movie.title') }}
                  </h3>
                  <p class="text-body-2 text-medium-emphasis mb-0">
                    {{ t('setting.system.mediaGroups.movie.description') }}
                  </p>
                </div>
                <VRow>
                  <VCol v-if="isModuleEnabled('TheMovieDbModule')" cols="12" md="6">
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
                  <VCol v-if="isModuleEnabled('TheMovieDbModule')" cols="12" md="6">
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
                  <VCol v-if="isModuleEnabled('TheMovieDbModule')" cols="12" md="6">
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
                  <VCol v-if="isModuleEnabled('BangumiModule')" cols="12" md="6">
                    <VSwitch
                      v-model="SystemSettings.Advanced.BANGUMI_PROXY_ENABLE"
                      :label="t('setting.system.bangumiProxyEnable')"
                      :hint="t('setting.system.bangumiProxyEnableHint')"
                      persistent-hint
                    />
                  </VCol>
                  <VCol v-if="isModuleEnabled('BangumiModule')" cols="12" md="6">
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
                  <VCol v-if="isModuleEnabled('BangumiModule')" cols="12" md="6">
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
                  <VCol v-if="isModuleEnabled('TheMovieDbModule')" cols="12" md="6">
                    <VSelect
                      v-model="SystemSettings.Advanced.TMDB_LOCALE"
                      :label="t('setting.system.tmdbLocale')"
                      :hint="t('setting.system.tmdbLocaleHint')"
                      persistent-hint
                      :placeholder="t('setting.system.tmdbLocalePlaceholder')"
                      :items="tmdbLanguageItems"
                      prepend-inner-icon="mdi-translate"
                    />
                  </VCol>
                  <VCol v-if="isModuleEnabled('TheMovieDbModule')" cols="12" md="6">
                    <VSwitch
                      v-model="SystemSettings.Advanced.SCRAP_FOLLOW_TMDB"
                      :label="t('setting.system.scrapFollowTmdb')"
                      :hint="t('setting.system.scrapFollowTmdbHint')"
                      persistent-hint
                    />
                  </VCol>
                  <VCol v-if="isModuleEnabled('TheMovieDbModule')" cols="12" md="6">
                    <VSwitch
                      v-model="SystemSettings.Advanced.TMDB_SCRAP_ORIGINAL_IMAGE"
                      :label="t('setting.system.scrapOriginalImage')"
                      :hint="t('setting.system.scrapOriginalImageHint')"
                      persistent-hint
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VSwitch
                      v-model="SystemSettings.Advanced.FANART_ENABLE"
                      :label="t('setting.system.fanartEnable')"
                      :hint="t('setting.system.fanartEnableHint')"
                      persistent-hint
                    />
                  </VCol>
                  <VCol v-if="SystemSettings.Advanced.FANART_ENABLE" cols="12" md="6">
                    <VTextField
                      v-model="SystemSettings.Advanced.FANART_IMAGE_DOMAIN"
                      :label="t('setting.system.fanartImageDomain')"
                      :hint="t('setting.system.fanartImageDomainHint')"
                      persistent-hint
                      :placeholder="t('setting.system.fanartImageDomainPlaceholder')"
                      prepend-inner-icon="mdi-image"
                    />
                  </VCol>
                  <VCol v-if="SystemSettings.Advanced.FANART_ENABLE" cols="12" md="6">
                    <VSelect
                      v-model="fanartLanguageSelection"
                      :label="t('setting.system.fanartLang')"
                      :hint="t('setting.system.fanartLangHint')"
                      persistent-hint
                      :items="fanartLanguageItems"
                      multiple
                      chips
                      closable-chips
                      prepend-inner-icon="mdi-translate"
                    />
                  </VCol>
                </VRow>
              </section>

              <section
                v-if="SystemSettings.Advanced.MUSIC_ENABLE"
                class="media-settings-section"
                aria-labelledby="media-settings-music"
              >
                <div class="mb-5">
                  <h3 id="media-settings-music" class="text-subtitle-1 font-weight-medium d-flex align-center mb-1">
                    <VIcon icon="mdi-music" size="20" class="me-2" aria-hidden="true" />
                    {{ t('setting.system.mediaGroups.music.title') }}
                  </h3>
                  <p class="text-body-2 text-medium-emphasis mb-0">
                    {{ t('setting.system.mediaGroups.music.description') }}
                  </p>
                </div>

                <VRow v-if="SystemSettings.Advanced.MUSIC_ENABLE">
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
                  <VCol v-if="isModuleEnabled('MusicBrainzModule')" cols="12" md="6">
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
                  <VCol v-if="isModuleEnabled('MusicBrainzModule')" cols="12" md="6">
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
                  <VCol v-if="isModuleEnabled('MusicBrainzModule')" cols="12" md="6">
                    <VTextField
                      v-model="SystemSettings.Advanced.MUSIC_COVER_PROXY"
                      :label="t('setting.system.musicCoverProxy')"
                      :hint="t('setting.system.musicCoverProxyHint')"
                      persistent-hint
                      :placeholder="t('setting.system.musicCoverProxyPlaceholder')"
                      prepend-inner-icon="mdi-music"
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
                  <VCol
                    v-if="isModuleEnabled('MusicBrainzModule') && SystemSettings.Advanced.MUSIC_ARTIST_CANONICAL_NAME"
                    cols="12"
                    md="6"
                  >
                    <VSelect
                      v-model="musicArtistNameFallbackSelection"
                      :items="musicArtistNameFallbackItems"
                      :label="t('setting.system.musicArtistNameFallback')"
                      :hint="t('setting.system.musicArtistNameFallbackHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-account-music-outline"
                    />
                  </VCol>
                </VRow>
                <VRow class="mt-0">
                  <VCol v-if="isModuleEnabled('MusicBrainzModule')" cols="12" md="6">
                    <VSwitch
                      v-model="SystemSettings.Advanced.MUSIC_METADATA_TO_SIMPLIFIED"
                      :label="t('setting.system.musicMetadataToSimplified')"
                      :hint="t('setting.system.musicMetadataToSimplifiedHint')"
                      persistent-hint
                    />
                  </VCol>
                  <VCol v-if="isModuleEnabled('MusicBrainzModule')" cols="12" md="6">
                    <VSwitch
                      v-model="SystemSettings.Advanced.MUSIC_ARTIST_CANONICAL_NAME"
                      :label="t('setting.system.musicArtistCanonicalName')"
                      :hint="t('setting.system.musicArtistCanonicalNameHint')"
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
                  <VCol cols="12" md="6">
                    <VSwitch
                      v-model="SystemSettings.Advanced.MUSIC_CUE_ENABLE"
                      :label="t('setting.system.musicCueEnable')"
                      :hint="t('setting.system.musicCueEnableHint')"
                      persistent-hint
                    />
                  </VCol>
                </VRow>
              </section>

              <section
                v-if="SystemSettings.Advanced.MUSIC_ENABLE"
                class="media-settings-section"
                aria-labelledby="media-settings-lyrics"
              >
                <div class="mb-5">
                  <h3 id="media-settings-lyrics" class="text-subtitle-1 font-weight-medium d-flex align-center mb-1">
                    <VIcon icon="mdi-text-box-multiple-outline" size="20" class="me-2" aria-hidden="true" />
                    {{ t('setting.system.mediaGroups.lyrics.title') }}
                  </h3>
                  <p class="text-body-2 text-medium-emphasis mb-0">
                    {{ t('setting.system.mediaGroups.lyrics.description') }}
                  </p>
                </div>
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

              <!-- 刮削开关设置 -->
              <VRow class="mt-4">
                <VCol cols="12">
                  <VExpansionPanels>
                    <VExpansionPanel>
                      <VExpansionPanelTitle class="text-lg">
                        <VIcon icon="mdi-checkbox-multiple-outline" class="me-2" />
                        {{ t('setting.system.scrapingSwitchSettings') }}
                        <!-- 帮助图标 -->
                        <VTooltip location="bottom" open-delay="200">
                          <template #activator="{ props: tooltipProps }">
                            <VBtn
                              v-bind="tooltipProps"
                              icon="mdi-help-circle"
                              size="small"
                              variant="text"
                              color="medium-emphasis"
                              class="ml-2"
                              @click.stop
                            />
                          </template>
                          <div class="d-flex flex-column gap-2 py-2">
                            <div class="d-flex align-center">
                              <VIcon icon="mdi-file-remove" color="error" class="mr-2" />
                              <span>{{ t('setting.system.policy.skipDesc') }}</span>
                            </div>
                            <div class="d-flex align-center">
                              <VIcon icon="mdi-file-plus" color="success" class="mr-2" />
                              <span>{{ t('setting.system.policy.missingOnlyDesc') }}</span>
                            </div>
                            <div class="d-flex align-center">
                              <VIcon icon="mdi-file-replace" color="primary" class="mr-2" />
                              <span>{{ t('setting.system.policy.overwriteDesc') }}</span>
                            </div>
                            <div class="d-flex align-center">
                              <VIcon icon="mdi-arrow-up-bold-hexagon-outline" color="info" class="mr-2" />
                              <span>{{ t('setting.system.policy.upgradeDesc') }}</span>
                            </div>
                          </div>
                        </VTooltip>
                      </VExpansionPanelTitle>
                      <VExpansionPanelText>
                        <VRow class="mb-2">
                          <VCol cols="12" md="6">
                            <VSwitch
                              v-model="SystemSettings.Advanced.SCRAP_IMAGE_ALIAS"
                              :label="t('setting.system.scrapImageAlias')"
                              :hint="t('setting.system.scrapImageAliasHint')"
                              persistent-hint
                            />
                          </VCol>
                          <VCol cols="12" md="6">
                            <VSwitch
                              v-model="SystemSettings.Advanced.SCRAP_4K_BACKGROUND"
                              :label="t('setting.system.scrap4kBackground')"
                              :hint="t('setting.system.scrap4kBackgroundHint')"
                              persistent-hint
                              :disabled="!SystemSettings.Advanced.FANART_ENABLE"
                            />
                          </VCol>
                        </VRow>
                        <VRow
                          v-for="section in scrapingConfig.filter(
                            section => SystemSettings.Advanced.MUSIC_ENABLE || section.section !== 'music',
                          )"
                          :key="section.section"
                        >
                          <VCol cols="12">
                            <VListSubheader class="text-lg">
                              {{ t(`setting.system.${section.section}`) }}
                            </VListSubheader>
                          </VCol>
                          <VCol v-if="section.section === 'season'" cols="12">
                            <VSwitch
                              v-model="SystemSettings.Advanced.SCRAP_SEASON_IMAGE_TO_ROOT"
                              :label="t('setting.system.seasonImageToRoot')"
                              :hint="t('setting.system.seasonImageToRootHint')"
                              persistent-hint
                            />
                          </VCol>
                          <VCol v-for="item in section.items" :key="item.key" cols="12" md="4">
                            <div class="d-flex align-center">
                              <VBtnToggle
                                :model-value="ScrapingPolicies[item.key]"
                                @update:model-value="ScrapingPolicies[item.key] = $event"
                                color="primary"
                                variant="tonal"
                                size="small"
                                rounded="lg"
                              >
                                <VBtn value="skip" color="error" size="small">
                                  <VIcon icon="mdi-file-remove" />
                                </VBtn>
                                <VBtn value="missingOnly" color="success" size="small">
                                  <VIcon icon="mdi-file-plus" />
                                </VBtn>
                                <VBtn value="overwrite" color="primary" size="small">
                                  <VIcon icon="mdi-file-replace" />
                                </VBtn>
                                <VBtn v-if="item.key === 'music_lyrics'" value="upgrade" color="info" size="small">
                                  <VIcon icon="mdi-arrow-up-bold-hexagon-outline" />
                                </VBtn>
                              </VBtnToggle>
                              <span class="ml-2">{{ t(item.label) }}</span>
                            </div>
                          </VCol>
                          <VDivider v-if="section.section !== 'music'" class="my-4" />
                        </VRow>
                      </VExpansionPanelText>
                    </VExpansionPanel>
                  </VExpansionPanels>
                </VCol>
              </VRow>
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
              </VRow>
            </div>
          </VWindowItem>
        </VWindow>
      </VCardText>
      <VCardActions class="app-dialog-actions">
        <VSpacer />
        <VBtn color="primary" variant="flat" prepend-icon="mdi-content-save" @click="saveAdvancedSettings" class="px-5">
          {{ t('common.save') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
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
.music-feature-setting {
  margin-block-end: 1.75rem;
}

.media-settings-section + .media-settings-section {
  margin-block-start: 1.75rem;
  padding-block-start: 1.5rem;
  border-block-start: 1px solid var(--mp-border);
}
</style>
