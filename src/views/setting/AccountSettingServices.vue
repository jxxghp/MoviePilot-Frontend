<script setup lang="ts">
import api from '@/api'
import { getSharedConfiguration } from '@/api/configuration'
import type { DownloaderConf, MediaServerConf } from '@/api/types'
import DownloaderCard from '@/components/cards/DownloaderCard.vue'
import MediaServerCard from '@/components/cards/MediaServerCard.vue'
import { useModuleCatalog } from '@/composables/useModuleCatalog'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import type { NativeStandaloneMenuBinding } from '@/native/standalone'
import { isMusicEnabled } from '@/utils/musicFeature'
import LocalLibrarySettings from '@/views/setting/LocalLibrarySettings.vue'
import SettingSectionCard from '@/views/setting/components/SettingSectionCard.vue'
import { useToast } from 'vue-toastification'

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })

const { t } = useI18n()
const $toast = useToast()

// 下载器/媒体服务器排序按需加载，降低设置页入口解析量。
const Draggable = defineAsyncComponent(() => import('vuedraggable').then(module => module.default))

const isRequest = ref(true)
const downloaders = ref<DownloaderConf[]>([])
const mediaServers = ref<MediaServerConf[]>([])
const savingDownloaderSetting = ref(false)
const savingMediaServerSetting = ref(false)
// 旧版全局媒体服务器同步间隔，仅用于未单独设置时的默认值提示
const legacyMediaServerSyncInterval = ref<number | null>(null)

const { moduleOptions, loadModuleCatalog, refreshModuleCatalog } = useModuleCatalog()
const availableDownloaderOptions = moduleOptions('downloader')
const availableMediaServerOptions = moduleOptions('mediaserver')

const visibleMediaServersCount = computed(
  () => mediaServers.value.filter(item => isMusicEnabled() || item.type !== 'navidrome').length,
)

async function loadDownloaderSetting() {
  try {
    const result = await api.get<{ value?: DownloaderConf[] }>('system/setting/Downloaders')
    downloaders.value = result.value ?? []
  } catch (error) {
    console.log(error)
  }
}

function handleDefaultDownloaders(enabledDownloaders: DownloaderConf[], currentDownloaders: DownloaderConf[]) {
  const enabledDefaultDownloader = enabledDownloaders.find(item => item.default)
  if (enabledDownloaders.length > 0 && !enabledDefaultDownloader) {
    return currentDownloaders.map(item => {
      if (item === enabledDownloaders[0]) {
        $toast.info(t('setting.system.defaultDownloaderNotice', { name: item.name }))
        return { ...item, default: true }
      }
      return { ...item, default: false }
    })
  }
  return currentDownloaders
}

async function saveDownloaderSetting() {
  if (savingDownloaderSetting.value) return
  savingDownloaderSetting.value = true
  try {
    const enabledDownloaders = downloaders.value.filter(item => item.enabled)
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
  } finally {
    savingDownloaderSetting.value = false
  }
}

async function loadMediaServerSetting() {
  try {
    const result = await api.get<{ value?: MediaServerConf[] }>('system/setting/MediaServers')
    mediaServers.value = result.value ?? []
  } catch (error) {
    console.log(error)
  }
}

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

async function loadLegacySyncInterval(refresh = false) {
  try {
    const result = await getSharedConfiguration<Record<string, unknown>>('system/env', refresh)
    const defaultSyncInterval = Number(result.MEDIASERVER_SYNC_INTERVAL ?? Number.NaN)
    legacyMediaServerSyncInterval.value = Number.isFinite(defaultSyncInterval) ? defaultSyncInterval : null
  } catch (error) {
    console.log(error)
  }
}

function addDownloader(downloader: string) {
  let name = `下载器${downloaders.value.length + 1}`
  while (downloaders.value.some(item => item.name === name)) {
    name = `下载器${parseInt(name.split('下载器')[1]) + 1}`
  }
  downloaders.value.push({
    name,
    type: downloader,
    default: false,
    enabled: false,
    config: {},
  })
}

function removeDownloader(ele: DownloaderConf) {
  const index = downloaders.value.indexOf(ele)
  if (index !== -1) downloaders.value.splice(index, 1)
}

function onDownloaderChange(downloader: DownloaderConf, name: string) {
  const index = downloaders.value.findIndex(item => item.name === name)
  if (index !== -1) downloaders.value[index] = downloader
}

function addMediaServer(mediaserver: string) {
  let name = `服务器${mediaServers.value.length + 1}`
  while (mediaServers.value.some(item => item.name === name)) {
    name = `服务器${parseInt(name.split('服务器')[1]) + 1}`
  }
  mediaServers.value.push({
    name,
    type: mediaserver,
    enabled: false,
    config: {},
  })
}

function removeMediaServer(ele: MediaServerConf) {
  const index = mediaServers.value.indexOf(ele)
  if (index !== -1) mediaServers.value.splice(index, 1)
}

function onMediaServerChange(mediaserver: MediaServerConf, name: string) {
  const index = mediaServers.value.findIndex(item => item.name === name)
  if (index !== -1) mediaServers.value[index] = mediaserver
}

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

async function loadPageData(refresh = false) {
  await Promise.all([
    loadModuleCatalog(),
    loadDownloaderSetting(),
    loadMediaServerSetting(),
    loadLegacySyncInterval(refresh),
  ])
}

onMounted(() => {
  void loadPageData()
})

onActivated(() => {
  isRequest.value = true
})

onDeactivated(() => {
  isRequest.value = false
})

useSilentSettingRefresh(() => loadPageData(true), {
  active: computed(() => props.active),
})
</script>

<template>
  <div class="mp-setting-stack">
    <!-- 下载器 -->
    <SettingSectionCard
      anchor-id="downloaders"
      icon="mdi-download-network-outline"
      icon-color="info"
      :title="t('setting.system.downloaders')"
      :subtitle="t('setting.system.downloadersDesc')"
      :badge="downloaders.length"
    >
      <Draggable
        v-if="downloaders.length"
        v-model="downloaders"
        handle=".cursor-move"
        item-key="name"
        tag="div"
        :component-data="{ class: 'grid gap-3 grid-app-card' }"
      >
        <template #item="{ element }">
          <DownloaderCard
            :downloader="element"
            :downloaders="downloaders"
            :allow-refresh="isRequest"
            @close="removeDownloader(element)"
            @change="onDownloaderChange"
          />
        </template>
      </Draggable>
      <div v-else class="mp-setting-empty">
        <VIcon icon="mdi-download-network-outline" size="18" />
        <span>{{ t('common.noData') }}</span>
      </div>

      <template #footer>
        <VForm @submit.prevent="() => {}">
          <div class="mp-setting-toolbar">
            <div class="mp-setting-toolbar__group">
              <VBtn
                type="submit"
                color="primary"
                class="mp-setting-toolbar__primary"
                prepend-icon="mdi-content-save"
                :loading="savingDownloaderSetting"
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
      </template>
    </SettingSectionCard>

    <!-- 媒体服务器 -->
    <SettingSectionCard
      anchor-id="media-servers"
      icon="mdi-server-outline"
      icon-color="primary"
      :title="t('setting.system.mediaServers')"
      :subtitle="t('setting.system.mediaServersDesc')"
      :badge="visibleMediaServersCount"
    >
      <Draggable
        v-if="visibleMediaServersCount > 0"
        v-model="mediaServers"
        handle=".cursor-move"
        item-key="name"
        tag="div"
        :component-data="{ class: 'grid gap-3 grid-app-card' }"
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

      <template #footer>
        <VForm @submit.prevent="() => {}">
          <div class="mp-setting-toolbar">
            <div class="mp-setting-toolbar__group">
              <VBtn
                type="submit"
                color="primary"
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
      </template>
    </SettingSectionCard>

    <!-- 内置本地媒体库 -->
    <SettingSectionCard
      anchor-id="local-library"
      icon="mdi-play-box-multiple-outline"
      icon-color="success"
      :title="t('localLibrary.title')"
      :subtitle="t('localLibrary.subtitle')"
    >
      <div class="local-library-entry" data-setting-key="LocalLibrary">
        <p class="local-library-entry__desc">
          {{ t('setting.workbench.sections.localLibraryBody') }}
        </p>
        <LocalLibrarySettings />
      </div>
    </SettingSectionCard>
  </div>
</template>

<style scoped lang="scss">
.local-library-entry {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.875rem 1.25rem;
}

.local-library-entry__desc {
  flex: 1 1 18rem;
  margin: 0;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  line-height: 1.5;
  text-wrap: pretty;
}
</style>
