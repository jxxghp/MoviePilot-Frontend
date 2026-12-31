<script setup lang="ts">
import api from '@/api'
import { listMediaServerAccountBindings, listMediaServerClients } from '@/api/mediaServer'
import type { MediaServerClient, MediaServerPlayItem } from '@/api/types'
import PosterCard from '@/components/cards/PosterCard.vue'
import DashboardRetryButton from '@/components/misc/DashboardRetryButton.vue'
import DashboardMediaState from '@/components/misc/DashboardMediaState.vue'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import { useDashboardMediaGridCapacity } from '@/composables/useDashboardMediaGridCapacity'
import { useDashboardSnapshot } from '@/composables/useDashboardSnapshot'
import { useLocalWatchRefresh } from '@/composables/useLocalWatchRefresh'
import { useUserStore } from '@/stores'
import {
  dashboardMediaServer,
  formatMediaServerName,
  isLocalServer,
  syncDashboardMediaServer,
  updateDashboardMediaServer,
} from '@/utils/localLibrary'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

// 国际化
const { t } = useI18n()
const display = useDisplay()
const userStore = useUserStore()
syncDashboardMediaServer(userStore.userID)

const LATEST_CARD_MIN_WIDTH = 144
const MEDIA_GRID_HORIZONTAL_PADDING = 40

/** 最近入库条目与其来源，用于多服务器交替展示。 */
interface DashboardLatestEntry {
  item: MediaServerPlayItem
  server: string
}

const { readSnapshot, writeSnapshot } = useDashboardSnapshot<{
  [key: string]: MediaServerPlayItem[]
}>('media-latest-v1')
const currentSnapshot = readSnapshot()

// 最近入库列表
const latestList = ref<{ [key: string]: MediaServerPlayItem[] }>(currentSnapshot?.value ?? {})
const serverOptions = computed(() =>
  Object.keys(latestList.value).map(server => ({
    value: server,
    title: formatMediaServerName(server, t('localLibrary.sourceLocal')),
    isLocal: isLocalServer(server),
  })),
)
const activeServer = computed(() =>
  serverOptions.value.some(option => option.value === dashboardMediaServer.value) ? dashboardMediaServer.value : '',
)
const activeServerLabel = computed(() =>
  activeServer.value
    ? formatMediaServerName(activeServer.value, t('localLibrary.sourceLocal'))
    : t('localLibrary.allServers'),
)

/** 在「全部服务器」模式下交替聚合各服务器的最近入库条目，避免单台服务器占满整屏。 */
const visibleLatestEntries = computed<DashboardLatestEntry[]>(() => {
  const limit = latestItemCount.value
  if (activeServer.value) {
    return (latestList.value[activeServer.value] ?? []).slice(0, limit).map(item => ({
      item,
      server: activeServer.value,
    }))
  }
  const buckets = Object.entries(latestList.value).filter(([, rows]) => rows.length > 0)
  const merged: DashboardLatestEntry[] = []
  let round = 0
  while (merged.length < limit) {
    let added = false
    for (const [server, rows] of buckets) {
      if (round < rows.length) {
        merged.push({ item: rows[round], server })
        added = true
        if (merged.length >= limit) break
      }
    }
    if (!added) break
    round++
  }
  return merged
})

/** 记住当前账号的仪表板媒体服务器选择。 */
function selectServer(server: string) {
  updateDashboardMediaServer(userStore.userID, server)
}
// 空结果同样是成功快照；刷新失败不能把已确认的空状态改写成首次加载失败。
const hasSnapshot = ref(currentSnapshot !== undefined)
const isLoading = ref(!currentSnapshot)
const loadFailed = ref(false)

// 已启用且不包含连接配置的媒体服务器客户端
const mediaServers = ref<MediaServerClient[]>([])

// 小屏幕纵向空间更紧凑，展示三行；桌面端保持两行横向铺满。
const mediaGridRows = computed(() => (display.smAndDown.value ? 3 : 2))

// 最近入库网格容量
const {
  containerRef: mediaGridContainerRef,
  itemCount: latestItemCount,
  refreshCapacity,
} = useDashboardMediaGridCapacity({
  contentSelector: '.dashboard-media-content',
  horizontalPadding: MEDIA_GRID_HORIZONTAL_PADDING,
  minItemWidth: LATEST_CARD_MIN_WIDTH,
  rows: mediaGridRows,
})

let latestLoadId = 0

/**
 * 查询已启用的媒体服务器客户端，并按当前用户是否绑定个人账号稳定排序（已绑定服务器优先）。
 */
async function loadMediaServerSetting() {
  try {
    const [clients, bindings] = await Promise.all([
      listMediaServerClients(),
      listMediaServerAccountBindings().catch(() => []),
    ])
    const boundServers = new Set(bindings.filter(item => item.bound).map(item => item.server))
    mediaServers.value = clients
      .map((server, index) => ({ server, index, bound: boundServers.has(server.name) }))
      .sort((a, b) => Number(b.bound) - Number(a.bound) || a.index - b.index)
      .map(entry => entry.server)
    return true
  } catch (error) {
    console.log(t('dashboard.errors.loadMediaServer'), error)
    return false
  }
}

/**
 * 查询指定媒体服务器的最近入库列表。
 * @param server 媒体服务器名称
 * @param count 需要返回的条目数量
 */
async function loadLatest(server: string, count: number) {
  try {
    const response: MediaServerPlayItem[] = await api.get('mediaserver/latest', {
      params: { count, server },
    })

    return response ?? []
  } catch (e) {
    console.log(t('dashboard.errors.loadLatest', { server }), e)

    return undefined
  }
}

/**
 * 加载已启用媒体服务器的最近入库数据。
 */
async function loadData() {
  const count = latestItemCount.value
  if (count <= 0) return

  const loadId = ++latestLoadId
  if (!hasSnapshot.value) isLoading.value = true

  if (!(await loadMediaServerSetting())) {
    if (loadId === latestLoadId) {
      loadFailed.value = true
      isLoading.value = false
    }
    return
  }
  if (loadId !== latestLoadId) return

  const entries = await Promise.all(
    mediaServers.value.map(async server => [server.name, await loadLatest(server.name, count)] as const),
  )

  if (loadId !== latestLoadId) return

  const nextLatestList: { [key: string]: MediaServerPlayItem[] } = {}
  for (const [name, data] of entries) {
    if (data === undefined) {
      loadFailed.value = true
      isLoading.value = false
      return
    }
    if (data.length > 0) {
      nextLatestList[name] = data.slice(0, count)
    }
  }

  latestList.value = nextLatestList
  writeSnapshot(nextLatestList)
  hasSnapshot.value = true
  loadFailed.value = false
  isLoading.value = false
}

// 重新核对整剧未看数，跨季播放和重复上报都不在本地累减。
useLocalWatchRefresh(ids => {
  if (
    Object.entries(latestList.value).some(
      ([server, rows]) => isLocalServer(server) && rows.some(row => ids.includes(String(row.item_id ?? row.id ?? ''))),
    )
  )
    void loadData()
})

watch(latestItemCount, count => {
  if (count <= 0) return

  void loadData()
})

onActivated(() => {
  const previousItemCount = latestItemCount.value
  refreshCapacity()

  // 容量变化时 watcher 会加载；容量不变时仍需执行一次 SWR 刷新。
  if (latestItemCount.value === previousItemCount) void loadData()
})
</script>

<template>
  <div
    ref="mediaGridContainerRef"
    class="dashboard-media-stack"
    :class="{ 'dashboard-grid-fill': Object.keys(latestList).length > 0 }"
  >
    <DashboardMediaState
      v-if="Object.keys(latestList).length === 0"
      :title="t('dashboard.latest')"
      :empty-text="t('dashboard.noLatest')"
      empty-icon="mdi-movie-off-outline"
      :loading="isLoading"
      :failed="loadFailed && !hasSnapshot"
    >
      <template v-if="loadFailed" #append>
        <DashboardRetryButton
          :deferred="hasSnapshot"
          :label="hasSnapshot ? t('dashboard.staleData') : t('dashboard.mediaServerLoadFailed')"
          @retry="loadData"
        />
      </template>
    </DashboardMediaState>

    <VCard v-else class="dashboard-work-card dashboard-media-card" data-glass-optical-boundary>
      <VCardItem class="dashboard-media-header">
        <VCardTitle>
          {{ t('dashboard.latest') }}
          <span v-if="serverOptions.length === 1" class="text-body-2 text-medium-emphasis ms-2 font-weight-regular">
            {{ serverOptions[0].title }}
          </span>
        </VCardTitle>
        <template #append>
          <div class="d-flex align-center gap-2">
            <VMenu v-if="serverOptions.length > 1" location="bottom end">
              <template #activator="{ props: menuProps }">
                <VBtn
                  v-bind="menuProps"
                  size="small"
                  variant="tonal"
                  rounded="pill"
                  :aria-label="t('localLibrary.source')"
                  :prepend-icon="
                    activeServer
                      ? isLocalServer(activeServer)
                        ? 'mdi-folder-play-outline'
                        : 'mdi-server-outline'
                      : 'mdi-server-network'
                  "
                  append-icon="mdi-chevron-down"
                >
                  {{ activeServerLabel }}
                </VBtn>
              </template>
              <VList density="compact" min-width="160">
                <VListItem
                  :active="activeServer === ''"
                  prepend-icon="mdi-server-network"
                  :title="t('localLibrary.allServers')"
                  @click="selectServer('')"
                >
                  <template v-if="activeServer === ''" #append>
                    <VIcon icon="mdi-check" size="16" color="primary" />
                  </template>
                </VListItem>
                <VListItem
                  v-for="server in serverOptions"
                  :key="server.value"
                  :active="activeServer === server.value"
                  :prepend-icon="server.isLocal ? 'mdi-folder-play-outline' : 'mdi-server-outline'"
                  :title="server.title"
                  @click="selectServer(server.value)"
                >
                  <template v-if="activeServer === server.value" #append>
                    <VIcon icon="mdi-check" size="16" color="primary" />
                  </template>
                </VListItem>
              </VList>
            </VMenu>
            <DashboardRetryButton v-if="loadFailed" deferred :label="t('dashboard.staleData')" @retry="loadData" />
          </div>
        </template>
      </VCardItem>

      <div class="dashboard-media-content px-5 pb-3">
        <ProgressiveCardGrid
          class="dashboard-media-grid"
          :items="visibleLatestEntries"
          :get-item-key="entry => `${entry.server}:${entry.item.id || entry.item.link || entry.item.title}`"
          :min-item-width="LATEST_CARD_MIN_WIDTH"
          :item-aspect-ratio="1.5"
          tabindex="0"
        >
          <template #default="{ item: entry }">
            <PosterCard :media="entry.item" :server="entry.server" />
          </template>
        </ProgressiveCardGrid>
      </div>
    </VCard>
  </div>
</template>

<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.dashboard-media-stack {
  display: flex;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 0;
}

.dashboard-media-stack > .dashboard-media-card {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  block-size: 100%;
  min-block-size: 0;
}

.dashboard-media-grid {
  flex: 1 1 auto;
  min-block-size: 0;
}

.dashboard-media-header {
  padding-block-end: 0.375rem;
}

.dashboard-media-content {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-block-size: 0;
  overflow: auto;
  scrollbar-width: none;
}

@supports not (scrollbar-width: none) {
  .dashboard-media-content::-webkit-scrollbar {
    display: none;
  }
}
</style>
