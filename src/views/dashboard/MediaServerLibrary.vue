<script setup lang="ts">
import api from '@/api'
import { listMediaServerAccountBindings, listMediaServerClients } from '@/api/mediaServer'
import type { MediaServerClient, MediaServerLibrary } from '@/api/types'
import LibraryCard from '@/components/cards/LibraryCard.vue'
import DashboardRetryButton from '@/components/misc/DashboardRetryButton.vue'
import DashboardMediaState from '@/components/misc/DashboardMediaState.vue'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import { useDashboardSnapshot } from '@/composables/useDashboardSnapshot'
import { useI18n } from 'vue-i18n'
import { useUserStore } from '@/stores'
import {
  dashboardMediaServer,
  formatMediaServerName,
  isLocalServer,
  syncDashboardMediaServer,
  updateDashboardMediaServer,
} from '@/utils/localLibrary'

// 国际化
const { t } = useI18n()

interface DashboardMediaServerLibrary extends MediaServerLibrary {
  /** 媒体库所属的配置服务器名称，用于跨服务器稳定去重。 */
  dashboardServer: string
}

const { readSnapshot, writeSnapshot } = useDashboardSnapshot<DashboardMediaServerLibrary[]>('media-library-v1')
const currentSnapshot = readSnapshot()
const userStore = useUserStore()
syncDashboardMediaServer(userStore.userID)

// 媒体库列表
const libraryList = ref<DashboardMediaServerLibrary[]>(currentSnapshot?.value ?? [])
const serverOptions = computed(() =>
  [...new Set(libraryList.value.map(item => item.dashboardServer))].map(server => ({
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
const visibleLibraries = computed(() =>
  activeServer.value
    ? libraryList.value.filter(item => item.dashboardServer === activeServer.value)
    : libraryList.value,
)

/** 保存主动切换，未加载完的快照不会覆盖用户本来的选择。 */
function selectServer(server: string) {
  updateDashboardMediaServer(userStore.userID, server)
}

// 空结果同样是成功快照；刷新失败不能把已确认的空状态改写成首次加载失败。
const hasSnapshot = ref(currentSnapshot !== undefined)
const isLoading = ref(!currentSnapshot)
const loadFailed = ref(false)

// 已启用且不包含连接配置的媒体服务器客户端
const mediaServers = ref<MediaServerClient[]>([])
let libraryLoadId = 0
let canRefreshOnActivated = false

/**
 * 查询已启用的媒体服务器客户端，并按当前用户是否绑定个人账号稳定排序（已绑定服务器及其有权限的媒体库优先）。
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
    console.log(error)
    return false
  }
}

/**
 * 查询指定媒体服务器的媒体库。
 * @param server 媒体服务器名称
 */
async function loadLibrary(server: string) {
  try {
    const result: MediaServerLibrary[] = await api.get('mediaserver/library', {
      params: { server: server, hidden: true },
    })
    return (result ?? []).map(library => ({ ...library, dashboardServer: server }))
  } catch (e) {
    console.log(e)
    return undefined
  }
}

/**
 * 加载已启用媒体服务器的媒体库数据。
 */
async function loadData() {
  const loadId = ++libraryLoadId
  if (!hasSnapshot.value) isLoading.value = true
  if (!(await loadMediaServerSetting())) {
    if (loadId === libraryLoadId) {
      loadFailed.value = true
      isLoading.value = false
    }
    return
  }
  if (loadId !== libraryLoadId) return

  const serverLibraries = await Promise.all(mediaServers.value.map(server => loadLibrary(server.name)))

  if (loadId !== libraryLoadId) return
  if (serverLibraries.some(libraries => libraries === undefined)) {
    loadFailed.value = true
    isLoading.value = false
    return
  }

  const libraryMap = new Map<string, DashboardMediaServerLibrary>()
  serverLibraries
    .flatMap(libraries => libraries ?? [])
    .forEach(library => {
      const key = `${library.dashboardServer}:${library.id ?? library.link ?? library.name}`
      if (!libraryMap.has(key)) libraryMap.set(key, library)
    })

  const nextLibraryList = Array.from(libraryMap.values())
  libraryList.value = nextLibraryList
  writeSnapshot(nextLibraryList)
  hasSnapshot.value = true
  loadFailed.value = false
  isLoading.value = false
}

onMounted(() => {
  void loadData()

  // KeepAlive 首次激活紧随 mounted，首轮由 mounted 唯一负责加载。
  void nextTick(() => {
    canRefreshOnActivated = true
  })
})

onActivated(() => {
  if (!canRefreshOnActivated) return

  void loadData()
})
</script>

<template>
  <DashboardMediaState
    v-if="libraryList.length === 0"
    :title="t('dashboard.library')"
    :empty-text="t('dashboard.noLibrary')"
    empty-icon="mdi-folder-multiple-outline"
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

  <VCard v-else class="dashboard-media-card dashboard-grid-fill" data-glass-optical-boundary>
    <VCardItem class="dashboard-media-header">
      <VCardTitle>{{ t('dashboard.library') }}</VCardTitle>
      <template #append>
        <div class="d-flex align-center gap-2">
          <VMenu v-if="serverOptions.length > 1" location="bottom end">
            <template #activator="{ props: menuProps }">
              <VBtn
                v-bind="menuProps"
                size="small"
                variant="tonal"
                rounded="pill"
                class="dashboard-server-trigger"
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
        :items="visibleLibraries"
        :get-item-key="item => `${item.dashboardServer}:${item.id ?? item.link ?? item.name}`"
        :min-item-width="240"
        :estimated-item-height="160"
        tabindex="0"
      >
        <template #default="{ item }">
          <LibraryCard
            :media="item"
            height="10rem"
            :show-server-badge="serverOptions.length > 1 && !activeServer"
            :server-label="formatMediaServerName(item.dashboardServer, t('localLibrary.sourceLocal'))"
          />
        </template>
      </ProgressiveCardGrid>
    </div>
  </VCard>
</template>

<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.dashboard-media-grid {
  flex: 1 1 auto;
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
