import type { InjectionKey } from 'vue'

/** 设置中心所有一级分类标识（4 大分组 × 12 类目）。 */
export type SettingTabId =
  | 'general'
  | 'services'
  | 'agent'
  | 'directory'
  | 'media'
  | 'site'
  | 'rule'
  | 'search'
  | 'subscribe'
  | 'messaging'
  | 'network'
  | 'maintenance'

/** 设置导航左侧分组标识。 */
export type SettingGroupId = 'core' | 'media' | 'acquisition' | 'operations'

/** 页面内区块锚点定义，用于侧栏折叠二级快速导航与搜索滚动定位。 */
export interface SettingSectionAnchor {
  id: string
  titleKey: string
  icon?: string
  /** 仅启用音乐功能时展示该锚点。 */
  musicOnly?: boolean
  /** 仅启用智能助手时展示该锚点。 */
  agentOnly?: boolean
}

/** 一级设置分类元数据定义。 */
export interface SettingTabMeta {
  tab: SettingTabId
  group: SettingGroupId
  icon: string
  titleKey: string
  descriptionKey: string
  anchors: SettingSectionAnchor[]
}

/** 左侧导航分组元数据定义。 */
export interface SettingGroupMeta {
  id: SettingGroupId
  titleKey: string
  tabs: SettingTabMeta[]
}

/** 设置项页内全局检索索引条目。 */
export interface SettingSearchEntry {
  id: string
  tab: SettingTabId
  sectionId: string
  titleKey: string
  descKey?: string
  /** 检索关键词（含中英文别称与后端环境变量名）。 */
  keywords: string[]
  /** 仅启用音乐功能时出现在检索结果中。 */
  musicOnly?: boolean
}

/** 跨设置分类跳转与高亮定位的目标参数。 */
export interface SettingJumpTarget {
  tab: SettingTabId
  sectionId?: string
  settingKey?: string
}

/** 供子设置面板调用的跨类目跳转上下文。 */
export interface SettingWorkbenchNavigation {
  navigateTo: (target: SettingJumpTarget) => void
}

/** 设置工作台跨类目跳转注入键。 */
export const SETTING_WORKBENCH_NAV_KEY: InjectionKey<SettingWorkbenchNavigation> = Symbol('setting-workbench-nav')

/** 历史路由 `?tab=` 参数到新分类标识的兼容映射。 */
export const SETTING_TAB_ALIASES: Record<string, SettingTabId> = {
  system: 'general',
  notification: 'messaging',
  interaction: 'messaging',
  advanced: 'maintenance',
}

/** 全部 12 个设置分类定义（按 4 大业务分组顺序排列）。 */
export const SETTING_TABS: SettingTabMeta[] = [
  {
    tab: 'general',
    group: 'core',
    icon: 'mdi-tune-variant',
    titleKey: 'settingTabs.general.title',
    descriptionKey: 'settingTabs.general.description',
    anchors: [
      { id: 'appearance', titleKey: 'setting.workbench.anchors.appearance', icon: 'mdi-wallpaper' },
      { id: 'security', titleKey: 'setting.workbench.anchors.security', icon: 'mdi-shield-key-outline' },
      { id: 'updates', titleKey: 'setting.workbench.anchors.updates', icon: 'mdi-update' },
      { id: 'privacy', titleKey: 'setting.workbench.anchors.privacy', icon: 'mdi-chart-box-outline' },
    ],
  },
  {
    tab: 'services',
    group: 'core',
    icon: 'mdi-server-network',
    titleKey: 'settingTabs.services.title',
    descriptionKey: 'settingTabs.services.description',
    anchors: [
      { id: 'downloaders', titleKey: 'setting.system.downloaders', icon: 'mdi-download-network-outline' },
      { id: 'media-servers', titleKey: 'setting.system.mediaServers', icon: 'mdi-server-outline' },
      { id: 'local-library', titleKey: 'localLibrary.title', icon: 'mdi-play-box-multiple-outline' },
    ],
  },
  {
    tab: 'agent',
    group: 'core',
    icon: 'mdi-robot-outline',
    titleKey: 'settingTabs.agent.title',
    descriptionKey: 'settingTabs.agent.description',
    anchors: [
      { id: 'agent-overview', titleKey: 'setting.workbench.anchors.agentOverview', icon: 'mdi-toggle-switch-outline' },
      { id: 'agent-model', titleKey: 'setting.workbench.anchors.agentModel', icon: 'mdi-brain', agentOnly: true },
      {
        id: 'agent-multimodal',
        titleKey: 'setting.workbench.anchors.agentMultimodal',
        icon: 'mdi-microphone-outline',
        agentOnly: true,
      },
      {
        id: 'agent-automation',
        titleKey: 'setting.workbench.anchors.agentAutomation',
        icon: 'mdi-auto-fix',
        agentOnly: true,
      },
    ],
  },
  {
    tab: 'directory',
    group: 'media',
    icon: 'mdi-folder-cog-outline',
    titleKey: 'settingTabs.directory.title',
    descriptionKey: 'settingTabs.directory.description',
    anchors: [
      { id: 'storage', titleKey: 'setting.directory.storage', icon: 'mdi-harddisk' },
      { id: 'directories', titleKey: 'setting.directory.directory', icon: 'mdi-folder-multiple-outline' },
      { id: 'rename', titleKey: 'setting.workbench.anchors.rename', icon: 'mdi-form-textbox' },
      { id: 'transfer-engine', titleKey: 'setting.workbench.anchors.transferEngine', icon: 'mdi-swap-horizontal' },
    ],
  },
  {
    tab: 'media',
    group: 'media',
    icon: 'mdi-movie-open-cog-outline',
    titleKey: 'settingTabs.media.title',
    descriptionKey: 'settingTabs.media.description',
    anchors: [
      { id: 'media-modules', titleKey: 'setting.system.mediaGroups.modules.title', icon: 'mdi-puzzle-outline' },
      {
        id: 'media-recognition',
        titleKey: 'setting.system.mediaGroups.recognition.title',
        icon: 'mdi-text-box-search-outline',
      },
      { id: 'media-sources', titleKey: 'setting.workbench.anchors.mediaSources', icon: 'mdi-database-outline' },
      { id: 'media-scraping', titleKey: 'setting.scraping.title', icon: 'mdi-image-multiple-outline' },
      { id: 'media-music', titleKey: 'setting.system.mediaGroups.music.title', icon: 'mdi-music', musicOnly: true },
      {
        id: 'media-lyrics',
        titleKey: 'setting.system.mediaGroups.lyrics.title',
        icon: 'mdi-text-box-multiple-outline',
        musicOnly: true,
      },
    ],
  },
  {
    tab: 'site',
    group: 'acquisition',
    icon: 'mdi-web',
    titleKey: 'settingTabs.site.title',
    descriptionKey: 'settingTabs.site.description',
    anchors: [
      { id: 'site-sync', titleKey: 'setting.site.siteSync', icon: 'mdi-cloud-sync-outline' },
      { id: 'site-options', titleKey: 'setting.site.siteOptions', icon: 'mdi-tune' },
      { id: 'site-reset', titleKey: 'setting.site.siteReset', icon: 'mdi-delete-alert-outline' },
    ],
  },
  {
    tab: 'rule',
    group: 'acquisition',
    icon: 'mdi-filter-variant',
    titleKey: 'settingTabs.rule.title',
    descriptionKey: 'settingTabs.rule.description',
    anchors: [
      { id: 'custom-rules', titleKey: 'setting.rule.customRules', icon: 'mdi-filter-plus-outline' },
      { id: 'rule-groups', titleKey: 'setting.rule.priorityRuleGroups', icon: 'mdi-layers-outline' },
      { id: 'download-rules', titleKey: 'setting.rule.downloadRules', icon: 'mdi-priority-high' },
    ],
  },
  {
    tab: 'search',
    group: 'acquisition',
    icon: 'mdi-magnify',
    titleKey: 'settingTabs.search.title',
    descriptionKey: 'settingTabs.search.description',
    anchors: [
      { id: 'search-basic', titleKey: 'setting.search.basicSettings', icon: 'mdi-database-search' },
      { id: 'search-sites', titleKey: 'setting.search.downloadSite', icon: 'mdi-web' },
      { id: 'search-music-sites', titleKey: 'setting.search.musicSite', icon: 'mdi-music-note', musicOnly: true },
    ],
  },
  {
    tab: 'subscribe',
    group: 'acquisition',
    icon: 'mdi-rss',
    titleKey: 'settingTabs.subscribe.title',
    descriptionKey: 'settingTabs.subscribe.description',
    anchors: [
      { id: 'subscribe-basic', titleKey: 'setting.subscribe.basicSettings', icon: 'mdi-cog-outline' },
      { id: 'subscribe-sites', titleKey: 'setting.subscribe.subscribeSites', icon: 'mdi-rss' },
      { id: 'subscribe-music-sites', titleKey: 'setting.subscribe.musicSite', icon: 'mdi-music-note', musicOnly: true },
    ],
  },
  {
    tab: 'messaging',
    group: 'operations',
    icon: 'mdi-message-processing-outline',
    titleKey: 'settingTabs.messaging.title',
    descriptionKey: 'settingTabs.messaging.description',
    anchors: [
      { id: 'messaging-channels', titleKey: 'channelSettings.connectionTitle', icon: 'mdi-connection' },
      {
        id: 'messaging-aggregation',
        titleKey: 'setting.workbench.anchors.messagingAggregation',
        icon: 'mdi-bell-badge-outline',
      },
      {
        id: 'messaging-templates',
        titleKey: 'setting.notification.templateConfigTitle',
        icon: 'mdi-file-code-outline',
      },
      { id: 'messaging-scope', titleKey: 'setting.notification.scope', icon: 'mdi-account-check-outline' },
      { id: 'messaging-schedule', titleKey: 'setting.notification.sendTime', icon: 'mdi-clock-outline' },
    ],
  },
  {
    tab: 'network',
    group: 'operations',
    icon: 'mdi-shield-lock-outline',
    titleKey: 'settingTabs.network.title',
    descriptionKey: 'settingTabs.network.description',
    anchors: [
      { id: 'network-proxy', titleKey: 'setting.workbench.anchors.networkProxy', icon: 'mdi-earth' },
      { id: 'network-doh', titleKey: 'setting.system.dohEnable', icon: 'mdi-dns' },
      { id: 'network-security', titleKey: 'setting.workbench.anchors.networkSecurity', icon: 'mdi-shield-check' },
    ],
  },
  {
    tab: 'maintenance',
    group: 'operations',
    icon: 'mdi-database-cog-outline',
    titleKey: 'settingTabs.maintenance.title',
    descriptionKey: 'settingTabs.maintenance.description',
    anchors: [
      { id: 'maintenance-backup', titleKey: 'setting.system.dbBackupManagement', icon: 'mdi-database-clock-outline' },
      { id: 'maintenance-cleanup', titleKey: 'setting.workbench.anchors.maintenanceCleanup', icon: 'mdi-broom' },
      { id: 'maintenance-log', titleKey: 'setting.system.log', icon: 'mdi-text-box-outline' },
      { id: 'maintenance-lab', titleKey: 'setting.workbench.anchors.maintenanceLab', icon: 'mdi-flask-outline' },
    ],
  },
]

const SETTING_TAB_MAP = new Map<SettingTabId, SettingTabMeta>(SETTING_TABS.map(item => [item.tab, item]))

/** 导航分组顺序与成员映射。 */
export const SETTING_GROUPS: SettingGroupMeta[] = [
  {
    id: 'core',
    titleKey: 'setting.workbench.groups.core',
    tabs: SETTING_TABS.filter(item => item.group === 'core'),
  },
  {
    id: 'media',
    titleKey: 'setting.workbench.groups.media',
    tabs: SETTING_TABS.filter(item => item.group === 'media'),
  },
  {
    id: 'acquisition',
    titleKey: 'setting.workbench.groups.acquisition',
    tabs: SETTING_TABS.filter(item => item.group === 'acquisition'),
  },
  {
    id: 'operations',
    titleKey: 'setting.workbench.groups.operations',
    tabs: SETTING_TABS.filter(item => item.group === 'operations'),
  },
]

/** 将路由 query 或历史别名规范化为有效的设置分类 ID。 */
export function resolveSettingTab(value: unknown): SettingTabId | null {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string') return null
  const normalized = raw.trim()
  if (!normalized) return null
  if (Object.prototype.hasOwnProperty.call(SETTING_TAB_ALIASES, normalized)) {
    return SETTING_TAB_ALIASES[normalized]
  }
  return SETTING_TAB_MAP.has(normalized as SettingTabId) ? (normalized as SettingTabId) : null
}

/** 根据分类 ID 获取元数据。 */
export function getSettingTabMeta(tab: string): SettingTabMeta {
  return SETTING_TAB_MAP.get(tab as SettingTabId) ?? SETTING_TABS[0]
}

/** 按当前功能开关过滤指定分类下可见的二级区块锚点。 */
export function getVisibleSettingAnchors(
  tab: SettingTabId,
  options: { musicEnabled: boolean; aiAgentEnabled: boolean },
): SettingSectionAnchor[] {
  return getSettingTabMeta(tab).anchors.filter(anchor => {
    if (anchor.musicOnly && !options.musicEnabled) return false
    if (anchor.agentOnly && !options.aiAgentEnabled) return false
    return true
  })
}

/** 全站设置项页内搜索索引，覆盖所有分类、卡片和关键环境变量名。 */
export const SETTING_SEARCH_INDEX: SettingSearchEntry[] = [
  // 1. 常规设置
  {
    id: 'APP_DOMAIN',
    tab: 'general',
    sectionId: 'appearance',
    titleKey: 'setting.system.appDomain',
    descKey: 'setting.system.appDomainHint',
    keywords: ['APP_DOMAIN', 'domain', '域名', 'passkey', '通行密钥'],
  },
  {
    id: 'WALLPAPER',
    tab: 'general',
    sectionId: 'appearance',
    titleKey: 'setting.system.wallpaper',
    descKey: 'setting.system.wallpaperHint',
    keywords: [
      'WALLPAPER',
      'WALLPAPER_ROTATION_INTERVAL',
      'WALLPAPER_IMAGE_URL',
      'CUSTOMIZE_WALLPAPER_API_URL',
      '壁纸',
      '轮换',
    ],
  },
  {
    id: 'API_TOKEN',
    tab: 'general',
    sectionId: 'security',
    titleKey: 'setting.system.apiToken',
    descKey: 'setting.system.apiTokenHint',
    keywords: ['API_TOKEN', 'token', '令牌', '密钥'],
  },
  {
    id: 'AUXILIARY_AUTH_ENABLE',
    tab: 'general',
    sectionId: 'security',
    titleKey: 'setting.system.auxAuthEnable',
    descKey: 'setting.system.auxAuthEnableHint',
    keywords: ['AUXILIARY_AUTH_ENABLE', 'auth', '辅助认证', '登录'],
  },
  {
    id: 'GITHUB_TOKEN',
    tab: 'general',
    sectionId: 'security',
    titleKey: 'setting.system.githubToken',
    descKey: 'setting.system.githubTokenHint',
    keywords: ['GITHUB_TOKEN', 'github', 'oauth', 'pat', '限流'],
  },
  {
    id: 'MOVIEPILOT_AUTO_UPDATE',
    tab: 'general',
    sectionId: 'updates',
    titleKey: 'setting.system.moviePilotAutoUpdate',
    descKey: 'setting.system.moviePilotAutoUpdateHint',
    keywords: [
      'MOVIEPILOT_AUTO_UPDATE',
      'MOVIEPILOT_UPDATE_DEV',
      'AUTO_UPDATE_RESOURCE',
      '更新',
      '版本',
      'dev',
      '站点资源',
    ],
  },
  {
    id: 'COMMUNITY_MEDALS_ENABLE',
    tab: 'general',
    sectionId: 'privacy',
    titleKey: 'setting.system.communityMedalsEnable',
    descKey: 'setting.system.communityMedalsEnableHint',
    keywords: [
      'COMMUNITY_MEDALS_ENABLE',
      'SUBSCRIBE_STATISTIC_SHARE',
      'PLUGIN_STATISTIC_SHARE',
      'USAGE_STATISTIC_SHARE',
      'WORKFLOW_STATISTIC_SHARE',
      '勋章',
      '统计',
      '隐私',
      '分享',
    ],
  },
  // 2. 下载与媒体服务
  {
    id: 'Downloaders',
    tab: 'services',
    sectionId: 'downloaders',
    titleKey: 'setting.system.downloaders',
    descKey: 'setting.system.downloadersDesc',
    keywords: ['Downloaders', 'qbittorrent', 'transmission', 'rtorrent', '下载器'],
  },
  {
    id: 'MediaServers',
    tab: 'services',
    sectionId: 'media-servers',
    titleKey: 'setting.system.mediaServers',
    descKey: 'setting.system.mediaServersDesc',
    keywords: ['MediaServers', 'emby', 'jellyfin', 'plex', 'navidrome', '飞牛', '极影视', '绿联', '媒体服务器'],
  },
  {
    id: 'LocalLibrary',
    tab: 'services',
    sectionId: 'local-library',
    titleKey: 'localLibrary.title',
    descKey: 'localLibrary.subtitle',
    keywords: ['local-libraries', '本地媒体库', '播放', '索引'],
  },
  // 3. 智能助手
  {
    id: 'AI_AGENT_ENABLE',
    tab: 'agent',
    sectionId: 'agent-overview',
    titleKey: 'setting.system.aiAgentEnable',
    descKey: 'setting.system.aiAgentSectionDesc',
    keywords: [
      'AI_AGENT_ENABLE',
      'AI_AGENT_GLOBAL',
      'AI_AGENT_VERBOSE',
      'AI_AGENT_HIDE_ENTRY',
      'AI_AGENT_PET',
      'AI_AGENT_OUTPUT_LANGUAGE',
      'AI_AGENT_JOB_INTERVAL',
      'AI_AGENT_KNOWLEDGE_ENABLE',
      '智能助手',
      'agent',
      'ai',
      '形象',
      '定时唤醒',
      '中心知识',
    ],
  },
  {
    id: 'LLM_PROVIDER',
    tab: 'agent',
    sectionId: 'agent-model',
    titleKey: 'setting.system.llmProvider',
    descKey: 'setting.system.llmModelHint',
    keywords: [
      'LLM_PROVIDER',
      'LLM_MODEL',
      'LLM_API_KEY',
      'LLM_BASE_URL',
      'LLM_API_PROTOCOL',
      'LLM_THINKING_LEVEL',
      'LLM_WEB_SEARCH_MODE',
      'LLM_MAX_CONTEXT_TOKENS',
      'LLM_TEMPERATURE',
      'LLM_USE_PROXY',
      'LLM_USER_AGENT',
      'llm',
      'deepseek',
      'openai',
      '思考',
      '温度',
      '联网搜索',
    ],
  },
  {
    id: 'LLM_SUPPORT_AUDIO_INPUT',
    tab: 'agent',
    sectionId: 'agent-multimodal',
    titleKey: 'setting.workbench.anchors.agentMultimodal',
    descKey: 'setting.system.llmSupportAudioInputHint',
    keywords: [
      'LLM_SUPPORT_IMAGE_INPUT',
      'LLM_SUPPORT_AUDIO_INPUT',
      'LLM_SUPPORT_AUDIO_OUTPUT',
      'AUDIO_INPUT_PROVIDER',
      'AUDIO_OUTPUT_PROVIDER',
      '语音',
      '音频',
      '图片输入',
      'tts',
      'stt',
      '多模态',
    ],
  },
  {
    id: 'AI_AGENT_MCP',
    tab: 'agent',
    sectionId: 'agent-automation',
    titleKey: 'setting.system.aiAgentMcpTitle',
    descKey: 'setting.system.aiAgentMcpDialogDesc',
    keywords: [
      'mcp',
      'AI_AGENT_RETRY_TRANSFER',
      'AI_RECOMMEND_ENABLED',
      'AI_RECOMMEND_USER_PREFERENCE',
      '智能接管',
      '智能推荐',
      '外部工具',
    ],
  },
  // 4. 存储与目录
  {
    id: 'Storages',
    tab: 'directory',
    sectionId: 'storage',
    titleKey: 'setting.directory.storage',
    descKey: 'setting.directory.storageDesc',
    keywords: ['Storages', '网盘', '本地存储', '115', '阿里云盘', 'smb', 'alist', '存储'],
  },
  {
    id: 'Directories',
    tab: 'directory',
    sectionId: 'directories',
    titleKey: 'setting.directory.directory',
    descKey: 'setting.directory.directoryDesc',
    keywords: ['Directories', 'classification', '下载目录', '媒体库目录', '自动分类', '二级分类'],
  },
  {
    id: 'RENAME_FORMAT',
    tab: 'directory',
    sectionId: 'rename',
    titleKey: 'setting.workbench.anchors.rename',
    descKey: 'setting.directory.movieRenameFormatHint',
    keywords: ['MOVIE_RENAME_FORMAT', 'TV_RENAME_FORMAT', 'MUSIC_RENAME_FORMAT', '重命名', 'jinja2', '模板'],
  },
  {
    id: 'TRANSFER_THREADS',
    tab: 'directory',
    sectionId: 'transfer-engine',
    titleKey: 'setting.system.transferThreads',
    descKey: 'setting.system.transferThreadsHint',
    keywords: [
      'TRANSFER_THREADS',
      'TRANSFER_MAX_FAILED_RETRIES',
      'TRANSFER_COPY_TRY_REFLINK',
      'MONITOR_NETWORK_FAST_MODE',
      'MountedLocalDiskDeleteEmptyDirs',
      '整理线程',
      '重试',
      'reflink',
      '写时复制',
      '空目录',
      '快速监控',
    ],
  },
  {
    id: 'FS_PROXY_ENABLED',
    tab: 'directory',
    sectionId: 'transfer-engine',
    titleKey: 'setting.system.fsProxyEnabled',
    descKey: 'setting.system.fsProxyEnabledHint',
    keywords: [
      'FS_PROXY_ENABLED',
      'FS_PROXY_TIMEOUT',
      'FS_PROXY_STALL_TIMEOUT',
      'fuse',
      'cd2',
      'clouddrive',
      '文件操作隔离',
      '超时',
    ],
  },
  // 5. 媒体与刮削
  {
    id: 'MUSIC_ENABLE',
    tab: 'media',
    sectionId: 'media-modules',
    titleKey: 'setting.system.musicEnable',
    descKey: 'setting.system.musicEnableHint',
    keywords: ['MUSIC_ENABLE', 'MUSIC_SITE_ACCESS_ENABLE', 'MODULE_ENABLE', '音乐功能', '媒体模块', '模块开关'],
  },
  {
    id: 'SCRAP_SOURCE',
    tab: 'media',
    sectionId: 'media-recognition',
    titleKey: 'setting.directory.scrapSource',
    descKey: 'setting.directory.scrapSourceHint',
    keywords: [
      'SCRAP_SOURCE',
      'TMDB_LOCALE',
      'SCRAP_FOLLOW_TMDB',
      'RECOGNIZE_PLUGIN_FIRST',
      'MEDIA_RECOGNIZE_SHARE',
      'META_CACHE_EXPIRE',
      'GLOBAL_IMAGE_CACHE',
      '识别',
      '刮削数据源',
      '缓存',
      '图片缓存',
    ],
  },
  {
    id: 'TMDB_API_DOMAIN',
    tab: 'media',
    sectionId: 'media-sources',
    titleKey: 'setting.workbench.anchors.mediaSources',
    descKey: 'setting.system.tmdbApiDomainHint',
    keywords: [
      'TMDB_API_DOMAIN',
      'TMDB_API_KEY',
      'TMDB_IMAGE_DOMAIN',
      'BANGUMI_PROXY_ENABLE',
      'BANGUMI_API_DOMAIN',
      'BANGUMI_IMAGE_DOMAIN',
      'FANART_ENABLE',
      'FANART_IMAGE_DOMAIN',
      'FANART_LANG',
      'tmdb',
      'bangumi',
      'fanart',
      '数据源',
    ],
  },
  {
    id: 'ScrapingPanel',
    tab: 'media',
    sectionId: 'media-scraping',
    titleKey: 'setting.scraping.title',
    descKey: 'setting.scraping.description',
    keywords: [
      'ScrapingSwitchs',
      'ScrapingArtwork',
      'TMDB_SCRAP_ORIGINAL_IMAGE',
      'SCRAP_IMAGE_ALIAS',
      'SCRAP_4K_BACKGROUND',
      'SCRAP_SEASON_IMAGE_TO_ROOT',
      '刮削',
      '海报',
      '背景图',
      'nfo',
      '4k',
      '无字',
      '命名',
    ],
  },
  {
    id: 'MUSIC_METADATA',
    tab: 'media',
    sectionId: 'media-music',
    titleKey: 'setting.system.mediaGroups.music.title',
    descKey: 'setting.workbench.sections.mediaMusicDesc',
    keywords: [
      'ACOUSTID_API_KEY',
      'THEAUDIODB_API_KEY',
      'MUSIC_TRACK_MATCH',
      'MUSIC_CUE_ENABLE',
      'MUSIC_LOCAL_COVER_ENABLE',
      'MUSIC_COVER_PROXY',
      'MUSIC_METADATA_TO_SIMPLIFIED',
      'MUSIC_ARTIST_CANONICAL_NAME',
      'MUSIC_ARTIST_NAME_FALLBACK',
      'MUSIC_RELEASE_REGION_PRIORITY',
      'MUSIC_RELEASE_SCRIPT_PRIORITY',
      'musicbrainz',
      'acoustid',
      'cue',
      '音乐元数据',
    ],
    musicOnly: true,
  },
  {
    id: 'LYRICS_SERVICE',
    tab: 'media',
    sectionId: 'media-lyrics',
    titleKey: 'setting.system.mediaGroups.lyrics.title',
    descKey: 'setting.workbench.sections.mediaLyricsDesc',
    keywords: [
      'LRCLIB_BASE_URL',
      'AMLL_BASE_URL',
      'LYRICS_BATCH_TIMEOUT',
      'LYRICS_PROVIDER_RETRY_MAX_WAIT',
      'MUSIC_LYRICS_TO_SIMPLIFIED',
      'lrclib',
      'amll',
      '歌词',
    ],
    musicOnly: true,
  },
  // 6. 站点
  {
    id: 'COOKIECLOUD',
    tab: 'site',
    sectionId: 'site-sync',
    titleKey: 'setting.site.siteSync',
    descKey: 'setting.site.siteSyncDesc',
    keywords: [
      'COOKIECLOUD_HOST',
      'COOKIECLOUD_KEY',
      'COOKIECLOUD_PASSWORD',
      'COOKIECLOUD_INTERVAL',
      'COOKIECLOUD_ENABLE_LOCAL',
      'COOKIECLOUD_BLACKLIST',
      'cookiecloud',
      '站点同步',
    ],
  },
  {
    id: 'SITE_OPTIONS',
    tab: 'site',
    sectionId: 'site-options',
    titleKey: 'setting.site.siteOptions',
    descKey: 'setting.site.siteOptionsDesc',
    keywords: [
      'SITEDATA_REFRESH_INTERVAL',
      'SEARCH_RESOURCE_PAGES',
      'BROWSER_EMULATION',
      'OCR_HOST',
      'FLARESOLVERR_URL',
      'SITE_USER_AGENT',
      'SITE_MESSAGE',
      'ocr',
      'flaresolverr',
      'cloakbrowser',
      '验证码',
      'ua',
    ],
  },
  {
    id: 'SITE_RESET',
    tab: 'site',
    sectionId: 'site-reset',
    titleKey: 'setting.site.siteReset',
    descKey: 'setting.site.siteResetDesc',
    keywords: ['reset', '重置站点'],
  },
  // 7. 资源规则
  {
    id: 'CUSTOM_RULES',
    tab: 'rule',
    sectionId: 'custom-rules',
    titleKey: 'setting.rule.customRules',
    descKey: 'setting.rule.customRulesDesc',
    keywords: ['CustomFilterRules', '自定义规则', '过滤'],
  },
  {
    id: 'RULE_GROUPS',
    tab: 'rule',
    sectionId: 'rule-groups',
    titleKey: 'setting.rule.priorityRuleGroups',
    descKey: 'setting.rule.priorityRuleGroupsDesc',
    keywords: ['UserFilterRuleGroups', '规则组', '优先级', '冲突检查'],
  },
  {
    id: 'TORRENTS_PRIORITY',
    tab: 'rule',
    sectionId: 'download-rules',
    titleKey: 'setting.rule.downloadRules',
    descKey: 'setting.rule.downloadRulesDesc',
    keywords: ['TorrentsPriority', '下载规则', '做种', '优先'],
  },
  // 8. 搜索与下载
  {
    id: 'SEARCH_BASIC',
    tab: 'search',
    sectionId: 'search-basic',
    titleKey: 'setting.search.basicSettings',
    descKey: 'setting.search.basicSettingsDesc',
    keywords: [
      'SEARCH_SOURCE',
      'SearchFilterRuleGroups',
      'TORRENT_TAG',
      'SEARCH_MULTIPLE_NAME',
      'DOWNLOAD_SUBTITLE',
      '标签',
      '字幕',
      '多名称',
    ],
  },
  {
    id: 'INDEXER_SITES',
    tab: 'search',
    sectionId: 'search-sites',
    titleKey: 'setting.search.downloadSite',
    descKey: 'setting.search.downloadSiteDesc',
    keywords: ['IndexerSites', 'MusicIndexerSites', '搜索站点'],
  },
  // 9. 订阅
  {
    id: 'SUBSCRIBE_BASIC',
    tab: 'subscribe',
    sectionId: 'subscribe-basic',
    titleKey: 'setting.subscribe.basicSettings',
    descKey: 'setting.subscribe.basicSettingsDesc',
    keywords: [
      'SUBSCRIBE_MODE',
      'SUBSCRIBE_RSS_INTERVAL',
      'SUBSCRIBE_SEARCH',
      'SUBSCRIBE_SEARCH_INTERVAL',
      'LOCAL_EXISTS_SEARCH',
      'SubscribeFilterRuleGroups',
      'BestVersionFilterRuleGroups',
      'SubscribeSearchStrategy',
      '洗版',
      'rss',
      '订阅模式',
    ],
  },
  {
    id: 'RSS_SITES',
    tab: 'subscribe',
    sectionId: 'subscribe-sites',
    titleKey: 'setting.subscribe.subscribeSites',
    descKey: 'setting.subscribe.subscribeSitesDesc',
    keywords: ['RssSites', 'MusicRssSites', '订阅站点'],
  },
  // 10. 消息与通知
  {
    id: 'MESSAGING_CHANNELS',
    tab: 'messaging',
    sectionId: 'messaging-channels',
    titleKey: 'channelSettings.connectionTitle',
    descKey: 'channelSettings.connectionDescription',
    keywords: ['Notifications', 'telegram', 'wechat', 'slack', 'synology', 'vocechat', '消息渠道', '机器人', '授权'],
  },
  {
    id: 'TRANSFER_NOTIFICATION_AGGREGATION',
    tab: 'messaging',
    sectionId: 'messaging-aggregation',
    titleKey: 'setting.workbench.anchors.messagingAggregation',
    descKey: 'setting.system.transferSuccessNotificationAggregationHint',
    keywords: [
      'TRANSFER_SUCCESS_NOTIFICATION_AGGREGATION',
      'TRANSFER_FAILURE_NOTIFICATION_AGGREGATION',
      '聚合',
      '整理成功通知',
      '整理失败通知',
      '合并通知',
    ],
  },
  {
    id: 'NOTIFICATION_TEMPLATES',
    tab: 'messaging',
    sectionId: 'messaging-templates',
    titleKey: 'setting.notification.templateConfigTitle',
    descKey: 'setting.notification.templateConfigDesc',
    keywords: ['template', 'jinja2', '消息模板', '插件模板'],
  },
  {
    id: 'NOTIFICATION_SCOPE',
    tab: 'messaging',
    sectionId: 'messaging-scope',
    titleKey: 'setting.notification.scope',
    descKey: 'setting.notification.scopeDesc',
    keywords: ['NotificationSwitchs', 'NotificationSendTime', '发送范围', '发送时间', '静默时段'],
  },
  // 11. 网络与安全
  {
    id: 'PROXY_HOST',
    tab: 'network',
    sectionId: 'network-proxy',
    titleKey: 'setting.system.proxyHost',
    descKey: 'setting.system.proxyHostHint',
    keywords: ['PROXY_HOST', 'GITHUB_PROXY', 'PIP_PROXY', 'proxy', '代理', '镜像', 'github代理', 'pip代理'],
  },
  {
    id: 'DOH_ENABLE',
    tab: 'network',
    sectionId: 'network-doh',
    titleKey: 'setting.system.dohEnable',
    descKey: 'setting.system.dohEnableHint',
    keywords: ['DOH_ENABLE', 'DOH_RESOLVERS', 'DOH_DOMAINS', 'dns', 'doh'],
  },
  {
    id: 'SECURITY_IMAGE_DOMAINS',
    tab: 'network',
    sectionId: 'network-security',
    titleKey: 'setting.system.securityImageDomains',
    descKey: 'setting.system.securityImageDomainsHint',
    keywords: [
      'SECURITY_IMAGE_DOMAINS',
      'IMAGE_PROXY_ALLOWED_PRIVATE_RANGES',
      'ssrf',
      'cidr',
      '白名单',
      '安全图片域名',
      '非公网网段',
      '图片代理',
    ],
  },
  // 12. 数据与进阶
  {
    id: 'DB_BACKUP_ENABLE',
    tab: 'maintenance',
    sectionId: 'maintenance-backup',
    titleKey: 'setting.system.dbBackupManagement',
    descKey: 'setting.system.dbBackupEnableHint',
    keywords: [
      'DB_BACKUP_ENABLE',
      'DB_BACKUP_CRON',
      'DB_BACKUP_PATH',
      'DB_BACKUP_RETENTION_DAYS',
      'DB_BACKUP_MAX_COUNT',
      'DB_BACKUP_ON_UPGRADE',
      'backup',
      '数据库备份',
      '还原',
    ],
  },
  {
    id: 'DATA_CLEANUP_ENABLE',
    tab: 'maintenance',
    sectionId: 'maintenance-cleanup',
    titleKey: 'setting.system.dataCleanupEnable',
    descKey: 'setting.system.dataCleanupEnableHint',
    keywords: [
      'DATA_CLEANUP_ENABLE',
      'DATA_CLEANUP_MESSAGE_DAYS',
      'DATA_CLEANUP_DOWNLOAD_HISTORY_DAYS',
      'DATA_CLEANUP_TRANSFER_HISTORY_DAYS',
      'DATA_CLEANUP_SUBSCRIBE_HISTORY_DAYS',
      'DATA_CLEANUP_AGENT_CHAT_DAYS',
      '数据清理',
      '保留天数',
      '清空整理历史',
    ],
  },
  {
    id: 'LOG_LEVEL',
    tab: 'maintenance',
    sectionId: 'maintenance-log',
    titleKey: 'setting.system.logLevel',
    descKey: 'setting.system.logLevelHint',
    keywords: ['DEBUG', 'LOG_LEVEL', 'LOG_MAX_FILE_SIZE', 'LOG_BACKUP_COUNT', 'LOG_FILE_FORMAT', '调试模式', '日志'],
  },
  {
    id: 'PERFORMANCE_AND_DEV',
    tab: 'maintenance',
    sectionId: 'maintenance-lab',
    titleKey: 'setting.workbench.anchors.maintenanceLab',
    descKey: 'setting.system.rustAccelHint',
    keywords: [
      'BIG_MEMORY_MODE',
      'DB_WAL_ENABLE',
      'RUST_ACCEL',
      'ENCODING_DETECTION_PERFORMANCE_MODE',
      'PLUGIN_LOCAL_REPO_PATHS',
      'PLUGIN_AUTO_RELOAD',
      'API_DOCS_ENABLE',
      '大内存',
      'wal',
      'rust',
      '编码探测',
      '热加载',
      '本地插件仓库',
      'openapi',
      'api文档',
      '实验室',
    ],
  },
]
