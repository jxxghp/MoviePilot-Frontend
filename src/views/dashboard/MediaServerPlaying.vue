<script setup lang="ts">
import api from '@/api'
import { listMediaServerAccountBindings, listMediaServerClients } from '@/api/mediaServer'
import type { MediaServerClient, MediaServerPlayItem } from '@/api/types'
import PlayingBackdropCard from '@/components/cards/PlayingBackdropCard.vue'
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
import { isMusicPlayItem } from '@/utils/music'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

// 国际化
const { t } = useI18n()
const display = useDisplay()
const userStore = useUserStore()
syncDashboardMediaServer(userStore.userID)

const PLAYING_CARD_MIN_WIDTH = 240
const MEDIA_GRID_HORIZONTAL_PADDING = 40

/** 按服务器区分相同编号的续播条目。 */
interface DashboardPlayingItem extends MediaServerPlayItem {
  /** 媒体项所属的配置服务器名称，用于跨服务器稳定去重。 */
  dashboardServer: string
}

const { readSnapshot, writeSnapshot } = useDashboardSnapshot<DashboardPlayingItem[]>('media-playing-v1')
const currentSnapshot = readSnapshot()

// 继续播放列表（兼容旧快照或旧版后端，统一过滤音乐与音频条目）
const playingList = ref<DashboardPlayingItem[]>((currentSnapshot?.value ?? []).filter(item => !isMusicPlayItem(item)))
// 空结果同样是成功快照；刷新失败不能把已确认的空状态改写成首次加载失败。
const hasSnapshot = ref(currentSnapshot !== undefined)
const isLoading = ref(!currentSnapshot)
const loadFailed = ref(false)

// 已启用且不包含连接配置的媒体服务器客户端
const mediaServers = ref<MediaServerClient[]>([])

// 小屏幕纵向空间更紧凑，展示三行；桌面端保持两行横向铺满。
const mediaGridRows = computed(() => (display.smAndDown.value ? 3 : 2))

// 继续观看网格容量
const {
  containerRef: mediaGridContainerRef,
  itemCount: playingItemCount,
  refreshCapacity,
} = useDashboardMediaGridCapacity({
  contentSelector: '.dashboard-media-content',
  horizontalPadding: MEDIA_GRID_HORIZONTAL_PADDING,
  minItemWidth: PLAYING_CARD_MIN_WIDTH,
  rows: mediaGridRows,
})

const serverOptions = computed(() =>
  [...new Set(playingList.value.map(item => item.dashboardServer))].map(server => ({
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

const displayedPlayingList = computed(() => {
  const filtered = activeServer.value
    ? playingList.value.filter(item => item.dashboardServer === activeServer.value)
    : playingList.value
  return filtered.slice(0, playingItemCount.value)
})

/** 记住当前账号的仪表板媒体服务器选择。 */
function selectServer(server: string) {
  updateDashboardMediaServer(userStore.userID, server)
}

let playingLoadId = 0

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
      // Navidrome 为纯音乐服务，不参与继续观看拉取。
      .filter(server => (server.type ?? '').trim().toLowerCase() !== 'navidrome')
      .map((server, index) => ({ server, index, bound: boundServers.has(server.name) }))
      .sort((a, b) => Number(b.bound) - Number(a.bound) || a.index - b.index)
      .map(entry => entry.server)
    return true
  } catch (error) {
    console.log(error)
    return false
  }
}

/**
 * 查询指定媒体服务器的继续观看列表。
 * @param server 媒体服务器名称
 * @param count 需要返回的条目数量
 */
async function loadPlayingList(server: string, count: number) {
  try {
    const result: MediaServerPlayItem[] = await api.get('mediaserver/playing', {
      params: { count, server },
    })

    return (result ?? []).filter(item => !isMusicPlayItem(item)).map(item => ({ ...item, dashboardServer: server }))
  } catch (e) {
    console.log(e)

    return undefined
  }
}

/**
 * 加载已启用媒体服务器的继续观看数据。
 */
async function loadData() {
  const count = playingItemCount.value
  if (count <= 0) return

  const loadId = ++playingLoadId
  if (!hasSnapshot.value) isLoading.value = true

  if (!(await loadMediaServerSetting())) {
    if (loadId === playingLoadId) {
      loadFailed.value = true
      isLoading.value = false
    }
    return
  }
  if (loadId !== playingLoadId) return

  const serverItems = await Promise.all(mediaServers.value.map(server => loadPlayingList(server.name, count)))

  if (loadId !== playingLoadId) return
  if (serverItems.some(items => items === undefined)) {
    loadFailed.value = true
    isLoading.value = false
    return
  }

  const itemMap = new Map<string, DashboardPlayingItem>()

  serverItems
    .flatMap(items => items ?? [])
    .forEach((item, index) => {
      const key = `${item.dashboardServer}:${item.id || item.link || item.title || index}`
      if (!itemMap.has(key)) {
        itemMap.set(key, item)
      }
    })

  const nextPlayingList = Array.from(itemMap.values()).slice(0, count)
  playingList.value = nextPlayingList
  writeSnapshot(nextPlayingList)
  hasSnapshot.value = true
  loadFailed.value = false
  isLoading.value = false
}

// 重新取回列表，让下一条可续播记录补上已看条目留下的位置。
useLocalWatchRefresh(ids => {
  if (
    playingList.value.some(
      row => isLocalServer(row.dashboardServer) && ids.includes(String(row.item_id ?? row.id ?? '')),
    )
  )
    void loadData()
})

watch(playingItemCount, count => {
  if (count <= 0) return

  void loadData()
})

onActivated(() => {
  const previousItemCount = playingItemCount.value
  refreshCapacity()

  // 容量变化时 watcher 会加载；容量不变时仍需执行一次 SWR 刷新。
  if (playingItemCount.value === previousItemCount) void loadData()
})
</script>

<template>
  <div
    ref="mediaGridContainerRef"
    class="dashboard-media-shell"
    :class="{ 'dashboard-grid-fill': displayedPlayingList.length > 0 }"
  >
    <DashboardMediaState
      v-if="playingList.length === 0"
      :title="t('dashboard.playing')"
      :empty-text="t('dashboard.noPlaying')"
      empty-icon="mdi-play-circle-outline"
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

    <VCard v-if="displayedPlayingList.length > 0" class="dashboard-media-card" data-glass-optical-boundary>
      <VCardItem class="dashboard-media-header">
        <VCardTitle>{{ t('dashboard.playing') }}</VCardTitle>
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
          :items="displayedPlayingList"
          :get-item-key="item => `${item.dashboardServer}:${item.id || item.link || item.title}`"
          :min-item-width="PLAYING_CARD_MIN_WIDTH"
          :estimated-item-height="174"
          tabindex="0"
        >
          <template #default="{ item }">
            <PlayingBackdropCard :media="item" :server="item.dashboardServer" height="10.875rem" />
          </template>
        </ProgressiveCardGrid>
      </div>
    </VCard>
  </div>
</template>

<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.dashboard-media-grid {
  flex: 1 1 auto;
  min-block-size: 0;
}

.dashboard-media-shell {
  block-size: 100%;
  min-block-size: 0;
}

.dashboard-media-card {
  display: flex;
  flex-direction: column;
  block-size: 100%;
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
