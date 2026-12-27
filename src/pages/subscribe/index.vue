<script setup lang="ts">
import { debounce } from 'lodash-es'
import SubscribeListView from '@/views/subscribe/SubscribeListView.vue'
import { useI18n } from 'vue-i18n'
import { useDynamicHeaderTab } from '@/composables/useDynamicHeaderTab'
import { useDynamicButton, type DynamicButtonMenuItem } from '@/composables/useDynamicButton'
import { usePWA } from '@/composables/usePWA'
import { useUserStore } from '@/stores'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useConfirm } from '@/composables/useConfirm'
import {
  buildUserPermissionContext,
  filterItemsByPermission,
  hasFeaturePermission,
  hasPermission,
  PERMISSION_FEATURE,
} from '@/utils/permission'
import { refreshSubscriptionMetadata, refreshSubscriptions, searchAllSubscriptions } from '@/api/subscription'
import { useToast } from 'vue-toastification'

import { getSubscribeMovieTabs, getSubscribeMusicTabs, getSubscribeTvTabs } from '@/router/i18n-menu'

// 国际化
const { t } = useI18n()

const route = useRoute()
const userStore = useUserStore()
const { appMode } = usePWA()
const createConfirm = useConfirm()
const $toast = useToast()

// 非默认标签页和弹窗按需加载，避免进入订阅列表时同步下载分享/统计相关代码。
const SubscribePopularView = defineAsyncComponent(() => import('@/views/subscribe/SubscribePopularView.vue'))
const SubscribeShareView = defineAsyncComponent(() => import('@/views/subscribe/SubscribeShareView.vue'))
const SubscribeEditDialog = defineAsyncComponent(() => import('@/components/dialog/SubscribeEditDialog.vue'))
const SubscribeShareStatisticsDialog = defineAsyncComponent(
  () => import('@/components/dialog/SubscribeShareStatisticsDialog.vue'),
)

const subType = route.meta.subType?.toString()
const subId = ref(route.query.id as string)
const activeTab = ref((route.query.tab as string) || '')
const subscribeListViewRef = ref<InstanceType<typeof SubscribeListView> | null>(null)

// 订阅批量模式状态快照，来源于订阅列表组件。
interface SubscribeBatchState {
  enabled: boolean
  selectedCount: number
  totalCount: number
  allSelected: boolean
}

const subscribeBatchState = ref<SubscribeBatchState>({
  enabled: false,
  selectedCount: 0,
  totalCount: 0,
  allSelected: false,
})

const userPermissions = computed(() => buildUserPermissionContext(userStore.superUser, userStore.permissions))
const canAdmin = computed(() => hasPermission(userPermissions.value, 'admin'))
const canSubscribe = computed(() => hasPermission(userPermissions.value, 'subscribe'))
const canShare = computed(() =>
  hasFeaturePermission(userPermissions.value, PERMISSION_FEATURE.SUBSCRIBE_SHARE, 'subscribe'),
)

// 获取标签页
const subscribeTabs = computed(() => {
  const rawTabs =
    subType === '电影'
      ? getSubscribeMovieTabs(t)
      : subType === '音乐'
        ? getSubscribeMusicTabs(t)
        : getSubscribeTvTabs(t)
  return filterItemsByPermission(rawTabs, userPermissions.value)
})

// 订阅过滤弹窗
const filterSubscribeDialog = ref(false)

// 搜索订阅分享弹窗
const searchShareDialog = ref(false)

type SubscriptionMaintenanceAction = 'search' | 'refresh' | 'metadata'

interface SubscriptionMaintenanceMenuItem extends DynamicButtonMenuItem {
  id: SubscriptionMaintenanceAction
}

// 订阅维护菜单和各命令的独立忙碌状态。
const subscriptionMaintenanceMenu = ref(false)
const subscriptionMaintenanceBusy = reactive<Record<SubscriptionMaintenanceAction, boolean>>({
  search: false,
  refresh: false,
  metadata: false,
})

// 排序模式
const subscribeSortMode = ref(false)

// 订阅过滤词
const subscribeFilter = ref('')

// 订阅状态筛选
const subscribeStatusFilter = ref<string | null>(null)

type SubscribeSortBy = 'custom' | 'last_update' | 'date' | 'lack_episode'

const subscribeSortStorageKeyPrefix = 'MPSubscribeSortBy'

// 获取当前订阅类型对应的排序本地存储键。
function getSubscribeSortStorageKey() {
  return `${subscribeSortStorageKeyPrefix}:${subType || 'default'}`
}

// 判断排序值是否适用于当前订阅类型。
function isValidSubscribeSortBy(value: string | null): value is SubscribeSortBy {
  if (!value) return false

  const sortValues: SubscribeSortBy[] = ['custom', 'last_update', 'date']
  if (subType === '电视剧') {
    sortValues.push('lack_episode')
  }

  return sortValues.includes(value as SubscribeSortBy)
}

// 从本地读取上次选择的订阅排序方式。
function loadSubscribeSortBy() {
  try {
    const storedSortBy = localStorage.getItem(getSubscribeSortStorageKey())
    return isValidSubscribeSortBy(storedSortBy) ? storedSortBy : ''
  } catch (error) {
    console.warn('读取订阅排序方式失败:', error)
    return ''
  }
}

// 保存当前选择的订阅排序方式到本地。
function saveSubscribeSortBy(value: SubscribeSortBy | '') {
  try {
    const storageKey = getSubscribeSortStorageKey()
    if (value) {
      localStorage.setItem(storageKey, value)
    } else {
      localStorage.removeItem(storageKey)
    }
  } catch (error) {
    console.warn('保存订阅排序方式失败:', error)
  }
}

// 订阅排序方式
const subscribeSortBy = ref<SubscribeSortBy | ''>(loadSubscribeSortBy())

// 分享搜索词
const shareKeyword = ref('')
const shareKeywordInput = ref('')

interface SubscribeFilterOption {
  value: string
  label: string
  icon: string
  color?: string
}

// 筛选选项
const filterOptions = computed<SubscribeFilterOption[]>(() => {
  const allOption: SubscribeFilterOption = {
    value: 'all',
    label: t('common.all'),
    icon: 'mdi-filter-multiple-outline',
  }

  if (subType === '音乐') {
    return [
      allOption,
      { value: 'pending', label: t('subscribe.pending'), icon: 'mdi-help-circle', color: 'secondary' },
      { value: 'paused', label: t('subscribe.paused'), icon: 'mdi-pause-circle', color: 'error' },
    ]
  }

  const baseOptions = [
    allOption,
    { value: 'best_version', label: t('subscribe.bestVersion'), icon: 'mdi-refresh', color: 'warning' },
  ]

  // 电影只显示基本选项和状态选项
  if (subType === '电影') {
    return [
      ...baseOptions,
      { value: 'pending', label: t('subscribe.pending'), icon: 'mdi-help-circle', color: 'secondary' },
      { value: 'paused', label: t('subscribe.paused'), icon: 'mdi-pause-circle', color: 'error' },
    ]
  }

  // 电视剧显示所有选项
  return [
    ...baseOptions,
    { value: 'not_started', label: t('subscribe.notStarted'), icon: 'mdi-clock-outline', color: 'secondary' },
    { value: 'subscribing', label: t('subscribe.subscribing'), icon: 'mdi-download', color: 'info' },
    { value: 'pending', label: t('subscribe.pending'), icon: 'mdi-help-circle', color: 'secondary' },
    { value: 'paused', label: t('subscribe.paused'), icon: 'mdi-pause-circle', color: 'error' },
    { value: 'completed', label: t('subscribe.completed'), icon: 'mdi-check-circle', color: 'success' },
  ]
})

// 排序选项
const sortOptions = computed<Array<{ value: SubscribeSortBy; label: string }>>(() => {
  const options: Array<{ value: SubscribeSortBy; label: string }> = [
    { value: 'custom', label: t('subscribe.sort.custom') },
    { value: 'last_update', label: t('subscribe.sort.lastUpdate') },
    { value: 'date', label: t('subscribe.sort.addTime') },
  ]

  if (subType === '电视剧') {
    options.push({ value: 'lack_episode', label: t('subscribe.sort.lackEpisode') })
  }

  return options
})

// 当前选中的排序选项
const currentSortBy = computed<SubscribeSortBy>(() => {
  if (subscribeSortBy.value && sortOptions.value.some(option => option.value === subscribeSortBy.value)) {
    return subscribeSortBy.value
  }

  return 'date'
})

// 当前选中的筛选选项
const currentFilter = computed(() => {
  return filterOptions.value.find(option => option.value === (subscribeStatusFilter.value || 'all'))
})

// 计算筛选按钮颜色 - 有名称筛选或状态筛选时高亮
const filterButtonColor = computed(() => {
  if (subscribeFilter.value || (subscribeStatusFilter.value && subscribeStatusFilter.value !== 'all')) {
    return currentFilter.value?.color || 'primary'
  }
  return 'gray'
})

// 选择筛选选项
function selectFilter(value: string) {
  // 「订阅完成」对应的是订阅历史（完成即归档移入历史表），当前订阅列表无已完成记录，
  // 因此改为打开订阅历史对话框，而不是把 completed 当成普通状态去过滤当前列表。
  if (value === 'completed') {
    filterSubscribeDialog.value = false
    openSubscribeHistoryDialog()
    return
  }
  subscribeStatusFilter.value = value
  filterSubscribeDialog.value = false
}

// 选择订阅排序选项，非自定义排序会退出拖拽排序模式。
function selectSubscribeSort(value: SubscribeSortBy) {
  if (!sortOptions.value.some(option => option.value === value)) {
    return
  }

  subscribeSortBy.value = value
  if (value !== 'custom') {
    subscribeSortMode.value = false
  }
}

// VMenu activator选择器
const filterActivator = computed(() => '[data-menu-activator="filter-btn"]')
const searchActivator = computed(() => '[data-menu-activator="share-filter-btn"]')

const showDefaultRuleAction = computed(() => activeTab.value === 'mysub' && canAdmin.value)
const showSubscribeHistoryAction = computed(() => activeTab.value === 'mysub' && canAdmin.value)
const showShareStatisticsAction = computed(() => activeTab.value === 'share' && canShare.value)
const showSubscriptionMaintenanceAction = computed(() => activeTab.value === 'mysub' && canSubscribe.value)
const subscribeRoutePath = computed(() => {
  if (subType === '电影') return '/subscribe/movie'
  if (subType === '音乐') return '/subscribe/music'
  return '/subscribe/tv'
})

/** 按当前媒体类型打开默认订阅规则，统一桌面和 PWA 的配置入口。 */
function openDefaultRuleDialog() {
  openSharedDialog(
    SubscribeEditDialog,
    {
      default: true,
      type: subType,
    },
    {},
    { closeOn: ['close', 'save'] },
  )
}

function openSubscribeHistoryDialog() {
  subscribeListViewRef.value?.openHistoryDialog()
}

function openShareStatisticsDialog() {
  openSharedDialog(SubscribeShareStatisticsDialog, {}, {}, { closeOn: ['close'] })
}

/** 触发一项订阅维护命令，并只锁定当前命令入口。 */
async function runSubscriptionMaintenance(action: SubscriptionMaintenanceAction) {
  if (subscriptionMaintenanceBusy[action]) return
  subscriptionMaintenanceBusy[action] = true

  try {
    if (action === 'search') {
      const confirmed = await createConfirm({
        title: t('subscribe.maintenance.searchAllConfirmTitle'),
        content: t('subscribe.maintenance.searchAllConfirm'),
      })
      if (!confirmed) return
      const submission = await searchAllSubscriptions(subType)
      if (!submission) {
        $toast.success(t('subscribe.maintenance.searchAllStarted'))
      } else if (!submission.target_count) {
        $toast.info(t('subscribe.maintenance.searchAllEmpty'))
      } else if (!submission.queued_count) {
        $toast.info(t('subscribe.maintenance.searchAllAlreadyRunning', { count: submission.ongoing_count }))
      } else if (submission.ongoing_count) {
        $toast.success(
          t('subscribe.maintenance.searchAllMixed', {
            ongoing: submission.ongoing_count,
            queued: submission.queued_count,
          }),
        )
      } else {
        $toast.success(t('subscribe.maintenance.searchAllScheduled', { count: submission.queued_count }))
      }
    } else if (action === 'refresh') {
      await refreshSubscriptions(subType)
      $toast.success(t('subscribe.maintenance.refreshStarted'))
    } else {
      await refreshSubscriptionMetadata(subType)
      $toast.success(t('subscribe.maintenance.metadataRefreshStarted'))
    }
    subscriptionMaintenanceMenu.value = false
  } catch (error) {
    console.error(error)
    $toast.error(t('subscribe.requestFailed'))
  } finally {
    subscriptionMaintenanceBusy[action] = false
  }
}

const subscriptionMaintenanceItems = computed<SubscriptionMaintenanceMenuItem[]>(() => {
  const items: SubscriptionMaintenanceMenuItem[] = [
    {
      id: 'search',
      titleKey: 'subscribe.maintenance.searchAll',
      icon: subscriptionMaintenanceBusy.search ? 'mdi-loading' : 'mdi-magnify-scan',
      permission: 'subscribe',
      disabled: subscriptionMaintenanceBusy.search,
      action: () => void runSubscriptionMaintenance('search'),
    },
  ]

  if (canAdmin.value) {
    items.push(
      {
        id: 'refresh',
        titleKey: 'subscribe.maintenance.refresh',
        icon: subscriptionMaintenanceBusy.refresh ? 'mdi-loading' : 'mdi-refresh',
        permission: 'admin',
        disabled: subscriptionMaintenanceBusy.refresh,
        action: () => void runSubscriptionMaintenance('refresh'),
      },
      {
        id: 'metadata',
        titleKey: 'subscribe.maintenance.refreshMetadata',
        icon: subscriptionMaintenanceBusy.metadata ? 'mdi-loading' : 'mdi-database-refresh-outline',
        permission: 'admin',
        disabled: subscriptionMaintenanceBusy.metadata,
        action: () => void runSubscriptionMaintenance('metadata'),
      },
    )
  }

  return items
})

// 订阅列表批量状态变化响应，用于驱动移动端 Footer 和桌面 FAB 操作按钮。
function handleSubscribeBatchStateChange(state: SubscribeBatchState) {
  subscribeBatchState.value = state
}

// 重置父页面保存的订阅批量操作状态。
function resetSubscribeBatchState() {
  subscribeBatchState.value = {
    enabled: false,
    selectedCount: 0,
    totalCount: 0,
    allSelected: false,
  }
}

// 进入订阅批量操作模式。
function enterSubscribeBatchMode() {
  subscribeListViewRef.value?.enterBatchMode()
}

// 退出订阅批量操作模式。
function exitSubscribeBatchMode() {
  resetSubscribeBatchState()
  subscribeListViewRef.value?.exitBatchMode()
}

// 切换当前订阅列表全选状态。
function toggleSubscribeBatchSelectAll() {
  subscribeListViewRef.value?.toggleSelectAll()
}

// 批量启用已选订阅。
function batchEnableSelectedSubscribes() {
  subscribeListViewRef.value?.batchEnableSubscribes()
}

// 批量暂停已选订阅。
function batchPauseSelectedSubscribes() {
  subscribeListViewRef.value?.batchPauseSubscribes()
}

// 批量删除已选订阅。
function batchDeleteSelectedSubscribes() {
  subscribeListViewRef.value?.batchDeleteSubscribes()
}

// 批量选择与拖拽排序互斥，进入排序模式时清空批量选择。
function toggleSubscribeSortMode() {
  const nextSortMode = !subscribeSortMode.value

  if (nextSortMode) {
    if (subscribeBatchState.value.enabled) {
      exitSubscribeBatchMode()
    }
    subscribeSortBy.value = 'custom'
  }

  subscribeSortMode.value = nextSortMode
}

const shareKeywordUpdater = debounce((keyword: string) => {
  shareKeyword.value = keyword.trim()
}, 300)

watch(shareKeywordInput, newKeyword => {
  shareKeywordUpdater(newKeyword || '')
})

watch(activeTab, newTab => {
  if (newTab !== 'share') {
    searchShareDialog.value = false
  }

  if (newTab !== 'mysub' && subscribeBatchState.value.enabled) {
    exitSubscribeBatchMode()
  }
})

watch(subscribeSortBy, newSortBy => {
  saveSubscribeSortBy(newSortBy)
})

onUnmounted(() => {
  shareKeywordUpdater.cancel()
})

const subscribeDynamicMenuItems = computed<DynamicButtonMenuItem[] | undefined>(() => {
  if (!appMode.value) return undefined

  if (activeTab.value === 'mysub') {
    if (subscribeBatchState.value.enabled) {
      const hasSelectedSubscribes = subscribeBatchState.value.selectedCount > 0

      return [
        {
          titleKey: 'subscribe.selectedCount',
          titleParams: {
            count: subscribeBatchState.value.selectedCount,
            total: subscribeBatchState.value.totalCount,
          },
          icon: 'mdi-checkbox-multiple-marked-outline',
          permission: 'subscribe',
          disabled: true,
          action: () => {},
        },
        {
          titleKey: subscribeBatchState.value.allSelected ? 'subscribe.batchDeselectAll' : 'subscribe.batchSelectAll',
          icon: subscribeBatchState.value.allSelected ? 'mdi-checkbox-blank-outline' : 'mdi-checkbox-multiple-marked',
          permission: 'subscribe',
          disabled: subscribeBatchState.value.totalCount === 0,
          action: toggleSubscribeBatchSelectAll,
        },
        {
          titleKey: 'subscribe.batchEnable',
          icon: 'mdi-play',
          color: 'success',
          permission: 'subscribe',
          disabled: !hasSelectedSubscribes,
          action: batchEnableSelectedSubscribes,
        },
        {
          titleKey: 'subscribe.batchPause',
          icon: 'mdi-pause',
          color: 'info',
          permission: 'subscribe',
          disabled: !hasSelectedSubscribes,
          action: batchPauseSelectedSubscribes,
        },
        {
          titleKey: 'subscribe.batchDelete',
          icon: 'mdi-delete',
          color: 'error',
          permission: 'subscribe',
          disabled: !hasSelectedSubscribes,
          action: batchDeleteSelectedSubscribes,
        },
        {
          titleKey: 'subscribe.exitBatchMode',
          icon: 'mdi-close',
          permission: 'subscribe',
          action: exitSubscribeBatchMode,
        },
      ]
    }

    const items: DynamicButtonMenuItem[] = []

    if (showSubscribeHistoryAction.value) {
      items.push({
        titleKey: 'dialog.subscribeHistory.title',
        titleParams: { type: subType },
        icon: 'mdi-history',
        permission: 'admin',
        action: openSubscribeHistoryDialog,
      })
    }

    if (showDefaultRuleAction.value) {
      items.push({
        titleKey: 'dialog.subscribeEdit.titleDefault',
        icon: 'mdi-clipboard-edit-outline',
        permission: 'admin',
        action: openDefaultRuleDialog,
      })
    }

    items.push(...subscriptionMaintenanceItems.value)

    return items.length > 1 ? items : undefined
  }

  return undefined
})

const subscribeDynamicIcon = computed(() => {
  if (subscribeBatchState.value.enabled) return 'mdi-checkbox-multiple-marked-outline'
  if (showShareStatisticsAction.value) return 'mdi-chart-line'
  if (showSubscribeHistoryAction.value) return 'mdi-history'
  if (showSubscriptionMaintenanceAction.value) return 'mdi-magnify-scan'
  return 'mdi-clipboard-edit-outline'
})

function handleSubscribeDynamicAction() {
  if (subscribeBatchState.value.enabled) {
    exitSubscribeBatchMode()
    return
  }

  if (showShareStatisticsAction.value) {
    openShareStatisticsDialog()
    return
  }

  if (showSubscribeHistoryAction.value) {
    openSubscribeHistoryDialog()
    return
  }

  if (showDefaultRuleAction.value) {
    openDefaultRuleDialog()
    return
  }

  if (showSubscriptionMaintenanceAction.value) {
    void runSubscriptionMaintenance('search')
  }
}

useDynamicButton({
  icon: subscribeDynamicIcon,
  onClick: handleSubscribeDynamicAction,
  menuItems: subscribeDynamicMenuItems,
  permission: 'subscribe',
  show: computed(
    () =>
      appMode.value &&
      (subscribeBatchState.value.enabled ||
        showDefaultRuleAction.value ||
        showSubscribeHistoryAction.value ||
        showShareStatisticsAction.value ||
        showSubscriptionMaintenanceAction.value),
  ),
})

// 使用动态标签页
const { registerHeaderTab } = useDynamicHeaderTab()

// 注册动态标签页
registerHeaderTab({
  items: subscribeTabs,
  modelValue: activeTab,
  appendButtons: [
    {
      icon: 'mdi-filter-multiple-outline',
      variant: 'text',
      color: filterButtonColor,
      class: 'settings-icon-button',
      dataAttr: 'filter-btn',
      panel: () => ({
        title: t('common.filter'),
        search: { text: subscribeFilter.value, placeholder: t('subscribe.name') },
        onQuery: value => {
          subscribeFilter.value = value
        },
        sections: [
          {
            id: 'status',
            title: t('common.status'),
            items: filterOptions.value.map(option => ({
              id: `status-${option.value}`,
              title: option.label,
              icon: option.icon,
              selected: (subscribeStatusFilter.value || 'all') === option.value,
              invoke: () => selectFilter(option.value),
            })),
          },
          {
            id: 'sort',
            title: t('subscribe.sortTitle'),
            items: sortOptions.value.map(option => ({
              id: `sort-${option.value}`,
              title: option.label,
              selected: currentSortBy.value === option.value,
              invoke: () => selectSubscribeSort(option.value),
            })),
          },
        ],
      }),
      permission: 'subscribe',
      action: () => {
        filterSubscribeDialog.value = true
      },
      show: computed(() => activeTab.value === 'mysub'),
    },
    {
      icon: 'mdi-sort-variant',
      variant: 'text',
      color: computed(() => (subscribeSortMode.value ? 'warning' : 'gray')),
      class: 'settings-icon-button',
      permission: 'subscribe',
      action: toggleSubscribeSortMode,
      show: computed(() => activeTab.value === 'mysub'),
    },
    {
      icon: 'mdi-checkbox-multiple-marked-outline',
      // 注册对象保留响应式读取，进入或退出批量选择后同步原生操作名称。
      get title() {
        return t(subscribeBatchState.value.enabled ? 'subscribe.exitBatchMode' : 'subscribe.batchOperation')
      },
      variant: 'text',
      color: computed(() => (subscribeBatchState.value.enabled ? 'primary' : 'gray')),
      class: 'settings-icon-button',
      permission: 'subscribe',
      action: () => {
        if (subscribeBatchState.value.enabled) {
          exitSubscribeBatchMode()
          return
        }

        enterSubscribeBatchMode()
      },
      show: computed(() => activeTab.value === 'mysub'),
    },
    {
      icon: 'mdi-filter-multiple-outline',
      variant: 'text',
      color: computed(() => (shareKeywordInput.value ? 'primary' : 'gray')),
      class: 'settings-icon-button',
      dataAttr: 'share-filter-btn',
      panel: () => ({
        title: t('subscribe.keyword'),
        search: { text: shareKeywordInput.value, placeholder: t('subscribe.keyword') },
        onQuery: value => {
          shareKeywordInput.value = value
        },
        sections: [],
      }),
      permission: 'subscribe',
      feature: PERMISSION_FEATURE.SUBSCRIBE_SHARE,
      action: () => {
        searchShareDialog.value = true
      },
      show: computed(() => activeTab.value === 'share'),
    },
  ],
})

// 注册动态标签页
onMounted(() => {
  // 设置初始activeTab值，无权限的标签回退到首个可用标签
  if (!subscribeTabs.value.some(item => item.tab === activeTab.value) && subscribeTabs.value.length > 0) {
    activeTab.value = subscribeTabs.value[0].tab
  }
})
</script>

<template>
  <div>
    <VWindow v-model="activeTab" class="disable-tab-transition content-window" :touch="false">
      <VWindowItem value="mysub">
        <div>
          <SubscribeListView
            ref="subscribeListViewRef"
            :type="subType"
            :subid="subId"
            :keyword="subscribeFilter"
            :status-filter="subscribeStatusFilter ?? ''"
            :sort-mode="subscribeSortMode"
            :sort-by="subscribeSortBy"
            :active="activeTab === 'mysub'"
            @update:sort-mode="subscribeSortMode = $event"
            @update:sort-by="subscribeSortBy = $event"
            @batch-state-change="handleSubscribeBatchStateChange"
          />
        </div>
      </VWindowItem>
      <VWindowItem value="popular">
        <div>
          <SubscribePopularView :type="subType" />
        </div>
      </VWindowItem>
      <VWindowItem value="share">
        <div>
          <SubscribeShareView :keyword="shareKeyword" />
        </div>
      </VWindowItem>
    </VWindow>

    <!-- 订阅过滤下拉菜单 -->
    <Teleport to="body" v-if="filterSubscribeDialog">
      <VMenu
        v-model="filterSubscribeDialog"
        :close-on-content-click="false"
        :activator="filterActivator"
        location="bottom end"
      >
        <VCard min-width="220">
          <!-- 名称搜索 -->
          <div class="pa-3">
            <VTextField
              v-model="subscribeFilter"
              :placeholder="t('subscribe.name')"
              prepend-inner-icon="mdi-magnify"
              density="compact"
              variant="outlined"
              hide-details
              clearable
            />
          </div>
          <VDivider class="mt-2" />
          <!-- 状态筛选列表 -->
          <VList density="compact" class="px-2 py-1">
            <VListSubheader>{{ t('common.status') }}</VListSubheader>
            <VListItem
              v-for="option in filterOptions"
              :key="option.value"
              :active="(subscribeStatusFilter || 'all') === option.value"
              @click="selectFilter(option.value)"
              density="compact"
            >
              <template #prepend>
                <VIcon :icon="option.icon" :color="option.color" size="small" />
              </template>
              <VListItemTitle>{{ option.label }}</VListItemTitle>
              <template #append>
                <VIcon
                  v-if="(subscribeStatusFilter || 'all') === option.value"
                  icon="mdi-check"
                  color="primary"
                  size="small"
                />
              </template>
            </VListItem>
          </VList>
          <VDivider />
          <!-- 排序 -->
          <VList density="compact" class="px-2 py-1">
            <VListSubheader>{{ t('subscribe.sortTitle') }}</VListSubheader>
            <VListItem
              v-for="option in sortOptions"
              :key="option.value"
              :active="currentSortBy === option.value"
              @click="selectSubscribeSort(option.value)"
              density="compact"
            >
              <VListItemTitle>{{ option.label }}</VListItemTitle>
              <template #append>
                <VIcon v-if="currentSortBy === option.value" icon="mdi-check" color="primary" size="small" />
              </template>
            </VListItem>
          </VList>
        </VCard>
      </VMenu>
    </Teleport>

    <!-- 搜索订阅分享弹窗 -->
    <Teleport to="body" v-if="searchShareDialog">
      <VMenu
        v-model="searchShareDialog"
        :close-on-content-click="false"
        :activator="searchActivator"
        location="bottom end"
      >
        <VCard min-width="260" max-width="320">
          <div class="pa-3">
            <VTextField
              v-model="shareKeywordInput"
              :placeholder="t('subscribe.keyword')"
              prepend-inner-icon="mdi-magnify"
              density="compact"
              variant="outlined"
              hide-details
              clearable
            />
          </div>
        </VCard>
      </VMenu>
    </Teleport>

    <Teleport to="body" v-if="!appMode && route.path.startsWith(subscribeRoutePath)">
      <div class="compact-fab-stack">
        <VMenu
          v-if="!subscribeBatchState.enabled && showSubscriptionMaintenanceAction"
          v-model="subscriptionMaintenanceMenu"
          location="top end"
          :close-on-content-click="false"
        >
          <template #activator="{ props }">
            <VFab
              v-bind="props"
              icon="mdi-tools"
              color="secondary"
              variant="tonal"
              appear
              class="compact-fab compact-fab--secondary"
              :aria-label="t('subscribe.maintenance.title')"
            />
          </template>
          <VList min-width="240" density="comfortable">
            <VListItem
              v-for="item in subscriptionMaintenanceItems"
              :key="item.id"
              :disabled="item.disabled"
              @click="item.action"
            >
              <template #prepend>
                <VProgressCircular
                  v-if="subscriptionMaintenanceBusy[item.id]"
                  indeterminate
                  color="primary"
                  size="20"
                  width="2"
                />
                <VIcon v-else :icon="item.icon" />
              </template>
              <VListItemTitle>{{ item.titleKey ? t(item.titleKey) : item.title }}</VListItemTitle>
            </VListItem>
          </VList>
        </VMenu>
        <VFab
          v-if="subscribeBatchState.enabled"
          icon="mdi-close"
          color="secondary"
          variant="tonal"
          appear
          class="compact-fab compact-fab--secondary"
          @click="exitSubscribeBatchMode"
        />
        <VFab
          v-if="subscribeBatchState.enabled"
          :icon="subscribeBatchState.allSelected ? 'mdi-checkbox-blank-outline' : 'mdi-checkbox-multiple-marked'"
          color="primary"
          variant="tonal"
          appear
          class="compact-fab compact-fab--secondary"
          :disabled="subscribeBatchState.totalCount === 0"
          @click="toggleSubscribeBatchSelectAll"
        />
        <VFab
          v-if="subscribeBatchState.enabled"
          icon="mdi-delete"
          color="error"
          variant="tonal"
          appear
          class="compact-fab compact-fab--secondary"
          :disabled="subscribeBatchState.selectedCount === 0"
          @click="batchDeleteSelectedSubscribes"
        />
        <VFab
          v-if="subscribeBatchState.enabled"
          icon="mdi-pause"
          color="info"
          variant="tonal"
          appear
          class="compact-fab compact-fab--secondary"
          :disabled="subscribeBatchState.selectedCount === 0"
          @click="batchPauseSelectedSubscribes"
        />
        <VFab
          v-if="subscribeBatchState.enabled"
          icon="mdi-play"
          color="success"
          variant="tonal"
          appear
          class="compact-fab compact-fab--secondary"
          :disabled="subscribeBatchState.selectedCount === 0"
          @click="batchEnableSelectedSubscribes"
        />
        <VFab
          v-if="!subscribeBatchState.enabled && showSubscribeHistoryAction"
          icon="mdi-history"
          :aria-label="t('dialog.subscribeHistory.title', { type: subType })"
          color="info"
          variant="tonal"
          appear
          class="compact-fab compact-fab--secondary"
          @click="openSubscribeHistoryDialog"
        />
        <VFab
          v-if="!subscribeBatchState.enabled && showDefaultRuleAction"
          icon="mdi-clipboard-edit-outline"
          color="primary"
          appear
          class="compact-fab compact-fab--primary"
          @click="openDefaultRuleDialog"
        />
        <VFab
          v-if="!subscribeBatchState.enabled && showShareStatisticsAction"
          icon="mdi-chart-line"
          color="primary"
          appear
          class="compact-fab compact-fab--primary"
          @click="openShareStatisticsDialog"
        />
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.content-window {
  margin-block-start: 0;
}
</style>
