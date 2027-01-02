<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import api, { isApiRequestCancellation, type ConnectionAwareRequestConfig } from '@/api'
import { getApiBusinessErrorMessage } from '@/api/client'
import { getPluginRatings } from '@/api/pluginRating'
import {
  changePluginSource,
  getPluginSourceOptions,
  installPluginFromSource,
  requiresExplicitPluginSourceInstall,
} from '@/api/pluginSource'
import {
  assignPluginToFolder,
  createPluginFolder,
  deletePluginFolder,
  listPluginFolders,
  removePluginFromFolder,
  replacePluginFolderMembers,
  updatePluginFolder,
} from '@/api/pluginFolders'
import type {
  Plugin,
  PluginInstallOutcome,
  PluginRating,
  PluginSourceOptions,
  PluginSourceTransition,
} from '@/api/types'
import NoDataFound from '@/components/states/NoDataFound.vue'
import { getPluginTabs } from '@/router/i18n-menu'
import { useDynamicButton, type DynamicButtonMenuItem } from '@/composables/useDynamicButton'
import { useI18n } from 'vue-i18n'
import PluginMixedSortCard from '@/components/cards/PluginMixedSortCard.vue'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import { usePWA } from '@/composables/usePWA'
import { useDynamicHeaderTab } from '@/composables/useDynamicHeaderTab'
import { useKeepAliveRefresh, type KeepAliveRefreshContext } from '@/composables/useKeepAliveRefresh'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { usePluginRuntimeStore, usePluginSidebarNavStore, useUserStore } from '@/stores'
import { resolvePluginInstallBlock } from '@/composables/usePluginInstallBlock'
import { buildUserPermissionContext, hasPermission } from '@/utils/permission'
import type { NativePanelSource } from '@/native/registry'
import { nativePanelId } from '@/native/panel'
import { nativeChromeActive } from '@/native/layout'

// 国际化
const { t } = useI18n()

const route = useRoute()
const userStore = useUserStore()
const pluginRuntimeStore = usePluginRuntimeStore()
const pluginSidebarNavStore = usePluginSidebarNavStore()

/** 用户保存的插件与文件夹混合顺序。 */
interface PluginOrderItem {
  id: string
  type: 'folder' | 'plugin'
  order: number
}

/** 插件文件夹的成员和展示配置。 */
interface PluginFolderConfig {
  plugins: string[]
  order: number
  background: string
  icon: string
  color: string
  gradient: string
  showIcon: boolean
}

type PluginFolderEntry = PluginFolderConfig | string[]
type PluginFolderMap = Record<string, PluginFolderEntry>
type PluginSortKey = 'count' | 'average_rating' | 'plugin_name' | 'plugin_author' | 'repo_url' | 'add_time'

// 市场卡片、拖拽排序和市场设置只在对应标签/操作中需要，延迟到真正使用时加载。
const Draggable = defineAsyncComponent(() => import('vuedraggable').then(module => module.default))
const PluginAppCard = defineAsyncComponent(() => import('@/components/cards/PluginAppCard.vue'))
const PluginFolderCreateDialog = defineAsyncComponent(() => import('@/components/dialog/PluginFolderCreateDialog.vue'))
const PluginMarketSettingDialog = defineAsyncComponent(
  () => import('@/components/dialog/PluginMarketSettingDialog.vue'),
)
const PluginMarketDetailDialog = defineAsyncComponent(() => import('@/components/dialog/PluginMarketDetailDialog.vue'))
const PluginSearchDialog = defineAsyncComponent(() => import('@/components/dialog/PluginSearchDialog.vue'))

// APP
// PWA模式检测
const { appMode } = usePWA()

// 当前标签
const activeTab = ref('installed')
const sortMode = ref(false)

// 获取插件标签页
const pluginTabs = computed(() => getPluginTabs(t))

// 本地插件来源显示名称
const localRepoLabel = computed(() => t('plugin.local'))

// 使用动态标签页
const { registerHeaderTab } = useDynamicHeaderTab()

// 注册动态标签页（在setup顶层立即执行）
registerHeaderTab({
  items: pluginTabs,
  modelValue: activeTab,
  appendButtons: [
    {
      icon: 'mdi-filter-multiple-outline',
      variant: 'text',
      color: computed(() =>
        installedFilter.value || hasUpdateFilter.value || enabledFilter.value ? 'primary' : 'gray',
      ),
      class: 'settings-icon-button',
      dataAttr: 'installed-filter-btn',
      panel: () => ({
        title: t('common.filter'),
        search: { text: installedFilter.value || '', placeholder: t('plugin.name') },
        onQuery: value => {
          installedFilter.value = value
        },
        sections: [
          {
            id: 'installed-filter',
            items: [
              {
                id: 'running',
                title: t('plugin.running'),
                icon: 'mdi-play-circle',
                selected: enabledFilter.value,
                invoke: toggleEnabledInstalledFilter,
              },
              {
                id: 'updates',
                title: t('plugin.hasNewVersion'),
                icon: 'mdi-arrow-up-circle',
                selected: hasUpdateFilter.value,
                invoke: toggleHasUpdateInstalledFilter,
              },
            ],
          },
        ],
      }),
      permission: 'admin',
      action: () => {
        filterInstalledPluginDialog.value = true
      },
      show: computed(() => activeTab.value === 'installed'),
    },
    {
      icon: 'mdi-sort-variant',
      variant: 'text',
      color: computed(() => (sortMode.value ? 'warning' : 'gray')),
      class: 'settings-icon-button',
      permission: 'admin',
      action: () => {
        sortMode.value = !sortMode.value
      },
      show: computed(() => activeTab.value === 'installed'),
    },
    {
      icon: 'mdi-filter-multiple-outline',
      variant: 'text',
      color: computed(() => (isFilterFormEmpty.value ? 'gray' : 'primary')),
      class: 'settings-icon-button',
      dataAttr: 'market-filter-btn',
      panel: () => nativeMarketFilterPanel(),
      permission: 'admin',
      action: () => {
        filterMarketPluginDialog.value = true
      },
      show: computed(() => activeTab.value === 'market'),
    },
    {
      icon: 'mdi-refresh',
      variant: 'text',
      color: 'gray',
      class: 'settings-icon-button',
      loading: computed(() => isMarketRefreshing.value),
      permission: 'admin',
      action: () => {
        refreshMarket()
      },
      show: computed(() => activeTab.value === 'market'),
    },
    {
      icon: 'mdi-arrow-left',
      variant: 'text',
      color: 'gray',
      class: 'settings-icon-button',
      permission: 'admin',
      action: () => {
        backToMain()
      },
      show: computed(() => activeTab.value === 'installed' && !!currentFolder.value),
    },
  ],
})

function normalizeRoutePluginId(value: unknown) {
  return typeof value === 'string' && value ? value : undefined
}

// 插件ID参数
const pluginId = ref<string | undefined>(normalizeRoutePluginId(route.query.id))
const installScrollPluginId = ref<string | null>(null)

// 当前排序字段
const activeSort = ref<PluginSortKey | null>(null)

// 插件顺序配置
const orderConfig = ref<PluginOrderItem[]>([])

// 排序选项
const sortOptions = computed<{ title: string; value: PluginSortKey }[]>(() => [
  { title: t('plugin.sort.popular'), value: 'count' },
  { title: t('plugin.sort.rating'), value: 'average_rating' },
  { title: t('plugin.sort.name'), value: 'plugin_name' },
  { title: t('plugin.sort.author'), value: 'plugin_author' },
  { title: t('plugin.sort.repository'), value: 'repo_url' },
  { title: t('plugin.sort.latest'), value: 'add_time' },
])

// 已安装插件列表
const dataList = ref<Plugin[]>([])

// 计算已安装插件的名称列表
const installedPluginNames = computed(() => {
  return dataList.value.map(item => item.plugin_name)
})

// 过滤后的已安装插件列表
const filteredDataList = ref<Plugin[]>([])

/** 市场按服务端顺序追加，已安装更新独立于筛选和当前页。 */
interface MarketPage {
  items: Plugin[]
  total: number
  revision: string
  stale: boolean
  refreshing?: boolean
  options?: { authors: string[]; labels: string[]; repos: string[]; updates: Plugin[] }
}
const marketPageSize = 20
const MARKET_REFRESH_SYNC_MAX_ROUNDS = 6
const marketList = ref<Plugin[]>([])
const marketUpdates = ref<Plugin[]>([])
const uninstalledList = computed(() => [...marketList.value, ...marketUpdates.value])
const displayUninstalledList = computed(() => marketList.value.filter(item => !installingPluginIds.value.has(item.id)))
const marketInfiniteScrollKey = ref(0)
const marketStale = ref(false)
let marketPage = 0
let marketTotal = 0
let marketRevision = ''
let marketLoading = false
let pendingAppend: Promise<boolean> | undefined
let marketFilterTimer: ReturnType<typeof setTimeout> | undefined
let marketRefreshSyncGeneration = 0
let marketRefreshSyncController: AbortController | undefined
const repositoryKeys = new Map<string, string>()

// 两个标签共用页面滚动条，切换时分别保存和恢复各自的位置。
const tabScrollPositions: Record<'installed' | 'market', number> = {
  installed: 0,
  market: 0,
}
let tabScrollRestoreGeneration = 0

// 是否刷新过
const isRefreshed = ref(false)

// 首次列表失败与真实空数组必须保持为不同状态，便于用户原地重试。
const installedLoadError = ref(false)

// APP市场是否加载完成
const isAppMarketLoaded = ref(false)

const marketLoadError = ref(false)

// 只复用当前页面最近五分钟的已加载市场页；手动刷新和配置、安装变更仍重新查询。
const MARKET_CACHE_TTL = 5 * 60 * 1000
let marketFetchedAt = Number.NEGATIVE_INFINITY
let marketInstalledKey = ''

// APP市场窗口
const PluginAppDialog = ref(false)

// 插件安装统计
const PluginStatistics = ref<{ [key: string]: number }>({})

/**
 * 安装统计的「小写插件 ID → 统计字典原始键」索引。
 *
 * 中心端按 plugin_id 字符串精确聚合，插件 ID 历史上发生过大小写变更时
 * 会留下互不匹配的旧键，导致市场页安装次数显示为 0。
 * 统计字典每次刷新会被整体替换，索引只需在键集合变化时重建一次，
 * 不必让每个卡片、每次排序比较都重新扫描全部键。
 */
const pluginStatisticKeyIndex = computed(() => {
  const index = new Map<string, string>()
  Object.keys(PluginStatistics.value).forEach(key => {
    const normalizedKey = key.toLowerCase()
    // 同一小写 ID 存在多个键时保留先出现的键，与线性扫描的匹配结果一致。
    if (!index.has(normalizedKey)) index.set(normalizedKey, key)
  })
  return index
})

/** 按插件 ID 大小写不敏感地读取安装统计。 */
function lookupPluginStatistic(pluginId: string | undefined): number {
  const key = pluginStatisticKeyIndex.value.get((pluginId || '0').toLowerCase())
  return key === undefined ? 0 : (PluginStatistics.value[key] ?? 0)
}

// 插件评分
const PluginRatings = ref<{ [key: string]: PluginRating }>({})

// 插件市场刷新状态
const isMarketRefreshing = ref(false)

const pluginRuntimeSummary = computed(() => pluginRuntimeStore.summary)
const installingPluginIds = ref(new Set<string>())
const updatingPluginIds = ref(new Set<string>())
const isPluginPageActive = ref(false)
const appliedRuntimeReconciliation = ref(0)

// 每类远程快照独立管理 writer 代际，旧请求只能完成自身 Promise，不能覆盖新状态。
let installedWriterGeneration = 0
let marketWriterGeneration = 0
let ratingWriterGeneration = 0
let statisticWriterGeneration = 0
// 搜索关键字
const keyword = ref('')

// 每一个插件的动作标识
const pluginActions: Ref<{ [key: string]: boolean }> = ref({})

// 提示框
const $toast = useToast()

let folderCreateDialogController: ReturnType<typeof openSharedDialog> | null = null
let searchDialogController: ReturnType<typeof openSharedDialog> | null = null

// 过滤表单
const filterForm = reactive({
  // 名称
  name: '' as string,
  // 作者
  author: [] as string[],
  // 标签
  label: [] as string[],
  // 插件库
  repo: [] as string[],
})

// 默认背景
const defaultGradient =
  'linear-gradient(rgba(0, 0, 0, 0.6) 0%, rgba(0, 0, 0, 0.4) 100%), linear-gradient(135deg, rgba(33, 150, 243, 0.7) 0%, rgba(33, 150, 243, 0.8) 100%)'
// 默认文件夹图标
const defaultIcon = 'mdi-folder'
// 默认文件夹颜色
const defaultColor = '#2196F3'

// 计算过滤表单是否全部为空
const isFilterFormEmpty = computed(() => {
  return (
    !filterForm.name && filterForm.author.length === 0 && filterForm.label.length === 0 && filterForm.repo.length === 0
  )
})

// 关闭插件市场过滤菜单。
function closeMarketFilterMenu() {
  filterMarketPluginDialog.value = false
}

// 选择插件市场排序项并关闭过滤菜单。
function selectMarketSort(value: PluginSortKey) {
  activeSort.value = value
  closeMarketFilterMenu()
}

// 提交插件市场关键字过滤并关闭过滤菜单。
function submitMarketNameFilter(event: KeyboardEvent) {
  if (event.isComposing) return
  closeMarketFilterMenu()
}

// 插件过滤条件
const installedFilter = ref<string | null>(null)

// 有新版本过滤条件
const hasUpdateFilter = ref(false)

// 已启用过滤条件
const enabledFilter = ref(false)

// 已安装插件过滤窗口
const filterInstalledPluginDialog = ref(false)

// 插件市场过滤窗口
const filterMarketPluginDialog = ref(false)

// 关闭已安装插件过滤菜单。
function closeInstalledFilterMenu() {
  filterInstalledPluginDialog.value = false
}

// 切换已启用插件过滤条件并关闭过滤菜单。
function toggleEnabledInstalledFilter() {
  enabledFilter.value = !enabledFilter.value
  closeInstalledFilterMenu()
}

// 切换有新版本插件过滤条件并关闭过滤菜单。
function toggleHasUpdateInstalledFilter() {
  hasUpdateFilter.value = !hasUpdateFilter.value
  closeInstalledFilterMenu()
}

// 提交已安装插件关键字过滤并关闭过滤菜单。
function submitInstalledNameFilter(event: KeyboardEvent) {
  if (event.isComposing) return
  closeInstalledFilterMenu()
}

// 作者过滤项
const authorFilterOptions = ref<string[]>([])
// 标签过滤项
const labelFilterOptions = ref<string[]>([])
// 插件库过滤项
const repoFilterOptions = ref<string[]>([])

/** 系统筛选菜单只投影当前排序和多选条件，筛选条件变化后统一重新查询首屏。 */
function nativeMarketFilterPanel(): NativePanelSource {
  const filters = (['author', 'label', 'repo'] as const).map(key => {
    const options =
      key === 'author'
        ? authorFilterOptions.value
        : key === 'label'
          ? labelFilterOptions.value
          : repoFilterOptions.value
    return {
      id: key,
      title: t(key === 'repo' ? 'plugin.repository' : `plugin.${key}`),
      children: options.map(value => ({
        id: nativePanelId(key, value),
        title: value,
        selected: filterForm[key].includes(value),
        keepOpen: true,
        invoke: () => {
          filterForm[key] = filterForm[key].includes(value)
            ? filterForm[key].filter(item => item !== value)
            : [...filterForm[key], value]
        },
      })),
    }
  })
  return {
    title: t('common.filter'),
    search: { text: filterForm.name || '', placeholder: t('plugin.name') },
    onQuery: value => {
      filterForm.name = value
    },
    sections: [
      {
        id: 'sort',
        title: t('plugin.sortTitle'),
        items: sortOptions.value.map(option => ({
          id: option.value,
          title: option.title,
          selected: (activeSort.value || 'count') === option.value,
          invoke: () => selectMarketSort(option.value),
        })),
      },
      { id: 'filters', title: t('common.filter'), items: filters.filter(item => item.children.length) },
    ],
  }
}

// 插件文件夹配置
const pluginFolders = ref<PluginFolderMap>({})

// 文件夹排序
const folderOrder = ref<string[]>([])

// 当前查看的文件夹
const currentFolder = ref('')

// 新建文件夹对话框
// 新文件夹名称
const newFolderName = ref('')

const pluginByIdMap = computed(() => new Map(dataList.value.map(plugin => [plugin.id, plugin])))
const orderValueMap = computed(() => {
  const map = new Map<string, number>()

  orderConfig.value.forEach((item, index) => {
    map.set(`${item.type || 'plugin'}:${item.id}`, item.order ?? index)
  })

  return map
})

const folderedPluginIds = computed(() => {
  const pluginIds = new Set<string>()

  Object.values(pluginFolders.value).forEach(folderData => {
    const plugins = Array.isArray(folderData) ? folderData : folderData.plugins || []
    plugins.forEach((pluginId: string) => pluginIds.add(pluginId))
  })

  return pluginIds
})

const canDragSort = computed(() => sortMode.value && activeTab.value === 'installed')
const shouldVirtualizeInstalledMainList = computed(() => !sortMode.value && !currentFolder.value)
const shouldVirtualizeInstalledFolderList = computed(() => !sortMode.value && !!currentFolder.value)
const installedScrollToIndex = computed(() => {
  if (sortMode.value || currentFolder.value) {
    return undefined
  }

  const targetPluginId = installScrollPluginId.value || pluginId.value
  if (!targetPluginId) return undefined

  const targetIndex = mixedSortList.value.findIndex(item => item.type === 'plugin' && item.id === targetPluginId)

  return targetIndex >= 0 ? targetIndex : undefined
})

// 获取文件夹内筛选后的插件
const getFilteredFolderPlugins = (folderName: string) => {
  const folderData = pluginFolders.value[folderName]
  const folderPluginIds = Array.isArray(folderData) ? folderData : folderData?.plugins || []

  // 获取文件夹内的插件并应用筛选条件
  const folderPlugins: Plugin[] = []
  folderPluginIds.forEach((pluginId: string) => {
    const plugin = pluginByIdMap.value.get(pluginId)
    if (plugin) {
      folderPlugins.push(plugin)
    }
  })

  // 应用筛选条件
  return folderPlugins.filter(plugin => {
    if (!installedFilter.value && !hasUpdateFilter.value && !enabledFilter.value) return true
    if (hasUpdateFilter.value && enabledFilter.value) {
      return plugin.has_update && plugin.state
    }
    if (hasUpdateFilter.value) return plugin.has_update
    if (enabledFilter.value) return plugin.state
    if (installedFilter.value) {
      return plugin.plugin_name?.toLowerCase().includes((installedFilter.value as string).toLowerCase())
    }
    if (installedFilter.value) {
      return plugin.plugin_name?.toLowerCase().includes((installedFilter.value as string).toLowerCase())
    }
    if (installedFilter.value) {
      return plugin.plugin_name?.toLowerCase().includes((installedFilter.value as string).toLowerCase())
    }
    return true
  })
}

// 显示的插件列表（考虑文件夹筛选）
const displayedPlugins = computed(() => {
  if (!currentFolder.value) {
    // 主列表：显示未归类的插件
    return filteredDataList.value.filter(plugin => !folderedPluginIds.value.has(plugin.id))
  } else {
    // 文件夹内：返回筛选后的插件
    return getFilteredFolderPlugins(currentFolder.value)
  }
})

// 混合排序项目类型
interface MixedSortItem {
  type: 'folder' | 'plugin'
  id: string
  data: Plugin | { name: string; pluginCount: number; config: Partial<PluginFolderConfig> }
  order: number
}

// 混合排序列表（包含文件夹和插件）
const mixedSortList = ref<MixedSortItem[]>([])

// 可拖拽的插件列表（文件夹内用）
const draggableFolderPlugins = ref<Plugin[]>([])

// 是否正在拖拽排序中
const isDraggingSortMode = ref(false)

// 显示的文件夹列表（按排序显示）
const displayedFolders = computed(() => {
  if (currentFolder.value) return [] // 在文件夹内不显示其他文件夹

  const folderNames = Object.keys(pluginFolders.value)

  // 按排序显示文件夹
  const sortedFolderNames = [...folderOrder.value].filter(name => folderNames.includes(name))
  // 添加不在排序中的新文件夹
  const unsortedFolders = folderNames.filter(name => !folderOrder.value.includes(name))
  sortedFolderNames.push(...unsortedFolders)

  return sortedFolderNames
    .map(folderName => {
      const folderData = pluginFolders.value[folderName]
      const config = Array.isArray(folderData) ? {} : folderData

      // 获取筛选后的插件数量
      const filteredPlugins = getFilteredFolderPlugins(folderName)

      return {
        name: folderName,
        pluginCount: filteredPlugins.length,
        config: config,
      }
    })
    .filter(folder => {
      // 当有筛选条件时，只显示包含筛选后插件的文件夹
      if (installedFilter.value || hasUpdateFilter.value || enabledFilter.value) {
        return folder.pluginCount > 0
      }
      return true
    })
})

// 更新混合排序列表
function updateMixedSortList() {
  if (isDraggingSortMode.value) return // 拖拽排序时跳过更新

  if (!currentFolder.value) {
    // 主列表：创建混合列表
    const items: MixedSortItem[] = []

    // 始终使用全局排序配置来创建混合列表
    const allItems: MixedSortItem[] = []

    // 添加文件夹项目
    displayedFolders.value.forEach(folder => {
      allItems.push({
        type: 'folder',
        id: folder.name,
        data: folder,
        order: orderValueMap.value.get(`folder:${folder.name}`) ?? 999,
      })
    })

    // 添加插件项目
    displayedPlugins.value.forEach(plugin => {
      allItems.push({
        type: 'plugin',
        id: plugin.id || '',
        data: plugin,
        order: orderValueMap.value.get(`plugin:${plugin.id}`) ?? 999,
      })
    })

    // 按order排序
    allItems.sort((a, b) => a.order - b.order)

    // 转换为MixedSortItem格式
    allItems.forEach((item, index) => {
      items.push({
        type: item.type,
        id: item.id,
        data: item.data,
        order: index,
      })
    })

    // 按order排序
    items.sort((a, b) => a.order - b.order)
    mixedSortList.value = items
  } else {
    // 文件夹内：只更新插件列表
    draggableFolderPlugins.value = [...displayedPlugins.value]
  }
}

// 监听相关数据变化，更新混合排序列表
watch(
  [displayedPlugins, displayedFolders, orderConfig, folderOrder, installedFilter, hasUpdateFilter, enabledFilter],
  () => {
    // 只有在非拖拽状态下才更新
    if (!isDraggingSortMode.value) {
      updateMixedSortList()
    }
  },
  {
    immediate: true,
    deep: true,
  },
)

// 监听文件夹切换，更新列表
watch(currentFolder, () => {
  // 只有在非拖拽状态下才更新
  if (!isDraggingSortMode.value) {
    updateMixedSortList()
  }
})

// 加载插件顺序
async function loadPluginOrderConfig() {
  try {
    const response = await api.get<{ value?: Array<string | Partial<PluginOrderItem>> }>('/user/config/PluginOrder')
    if (response?.value) {
      const serverData = response.value as Array<string | Partial<PluginOrderItem>>
      // 兼容服务端的旧格式和新格式
      if (serverData.length > 0 && typeof serverData[0] === 'object' && serverData[0] && 'type' in serverData[0]) {
        orderConfig.value = serverData.map((item, index) => {
          const orderItem = item as Partial<PluginOrderItem>
          return {
            id: orderItem.id || '',
            type: orderItem.type === 'folder' ? 'folder' : 'plugin',
            order: orderItem.order ?? index,
          }
        })
      } else {
        // 旧格式，转换为新格式
        orderConfig.value = serverData.map((item, index) => ({
          id: typeof item === 'string' ? item : item.id || '',
          type: 'plugin',
          order: index,
        }))
      }
    }
  } catch (error) {
    console.error('Failed to load plugin order config:', error)
    orderConfig.value = []
  }
}

/** 保存插件混合顺序，业务失败与 HTTP 失败使用同一回滚路径。 */
async function savePluginOrderConfig(items: PluginOrderItem[]) {
  await api.post('/user/config/PluginOrder', items, { feedback: 'silent' })
}

function clonePluginFolders(source: PluginFolderMap = pluginFolders.value): PluginFolderMap {
  return Object.fromEntries(
    Object.entries(source).map(([name, folder]) => [
      name,
      Array.isArray(folder) ? [...folder] : { ...folder, plugins: [...folder.plugins] },
    ]),
  )
}

interface FolderStateSnapshot {
  currentFolder: string
  folderOrder: string[]
  folders: PluginFolderMap
}

/** 捕获一次文件夹写操作开始前的完整本地快照。 */
function captureFolderState(): FolderStateSnapshot {
  return {
    currentFolder: currentFolder.value,
    folderOrder: [...folderOrder.value],
    folders: clonePluginFolders(),
  }
}

function restoreFolderState(snapshot: FolderStateSnapshot) {
  pluginFolders.value = clonePluginFolders(snapshot.folders)
  folderOrder.value = [...snapshot.folderOrder]
  currentFolder.value = snapshot.currentFolder
}

/** 多个持久化事实发生部分提交时，按服务端快照重建排序状态。 */
async function reloadPersistedOrderingState() {
  await loadPluginOrderConfig()
  await loadPluginFolders()
  sortPluginOrder()
}

/** 文件夹增量写失败后优先读取服务端，校准失败时才恢复本地快照。 */
async function reloadPluginFoldersAfterFailure(snapshot: FolderStateSnapshot) {
  if (!(await loadPluginFolders(true))) {
    restoreFolderState(snapshot)
  }
}

// 按order的顺序对插件进行排序
function sortPluginOrder() {
  if (!orderConfig.value) {
    return
  }
  if (dataList.value.length === 0) {
    return
  }
  // PluginOrder 是用户级展示顺序，未配置的插件保留后端持久化安装清单顺序。
  dataList.value.sort((a, b) => {
    const aIndex = orderValueMap.value.get(`plugin:${a.id}`) ?? Number.MAX_SAFE_INTEGER
    const bIndex = orderValueMap.value.get(`plugin:${b.id}`) ?? Number.MAX_SAFE_INTEGER

    return aIndex - bIndex
  })
}

// 保存混合排序
async function saveMixedSortOrder() {
  const folderSnapshot = captureFolderState()
  const previousOrder = orderConfig.value.map(item => ({ ...item }))
  const previousFilteredData = [...filteredDataList.value]

  try {
    // 分离文件夹和插件，并记录它们的全局排序位置
    const newFolderOrder: string[] = []
    const newPluginOrder: Plugin[] = []
    const globalOrder: { type: 'folder' | 'plugin'; id: string; order: number }[] = []

    mixedSortList.value.forEach((item, index) => {
      globalOrder.push({
        type: item.type,
        id: item.id,
        order: index,
      })

      if (item.type === 'folder') {
        newFolderOrder.push(item.id)
      } else if (item.type === 'plugin') {
        newPluginOrder.push(item.data as Plugin)
      }
    })

    // 更新文件夹排序并设置order属性
    folderOrder.value = newFolderOrder
    newFolderOrder.forEach((folderName, index) => {
      if (pluginFolders.value[folderName]) {
        // 找到该文件夹在全局排序中的位置
        const globalOrderItem = globalOrder.find(item => item.type === 'folder' && item.id === folderName)
        const folderData = pluginFolders.value[folderName]
        if (!Array.isArray(folderData)) {
          folderData.order = globalOrderItem ? globalOrderItem.order : index
        }
      }
    })

    // 添加文件夹中的插件到插件列表末尾
    Object.values(pluginFolders.value).forEach(folderData => {
      const plugins = Array.isArray(folderData) ? folderData : folderData.plugins || []
      plugins.forEach((id: string) => {
        const folderPlugin = pluginByIdMap.value.get(id)
        if (folderPlugin && !newPluginOrder.find(p => p.id === id)) {
          newPluginOrder.push(folderPlugin)
        }
      })
    })

    // 更新插件列表
    filteredDataList.value = newPluginOrder

    // 保存插件排序配置（包含全局排序信息）
    const orderObj = globalOrder.map(item => ({
      id: item.id,
      type: item.type,
      order: item.order,
    }))
    orderConfig.value = orderObj

    // 保存到服务端
    await savePluginOrderConfig(orderObj)
  } catch (error) {
    console.error(error)
    restoreFolderState(folderSnapshot)
    orderConfig.value = previousOrder
    filteredDataList.value = previousFilteredData
    $toast.error(t('plugin.operationFailed'))
  } finally {
    // 清除拖拽标志
    isDraggingSortMode.value = false

    // 在清除拖拽标志后更新混合排序列表显示
    updateMixedSortList()
  }
}

// 保存文件夹内插件顺序
async function saveFolderPluginOrder() {
  if (!currentFolder.value) return

  const folderSnapshot = captureFolderState()
  const previousOrder = orderConfig.value.map(item => ({ ...item }))
  let orderPersisted = false

  try {
    // 更新文件夹内插件顺序
    const folderData = pluginFolders.value[currentFolder.value]
    if (folderData) {
      const newPluginIds = draggableFolderPlugins.value.map(plugin => plugin.id)
      const previousFolderData = folderSnapshot.folders[currentFolder.value]
      const expectedPluginIds = Array.isArray(previousFolderData)
        ? [...previousFolderData]
        : [...(previousFolderData?.plugins || [])]

      if (Array.isArray(folderData)) {
        // 旧格式，直接替换数组
        pluginFolders.value[currentFolder.value] = newPluginIds
      } else {
        // 新格式，更新plugins字段
        folderData.plugins = newPluginIds
      }

      // 更新全局排序配置中文件夹内插件的顺序
      const folderOrderItem = orderConfig.value.find(item => item.type === 'folder' && item.id === currentFolder.value)
      const folderGlobalOrder = folderOrderItem?.order ?? 999

      // 为文件夹内的插件分配连续的order值
      newPluginIds.forEach((pluginId, index) => {
        const existingItem = orderConfig.value.find(item => item.type === 'plugin' && item.id === pluginId)
        if (existingItem) {
          existingItem.order = folderGlobalOrder + 0.1 + index * 0.01 // 使用小数确保在文件夹后面
        } else {
          orderConfig.value.push({
            id: pluginId,
            type: 'plugin',
            order: folderGlobalOrder + 0.1 + index * 0.01,
          })
        }
      })

      // 保存全局排序配置
      await savePluginOrderConfig(orderConfig.value)
      orderPersisted = true

      // 只条件替换当前文件夹成员，避免覆盖其他文件夹和展示配置。
      await replacePluginFolderMembers(currentFolder.value, newPluginIds, expectedPluginIds)
    }
  } catch (error) {
    console.error(error)
    if (orderPersisted) {
      await reloadPersistedOrderingState()
    } else {
      restoreFolderState(folderSnapshot)
      orderConfig.value = previousOrder
    }
    $toast.error(t('plugin.operationFailed'))
  } finally {
    // 清除拖拽标志
    isDraggingSortMode.value = false
    updateMixedSortList()
  }
}

/** 将插件市场运行时字段转换为可安全比较的文本。 */
function normalizeMarketText(value: unknown) {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

/** 仓库菜单显示短名称，提交筛选时保留服务端返回的完整仓库标识。 */
function applyMarketOptions(options: NonNullable<MarketPage['options']>) {
  authorFilterOptions.value = options.authors
  labelFilterOptions.value = options.labels
  repositoryKeys.clear()
  for (const repo of options.repos) {
    const title =
      repo === 'local://'
        ? localRepoLabel.value
        : repo.replace(/^https:\/\/(github.com|raw.githubusercontent.com)\//, '')
    repositoryKeys.set(repositoryKeys.has(title) ? repo : title, repo)
  }
  repoFilterOptions.value = [...repositoryKeys.keys()]
  marketUpdates.value = options.updates
}

// 关闭插件市场窗口
function pluginDialogClose() {
  PluginAppDialog.value = false
}

/** 安装或更新插件；仅首次安装定位新卡片，更新保留用户当前的浏览位置。 */
async function installPlugin(
  item: Plugin,
  releaseVersion?: string,
  repoUrl?: string,
  inspectedSourceOptions?: PluginSourceOptions,
) {
  const pluginId = item?.id
  if (!pluginId || installingPluginIds.value.has(pluginId)) {
    return
  }
  const isUpdate = Boolean(item.installed)

  // 安装/更新前的统一兜底判据：运行时不兼容优先于主程序版本不兼容，与卡片和弹窗保持一致
  const installBlock = resolvePluginInstallBlock(item)
  if (!releaseVersion && installBlock) {
    $toast.error(installBlock.message || t(installBlock.fallbackKey))
    return
  }

  installingPluginIds.value = new Set([...installingPluginIds.value, pluginId])
  if (isUpdate) updatingPluginIds.value = new Set([...updatingPluginIds.value, pluginId])

  /** 释放插件级事务占位，供来源检查退出和请求结束时共用。 */
  const releaseInstallReservation = () => {
    const pending = new Set(installingPluginIds.value)
    pending.delete(pluginId)
    installingPluginIds.value = pending
    const updating = new Set(updatingPluginIds.value)
    updating.delete(pluginId)
    updatingPluginIds.value = updating
  }

  let useExplicitSource = false
  let useSourceChange = false
  let sourceChangeRevision: number | undefined
  try {
    const sourceOptions = inspectedSourceOptions || (await getPluginSourceOptions(pluginId))
    const sourceRequiresExplicitInstall =
      sourceOptions.selection_status === 'conflict' ||
      (sourceOptions.selection_status === 'incomplete' && requiresExplicitPluginSourceInstall(sourceOptions, isUpdate))
    if (sourceRequiresExplicitInstall && !repoUrl) {
      releaseInstallReservation()
      openPluginMarketDetail(item)
      return
    }
    if (repoUrl) {
      // 上层确认的仓库必须属于同一来源快照，避免用户选择在安装事务中被静默丢弃。
      const selectedCandidate = sourceOptions.candidates.find(candidate => candidate.repo_url === repoUrl)
      if (!selectedCandidate) {
        releaseInstallReservation()
        $toast.error(t('plugin.selectSourceRequired'))
        openPluginMarketDetail(item)
        return
      }
      // 本地候选通过普通安装入口传递 local://；只有在线候选需要显式
      // 来源准入，避免把本地路径误当成在线绑定请求。
      useExplicitSource = selectedCandidate.source_type !== 'local'
      const boundSourceKey = sourceOptions.identity?.trusted_source_key
      if (
        selectedCandidate.source_type !== 'local' &&
        Boolean(boundSourceKey) &&
        selectedCandidate.source_key !== boundSourceKey
      ) {
        useSourceChange = true
        sourceChangeRevision = sourceOptions.identity?.revision
      }
    } else if (['unavailable', 'incomplete'].includes(sourceOptions.selection_status)) {
      releaseInstallReservation()
      $toast.error(sourceOptions.selection_reason || t('plugin.sourceUnavailable'))
      return
    }
  } catch (error) {
    console.error(error)
    // 候选查询失败时仍由安装 Gateway 执行最终来源准入，避免只读接口故障扩大为安装停机。
  }

  const wasInMarket = uninstalledList.value.some(plugin => plugin.id === pluginId)
  if (wasInMarket) removeInstalledPluginFromMarket(pluginId)

  const previousIndex = dataList.value.findIndex(plugin => plugin.id === item.id)
  const previousPlugin = previousIndex >= 0 ? dataList.value[previousIndex] : undefined
  // 已安装插件由独立的 updating 状态展示进度，保留原卡片的顺序和运行状态，
  // 避免更新期间因重新插入卡片或启用筛选而改变当前列表与滚动位置。
  if (!isUpdate) {
    sortMode.value = false
    currentFolder.value = ''
    filterMarketPluginDialog.value = false
    installedFilter.value = null
    hasUpdateFilter.value = false
    enabledFilter.value = false
    tabScrollPositions.installed = 0
    installScrollPluginId.value = pluginId
    dataList.value = [
      ...dataList.value.filter(plugin => plugin.id !== pluginId),
      {
        ...item,
        installed: true,
        state: false,
        runtime_status: undefined,
      },
    ]
    activeTab.value = 'installed'
  }
  pluginDialogClose()

  try {
    let outcome: PluginInstallOutcome | null
    if (useSourceChange && repoUrl && sourceChangeRevision !== undefined) {
      outcome = await changePluginSource(pluginId, {
        repo_url: repoUrl,
        expected_revision: sourceChangeRevision,
        release_version: releaseVersion,
      })
    } else if (useExplicitSource && repoUrl) {
      outcome = await installPluginFromSource(pluginId, {
        repo_url: repoUrl,
        release_version: releaseVersion,
        force: Boolean(item?.has_update || releaseVersion),
      })
    } else {
      outcome = await api.get<PluginInstallOutcome | null>(`plugin/install/${pluginId}`, {
        params: {
          release_version: releaseVersion,
          force: item?.has_update || Boolean(releaseVersion),
          ...(repoUrl ? { repo_url: repoUrl } : {}),
        },
        // 安装事务跨页面继续完成，切换路由不能中断等待结果。
        feedback: 'silent',
        skipNavigationCancellation: true,
      })
    }
    const toastKey = isUpdate ? 'plugin.updateSuccess' : 'plugin.installSuccess'
    const restartToastKey = isUpdate ? 'plugin.updateRestartRequired' : 'plugin.installRestartRequired'
    const toast = t(outcome?.restart_required ? restartToastKey : toastKey, { name: item?.plugin_name })
    if (outcome?.restart_required) $toast.warning(toast)
    else $toast.success(toast)
    if (userStore.superUser) void pluginRuntimeStore.refreshNow()
    await fetchInstalledPlugins({ silent: true })
    await pluginSidebarNavStore.ensureSidebarNav(true)
    // 首次安装成功后定位新插件；更新完成时尊重用户在等待期间选择的新位置。
    if (!isUpdate) {
      activeTab.value = 'installed'
      currentFolder.value = ''
      installedFilter.value = null
      hasUpdateFilter.value = false
      enabledFilter.value = false
      await nextTick()
      if (installScrollPluginId.value === pluginId) installScrollPluginId.value = null
    }
  } catch (error) {
    releaseInstallReservation()
    if (!isUpdate) {
      const nextData = dataList.value.filter(plugin => plugin.id !== pluginId)
      if (previousPlugin) nextData.splice(Math.min(previousIndex, nextData.length), 0, previousPlugin)
      dataList.value = nextData
      if (installScrollPluginId.value === pluginId) installScrollPluginId.value = null
    }
    if (wasInMarket) restorePluginToMarket(item)
    console.error(error)
    $toast.error(
      t(isUpdate ? 'plugin.updateFailed' : 'plugin.installFailed', {
        name: item?.plugin_name,
        message: getApiBusinessErrorMessage(error) || (error instanceof Error ? error.message : ''),
      }),
    )
    // 列表校准不能延迟失败反馈，网络异常时也要立即告诉用户安装事务已回滚。
    void fetchInstalledPlugins({ silent: true })
  } finally {
    releaseInstallReservation()
  }
}

/** 在已安装卡片上执行仓库绑定或换仓，并复用插件级安装状态。 */
async function transitionPluginSource(item: Plugin, transition: PluginSourceTransition) {
  const pluginId = item.id
  if (!pluginId || installingPluginIds.value.has(pluginId)) return

  installingPluginIds.value = new Set([...installingPluginIds.value, pluginId])
  updatingPluginIds.value = new Set([...updatingPluginIds.value, pluginId])
  try {
    let outcome: PluginInstallOutcome | null
    if (transition.action === 'bind') {
      outcome = await installPluginFromSource(pluginId, {
        repo_url: transition.repo_url,
        force: true,
      })
    } else {
      outcome = await changePluginSource(pluginId, {
        repo_url: transition.repo_url,
        expected_revision: transition.expected_revision,
      })
    }
    const toastKey = transition.action === 'bind' ? 'plugin.sourceBindSuccess' : 'plugin.sourceChangeSuccess'
    const restartToastKey =
      transition.action === 'bind' ? 'plugin.installRestartRequired' : 'plugin.sourceChangeRestartRequired'
    const toast = t(outcome?.restart_required ? restartToastKey : toastKey, { name: item.plugin_name })
    if (outcome?.restart_required) $toast.warning(toast)
    else $toast.success(toast)
    if (userStore.superUser) void pluginRuntimeStore.refreshNow()
    await fetchInstalledPlugins({ silent: true })
    await pluginSidebarNavStore.ensureSidebarNav(true)
  } catch (error) {
    console.error(error)
    $toast.error(
      t(transition.action === 'bind' ? 'plugin.sourceBindFailed' : 'plugin.sourceChangeFailed', {
        name: item.plugin_name,
        message: getApiBusinessErrorMessage(error) || t('common.serverConnectionFailed'),
      }),
    )
    void fetchInstalledPlugins({ silent: true })
  } finally {
    const pending = new Set(installingPluginIds.value)
    pending.delete(pluginId)
    installingPluginIds.value = pending
    const updating = new Set(updatingPluginIds.value)
    updating.delete(pluginId)
    updatingPluginIds.value = updating
  }
}

/** 打开未安装插件的市场详情，确认后才进入安装流程。 */
function openPluginMarketDetail(item: Plugin) {
  openSharedDialog(
    PluginMarketDetailDialog,
    {
      plugin: item,
      count: lookupPluginStatistic(item.id),
      installHandler: (releaseVersion?: string, repoUrl?: string, sourceOptions?: PluginSourceOptions) =>
        installPlugin(item, releaseVersion, repoUrl, sourceOptions),
    },
    {
      install: pluginInstalled,
    },
    { closeOn: ['close', 'install', 'update:modelValue'] },
  )
}

// 打开插件搜索结果
function openPlugin(item: Plugin) {
  if (item.installed === true) {
    // 已安装插件继续进入对应的插件操作面板。
    pluginActions.value[item.id || '0'] = true
  } else {
    openPluginMarketDetail(item)
  }
  closeSearchDialog()
}

// 关闭插件搜索窗口
function closeSearchDialog() {
  resetSearch()
  searchDialogController?.close()
  searchDialogController = null
}

// 过滤插件
const filterPlugins = computed(() => {
  const all_list = [...dataList.value, ...displayUninstalledList.value]
  const normalizedKeyword = normalizeMarketText(keyword.value).toLowerCase()
  return all_list.filter((item: Plugin) => {
    // 需要忽略大小写
    return (
      !normalizedKeyword ||
      normalizeMarketText(item.plugin_name).toLowerCase().includes(normalizedKeyword) ||
      normalizeMarketText(item.plugin_desc).toLowerCase().includes(normalizedKeyword)
    )
  })
})

// 获取插件列表数据
async function fetchInstalledPlugins(context: KeepAliveRefreshContext = {}): Promise<boolean> {
  const generation = ++installedWriterGeneration
  if (!context.silent || !isRefreshed.value) {
    installedLoadError.value = false
  }

  try {
    const installedPlugins: Plugin[] = await api.get('plugin/', {
      params: {
        state: 'installed',
      },
    })
    if (generation !== installedWriterGeneration) return false

    const previousById = new Map([...uninstalledList.value, ...dataList.value].map(plugin => [plugin.id, plugin]))
    const mergedPlugins = installedPlugins.map(plugin => {
      const previous = previousById.get(plugin.id)
      const isRuntimePlaceholder = plugin.plugin_name === plugin.id && !plugin.plugin_version
      return {
        ...(previous || {}),
        ...plugin,
        ...(isRuntimePlaceholder && previous
          ? {
              plugin_name: previous.plugin_name,
              plugin_desc: previous.plugin_desc,
              plugin_icon: previous.plugin_icon,
              plugin_version: previous.plugin_version,
              plugin_author: previous.plugin_author,
              author_url: previous.author_url,
              repo_url: previous.repo_url,
            }
          : {}),
      }
    })
    const serverIds = new Set(mergedPlugins.map(plugin => plugin.id))
    const optimisticPlugins = dataList.value.filter(
      plugin => installingPluginIds.value.has(plugin.id) && !serverIds.has(plugin.id),
    )
    mergeRatingsIntoPlugins(mergedPlugins)
    dataList.value = [...mergedPlugins, ...optimisticPlugins]
    mergeMarketMetadataIntoInstalled()
    // 排序
    sortPluginOrder()
    isRefreshed.value = true
    installedLoadError.value = false
    return true
  } catch (error) {
    console.error(error)
    if (generation === installedWriterGeneration && !isRefreshed.value) {
      installedLoadError.value = true
    }
    return false
  }
}

/** 运行态变化在市场页发生时延后应用，回到已安装列表后再补一次快照。 */
async function reconcileInstalledRuntime(): Promise<void> {
  const reconciliation = pluginRuntimeStore.reconciliation
  if (reconciliation <= appliedRuntimeReconciliation.value) return

  const refreshed = await fetchInstalledPlugins({ silent: true })
  if (refreshed && reconciliation === pluginRuntimeStore.reconciliation) {
    appliedRuntimeReconciliation.value = reconciliation
  }
}

function isPluginRuntimeSettling(pluginId: string) {
  if (installingPluginIds.value.has(pluginId)) return true
  if (pluginRuntimeSummary.value?.ready !== false) return false
  const plugin = dataList.value.find(item => item.id === pluginId)
  return ['source_missing', 'dependency_pending', 'ready'].includes(plugin?.runtime_status || '')
}

/** 响应全局入口的目标插件参数，并复用卡片既有的详情打开契约。 */
async function revealRoutePlugin() {
  const targetPluginId = pluginId.value
  if (!targetPluginId) return

  activeTab.value = 'installed'
  currentFolder.value = ''
  installedFilter.value = null
  hasUpdateFilter.value = false
  enabledFilter.value = false
  installScrollPluginId.value = targetPluginId
  await nextTick()

  const plugin = dataList.value.find(item => item.id === targetPluginId)
  if (plugin) plugin.page_open = true
}

/** 将市场更新元数据投影到当前已安装快照。 */
function mergeMarketMetadataIntoInstalled() {
  const marketById = new Map(
    uninstalledList.value.filter(plugin => plugin.has_update).map(plugin => [plugin.id, plugin]),
  )
  dataList.value.forEach(plugin => {
    const marketPlugin = marketById.get(plugin.id)
    plugin.has_update = Boolean(marketPlugin)
    plugin.update_candidate = marketPlugin?.update_candidate ?? null
    if (!marketPlugin) return

    plugin.repo_url = marketPlugin.repo_url
    plugin.history = marketPlugin.history
    plugin.system_version = marketPlugin.system_version
    plugin.system_version_compatible = marketPlugin.system_version_compatible
    plugin.system_version_message = marketPlugin.system_version_message
    // 运行时兼容性由市场条目携带；已安装快照缺少该判据时更新按钮无法禁用，因此一并投影。
    // 服务端未返回这两个字段时保留已安装快照的原值，避免把未知误写成"兼容"。
    if (marketPlugin.runtime_compatible !== undefined) plugin.runtime_compatible = marketPlugin.runtime_compatible
    if (marketPlugin.runtime_message !== undefined) plugin.runtime_message = marketPlugin.runtime_message
  })
}

/** 安装期间隐藏对应卡片，让安装前启动的旧查询失效。 */
function removeInstalledPluginFromMarket(pluginId: string) {
  cancelMarketRefreshSync()
  marketWriterGeneration++
  pendingAppend = undefined
  marketLoading = false
  marketFetchedAt = Number.NEGATIVE_INFINITY
  marketUpdates.value = marketUpdates.value.filter(plugin => plugin.id !== pluginId)
  marketList.value = marketList.value.filter(plugin => plugin.id !== pluginId)
}

/** 回滚时只恢复对应项，不覆盖其它并发安装结果。 */
function restorePluginToMarket(plugin: Plugin) {
  const list = plugin.installed && plugin.has_update ? marketUpdates : marketList
  if (!list.value.some(item => item.id === plugin.id)) list.value = [...list.value, plugin]
}

/** 同一轮市场刷新的下载统计和评分快照，缺失项表示对应请求失败。 */
interface PluginMarketMetrics {
  statistics?: { [key: string]: number }
  ratings?: { [key: string]: PluginRating }
}

/** 已安装版本或来源变化时不能沿用上轮更新提示。 */
function getMarketInstalledKey(): string {
  return JSON.stringify(dataList.value.map(plugin => [plugin.id, plugin.plugin_version, plugin.repo_url]).sort())
}

/** 多选条件用重复参数提交，保留仓库地址和作者名中的特殊字符。 */
function marketParams() {
  return {
    keyword: filterForm.name || '',
    sort_by: activeSort.value || 'count',
    author: [...filterForm.author],
    label: [...filterForm.label],
    repo: filterForm.repo.map(value => repositoryKeys.get(value) ?? value),
  }
}

/** 取消进行中的市场后台刷新等待，避免过期筛选或离开页面后覆盖当前列表。 */
function cancelMarketRefreshSync() {
  marketRefreshSyncGeneration++
  marketRefreshSyncController?.abort()
  marketRefreshSyncController = undefined
}

/** 首屏与续页共用接口，服务端在筛选与排序之后执行分页。 */
async function requestMarket(
  params: Record<string, unknown>,
  config?: ConnectionAwareRequestConfig,
): Promise<MarketPage> {
  return api.get<MarketPage, MarketPage>('plugin/market/page', {
    ...config,
    params,
    paramsSerializer: { indexes: null },
  })
}

/** 补齐当前已展开页窗口的剩余分页，不混合不同快照版本的数据。 */
async function collectMarketPages(
  first: MarketPage,
  params: Record<string, unknown>,
  pages: number,
  isCurrent: () => boolean,
  config?: ConnectionAwareRequestConfig,
): Promise<Plugin[] | null> {
  const items = [...first.items]
  while (items.length < Math.min(first.total, pages * marketPageSize) && items.length % marketPageSize === 0) {
    const next = await requestMarket(
      { ...params, page: items.length / marketPageSize + 1, count: marketPageSize },
      config,
    )
    if (!isCurrent() || next.revision !== first.revision || !next.items.length) return null
    items.push(...next.items)
  }
  return items
}

/** 提交完整市场页快照并同步已安装卡片的更新元数据。 */
function applyMarketSnapshot(first: MarketPage, items: Plugin[], resetScroll: boolean) {
  if (!first.options) return
  const stale = Boolean(first.stale)
  const refreshing = Boolean(first.refreshing)
  mergeRatingsIntoPlugins(items)
  applyMarketOptions(first.options)
  marketList.value = items
  mergeMarketMetadataIntoInstalled()
  marketPage = Math.max(1, Math.ceil(items.length / marketPageSize))
  marketRevision = first.revision
  marketTotal = first.total
  marketStale.value = stale
  // 仍在后台刷新时暂不记入五分钟前端缓存，确保页面重新激活时能立即读取新快照。
  marketFetchedAt = stale || refreshing ? Number.NEGATIVE_INFINITY : Date.now()
  marketInstalledKey = getMarketInstalledKey()
  isAppMarketLoaded.value = true
  if (resetScroll) tabScrollPositions.market = 0
  marketInfiniteScrollKey.value++
}

/** 已有持久化快照先展示后，静默等待服务端后台刷新完成并无缝替换为最新快照。 */
async function syncRefreshedMarket(generation: number, params: Record<string, unknown>) {
  const syncGeneration = ++marketRefreshSyncGeneration
  const isCurrent = () =>
    generation === marketWriterGeneration && syncGeneration === marketRefreshSyncGeneration && isPluginPageActive.value

  for (let round = 0; round < MARKET_REFRESH_SYNC_MAX_ROUNDS; round++) {
    if (!isCurrent()) return
    const controller = new AbortController()
    marketRefreshSyncController = controller
    const requestConfig: ConnectionAwareRequestConfig = { feedback: 'silent', signal: controller.signal }
    try {
      const requestedPages = Math.max(1, marketPage)
      const count = Math.min(requestedPages, 10) * marketPageSize
      const first = await requestMarket({ ...params, page: 1, count, wait: true }, requestConfig)
      if (!isCurrent() || !first.options) return
      if (first.refreshing) continue

      const stale = Boolean(first.stale)
      const revisionChanged = first.revision !== marketRevision
      if (!revisionChanged) {
        marketStale.value = stale
        marketFetchedAt = stale ? Number.NEGATIVE_INFINITY : Date.now()
        return
      }

      const targetPages = Math.max(requestedPages, marketPage)
      const items = await collectMarketPages(first, params, targetPages, isCurrent, requestConfig)
      if (!items || !isCurrent()) return

      applyMarketSnapshot(first, items, false)
      void fillMarketViewport()
      void getPluginMarketMetrics()
      return
    } catch (error) {
      if (isApiRequestCancellation(error) || controller.signal.aborted) return
      if (isCurrent()) console.error(error)
      return
    } finally {
      if (marketRefreshSyncController === controller) marketRefreshSyncController = undefined
    }
  }
}

/** 静默刷新按最多 200 条分批恢复已展开窗口，不混合不同版本的目录。 */
async function fetchUninstalledPlugins(
  force = false,
  context: KeepAliveRefreshContext = {},
  manual = false,
): Promise<boolean> {
  const installedKey = getMarketInstalledKey()
  if (
    !force &&
    !marketLoading &&
    context.silent &&
    context.source === 'activated' &&
    isAppMarketLoaded.value &&
    installedKey === marketInstalledKey &&
    Date.now() - marketFetchedAt < MARKET_CACHE_TTL
  )
    return true
  clearTimeout(marketFilterTimer)
  cancelMarketRefreshSync()
  pendingAppend = undefined
  const generation = ++marketWriterGeneration
  const params = marketParams()
  const pages = context.silent ? Math.max(1, marketPage) : 1
  marketLoading = true
  marketFetchedAt = Number.NEGATIVE_INFINITY
  marketLoadError.value = false
  let shouldSyncRefresh = false
  try {
    const count = Math.min(pages, 10) * marketPageSize
    const first = await requestMarket({ ...params, page: 1, count, force })
    if (generation !== marketWriterGeneration || !first.options) return false
    const items = await collectMarketPages(first, params, pages, () => generation === marketWriterGeneration)
    if (!items) return false
    if (manual) {
      const metrics = await getPluginMarketMetrics(items, false)
      if (generation !== marketWriterGeneration || !metrics.statistics || !metrics.ratings) {
        if (generation === marketWriterGeneration && !isAppMarketLoaded.value) marketLoadError.value = true
        return false
      }
      PluginStatistics.value = metrics.statistics
      PluginRatings.value = metrics.ratings
      mergeRatingsIntoPlugins(dataList.value, metrics.ratings, true)
    }
    applyMarketSnapshot(first, items, !context.silent)
    shouldSyncRefresh = Boolean(first.refreshing) && !force && isPluginPageActive.value
    return true
  } catch (error) {
    if (generation === marketWriterGeneration) marketLoadError.value = true
    console.error(error)
    return false
  } finally {
    if (generation === marketWriterGeneration) {
      marketLoading = false
      void fillMarketViewport()
      if (shouldSyncRefresh) void syncRefreshedMarket(generation, params)
    }
  }
}

/** 加载插件安装统计，丢弃被新一轮刷新替代的结果。 */
async function fetchPluginStatistics(): Promise<{ [key: string]: number } | undefined> {
  const generation = ++statisticWriterGeneration
  try {
    const statistics = await api.get<Record<string, number>, Record<string, number>>('plugin/statistic')
    return generation === statisticWriterGeneration ? statistics : undefined
  } catch (error) {
    console.error(error)
    return undefined
  }
}

/** 不在 URL 中传递 ID 列表，加载完整评分后仅返回当前列表仍可接纳的快照。 */
async function fetchPluginRatings(
  plugins: Plugin[] = marketList.value,
  marketGeneration = marketWriterGeneration,
): Promise<{ [key: string]: PluginRating } | undefined> {
  const generation = ++ratingWriterGeneration
  const pluginIds = Array.from(new Set([...dataList.value, ...plugins].map(plugin => plugin.id).filter(Boolean)))
  if (pluginIds.length === 0) {
    return generation === ratingWriterGeneration ? {} : undefined
  }

  try {
    const ratings = await getPluginRatings(pluginIds)

    const currentPluginIds = Array.from(
      new Set([...dataList.value, ...plugins].map(plugin => plugin.id).filter(Boolean)),
    )
    if (
      generation !== ratingWriterGeneration ||
      marketGeneration !== marketWriterGeneration ||
      currentPluginIds.join('\0') !== pluginIds.join('\0')
    )
      return

    return ratings
  } catch (error) {
    console.error(error)
    return undefined
  }
}

/** 下载量与评分属于同一份市场指标快照，始终在同一刷新时机加载。 */
async function getPluginMarketMetrics(
  plugins: Plugin[] = marketList.value,
  commit = true,
): Promise<PluginMarketMetrics> {
  const marketGeneration = marketWriterGeneration
  const [statistics, ratings] = await Promise.all([
    fetchPluginStatistics(),
    fetchPluginRatings(plugins, marketGeneration),
  ])

  if (commit && statistics !== undefined && ratings !== undefined) {
    PluginStatistics.value = statistics
    PluginRatings.value = ratings
    mergeRatingsIntoPlugins([...dataList.value, ...uninstalledList.value, ...marketList.value], ratings, true)
  }

  return { statistics, ratings }
}

/** 新列表写入前复用最近一次评分快照，避免静默刷新期间评分闪烁。 */
function mergeRatingsIntoPlugins(
  plugins: Plugin[],
  ratings: Record<string, PluginRating> = PluginRatings.value,
  overwrite = false,
) {
  for (const plugin of plugins) {
    const pluginRating = ratings[plugin.id]
    if (!pluginRating) continue
    if (overwrite || plugin.average_rating === undefined) plugin.average_rating = pluginRating.average_rating
    if (overwrite || plugin.rating_count === undefined) plugin.rating_count = pluginRating.rating_count
    if (overwrite || plugin.user_rating === undefined) plugin.user_rating = pluginRating.user_rating
  }
}

/** 评分提交接口已返回新值，只回写当前插件，避免重新加载全部市场指标。 */
function applyPluginRating(pluginRating: PluginRating) {
  const pluginId = pluginRating.plugin_id
  if (!pluginId) return

  PluginRatings.value = {
    ...PluginRatings.value,
    [pluginId]: pluginRating,
  }

  mergeRatingsIntoPlugins(
    [...dataList.value, ...uninstalledList.value, ...marketList.value],
    {
      [pluginId]: pluginRating,
    },
    true,
  )
}

// 加载所有数据
/**
 * 依次刷新已安装列表、市场列表、统计与文件夹。
 * @param onInstalledReady 已安装列表就绪后立即执行的回调；深链打开目标插件只依赖已安装数据，不必等待远程市场请求。
 */
async function refreshData(context: KeepAliveRefreshContext = {}, onInstalledReady?: () => Promise<void>) {
  await fetchInstalledPlugins(context)
  await onInstalledReady?.()
  await fetchUninstalledPlugins(false, context)
  await getPluginMarketMetrics()
  // 重新加载文件夹配置，确保分身插件能正确显示在文件夹中
  await loadPluginFolders()
}

/** 立即废弃旧请求，输入搜索词时合并短时间内的重复查询。 */
watch(
  [filterForm, activeSort],
  () => {
    clearTimeout(marketFilterTimer)
    cancelMarketRefreshSync()
    marketWriterGeneration++
    pendingAppend = undefined
    marketLoading = true
    marketFilterTimer = setTimeout(
      () => {
        if (activeTab.value === 'market') window.scrollTo({ top: 0, behavior: 'auto' })
        void fetchUninstalledPlugins()
      },
      filterForm.name ? 180 : 0,
    )
  },
  { deep: true },
)

// 新安装了插件
async function pluginInstalled() {
  // 市场卡片和详情弹窗都可能通过 install 事件回调到这里；无论入口如何，
  // 安装成功后都必须收口到“我的插件”，避免市场列表中的其它本地候选被误认为已安装。
  activeTab.value = 'installed'
  currentFolder.value = ''
  filterMarketPluginDialog.value = false
  installedFilter.value = null
  hasUpdateFilter.value = false
  enabledFilter.value = false
  pluginDialogClose()
  await refreshData()
  await pluginSidebarNavStore.ensureSidebarNav(true)
}

// 插件市场设置完成
function marketSettingDone() {
  // 重新加载数据
  refreshData()
}

// 手动刷新插件市场
async function refreshMarket() {
  if (isMarketRefreshing.value) return

  isMarketRefreshing.value = true
  try {
    const refreshed = await fetchUninstalledPlugins(true, { silent: false, source: 'manual' }, true)
    if (!refreshed) return

    await nextTick()
    window.scrollTo({ behavior: 'auto', top: 0 })
  } catch (error) {
    console.error(error)
  } finally {
    isMarketRefreshing.value = false
  }
}

/** 重新激活时保留已展开页数。 */
async function refreshActiveTabData(context: KeepAliveRefreshContext = {}) {
  if (sortMode.value || isDraggingSortMode.value) return

  if (activeTab.value === 'market') {
    await fetchUninstalledPlugins(false, context)
    await getPluginMarketMetrics()
    return
  }

  await fetchInstalledPlugins(context)
  await fetchUninstalledPlugins(false, context)
  await getPluginMarketMetrics()
  // 文件夹配置可能在其它入口被插件操作改变，重新进入时同步一次。
  await loadPluginFolders()
}

// 监测dataList变化或installedFilter、hasUpdateFilter变化时更新filteredDataList
watch([dataList, installedFilter, hasUpdateFilter, enabledFilter], () => {
  filteredDataList.value = dataList.value.filter(item => {
    if (!installedFilter.value && !hasUpdateFilter.value && !enabledFilter.value) return true
    if (hasUpdateFilter.value && enabledFilter.value) {
      return item.has_update && item.state
    }
    if (hasUpdateFilter.value) return item.has_update
    if (enabledFilter.value) return item.state
    if (installedFilter.value) {
      return item.plugin_name?.toLowerCase().includes((installedFilter.value as string).toLowerCase())
    }
    return true
  })
})

/** 仅在市场可见且有后续页时继续读取，避免隐藏的标签页主动拉完整目录。 */
function appendMarketPage(): Promise<boolean> {
  if (pendingAppend) return pendingAppend
  const request = readNextMarketPage().finally(() => {
    if (pendingAppend === request) pendingAppend = undefined
  })
  pendingAppend = request
  return request
}

/** 合并触底与自动满屏同时触发的加载，按请求代次提交结果。 */
async function readNextMarketPage(): Promise<boolean> {
  if (
    marketLoading ||
    marketLoadError.value ||
    activeTab.value !== 'market' ||
    !isPluginPageActive.value ||
    marketPage * marketPageSize >= marketTotal
  )
    return false
  const generation = marketWriterGeneration
  marketLoading = true
  try {
    const next = await requestMarket({ ...marketParams(), page: marketPage + 1, count: marketPageSize })
    if (generation !== marketWriterGeneration) return false
    if (next.revision !== marketRevision) return await fetchUninstalledPlugins(false, { silent: true })
    marketTotal = next.total
    if (!next.items.length) {
      marketTotal = marketList.value.length
      return false
    }
    mergeRatingsIntoPlugins(next.items)
    marketList.value.push(...next.items)
    marketPage++
    return true
  } catch (error) {
    if (generation === marketWriterGeneration) marketLoadError.value = true
    console.error(error)
    return false
  } finally {
    if (generation === marketWriterGeneration) marketLoading = false
  }
}

/** 初次打开、筛选、切换标签或调整窗口后，逐页补到页面出现滚动条。 */
async function fillMarketViewport() {
  await nextTick()
  for (let i = 0; i < 12 && activeTab.value === 'market' && isPluginPageActive.value; i++) {
    const height = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight)
    if (!height || height > window.innerHeight + 2 || !(await appendMarketPage())) break
    await nextTick()
  }
}

/** 触底自动加载，筛选刷新会重挂滚动容器以解除结束状态。 */
async function loadMarketMore({ done }: { done: (status: 'ok' | 'empty' | 'loading' | 'error') => void }) {
  if (activeTab.value !== 'market') return done('empty')
  const appended = await appendMarketPage()
  done(appended ? 'ok' : 'empty')
}

onMounted(async () => {
  window.addEventListener('resize', fillMarketViewport)
  isPluginPageActive.value = true
  await loadPluginOrderConfig()
  await loadPluginFolders() // 加载文件夹配置
  // 全局入口与原生容器带目标插件进入时，已安装列表和运行时状态就绪即打开，市场列表与统计随后补齐。
  await refreshData({}, async () => {
    if (userStore.superUser) await pluginRuntimeStore.refresh()
    await revealRoutePlugin()
  })
})

useKeepAliveRefresh(refreshActiveTabData)

watch(activeTab, (newTab, oldTab) => {
  if (!oldTab || newTab === oldTab || (newTab !== 'installed' && newTab !== 'market')) return

  // 筛选菜单通过 Teleport 挂在页面外层，切换标签不会随内容窗自动关闭。
  // 这里只关闭另一个标签的浮层，保留已选筛选条件供用户切回后继续使用。
  if (newTab === 'installed') filterMarketPluginDialog.value = false
  if (newTab === 'market') filterInstalledPluginDialog.value = false

  if (oldTab === 'installed' || oldTab === 'market') {
    tabScrollPositions[oldTab] = window.scrollY
  }

  const generation = ++tabScrollRestoreGeneration
  void nextTick().then(() => {
    if (generation !== tabScrollRestoreGeneration) return
    if (newTab === 'market') void fillMarketViewport()
    window.scrollTo({ behavior: 'auto', top: tabScrollPositions[newTab] })
  })

  if (newTab === 'installed' && isPluginPageActive.value && !document.hidden) {
    void reconcileInstalledRuntime()
  }
})

watch(
  () => route.query.id,
  async value => {
    pluginId.value = normalizeRoutePluginId(value)
    if (isPluginPageActive.value) await revealRoutePlugin()
  },
)

watch(
  () => pluginRuntimeStore.reconciliation,
  () => {
    if (isPluginPageActive.value && activeTab.value === 'installed' && !document.hidden) {
      void reconcileInstalledRuntime()
    }
  },
)

onActivated(() => {
  isPluginPageActive.value = true
  if (activeTab.value === 'market') void fillMarketViewport()
  if (activeTab.value === 'installed' && !document.hidden) {
    void reconcileInstalledRuntime()
  }
})

onDeactivated(() => {
  cancelMarketRefreshSync()
  isPluginPageActive.value = false
})

onUnmounted(() => {
  cancelMarketRefreshSync()
  marketWriterGeneration++
  clearTimeout(marketFilterTimer)
  window.removeEventListener('resize', fillMarketViewport)
  isPluginPageActive.value = false
  folderCreateDialogController?.close()
  closeSearchDialog()
})

let searchTimer: ReturnType<typeof setTimeout> | undefined
let searchGeneration = 0
let searchItems: Plugin[] = []
let searchPage = 0
let searchRevision = ''
let searchBusy = false
let searchMore = false

/** 搜索弹窗单独分页，避免把市场标签的筛选条件带入全局查找。 */
function resetSearch() {
  clearTimeout(searchTimer)
  searchGeneration++
  searchBusy = false
  searchItems = []
  searchMore = true
  searchPage = 0
}

/** 先展示已安装命中，再按需追加市场结果，不拼接不同快照。 */
async function loadSearchPage() {
  if (searchBusy || !searchMore) return
  searchBusy = true
  const generation = searchGeneration
  try {
    const result = await requestMarket({ page: searchPage + 1, count: marketPageSize, keyword: keyword.value })
    if (generation !== searchGeneration) return
    if (searchPage && searchRevision !== result.revision) {
      resetSearch()
      void loadSearchPage()
      return
    }
    searchRevision = result.revision
    searchItems.push(...result.items)
    searchPage++
    searchMore = result.items.length > 0 && searchItems.length < result.total
    const installed = filterPlugins.value.filter(item => item.installed)
    searchDialogController?.updateProps({ plugins: [...installed, ...searchItems], hasMore: searchMore })
  } catch (error) {
    console.error(error)
  } finally {
    if (generation === searchGeneration) searchBusy = false
  }
}

/** 输入时先复用当前已加载的匹配项，再由服务端覆盖。 */
function scheduleSearch() {
  resetSearch()
  searchTimer = setTimeout(loadSearchPage, 180)
}

/** 打开搜索弹窗，并在关闭后废弃迟到的响应。 */
function openPluginSearchDialog() {
  searchDialogController = openSharedDialog(
    PluginSearchDialog,
    { keyword: keyword.value, plugins: filterPlugins.value },
    {
      'open-plugin': openPlugin,
      'load-more': loadSearchPage,
      close: resetSearch,
      'update:keyword': (value: string) => {
        keyword.value = value
        searchDialogController?.updateProps({ keyword: value, plugins: filterPlugins.value, hasMore: false })
        scheduleSearch()
      },
    },
    { closeOn: ['close'] },
  )
  scheduleSearch()
}

/** 打开市场设置并同步变更。 */
function openMarketSettingDialog() {
  openSharedDialog(
    PluginMarketSettingDialog,
    {},
    {
      changed: marketSettingDone,
      save: marketSettingDone,
    },
    { closeOn: ['close', 'save'] },
  )
}

const showSearchAction = computed(() => activeTab.value === 'installed' || activeTab.value === 'market')
const canAdmin = computed(() =>
  hasPermission(buildUserPermissionContext(userStore.superUser, userStore.permissions), 'admin'),
)
const showNewFolderAction = computed(() => activeTab.value === 'installed' && !currentFolder.value && canAdmin.value)
const showMarketSettingAction = computed(() => activeTab.value === 'market' && canAdmin.value)

const pluginDynamicMenuItems = computed(() => {
  if (!appMode.value) return undefined
  if (!showSearchAction.value) return undefined

  const items: DynamicButtonMenuItem[] = [
    {
      titleKey: 'plugin.searchPlugins',
      icon: 'mdi-magnify',
      permission: 'admin',
      action: openPluginSearchDialog,
    },
  ]

  if (showNewFolderAction.value) {
    items.push({
      titleKey: 'plugin.newFolder',
      icon: 'mdi-folder-plus',
      permission: 'admin',
      action: showNewFolderDialog,
    })
  }

  if (showMarketSettingAction.value) {
    items.push({
      titleKey: 'dialog.pluginMarketSetting.title',
      icon: 'mdi-store-cog',
      permission: 'admin',
      action: openMarketSettingDialog,
    })
  }

  return items.length > 1 ? items : undefined
})

useDynamicButton({
  icon: 'mdi-magnify',
  onClick: openPluginSearchDialog,
  menuItems: pluginDynamicMenuItems,
  permission: 'admin',
  show: computed(() => appMode.value && showSearchAction.value && isRefreshed.value),
})

// 获取插件文件夹配置
async function loadPluginFolders(preserveOnError = false): Promise<boolean> {
  try {
    const foldersData = await listPluginFolders()

    // 处理旧格式兼容性（array）和新格式（object with config）
    const processedFolders: Record<string, PluginFolderConfig> = {}
    const order: string[] = []

    Object.keys(foldersData).forEach(folderName => {
      const folderData = foldersData[folderName]

      if (Array.isArray(folderData)) {
        // 旧格式：直接是插件数组
        processedFolders[folderName] = {
          plugins: folderData,
          order: order.length,
          icon: defaultIcon,
          color: defaultColor,
          gradient: defaultGradient,
          background: '',
          showIcon: true,
        }
      } else if (folderData && typeof folderData === 'object') {
        // 新格式：包含配置的对象
        processedFolders[folderName] = {
          plugins: folderData.plugins || [],
          order: folderData.order ?? order.length,
          icon: folderData.icon || defaultIcon,
          color: folderData.color || defaultColor,
          gradient: folderData.gradient || defaultGradient,
          background: folderData.background || '',
          showIcon: folderData.showIcon !== undefined ? folderData.showIcon : true,
        }
      }

      order.push(folderName)
    })

    pluginFolders.value = processedFolders

    // 设置文件夹排序 - 使用全局排序配置
    const folderNames = Object.keys(processedFolders)
    folderOrder.value = folderNames.sort((a, b) => {
      const aOrder = orderValueMap.value.get(`folder:${a}`) ?? processedFolders[a].order ?? 999
      const bOrder = orderValueMap.value.get(`folder:${b}`) ?? processedFolders[b].order ?? 999

      return aOrder - bOrder
    })
    return true
  } catch (error) {
    console.error(error)
    if (!preserveOnError) {
      pluginFolders.value = {}
      folderOrder.value = []
    }
    return false
  }
}

// 创建新文件夹
async function createNewFolder() {
  const folderName = newFolderName.value.trim()
  if (!folderName) {
    $toast.error(t('plugin.folderNameEmpty'))
    return
  }

  if (pluginFolders.value[folderName]) {
    $toast.error(t('plugin.folderExists'))
    return
  }

  const snapshot = captureFolderState()

  try {
    // 直接在本地添加文件夹
    pluginFolders.value[folderName] = {
      plugins: [],
      order: folderOrder.value.length,
      icon: defaultIcon,
      color: defaultColor,
      gradient: defaultGradient,
      background: '',
      showIcon: true,
    }

    // 添加到排序列表
    folderOrder.value.push(folderName)

    // 只创建目标文件夹，展示默认值由前端兼容层负责。
    await createPluginFolder(folderName)

    folderCreateDialogController?.close()
    folderCreateDialogController = null
    newFolderName.value = ''
    $toast.success(t('plugin.folderCreateSuccess'))
  } catch (error) {
    console.error(error)
    await reloadPluginFoldersAfterFailure(snapshot)
    $toast.error(t('plugin.operationFailed'))
  }
}

// 打开文件夹
function openFolder(folderName: string) {
  currentFolder.value = folderName
}

// 返回主列表
function backToMain() {
  currentFolder.value = ''
}

// 重命名文件夹
async function renameFolder(
  oldName: string,
  newName: string,
  onComplete?: (success: boolean) => void,
): Promise<boolean> {
  const normalizedName = newName.trim()
  if (!normalizedName) {
    $toast.error(t('plugin.folderNameEmpty'))
    onComplete?.(false)
    return false
  }
  if (pluginFolders.value[normalizedName]) {
    $toast.error(t('plugin.folderExists'))
    onComplete?.(false)
    return false
  }

  const snapshot = captureFolderState()
  const previousOrder = orderConfig.value.map(item => ({ ...item }))
  let folderPersisted = false
  try {
    // 更新本地状态
    const folderData = pluginFolders.value[oldName] || { plugins: [] }
    pluginFolders.value[normalizedName] = folderData
    delete pluginFolders.value[oldName]

    // 更新排序列表
    const orderIndex = folderOrder.value.indexOf(oldName)
    if (orderIndex >= 0) {
      folderOrder.value[orderIndex] = normalizedName
    }

    // 如果正在查看该文件夹，更新当前文件夹名
    if (currentFolder.value === oldName) {
      currentFolder.value = normalizedName
    }

    const nextOrder = orderConfig.value.map(item =>
      item.type === 'folder' && item.id === oldName ? { ...item, id: normalizedName } : item,
    )
    orderConfig.value = nextOrder

    await updatePluginFolder(oldName, { new_name: normalizedName })
    folderPersisted = true
    if (nextOrder.some((item, index) => item.id !== previousOrder[index]?.id)) {
      await savePluginOrderConfig(nextOrder)
    }

    $toast.success(t('plugin.folderRenameSuccess'))
    onComplete?.(true)
    return true
  } catch (error) {
    console.error(error)
    if (folderPersisted) {
      await reloadPersistedOrderingState()
    } else {
      await reloadPluginFoldersAfterFailure(snapshot)
      orderConfig.value = previousOrder
    }
    $toast.error(t('plugin.folderRenameFailed'))
    onComplete?.(false)
    return false
  }
}

// 删除文件夹
async function deleteFolder(folderName: string) {
  const snapshot = captureFolderState()
  const previousOrder = orderConfig.value.map(item => ({ ...item }))
  let folderPersisted = false
  try {
    delete pluginFolders.value[folderName]

    // 从排序列表中移除
    folderOrder.value = folderOrder.value.filter(name => name !== folderName)

    // 如果正在查看该文件夹，返回主列表
    if (currentFolder.value === folderName) {
      currentFolder.value = ''
    }

    const nextOrder = orderConfig.value.filter(item => !(item.type === 'folder' && item.id === folderName))
    orderConfig.value = nextOrder

    await deletePluginFolder(folderName)
    folderPersisted = true
    if (nextOrder.length !== previousOrder.length) {
      await savePluginOrderConfig(nextOrder)
    }

    $toast.success(t('plugin.folderDeleteSuccess'))
  } catch (error) {
    console.error(error)
    if (folderPersisted) {
      await reloadPersistedOrderingState()
    } else {
      await reloadPluginFoldersAfterFailure(snapshot)
      orderConfig.value = previousOrder
    }
    $toast.error(t('plugin.folderDeleteFailed'))
  }
}

// 显示新建文件夹对话框
function showNewFolderDialog() {
  newFolderName.value = ''
  folderCreateDialogController = openSharedDialog(
    PluginFolderCreateDialog,
    { name: newFolderName.value },
    {
      create: createNewFolder,
      'update:name': (value: string) => {
        newFolderName.value = value
        folderCreateDialogController?.updateProps({ name: value })
      },
    },
    { closeOn: ['close'] },
  )
}

// 移出文件夹
async function removeFromFolder(pluginId: string) {
  if (!currentFolder.value) return

  const snapshot = captureFolderState()
  try {
    // 从当前文件夹中移除插件
    const folderData = pluginFolders.value[currentFolder.value]
    const plugins = Array.isArray(folderData) ? folderData : folderData?.plugins || []
    const index = plugins.indexOf(pluginId)
    if (index > -1) {
      plugins.splice(index, 1)
      if (!Array.isArray(folderData)) {
        folderData.plugins = plugins
      }

      await removePluginFromFolder(currentFolder.value, pluginId)

      $toast.success(t('plugin.removeFromFolderSuccess'))
    }
  } catch (error) {
    console.error(error)
    await reloadPluginFoldersAfterFailure(snapshot)
    $toast.error(t('plugin.operationFailed'))
  }
}

// 更新文件夹配置
async function updateFolderConfig(
  folderName: string,
  config: Partial<PluginFolderConfig>,
  onComplete?: (success: boolean) => void,
): Promise<boolean> {
  const snapshot = captureFolderState()
  try {
    // 更新本地配置
    if (pluginFolders.value[folderName]) {
      pluginFolders.value[folderName] = {
        ...pluginFolders.value[folderName],
        ...config,
      }

      await updatePluginFolder(folderName, {
        background: config.background,
        color: config.color,
        gradient: config.gradient,
        icon: config.icon,
        showIcon: config.showIcon,
      })
      $toast.success(t('folder.folderSettingsSaved'))
    }
    onComplete?.(true)
    return true
  } catch (error) {
    console.error(error)
    await reloadPluginFoldersAfterFailure(snapshot)
    $toast.error(t('plugin.saveFolderConfigFailed'))
    onComplete?.(false)
    return false
  }
}

// 当前拖拽的插件ID
const currentDraggedPluginId = ref('')

// 处理拖拽到文件夹的事件
async function handleDropToFolder(event: DragEvent, folderName: string) {
  event.preventDefault()
  event.stopPropagation()
  const target = event.currentTarget as HTMLElement
  target.classList.remove('drag-over')

  // 使用跟踪的插件ID
  const pluginId = currentDraggedPluginId.value

  if (!pluginId) {
    return
  }

  const snapshot = captureFolderState()
  try {
    // 检查是否是文件夹名（忽略文件夹拖入文件夹的情况）
    if (Object.keys(pluginFolders.value).includes(pluginId)) {
      return
    }

    // 验证插件ID
    const plugin = pluginByIdMap.value.get(pluginId)

    if (!plugin) {
      return
    }

    // 获取目标文件夹数据
    const targetFolderData = pluginFolders.value[folderName] || { plugins: [] }
    const targetPlugins = Array.isArray(targetFolderData) ? targetFolderData : targetFolderData.plugins || []

    // 检查插件是否已在此文件夹中
    if (targetPlugins.includes(pluginId)) {
      $toast.warning('插件已在此文件夹中')
      return
    }

    // 从其他文件夹中移除该插件
    Object.keys(pluginFolders.value).forEach(fname => {
      if (fname !== folderName) {
        const folderData = pluginFolders.value[fname]
        const plugins = Array.isArray(folderData) ? folderData : folderData.plugins || []
        const index = plugins.indexOf(pluginId)
        if (index > -1) {
          plugins.splice(index, 1)
          if (!Array.isArray(folderData)) {
            folderData.plugins = plugins
          }
        }
      }
    })

    // 从主列表中移除（如果存在）
    const mainIndex = mixedSortList.value.findIndex(item => item.type === 'plugin' && item.id === pluginId)
    if (mainIndex > -1) {
      mixedSortList.value.splice(mainIndex, 1)
    }

    // 添加到目标文件夹
    if (!pluginFolders.value[folderName]) {
      pluginFolders.value[folderName] = {
        plugins: [],
        order: folderOrder.value.length,
        icon: defaultIcon,
        color: defaultColor,
        gradient: defaultGradient,
        background: '',
        showIcon: true,
      }
    }

    const targetFolder = pluginFolders.value[folderName]
    if (Array.isArray(targetFolder)) {
      targetFolder.push(pluginId)
    } else {
      targetFolder.plugins = targetFolder.plugins || []
      targetFolder.plugins.push(pluginId)
    }

    await assignPluginToFolder(folderName, pluginId)

    // 更新混合排序列表
    updateMixedSortList()

    $toast.success(`插件已移动到文件夹 "${folderName}"`)
  } catch (error) {
    console.error(error)
    await reloadPluginFoldersAfterFailure(snapshot)
    isDraggingSortMode.value = false
    currentDraggedPluginId.value = ''
    updateMixedSortList()
    $toast.error('操作失败')
  }
}

// 记录拖拽起点对应的插件 ID
function onDragStartPlugin(evt: { oldIndex?: number; item?: HTMLElement }) {
  // 设置拖拽模式标志
  isDraggingSortMode.value = true

  // 从oldIndex获取插件ID
  const oldIndex = evt.oldIndex
  if (oldIndex !== undefined) {
    if (currentFolder.value) {
      const plugin = draggableFolderPlugins.value[oldIndex]
      if (plugin && plugin.id) {
        currentDraggedPluginId.value = plugin.id
        return
      }
    } else {
      const item = mixedSortList.value[oldIndex]
      if (item && item.id) {
        currentDraggedPluginId.value = item.id
        return
      }
    }
  }

  // 从拖拽元素获取
  const item = evt.item
  if (item && item.dataset && item.dataset.pluginId) {
    currentDraggedPluginId.value = item.dataset.pluginId
    return
  }

  // 查找data-plugin-id属性
  const pluginCard = item?.querySelector('[data-plugin-id]')
  if (pluginCard) {
    currentDraggedPluginId.value = pluginCard.getAttribute('data-plugin-id') || ''
    return
  }

  // 直接从元素属性获取
  if (item && item.getAttribute && item.getAttribute('data-plugin-id')) {
    currentDraggedPluginId.value = item.getAttribute('data-plugin-id') || ''
  }
}
</script>

<template>
  <div
    class="plugin-card-list-view"
    :class="{
      'plugin-card-list-view--fab-clearance': !nativeChromeActive && !appMode,
      'plugin-card-list-view--app-shell': !nativeChromeActive && appMode,
    }"
  >
    <!-- 已安装插件过滤下拉菜单 -->
    <Teleport to="body" v-if="filterInstalledPluginDialog">
      <VMenu
        v-model="filterInstalledPluginDialog"
        :close-on-content-click="false"
        :activator="'[data-menu-activator=installed-filter-btn]'"
        location="bottom end"
      >
        <VCard min-width="220">
          <!-- 名称搜索 -->
          <div class="pa-3">
            <VCombobox
              v-model="installedFilter"
              :items="installedPluginNames"
              :placeholder="t('plugin.name')"
              prepend-inner-icon="mdi-magnify"
              density="compact"
              variant="outlined"
              hide-details
              clearable
              @keyup.enter="submitInstalledNameFilter"
            />
          </div>
          <VDivider class="mt-2" />
          <!-- 快捷筛选 -->
          <VList density="compact" class="px-2 py-1">
            <VListSubheader>{{ t('common.filter') }}</VListSubheader>
            <VListItem :active="enabledFilter" @click="toggleEnabledInstalledFilter" density="compact">
              <template #prepend>
                <VIcon icon="mdi-play-circle" color="success" size="small" />
              </template>
              <VListItemTitle>{{ t('plugin.running') }}</VListItemTitle>
              <template #append>
                <VIcon v-if="enabledFilter" icon="mdi-check" color="primary" size="small" />
              </template>
            </VListItem>
            <VListItem :active="hasUpdateFilter" @click="toggleHasUpdateInstalledFilter" density="compact">
              <template #prepend>
                <VIcon icon="mdi-arrow-up-circle" color="info" size="small" />
              </template>
              <VListItemTitle>{{ t('plugin.hasNewVersion') }}</VListItemTitle>
              <template #append>
                <VIcon v-if="hasUpdateFilter" icon="mdi-check" color="primary" size="small" />
              </template>
            </VListItem>
          </VList>
        </VCard>
      </VMenu>
    </Teleport>

    <!-- 插件市场过滤下拉菜单 -->
    <Teleport to="body" v-if="filterMarketPluginDialog">
      <VMenu
        v-model="filterMarketPluginDialog"
        :close-on-content-click="false"
        :activator="'[data-menu-activator=market-filter-btn]'"
        location="bottom end"
      >
        <VCard min-width="260" max-width="320">
          <!-- 名称搜索 -->
          <div class="pa-3">
            <VTextField
              v-model="filterForm.name"
              :placeholder="t('plugin.name')"
              prepend-inner-icon="mdi-magnify"
              density="compact"
              variant="outlined"
              hide-details
              clearable
              @keyup.enter="submitMarketNameFilter"
            />
          </div>
          <VDivider class="mt-2" />
          <!-- 排序 -->
          <VList density="compact" class="px-2 py-1">
            <VListSubheader>{{ t('plugin.sortTitle') }}</VListSubheader>
            <VListItem
              v-for="option in sortOptions"
              :key="option.value"
              :active="(activeSort || 'count') === option.value"
              @click="selectMarketSort(option.value)"
              density="compact"
            >
              <VListItemTitle>{{ option.title }}</VListItemTitle>
              <template #append>
                <VIcon v-if="(activeSort || 'count') === option.value" icon="mdi-check" color="primary" size="small" />
              </template>
            </VListItem>
          </VList>
          <!-- 下拉多选筛选项 -->
          <template
            v-if="authorFilterOptions.length > 0 || labelFilterOptions.length > 0 || repoFilterOptions.length > 0"
          >
            <VDivider />
            <VList density="compact" class="market-filter-options-list px-2 py-1">
              <VListSubheader>{{ t('common.filter') }}</VListSubheader>
              <div class="market-filter-options-list__controls">
                <VCombobox
                  v-if="authorFilterOptions.length > 0"
                  v-model="filterForm.author"
                  :items="authorFilterOptions"
                  :label="t('plugin.author')"
                  prepend-inner-icon="mdi-magnify"
                  mobile-control-width="75%"
                  multiple
                  chips
                  closable-chips
                  density="compact"
                  variant="outlined"
                  hide-details
                  clearable
                />
                <VCombobox
                  v-if="labelFilterOptions.length > 0"
                  v-model="filterForm.label"
                  :items="labelFilterOptions"
                  :label="t('plugin.label')"
                  prepend-inner-icon="mdi-magnify"
                  mobile-control-width="75%"
                  multiple
                  chips
                  closable-chips
                  density="compact"
                  variant="outlined"
                  hide-details
                  clearable
                />
                <VCombobox
                  v-if="repoFilterOptions.length > 0"
                  v-model="filterForm.repo"
                  :items="repoFilterOptions"
                  :label="t('plugin.repository')"
                  prepend-inner-icon="mdi-magnify"
                  mobile-control-width="75%"
                  multiple
                  chips
                  closable-chips
                  density="compact"
                  variant="outlined"
                  hide-details
                  clearable
                />
              </div>
            </VList>
          </template>
        </VCard>
      </VMenu>
    </Teleport>

    <VWindow v-model="activeTab" class="disable-tab-transition px-2" :touch="false">
      <!-- 我的插件 -->
      <VWindowItem value="installed">
        <div :key="`installed-${activeTab}`" v-show="activeTab === 'installed'">
          <VPageContentTitle v-if="installedFilter" :title="t('plugin.filter', { name: installedFilter })" />
          <LoadingBanner v-if="!isRefreshed && !installedLoadError" class="mt-12" />
          <NoDataFound
            v-if="installedLoadError && !isRefreshed"
            error-code="500"
            :error-title="t('common.serverConnectionFailed')"
            :error-description="t('common.troubleshooting')"
          >
            <template #button>
              <VBtn color="primary" variant="tonal" @click="refreshData()">
                {{ t('common.retry') }}
              </VBtn>
            </template>
          </NoDataFound>
          <VAlert v-if="sortMode" color="warning" variant="tonal" class="mb-4 py-0 app-surface-static">
            <div class="d-flex flex-wrap align-center justify-space-between gap-2 py-5">
              <span>{{ t('common.sortModeHint') }}</span>
              <VBtn variant="tonal" color="error" @click="sortMode = false">
                {{ t('common.exit') }}
              </VBtn>
            </div>
          </VAlert>

          <!-- 文件夹和插件网格 -->
          <div v-if="(mixedSortList.length > 0 || displayedPlugins.length > 0) && isRefreshed">
            <!-- 混合排序列表（文件夹和插件） -->
            <template v-if="!currentFolder">
              <!-- 主列表：使用draggable进行混合排序 -->
              <Draggable
                v-if="canDragSort"
                v-model="mixedSortList"
                @end="saveMixedSortOrder"
                @start="onDragStartPlugin"
                item-key="id"
                tag="div"
                class="grid gap-4 grid-plugin-card"
                group="mixed"
              >
                <template #item="{ element }">
                  <PluginMixedSortCard
                    :item="element"
                    :plugin-statistics="PluginStatistics"
                    :plugin-actions="pluginActions"
                    :runtime-settling="isPluginRuntimeSettling(element.id)"
                    :installing="installingPluginIds.has(element.id)"
                    :updating="updatingPluginIds.has(element.id)"
                    :sortable="true"
                    @open-folder="openFolder"
                    @delete-folder="deleteFolder"
                    @rename-folder="(oldName, newName, onComplete) => renameFolder(oldName, newName, onComplete)"
                    @update-folder-config="
                      (folderName, config, onComplete) => updateFolderConfig(folderName, config, onComplete)
                    "
                    @refresh-data="refreshData"
                    @rating="applyPluginRating"
                    @source-transition="transitionPluginSource"
                    @update="installPlugin"
                    @action-done="
                      pluginId => {
                        pluginActions[pluginId] = false
                      }
                    "
                    @drop-to-folder="(event, folderName) => handleDropToFolder(event, folderName)"
                  />
                </template>
              </Draggable>
              <ProgressiveCardGrid
                v-else-if="shouldVirtualizeInstalledMainList"
                :items="mixedSortList"
                :get-item-key="item => `${item.type}:${item.id}`"
                :min-item-width="264"
                :estimated-item-height="156"
                :scroll-to-index="installedScrollToIndex"
              >
                <template #default="{ item }">
                  <PluginMixedSortCard
                    :item="item"
                    :plugin-statistics="PluginStatistics"
                    :plugin-actions="pluginActions"
                    :runtime-settling="isPluginRuntimeSettling(item.id)"
                    :installing="installingPluginIds.has(item.id)"
                    :updating="updatingPluginIds.has(item.id)"
                    :sortable="false"
                    @open-folder="openFolder"
                    @delete-folder="deleteFolder"
                    @rename-folder="(oldName, newName, onComplete) => renameFolder(oldName, newName, onComplete)"
                    @update-folder-config="
                      (folderName, config, onComplete) => updateFolderConfig(folderName, config, onComplete)
                    "
                    @refresh-data="refreshData"
                    @rating="applyPluginRating"
                    @source-transition="transitionPluginSource"
                    @update="installPlugin"
                    @action-done="
                      pluginId => {
                        pluginActions[pluginId] = false
                      }
                    "
                    @drop-to-folder="(event, folderName) => handleDropToFolder(event, folderName)"
                  />
                </template>
              </ProgressiveCardGrid>
            </template>

            <template v-else>
              <!-- 文件夹内：使用draggable排序 + 移出按钮 -->
              <Draggable
                v-if="canDragSort"
                v-model="draggableFolderPlugins"
                @end="saveFolderPluginOrder"
                @start="onDragStartPlugin"
                item-key="id"
                tag="div"
                class="grid gap-4 grid-plugin-card"
                group="plugins"
              >
                <template #item="{ element }">
                  <PluginMixedSortCard
                    :item="{ type: 'plugin', id: element.id, data: element, order: 0 }"
                    :plugin-statistics="PluginStatistics"
                    :plugin-actions="pluginActions"
                    :runtime-settling="isPluginRuntimeSettling(element.id)"
                    :installing="installingPluginIds.has(element.id)"
                    :updating="updatingPluginIds.has(element.id)"
                    :sortable="true"
                    :show-remove-button="true"
                    @refresh-data="refreshData"
                    @rating="applyPluginRating"
                    @source-transition="transitionPluginSource"
                    @update="installPlugin"
                    @action-done="
                      pluginId => {
                        pluginActions[pluginId] = false
                      }
                    "
                    @remove-from-folder="removeFromFolder"
                  />
                </template>
              </Draggable>
              <ProgressiveCardGrid
                v-else-if="shouldVirtualizeInstalledFolderList"
                :items="draggableFolderPlugins"
                :get-item-key="item => item.id"
                :min-item-width="264"
                :estimated-item-height="156"
              >
                <template #default="{ item }">
                  <PluginMixedSortCard
                    :item="{ type: 'plugin', id: item.id, data: item, order: 0 }"
                    :plugin-statistics="PluginStatistics"
                    :plugin-actions="pluginActions"
                    :runtime-settling="isPluginRuntimeSettling(item.id)"
                    :installing="installingPluginIds.has(item.id)"
                    :updating="updatingPluginIds.has(item.id)"
                    :sortable="false"
                    :show-remove-button="true"
                    @refresh-data="refreshData"
                    @rating="applyPluginRating"
                    @source-transition="transitionPluginSource"
                    @update="installPlugin"
                    @action-done="
                      pluginId => {
                        pluginActions[pluginId] = false
                      }
                    "
                    @remove-from-folder="removeFromFolder"
                  />
                </template>
              </ProgressiveCardGrid>
            </template>
          </div>

          <NoDataFound
            v-if="displayedFolders.length === 0 && displayedPlugins.length === 0 && isRefreshed"
            error-code="404"
            :error-title="t('common.noData')"
            :error-description="
              installedFilter || hasUpdateFilter ? t('plugin.noMatchingContent') : t('plugin.pleaseInstallFromMarket')
            "
          />
        </div>
      </VWindowItem>
      <!-- 插件市场 -->
      <VWindowItem value="market">
        <div :key="`market-${activeTab}`" v-show="activeTab === 'market'">
          <LoadingBanner
            v-if="
              (!isAppMarketLoaded && !marketLoadError) || (isMarketRefreshing && displayUninstalledList.length === 0)
            "
            class="mt-12"
          />
          <NoDataFound
            v-if="marketLoadError && !isAppMarketLoaded"
            error-code="500"
            :error-title="t('common.serverConnectionFailed')"
            :error-description="t('common.troubleshooting')"
          >
            <template #button>
              <VBtn color="primary" variant="tonal" @click="refreshMarket()">
                {{ t('common.retry') }}
              </VBtn>
            </template>
          </NoDataFound>
          <VAlert
            v-if="(marketLoadError && isAppMarketLoaded) || marketStale"
            type="warning"
            variant="tonal"
            class="mb-3"
          >
            {{ t('common.serverConnectionFailed') }}
            <VBtn variant="text" @click="refreshMarket()">{{ t('common.retry') }}</VBtn>
          </VAlert>
          <VInfiniteScroll
            v-if="isAppMarketLoaded && !(isMarketRefreshing && displayUninstalledList.length === 0)"
            :key="marketInfiniteScrollKey"
            mode="intersect"
            side="end"
            :items="displayUninstalledList"
            @load="loadMarketMore"
            class="overflow-visible"
          >
            <template #loading />
            <template #empty />
            <ProgressiveCardGrid
              v-if="displayUninstalledList.length > 0"
              :items="displayUninstalledList"
              :get-item-key="item => item.id"
              :min-item-width="264"
              :estimated-item-height="156"
            >
              <template #default="{ item }">
                <PluginAppCard
                  :plugin="item"
                  :count="lookupPluginStatistic(item.id)"
                  :install-handler="
                    (releaseVersion, repoUrl, sourceOptions) =>
                      installPlugin(item, releaseVersion, repoUrl, sourceOptions)
                  "
                  @install="pluginInstalled"
                />
              </template>
            </ProgressiveCardGrid>
          </VInfiniteScroll>
          <NoDataFound
            v-if="displayUninstalledList.length === 0 && isAppMarketLoaded"
            error-code="404"
            :error-title="t('common.noData')"
            :error-description="t('plugin.allPluginsInstalled')"
          />
        </div>
      </VWindowItem>
    </VWindow>
  </div>

  <!-- 插件搜索图标 -->
  <Teleport to="body" v-if="route.path === '/plugins'">
    <div v-if="isRefreshed && !appMode && showSearchAction && canAdmin" class="compact-fab-stack">
      <VFab
        v-if="showMarketSettingAction"
        icon="mdi-store-cog"
        color="warning"
        variant="tonal"
        appear
        class="compact-fab compact-fab--secondary"
        @click="openMarketSettingDialog"
      />
      <VFab
        v-if="showNewFolderAction"
        icon="mdi-folder-plus"
        color="success"
        variant="tonal"
        appear
        class="compact-fab compact-fab--secondary"
        @click="showNewFolderDialog"
      />
      <VFab
        icon="mdi-magnify"
        color="primary"
        appear
        class="compact-fab compact-fab--primary"
        @click="openPluginSearchDialog"
      />
    </div>
  </Teleport>
</template>

<style scoped lang="scss">
/* stylelint-disable selector-pseudo-class-no-unknown */

// 网页端末尾预留悬浮操作按钮避让高度，PWA 壳已由外层容器处理底部导航安全区，仅补轻量呼吸间距。
.plugin-card-list-view--fab-clearance {
  padding-block-end: var(--mp-bottom-clearance, var(--app-fab-clearance, 5.5rem));
}

.plugin-card-list-view--app-shell,
.layout-wrapper.layout-app-shell .plugin-card-list-view--fab-clearance {
  padding-block-end: 1rem;
}

// 避免 VList / VListItem 默认溢出裁切 outlined 浮动标签与聚焦描边，并为多选标签预留清晰间距。
.market-filter-options-list {
  overflow: visible;
}

.market-filter-options-list__controls {
  display: flex;
  flex-direction: column;
  padding-block: 0.5rem 0.625rem;
  padding-inline: 0.25rem;
  gap: 0.875rem;
}

@media (width >= 960px) {
  .market-filter-options-list__controls :deep(.v-select--chips .v-field--dirty .v-field__input) {
    padding-block: 0.6875rem 0.375rem;
    row-gap: 0.25rem;
  }
}

@media (width < 960px) {
  // 弹出菜单使用紧凑录入行，避免叠加全局移动表单高度与额外纵向留白。
  .market-filter-options-list__controls {
    padding-block: 0;
    padding-inline: 0.75rem;
    gap: 0;
  }

  .market-filter-options-list :deep(.app-responsive-input) {
    min-block-size: 3rem;
    padding-block: 0.125rem;
  }
}
</style>
