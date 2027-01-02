import api from '@/api'
import { getMusicIndexerSites, selectMusicSites } from '@/api/configuration'
import type { MediaDataSource, Plugin, Site, Subscribe } from '@/api/types'
import { useMediaSources } from '@/composables/useMediaSources'
import { nativeChromeActive } from '@/native/layout'
import { nativePanelId } from '@/native/panel'
import type { NativePanelEntry, NativePanelSource } from '@/native/registry'
import { getNavMenus, getSettingTabs } from '@/router/i18n-menu'
import { useGlobalSettingsStore, useUserStore } from '@/stores'
import { hasLocalLibrary } from '@/utils/localLibrary'
import { canUseNativeMediaPlayback } from '@/utils/mediaPlayback'
import { isMusicEnabled } from '@/utils/musicFeature'
import {
  buildUserPermissionContext,
  filterMenusByPermission,
  hasFeaturePermission,
  hasPermission,
  PERMISSION_FEATURE,
} from '@/utils/permission'
import { matchSearchText, parseSearchQuery } from '@/utils/searchMatcher'
import type { NavMenu } from '@/@layouts/types'
import { useI18n } from 'vue-i18n'

export type MediaSearchSource = MediaDataSource
export type MediaSearchType = 'media' | 'library' | 'music' | 'collection' | 'person'
export type SiteSearchType = 'torrent' | 'subtitle' | 'music'
export type SearchScope = 'all' | 'media' | 'sites' | 'subscribe' | 'workspace'
export type RecentSearchKind = MediaSearchType | SiteSearchType | 'history' | 'shares'

export interface MediaSearchSourceOption {
  label: string
  name: string
  value: MediaSearchSource
}

export interface MediaSearchAction {
  type: MediaSearchType
  icon: string
  title: string
  description: string
}

export interface SiteSearchAction {
  type: SiteSearchType
  icon: string
  title: string
  description: string
}

export interface ScopeTabItem {
  id: SearchScope
  label: string
  count?: number
}

export interface QuickLaunchMenuItem {
  title: string
  icon: string
  to: string
  description?: string
}

interface NativeResourceSelection {
  sites: Site[]
  selected: number[]
  loading: boolean
  ready: boolean
  failed: boolean
}

const RECENT_SEARCHES_STORAGE_KEY = 'MP_RecentSearches'
const RECENT_SEARCH_META_STORAGE_KEY = 'MP_RecentSearchMeta'
const RECENT_SEARCHES_LIMIT = 8
const METADATA_REFRESH_COOLDOWN_MS = 15_000

const RECENT_KIND_ICON_MAP: Record<RecentSearchKind, string> = {
  media: 'mdi-movie-search-outline',
  library: 'mdi-database-search-outline',
  music: 'mdi-music-note-outline',
  collection: 'mdi-movie-filter-outline',
  person: 'mdi-account-search-outline',
  torrent: 'mdi-file-search-outline',
  subtitle: 'mdi-subtitles-outline',
  history: 'mdi-history',
  shares: 'mdi-share-variant-outline',
}

/**
 * 全局搜索共享状态层：统一支撑 Web 居中命令浮窗、移动端/PWA 全屏搜索与原生 App 面板契约。
 * 保持权限过滤、媒体源默认回退与原生接口行为一致，不维护第二套业务接口。
 */
export function useGlobalSearch(options: { onClose: () => void }) {
  const { t } = useI18n()
  const router = useRouter()
  const userStore = useUserStore()
  const globalSettingsStore = useGlobalSettingsStore()

  const musicEnabled = computed(isMusicEnabled)
  const userName = computed(() => userStore.userName)
  const userPermissions = computed(() => buildUserPermissionContext(userStore.superUser, userStore.permissions))

  const hasSearchPermission = computed(() => hasPermission(userPermissions.value, 'search'))
  const hasDiscoveryPermission = computed(() => hasPermission(userPermissions.value, 'discovery'))
  const hasLibraryPermission = computed(() => hasPermission(userPermissions.value, 'library'))
  const hasSubscribePermission = computed(() => hasPermission(userPermissions.value, 'subscribe'))
  const hasSharePermission = computed(() =>
    hasFeaturePermission(userPermissions.value, PERMISSION_FEATURE.SUBSCRIBE_SHARE, 'subscribe'),
  )
  const hasManagePermission = computed(() => hasPermission(userPermissions.value, 'manage'))
  const hasAdminPermission = computed(() => hasPermission(userPermissions.value, 'admin'))

  // 搜索输入与作用域状态
  const searchWord = ref<string | null>(null)
  const activeScope = ref<SearchScope>('all')
  const parsedQuery = computed(() => parseSearchQuery(searchWord.value))
  const effectiveKeyword = computed(() => parsedQuery.value.keyword)
  const hasActiveQuery = computed(() => parsedQuery.value.trimmed.length > 0)

  // Web 内嵌选站子视图与原生弹窗选站状态
  const activeView = ref<'search' | 'sites'>('search')
  const chooseSiteDialog = ref(false)
  const defaultSites = ref<number[]>([])
  const selectedSites = ref<number[]>([])
  const allSites = ref<Site[]>([])
  const siteSearchType = ref<SiteSearchType>('torrent')
  const sitePickerLoading = ref(false)
  const sitePickerFailed = ref(false)
  const sitePickerDefaults = ref<number[]>([])
  // 记录各资源类型最近一次在 Web 选站子视图中的总数/已选数，供行内摘要展示。
  const rememberedSiteCounts = reactive<Partial<Record<SiteSearchType, { selected: number; total: number }>>>({})
  // 原生页选择站点只更新摘要，确认后由页面的主按钮执行搜索。
  const nativeSiteSelection = ref<SiteSearchType | null>(null)

  // 各类搜索的媒体数据源可多选，为空数组时由后端按“基础设置-媒体搜索数据源”全局配置执行。
  const selectedMediaSearchSources = reactive<Record<MediaSearchType, MediaSearchSource[]>>({
    media: [],
    library: [],
    music: [],
    collection: [],
    person: [],
  })

  const { mediaSourceItems } = useMediaSources()
  const mediaSources = mediaSourceItems('media')
  const musicSources = mediaSourceItems('music')

  /** 将来源目录项转换为搜索来源选项，保持展示名与请求值分离。 */
  const toSearchSourceOptions = (sources: typeof mediaSources) =>
    computed<MediaSearchSourceOption[]>(() =>
      sources.value.map(source => ({
        label: source.title,
        name: source.title,
        value: source.value,
      })),
    )

  const mediaSearchSources = toSearchSourceOptions(mediaSources)
  const musicSearchSources = toSearchSourceOptions(musicSources)

  // 全局“媒体搜索数据源”配置（SEARCH_SOURCE），用于搜索框默认勾选，保证基础设置生效。
  const configuredMediaSearchSources = computed((): MediaSearchSource[] => {
    const raw = globalSettingsStore.get('SEARCH_SOURCE')
    if (!raw) return []
    return String(raw)
      .split(',')
      .map(item => item.trim() as MediaSearchSource)
      .filter(Boolean)
  })

  // 标记用户是否已手动调整过来源，手动调整后不再被全局配置覆盖。
  let sourcesTouched = false
  // 标记是否为默认勾选初始化引起的变更，避免误判为用户操作。
  let isInitializingSources = false

  // 按后端实际能力限定每类搜索可选的数据源。
  const mediaSearchSourceOptions = computed<Record<MediaSearchType, MediaSearchSourceOption[]>>(() => {
    const personSources = new Set<MediaDataSource>(['themoviedb', 'douban', 'musicbrainz'])
    return {
      media: mediaSearchSources.value,
      library: [],
      music: musicSearchSources.value,
      collection: mediaSearchSources.value.filter(source => source.value === 'themoviedb'),
      person: [...mediaSearchSources.value, ...musicSearchSources.value].filter(
        (source, index, sources) =>
          personSources.has(source.value) && sources.findIndex(item => item.value === source.value) === index,
      ),
    }
  })

  /**
   * 依据全局媒体搜索数据源配置初始化各类搜索的来源勾选；
   * 配置项不包含该类型可用来源时回退到该类型目录的首个来源。
   */
  function initializeMediaSearchSources() {
    isInitializingSources = true
    try {
      ;(['media', 'library', 'music', 'collection', 'person'] as const).forEach(searchType => {
        const configured = configuredMediaSearchSources.value.filter(source =>
          mediaSearchSourceOptions.value[searchType].some(option => option.value === source),
        )
        const firstOption = mediaSearchSourceOptions.value[searchType][0]?.value
        selectedMediaSearchSources[searchType] = configured.length > 0 || !firstOption ? configured : [firstOption]
      })
    } finally {
      isInitializingSources = false
    }
  }

  // 全局配置异步加载完成后，若用户尚未手动调整，则按配置补充一次默认勾选。
  watch(configuredMediaSearchSources, () => {
    if (!sourcesTouched) initializeMediaSearchSources()
  })

  // 用户手动改动来源后记录标记，后续全局配置再变化也不覆盖用户选择。
  watch(
    selectedMediaSearchSources,
    () => {
      if (!isInitializingSources) sourcesTouched = true
    },
    { deep: true, flush: 'sync' },
  )

  // 来源目录也可能晚于组件装载完成；仅补齐尚未被用户修改的默认选择。
  watch(
    mediaSearchSourceOptions,
    () => {
      if (!sourcesTouched) initializeMediaSearchSources()
    },
    { deep: true },
  )

  /** 切换指定媒体类型的来源多选状态，至少保留一个来源。 */
  function toggleMediaSearchSource(searchType: MediaSearchType, sourceValue: MediaSearchSource) {
    const current = selectedMediaSearchSources[searchType]
    if (current.includes(sourceValue)) {
      if (current.length <= 1) return
      selectedMediaSearchSources[searchType] = current.filter(item => item !== sourceValue)
    } else {
      selectedMediaSearchSources[searchType] = [...current, sourceValue]
    }
  }

  // 搜索项及其来源组共用同一份声明，避免显示能力与请求类型不一致。
  const mediaSearchActions = computed<MediaSearchAction[]>(() => {
    const actions: MediaSearchAction[] = [
      {
        type: 'media',
        icon: 'mdi-movie-search',
        title: t('dialog.searchBar.filmTV'),
        description: t('dialog.searchBar.filmTVDescription'),
      },
      ...(hasLibraryPermission.value && (hasLocalLibrary.value || canUseNativeMediaPlayback())
        ? [
            {
              type: 'library' as const,
              icon: 'mdi-database-search-outline',
              title: t('dialog.searchBar.mediaLibrary'),
              description: t('dialog.searchBar.librarySearch'),
            },
          ]
        : []),
      {
        type: 'music',
        icon: 'mdi-music-note-outline',
        title: t('mediaType.music'),
        description: t('music.searchDescription'),
      },
      {
        type: 'collection',
        icon: 'mdi-movie-filter',
        title: t('dialog.searchBar.collections'),
        description: t('dialog.searchBar.collectionSearch'),
      },
      {
        type: 'person',
        icon: 'mdi-account-search',
        title: t('dialog.searchBar.people'),
        description: t('dialog.searchBar.actorSearch'),
      },
    ]
    return actions.filter(action => musicEnabled.value || action.type !== 'music')
  })

  // 站点资源搜索动作列表
  const siteSearchActions = computed<SiteSearchAction[]>(() => {
    if (!hasSearchPermission.value) return []
    return [
      {
        type: 'torrent',
        icon: 'mdi-file-search-outline',
        title: t('dialog.searchBar.searchInSites'),
        description: t('dialog.searchBar.relatedResources'),
      },
      ...(musicEnabled.value
        ? [
            {
              type: 'music' as const,
              icon: 'mdi-music-box-multiple-outline',
              title: t('dialog.searchBar.searchMusicInSites'),
              description: t('dialog.searchBar.relatedMusicResources'),
            },
          ]
        : []),
      {
        type: 'subtitle',
        icon: 'mdi-subtitles-outline',
        title: t('dialog.searchBar.searchSubtitlesInSites'),
        description: t('dialog.searchBar.relatedSubtitles'),
      },
    ]
  })

  // 近期搜索词条及其类型元信息
  const recentSearches = ref<string[]>([])
  const recentSearchMeta = ref<Record<string, RecentSearchKind>>({})

  /** 检测操作系统是否为 macOS。 */
  function isMac() {
    if (typeof navigator === 'undefined') return false
    return navigator.platform.toUpperCase().includes('MAC')
  }

  const metaKey = computed(() => (isMac() ? '⌘K' : 'Ctrl K'))

  /** 将近期搜索写入本地存储；隐私模式或配额异常时退化为仅内存。 */
  function persistRecentSearches() {
    try {
      localStorage.setItem(RECENT_SEARCHES_STORAGE_KEY, JSON.stringify(recentSearches.value))
      if (Object.keys(recentSearchMeta.value).length > 0) {
        localStorage.setItem(RECENT_SEARCH_META_STORAGE_KEY, JSON.stringify(recentSearchMeta.value))
      } else {
        localStorage.removeItem(RECENT_SEARCH_META_STORAGE_KEY)
      }
    } catch (error) {
      console.warn('[SearchBar] 无法持久化近期搜索记录', error)
    }
  }

  /** 将有效关键词保存到近期搜索记录；已存在时置顶更新最近使用顺序。 */
  function saveRecentSearches(keyword: string, kind?: RecentSearchKind) {
    const normalized = keyword.trim()
    if (!normalized) return
    const next = [normalized, ...recentSearches.value.filter(item => item !== normalized)].slice(
      0,
      RECENT_SEARCHES_LIMIT,
    )
    recentSearches.value = next
    if (kind) {
      const nextMeta: Record<string, RecentSearchKind> = {}
      next.forEach(item => {
        if (item === normalized) nextMeta[item] = kind
        else if (recentSearchMeta.value[item]) nextMeta[item] = recentSearchMeta.value[item]
      })
      recentSearchMeta.value = nextMeta
    }
    persistRecentSearches()
  }

  /** 返回近期搜索词条对应的图标。 */
  function getRecentSearchIcon(keyword: string): string {
    const kind = recentSearchMeta.value[keyword]
    return kind ? RECENT_KIND_ICON_MAP[kind] : 'mdi-history'
  }

  /** 删除单条近期搜索；由标签关闭按钮触发，不应同时回填关键词。 */
  function removeRecentSearch(index: number) {
    if (index < 0 || index >= recentSearches.value.length) return
    const removed = recentSearches.value[index]
    recentSearches.value = recentSearches.value.filter((_, itemIndex) => itemIndex !== index)
    if (removed && removed in recentSearchMeta.value) {
      const nextMeta = { ...recentSearchMeta.value }
      delete nextMeta[removed]
      recentSearchMeta.value = nextMeta
    }
    persistRecentSearches()
  }

  /** 清空全部近期搜索并移除持久化记录。 */
  function clearRecentSearches() {
    recentSearches.value = []
    recentSearchMeta.value = {}
    try {
      localStorage.removeItem(RECENT_SEARCHES_STORAGE_KEY)
      localStorage.removeItem(RECENT_SEARCH_META_STORAGE_KEY)
    } catch (error) {
      console.warn('[SearchBar] 无法清除近期搜索记录', error)
    }
  }

  /** 从本地存储加载并裁剪近期搜索记录；损坏数据不应导致弹窗崩溃。 */
  function loadRecentSearches() {
    const recentSearchesStr = localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY)
    if (recentSearchesStr) {
      try {
        const parsed: unknown = JSON.parse(recentSearchesStr)
        if (Array.isArray(parsed)) {
          recentSearches.value = parsed
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .slice(0, RECENT_SEARCHES_LIMIT)
        }
      } catch (error) {
        console.warn('[SearchBar] 近期搜索记录解析失败，已忽略', error)
        recentSearches.value = []
      }
    }

    const metaStr = localStorage.getItem(RECENT_SEARCH_META_STORAGE_KEY)
    if (metaStr) {
      try {
        const parsed: unknown = JSON.parse(metaStr)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const validMeta: Record<string, RecentSearchKind> = {}
          Object.entries(parsed as Record<string, unknown>).forEach(([key, value]) => {
            if (typeof value === 'string' && value in RECENT_KIND_ICON_MAP) {
              validMeta[key] = value as RecentSearchKind
            }
          })
          recentSearchMeta.value = validMeta
        }
      } catch {
        recentSearchMeta.value = {}
      }
    }
  }

  /** 获取可参与全局搜索的导航菜单和设置入口。 */
  function getMenus(): NavMenu[] {
    const menus: NavMenu[] = []
    getNavMenus(t).forEach(
      item =>
        item &&
        menus.push({
          title: item.full_title ?? item.title,
          icon: item.icon,
          to: item.to,
          header: item.header,
          admin: item.admin,
          permission: item.permission,
          feature: item.feature,
        }),
    )
    getSettingTabs(t).forEach(
      item =>
        item &&
        menus.push({
          title: `${t('navItems.setting')} -> ${item.title}`,
          icon: item.icon,
          to: `/setting?tab=${item.tab}`,
          header: '',
          admin: true,
          permission: 'admin',
          description: item.description,
        }),
    )
    return menus
  }

  /** 空态展示的高频快捷功能入口（按权限过滤）。 */
  const quickLaunchMenus = computed<QuickLaunchMenuItem[]>(() => {
    const preferredOrder = [
      '/recommend',
      '/discover',
      '/subscribe/movie',
      '/subscribe/tv',
      '/downloading',
      '/media-library',
      '/plugins',
      '/setting',
    ]
    const permitted = filterMenusByPermission(
      getNavMenus(t)
        .filter((item): item is NonNullable<typeof item> => Boolean(item && item.to && item.title))
        .map(item => ({
          title: item.full_title ?? item.title,
          icon: item.icon,
          to: item.to,
          header: item.header,
          admin: item.admin,
          permission: item.permission,
          feature: item.feature,
        })),
      userPermissions.value,
    )

    const picked: QuickLaunchMenuItem[] = []
    const seen = new Set<string>()
    for (const path of preferredOrder) {
      const found = permitted.find(item => item.to === path)
      if (found && typeof found.to === 'string' && found.title && !seen.has(found.to)) {
        seen.add(found.to)
        picked.push({
          title: found.title,
          icon: String(found.icon || 'mdi-compass-outline'),
          to: found.to,
        })
      }
      if (picked.length >= 6) break
    }
    if (picked.length < 6) {
      for (const item of permitted) {
        if (typeof item.to !== 'string' || !item.title || seen.has(item.to)) continue
        seen.add(item.to)
        picked.push({
          title: item.title,
          icon: String(item.icon || 'mdi-apps'),
          to: item.to,
        })
        if (picked.length >= 6) break
      }
    }
    return picked
  })

  // 已安装插件与订阅缓存（按需懒加载 + 静默刷新）
  const pluginItems = ref<Plugin[]>([])
  const subscribeItems = ref<Subscribe[]>([])
  let lastMetadataFetchAt = 0
  let metadataFetchPromise: Promise<void> | null = null

  async function fetchInstalledPlugins() {
    try {
      const data = await api.get<Plugin[]>('plugin/', { params: { state: 'installed' } })
      pluginItems.value = Array.isArray(data) ? data : []
    } catch (error) {
      console.error(error)
    }
  }

  async function fetchSubscribes() {
    try {
      const data = await api.get<Subscribe[]>('subscribe/')
      subscribeItems.value = Array.isArray(data) ? data : []
    } catch (error) {
      console.error(error)
    }
  }

  async function loadUserSitePreferences() {
    try {
      const result = await api.get<{ value?: number[] }>('system/setting/public/IndexerSites')
      defaultSites.value = result?.value ?? []
    } catch (err) {
      console.error(err)
    }
  }

  /**
   * 懒加载并按冷却窗口静默刷新订阅、插件与默认站点偏好。
   * 避免页面首次挂载就发额外请求，同时保证会话期间新增订阅或插件能被搜索到。
   */
  async function refreshSearchMetadata(force = false) {
    const now = Date.now()
    if (!force && lastMetadataFetchAt > 0 && now - lastMetadataFetchAt < METADATA_REFRESH_COOLDOWN_MS) {
      return
    }
    if (metadataFetchPromise) return metadataFetchPromise

    const tasks: Promise<void>[] = []
    if (hasAdminPermission.value) tasks.push(fetchInstalledPlugins())
    if (hasSubscribePermission.value) tasks.push(fetchSubscribes())
    if (hasSearchPermission.value) tasks.push(loadUserSitePreferences())

    if (tasks.length === 0) return

    metadataFetchPromise = Promise.all(tasks)
      .then(() => {
        lastMetadataFetchAt = Date.now()
      })
      .finally(() => {
        metadataFetchPromise = null
      })

    return metadataFetchPromise
  }

  /** 按权限、关键词及拼音首字母匹配菜单，返回按相关度排序后的列表。 */
  const matchedMenuEntries = computed(() => {
    const { prefix, keyword } = parsedQuery.value
    if (!keyword && prefix !== 'workspace') return []
    const menuItems = getMenus()
    if (!menuItems.length) return []
    const filteredMenus = filterMenusByPermission(menuItems, userPermissions.value)
    if (!keyword) {
      return filteredMenus.filter(item => Boolean(item.title && item.to)).map(item => ({ item, score: 50 }))
    }

    return filteredMenus
      .map(item => ({
        item,
        score: matchSearchText(keyword, item.title, item.description),
      }))
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score)
  })

  const matchedMenuItems = computed(() => matchedMenuEntries.value.map(entry => entry.item))

  /** 匹配的已安装插件（按相关度排序）。 */
  const matchedPluginEntries = computed(() => {
    const { prefix, keyword } = parsedQuery.value
    if (!hasAdminPermission.value) return []
    if (!keyword && prefix !== 'workspace') return []
    if (!keyword) {
      return pluginItems.value
        .filter(item => Boolean(item.plugin_name || item.plugin_desc))
        .map(item => ({ item, score: 45 }))
    }

    return pluginItems.value
      .map(item => ({
        item,
        score: matchSearchText(keyword, item.plugin_name, item.plugin_desc),
      }))
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score)
  })

  const matchedPluginItems = computed(() => matchedPluginEntries.value.map(entry => entry.item))

  /** 匹配当前用户可见的订阅，跳过尚未补全标题的记录以免中断整个搜索列表渲染。 */
  const matchedSubscribeEntries = computed(() => {
    const { prefix, keyword } = parsedQuery.value
    if (!hasSubscribePermission.value) return []
    if (!keyword && prefix !== 'subscribe') return []

    const visibleSubscribes = subscribeItems.value.filter(
      (item: Subscribe) => Boolean(item.name) && (userStore.superUser || userName.value === item.username),
    )

    if (!keyword) {
      return visibleSubscribes.map(item => ({ item, score: 50 }))
    }

    return visibleSubscribes
      .map(item => ({
        item,
        score: matchSearchText(keyword, item.name, item.type),
      }))
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score)
  })

  const matchedSubscribeItems = computed(() => matchedSubscribeEntries.value.map(entry => entry.item))

  /** 当输入前缀为 > 或高分命中功能/插件时，将站内直达提前到顶部以贴合导航意图。 */
  const shouldPrioritizeWorkspace = computed(() => {
    if (parsedQuery.value.prefix === 'workspace') return true
    if (activeScope.value !== 'all' || !effectiveKeyword.value) return false
    const topMenuScore = matchedMenuEntries.value[0]?.score ?? 0
    const topPluginScore = matchedPluginEntries.value[0]?.score ?? 0
    return Math.max(topMenuScore, topPluginScore) >= 70
  })

  // 当前生效作用域（若用户输入了快捷前缀则自动锁定到对应作用域）。
  const resolvedScope = computed<SearchScope>(() => {
    if (parsedQuery.value.prefix === 'workspace') return 'workspace'
    if (parsedQuery.value.prefix === 'subscribe') return hasSubscribePermission.value ? 'subscribe' : 'all'
    if (parsedQuery.value.prefix === 'sites') return hasSearchPermission.value ? 'sites' : 'all'
    return activeScope.value
  })

  // 顶部作用域切换胶囊列表（按权限与能力动态生成）。
  const availableScopes = computed<ScopeTabItem[]>(() => {
    const tabs: ScopeTabItem[] = [{ id: 'all', label: t('dialog.searchBar.scopeAll') }]
    if (hasDiscoveryPermission.value) {
      tabs.push({ id: 'media', label: t('dialog.searchBar.scopeMedia') })
    }
    if (hasSearchPermission.value) {
      tabs.push({ id: 'sites', label: t('dialog.searchBar.scopeSites') })
    }
    if (hasSubscribePermission.value) {
      tabs.push({
        id: 'subscribe',
        label: t('dialog.searchBar.subscriptions'),
        count: matchedSubscribeItems.value.length || undefined,
      })
    }
    const workspaceCount = matchedMenuItems.value.length + matchedPluginItems.value.length
    tabs.push({
      id: 'workspace',
      label: t('dialog.searchBar.scopeWorkspace'),
      count: workspaceCount || undefined,
    })
    return tabs
  })

  /** 按循环顺序切换作用域（供 Tab / Shift+Tab 键盘导航使用）。 */
  function cycleScope(direction: 1 | -1 = 1) {
    if (parsedQuery.value.prefix) return
    const scopes = availableScopes.value.map(item => item.id)
    if (scopes.length <= 1) return
    const currentIdx = scopes.indexOf(activeScope.value)
    const nextIdx = (currentIdx + direction + scopes.length) % scopes.length
    activeScope.value = scopes[nextIdx]
  }

  /** 返回站点搜索条目右侧的轻量站点数摘要（不额外发起站点接口请求）。 */
  function getSiteSummaryBadge(type: SiteSearchType): string {
    const remembered = rememberedSiteCounts[type]
    if (remembered && remembered.total > 0) {
      return t('dialog.searchBar.siteCountRatio', {
        selected: remembered.selected,
        total: remembered.total,
      })
    }
    if (type !== 'music' && defaultSites.value.length > 0) {
      return t('dialog.searchBar.defaultSiteCount', { count: defaultSites.value.length })
    }
    return ''
  }

  /** 查询所有启用站点，并初始化默认选择。 */
  async function queryAllSites() {
    try {
      const data: Site[] = await api.get('site/')
      allSites.value = data.filter(item => item.is_active)
      const availableIds = new Set(allSites.value.map(site => site.id))
      selectedSites.value = selectedSites.value.filter(siteId => availableIds.has(siteId))
      if (selectedSites.value.length === 0 && allSites.value.length > 0) {
        selectedSites.value = allSites.value.map((site: Site) => site.id)
      }
      sitePickerDefaults.value =
        defaultSites.value.filter(siteId => availableIds.has(siteId)).length > 0
          ? defaultSites.value.filter(siteId => availableIds.has(siteId))
          : allSites.value.map((site: Site) => site.id)
      sitePickerFailed.value = false
    } catch (error) {
      console.error(error)
      allSites.value = []
      selectedSites.value = []
      sitePickerDefaults.value = []
      sitePickerFailed.value = true
    }
  }

  /** 查询支持音乐分类的启用站点，并将默认选择收敛到可用范围。 */
  async function queryMusicSites(defaults?: number[]) {
    try {
      const data: Site[] = await api.get('site/media/music')
      allSites.value = data.filter(item => item.is_active)
      const available = allSites.value.map(site => site.id)
      selectedSites.value = defaults
        ? selectMusicSites(available, defaults)
        : selectedSites.value.filter(id => available.includes(id))
      sitePickerDefaults.value = defaults ? selectMusicSites(available, defaults) : [...selectedSites.value]
      sitePickerFailed.value = false
    } catch (error) {
      console.error(error)
      allSites.value = []
      selectedSites.value = []
      sitePickerDefaults.value = []
      sitePickerFailed.value = true
    }
  }

  /** 在 Web 浮窗内下钻打开选站子视图（不再叠第二层弹窗）。 */
  async function openWebSitePicker(type: SiteSearchType = 'torrent') {
    nativeSiteSelection.value = null
    siteSearchType.value = type
    sitePickerLoading.value = true
    sitePickerFailed.value = false
    activeView.value = 'sites'
    try {
      if (type === 'music') {
        const musicDefaults = (await getMusicIndexerSites()) ?? []
        await queryMusicSites(musicDefaults)
      } else {
        await loadUserSitePreferences()
        selectedSites.value = [...defaultSites.value]
        await queryAllSites()
      }
      rememberedSiteCounts[type] = {
        selected: selectedSites.value.length,
        total: allSites.value.length,
      }
    } catch (error) {
      console.error(error)
      allSites.value = []
      selectedSites.value = []
      sitePickerFailed.value = true
    } finally {
      sitePickerLoading.value = false
    }
  }

  /** 兼容原生面板打开站点选择弹窗。 */
  async function openSiteDialog(type: SiteSearchType = 'torrent') {
    nativeSiteSelection.value = null
    siteSearchType.value = type
    if (type === 'music') {
      try {
        await queryMusicSites((await getMusicIndexerSites()) ?? [])
      } catch (error) {
        console.error(error)
        return
      }
    } else {
      await loadUserSitePreferences()
      selectedSites.value = [...defaultSites.value]
      await queryAllSites()
    }
    chooseSiteDialog.value = true
  }

  /** 按当前搜索类型刷新站点选择列表。 */
  async function reloadSearchSites() {
    if (nativeSiteSelection.value) {
      const state = nativeResourceSelections[nativeSiteSelection.value]
      state.ready = false
      await loadNativeResourceSites(nativeSiteSelection.value)
      allSites.value = [...state.sites]
      selectedSites.value = selectedSites.value.filter(id => state.sites.some(site => site.id === id))
      return
    }
    sitePickerLoading.value = true
    sitePickerFailed.value = false
    try {
      if (siteSearchType.value === 'music') {
        await queryMusicSites((await getMusicIndexerSites()) ?? [])
      } else {
        await loadUserSitePreferences()
        selectedSites.value = [...defaultSites.value]
        await queryAllSites()
      }
    } catch (error) {
      console.error(error)
      sitePickerFailed.value = true
    } finally {
      sitePickerLoading.value = false
    }
  }

  /** 从内嵌选站子视图返回主搜索视图。 */
  function closeWebSitePicker() {
    activeView.value = 'search'
  }

  /** 原生页仅确认站点选择；Web 内嵌子视图和原生弹窗则执行对应类型站点搜索。 */
  function searchSites(sites: number[]) {
    chooseSiteDialog.value = false
    activeView.value = 'search'
    if (nativeSiteSelection.value) {
      nativeResourceSelections[nativeSiteSelection.value].selected = [...sites]
      nativeSiteSelection.value = null
      return
    }
    rememberedSiteCounts[siteSearchType.value] = {
      selected: sites.length,
      total: allSites.value.length,
    }
    if (siteSearchType.value === 'subtitle') {
      searchSubtitle(sites)
      return
    }
    if (siteSearchType.value === 'music') {
      searchMusicTorrent(sites)
      return
    }
    searchTorrent(sites)
  }

  function closeSearch() {
    activeView.value = 'search'
    options.onClose()
  }

  /** 使用当前关键词搜索站点资源。 */
  function searchTorrent(sites = defaultSites.value) {
    const keyword = effectiveKeyword.value
    if (!keyword || !hasSearchPermission.value) return
    saveRecentSearches(keyword, 'torrent')
    router.push({
      path: '/resource',
      query: {
        keyword,
        area: 'title',
        result_type: 'torrent',
        sites: sites.join(','),
      },
    })
    closeSearch()
  }

  /** 使用当前关键词搜索字幕资源。 */
  function searchSubtitle(sites = defaultSites.value) {
    const keyword = effectiveKeyword.value
    if (!keyword || !hasSearchPermission.value) return
    saveRecentSearches(keyword, 'subtitle')
    router.push({
      path: '/resource',
      query: {
        keyword,
        area: 'title',
        result_type: 'subtitle',
        sites: sites.join(','),
      },
    })
    closeSearch()
  }

  /** 使用当前关键词直接搜索站点音乐资源，不经过媒体信息识别。 */
  function searchMusicTorrent(sites?: number[]) {
    const keyword = effectiveKeyword.value
    if (!keyword || !hasSearchPermission.value) return
    saveRecentSearches(keyword, 'music')
    // 直接搜索无需站点管理权限，未指定时由后端按音乐配置选站。
    router.push({
      path: '/resource',
      query: {
        keyword,
        type: '音乐',
        area: 'title',
        result_type: 'torrent',
        ...(sites?.length ? { sites: sites.join(',') } : {}),
      },
    })
    closeSearch()
  }

  /** 按站点资源类型分发直接搜索。 */
  function runSiteSearch(type: SiteSearchType) {
    if (type === 'music') {
      searchMusicTorrent()
    } else if (type === 'subtitle') {
      searchSubtitle()
    } else {
      searchTorrent()
    }
  }

  /** 使用当前关键词搜索指定类型的媒体信息。 */
  function searchMedia(searchType: MediaSearchType) {
    const keyword = effectiveKeyword.value
    if (!keyword || !hasDiscoveryPermission.value) return
    saveRecentSearches(keyword, searchType)
    if (searchType === 'library') {
      router.push({ path: '/media-library/search', query: { query: keyword } })
      closeSearch()
      return
    }
    if (searchType === 'music') {
      const sources = selectedMediaSearchSources.music
      router.push({
        path: '/music',
        query: {
          query: keyword,
          ...(sources.length > 0 ? { media_source: sources.join(',') } : {}),
        },
      })
      closeSearch()
      return
    }
    const query: Record<string, string> = {
      title: keyword,
      type: searchType,
    }
    // 多个来源以逗号分隔传给后端，未勾选任何来源时不传，由后端按全局配置搜索。
    const sources = selectedMediaSearchSources[searchType]
    if (sources.length > 0) query.media_source = sources.join(',')
    router.push({
      path: '/browse/media/search',
      query,
    })
    closeSearch()
  }

  /** 跳转到包含当前关键词的历史记录页。 */
  function searchHistory() {
    const keyword = effectiveKeyword.value
    if (!keyword) return
    saveRecentSearches(keyword, 'history')
    router.push({
      path: '/history',
      query: {
        search: keyword,
      },
    })
    closeSearch()
  }

  /** 跳转到包含当前关键词的订阅分享页。 */
  function searchSubscribeShares() {
    const keyword = effectiveKeyword.value
    if (!keyword) return
    saveRecentSearches(keyword, 'shares')
    router.push({
      path: '/subscribe-share',
      query: {
        keyword,
      },
    })
    closeSearch()
  }

  /** 打开匹配插件的已安装详情。 */
  function showPlugin(pluginId: string) {
    router.push({
      path: '/plugins/',
      query: {
        tab: 'installed',
        id: pluginId,
      },
    })
    closeSearch()
  }

  /** 跳转到匹配的功能菜单。 */
  function goPage(to: string) {
    router.push(to)
    closeSearch()
  }

  /** 根据订阅类型跳转到对应订阅详情。 */
  function goSubscribe(subscribe: Subscribe) {
    if (subscribe.type === '电影') {
      router.push({
        path: '/subscribe/movie',
        query: {
          id: subscribe.id,
        },
      })
    } else if (subscribe.type === '音乐') {
      router.push({
        path: '/subscribe/music',
        query: {
          id: subscribe.id,
        },
      })
    } else {
      router.push({
        path: '/subscribe/tv',
        query: {
          id: subscribe.id,
        },
      })
    }
    closeSearch()
  }

  // -------------------- 原生 App 搜索投影契约（保持完全兼容） --------------------

  const nativeResourceSelections = reactive<Record<SiteSearchType, NativeResourceSelection>>({
    torrent: { sites: [], selected: [], loading: false, ready: false, failed: false },
    music: { sites: [], selected: [], loading: false, ready: false, failed: false },
    subtitle: { sites: [], selected: [], loading: false, ready: false, failed: false },
  })

  /** 站点请求按类型隔离；失败保留显式重试，不能把失败当作无站点并搜索全部。 */
  async function loadNativeResourceSites(type: SiteSearchType) {
    const state = nativeResourceSelections[type]
    if (state.loading || state.ready) return
    state.loading = true
    state.failed = false
    try {
      const [sites, preferences] = await Promise.all([
        api.get<Site[]>(type === 'music' ? 'site/media/music' : 'site/'),
        type === 'music'
          ? getMusicIndexerSites()
          : api.get<{ value?: number[] }>('system/setting/public/IndexerSites').then(result => result.value),
      ])
      state.sites = sites.filter(site => site.is_active)
      const available = new Set(state.sites.map(site => site.id))
      state.selected = (preferences ?? []).filter(id => available.has(id))
      if (!state.selected.length && (type !== 'music' || !preferences?.length)) state.selected = [...available]
      state.ready = true
    } catch (error) {
      state.failed = true
      console.error(error)
    } finally {
      state.loading = false
    }
  }

  /** 复用站点选择弹窗；各资源类型的临时选择互不覆盖，取消不写回。 */
  function openNativeSiteSelection(type: SiteSearchType) {
    const state = nativeResourceSelections[type]
    nativeSiteSelection.value = type
    siteSearchType.value = type
    allSites.value = [...state.sites]
    selectedSites.value = [...state.selected]
    chooseSiteDialog.value = true
  }

  /** 让 App 使用系统搜索框；结果、来源选择、权限与跳转均复用本 composable 状态。 */
  function nativePanel(): NativePanelSource {
    const keyword = effectiveKeyword.value
    const actions: NativePanelEntry[] = []
    if (keyword && hasDiscoveryPermission.value) {
      for (const action of mediaSearchActions.value) {
        actions.push({
          id: `media-${action.type}`,
          title: action.title,
          icon: action.icon,
          subtitle: `${t('common.search')} ${keyword}`,
          children: [
            {
              id: `run-${action.type}`,
              title: t('common.search'),
              icon: 'search',
              primary: true,
              invoke: () => searchMedia(action.type),
            },
            ...mediaSearchSourceOptions.value[action.type].map(source => ({
              id: `source-${action.type}-${source.value}`,
              title: source.label,
              selected: selectedMediaSearchSources[action.type].includes(source.value),
              keepOpen: true,
              invoke: () => toggleMediaSearchSource(action.type, source.value),
            })),
          ],
        })
      }
    }
    if (keyword && hasSearchPermission.value) {
      const resources = [
        { type: 'torrent' as const, title: t('dialog.searchBar.relatedResources'), invoke: () => searchTorrent() },
        {
          type: 'music' as const,
          title: t('dialog.searchBar.relatedMusicResources'),
          invoke: () => searchMusicTorrent(),
        },
        { type: 'subtitle' as const, title: t('dialog.searchBar.relatedSubtitles'), invoke: () => searchSubtitle() },
      ]
      actions.push(
        ...resources
          .filter(item => musicEnabled.value || item.type !== 'music')
          .map(item => ({
            id: `resource-${item.type}`,
            title: item.title,
            subtitle: `${t('common.search')} ${keyword}`,
            icon: 'search',
            children: [
              {
                id: `run-resource-${item.type}`,
                title: t('common.search'),
                icon: 'search',
                primary: true,
                invoke: item.invoke,
              },
              {
                id: `sites-${item.type}`,
                title: t('dialog.searchBar.selectSites'),
                icon: 'mdi-web',
                invoke: () => openSiteDialog(item.type),
              },
            ],
          })),
      )
    }
    if (keyword && hasSharePermission.value)
      actions.push({
        id: 'shares',
        title: t('subscribe.searchShares'),
        icon: 'mdi-share-variant',
        invoke: searchSubscribeShares,
      })
    if (keyword && hasManagePermission.value)
      actions.push({ id: 'history', title: t('navItems.history'), icon: 'mdi-history', invoke: searchHistory })
    return {
      title: t('common.search'),
      search: { text: keyword, placeholder: t('dialog.searchBar.searchPlaceholder') },
      emptyText: t('dialog.searchBar.emptySearchHint'),
      onQuery: value => {
        searchWord.value = value
        if (value?.trim()) void refreshSearchMetadata()
      },
      sections: [
        { id: 'actions', items: actions },
        {
          id: 'menus',
          title: t('dialog.searchBar.functions'),
          items: matchedMenuItems.value.slice(0, 20).map(item => ({
            id: nativePanelId('menu', item.to),
            title: item.title || '',
            subtitle: item.description,
            icon: String(item.icon || 'apps'),
            invoke: () => goPage(String(item.to)),
          })),
        },
        {
          id: 'subscriptions',
          title: t('dialog.searchBar.subscriptions'),
          items: matchedSubscribeItems.value.slice(0, 10).map(item => ({
            id: nativePanelId('subscribe', item.id),
            title: item.name || '',
            icon: 'mdi-rss',
            invoke: () => goSubscribe(item),
          })),
        },
        {
          id: 'plugins',
          title: t('dialog.searchBar.plugins'),
          items: matchedPluginItems.value.slice(0, 10).map(item => ({
            id: nativePanelId('plugin', item.id),
            title: item.plugin_name || item.id || '',
            subtitle: item.plugin_desc,
            icon: 'mdi-puzzle-outline',
            invoke: () => showPlugin(item.id ?? ''),
          })),
        },
        {
          id: 'recent',
          title: t('dialog.searchBar.recentSearches'),
          items: keyword
            ? []
            : [
                ...recentSearches.value.slice(0, RECENT_SEARCHES_LIMIT).map(item => ({
                  id: nativePanelId('recent', item),
                  title: item,
                  icon: 'mdi-history',
                  keepOpen: true,
                  invoke: () => {
                    searchWord.value = item
                  },
                })),
                ...(recentSearches.value.length > 0
                  ? [
                      {
                        id: nativePanelId('recent', 'clear-all'),
                        title: t('dialog.searchBar.clearRecentSearches'),
                        icon: 'mdi-delete-sweep-outline',
                        keepOpen: true,
                        invoke: () => clearRecentSearches(),
                      },
                    ]
                  : []),
              ],
        },
      ],
    }
  }

  /** 将现有搜索状态投影为独立页面；宿主仅切换展示分组，不维护第二套业务接口。 */
  function nativeSearchPage(): NativePanelSource {
    const keyword = effectiveKeyword.value
    const existing = nativePanel()
    const media: NativePanelEntry[] = hasDiscoveryPermission.value
      ? mediaSearchActions.value.map(action => ({
          id: `media-${action.type}`,
          title: action.title,
          icon: action.icon,
          subtitle: action.description,
          children: [
            {
              id: `run-${action.type}`,
              title: `${t('common.search')} ${action.title}`,
              icon: 'search',
              primary: true,
              enabled: Boolean(keyword),
              invoke: () => searchMedia(action.type),
            },
            ...mediaSearchSourceOptions.value[action.type].map(source => ({
              id: `source-${action.type}-${source.value}`,
              title: source.label,
              selected: selectedMediaSearchSources[action.type].includes(source.value),
              keepOpen: true,
              invoke: () => toggleMediaSearchSource(action.type, source.value),
            })),
          ],
        }))
      : []
    const resources: NativePanelEntry[] = hasSearchPermission.value
      ? (
          [
            ['torrent', t('dialog.searchBar.relatedResources')],
            ['music', t('dialog.searchBar.relatedMusicResources')],
            ['subtitle', t('dialog.searchBar.relatedSubtitles')],
          ] as const
        )
          .filter(([type]) => musicEnabled.value || type !== 'music')
          .map(([type, title]) => {
            const state = nativeResourceSelections[type]
            return {
              id: `resource-${type}`,
              title,
              icon:
                type === 'music' ? 'mdi-music-note-outline' : type === 'subtitle' ? 'mdi-subtitles-outline' : 'search',
              keepOpen: true,
              invoke: () => loadNativeResourceSites(type),
              children: [
                {
                  id: `run-resource-${type}`,
                  title: `${t('common.search')} ${title}`,
                  icon: 'search',
                  primary: true,
                  enabled: Boolean(keyword) && state.ready && state.selected.length > 0,
                  invoke: () => {
                    if (type === 'music') searchMusicTorrent(state.selected)
                    else if (type === 'subtitle') searchSubtitle(state.selected)
                    else searchTorrent(state.selected)
                  },
                },
                ...(state.ready
                  ? [
                      {
                        id: `native-sites-select-${type}`,
                        title:
                          state.sites
                            .filter(site => state.selected.includes(site.id))
                            .map(site => site.name)
                            .join('、') || t('common.noData'),
                        keepOpen: true,
                        invoke: () => openNativeSiteSelection(type),
                      },
                    ]
                  : []),
                ...(!state.ready
                  ? [
                      {
                        id: `native-sites-load-${type}`,
                        title: state.loading ? t('common.loading') : t('common.retry'),
                        subtitle: state.failed ? t('common.retry') : undefined,
                        enabled: !state.loading,
                        keepOpen: true,
                        invoke: () => loadNativeResourceSites(type),
                      },
                    ]
                  : []),
              ],
            }
          })
      : []
    return {
      ...existing,
      sections: [
        { id: 'media', title: t('common.media'), items: media },
        { id: 'resources', title: t('resource.title'), items: resources },
        {
          id: 'local',
          title: t('dialog.searchBar.functions'),
          items: existing.sections[0].items.filter(item => ['shares', 'history'].includes(item.id)),
        },
        ...existing.sections.slice(1),
      ],
    }
  }

  onMounted(() => {
    initializeMediaSearchSources()
    loadRecentSearches()
    if (nativeChromeActive.value) {
      void refreshSearchMetadata()
    }
  })

  return {
    musicEnabled,
    hasSearchPermission,
    hasDiscoveryPermission,
    hasLibraryPermission,
    hasSubscribePermission,
    hasSharePermission,
    hasManagePermission,
    hasAdminPermission,
    searchWord,
    activeScope,
    parsedQuery,
    effectiveKeyword,
    hasActiveQuery,
    resolvedScope,
    availableScopes,
    cycleScope,
    activeView,
    chooseSiteDialog,
    defaultSites,
    selectedSites,
    allSites,
    siteSearchType,
    sitePickerLoading,
    sitePickerFailed,
    sitePickerDefaults,
    nativeSiteSelection,
    selectedMediaSearchSources,
    mediaSearchSourceOptions,
    mediaSearchActions,
    siteSearchActions,
    toggleMediaSearchSource,
    recentSearches,
    metaKey,
    getRecentSearchIcon,
    saveRecentSearches,
    removeRecentSearch,
    clearRecentSearches,
    quickLaunchMenus,
    matchedMenuItems,
    matchedPluginItems,
    matchedSubscribeItems,
    shouldPrioritizeWorkspace,
    getSiteSummaryBadge,
    refreshSearchMetadata,
    openWebSitePicker,
    closeWebSitePicker,
    openSiteDialog,
    reloadSearchSites,
    searchSites,
    searchTorrent,
    searchSubtitle,
    searchMusicTorrent,
    runSiteSearch,
    searchMedia,
    searchHistory,
    searchSubscribeShares,
    showPlugin,
    goPage,
    goSubscribe,
    closeSearch,
    nativePanel,
    nativeSearchPage,
  }
}
