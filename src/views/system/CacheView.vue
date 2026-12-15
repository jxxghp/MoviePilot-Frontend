<script lang="ts" setup>
import { vNativeCardMenu, nativeCardAction, type NativeCardMenuBinding } from '@/native/card'
import { useToast } from 'vue-toastification'
import api from '@/api'
import type { MediaDataSource, MusicEntityType, TorrentCacheData, TorrentCacheItem } from '@/api/types'
import { useI18n } from 'vue-i18n'
import { formatFileSize, formatDateDifference } from '@core/utils/formatters'
import { useConfirm } from '@/composables/useConfirm'
import { useGlobalSettingsStore } from '@/stores'
import { usePWA } from '@/composables/usePWA'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useDisplay } from 'vuetify'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import RecognitionCachePanel from '@/components/cache/RecognitionCachePanel.vue'

const CacheReidentifyDialog = defineAsyncComponent(() => import('@/components/dialog/CacheReidentifyDialog.vue'))

/** 种子缓存以域名与哈希绑定，资源链接缺失时沿用原菜单隐藏规则。 */
function nativeCacheMenu(item: TorrentCacheItem): NativeCardMenuBinding {
  return {
    key: item.hash ? getCacheItemIdentity(item) : undefined,
    title: item.title,
    items: () => [
      nativeCardAction('recognize', {
        title: t('setting.cache.reidentify'),
        icon: 'mdi-text-recognition',
        color: 'primary',
        invoke: () => openReidentifyDialog(item),
      }),
      nativeCardAction('source', {
        title: t('common.openInNewWindow'),
        icon: 'mdi-open-in-new',
        color: 'info',
        visible: Boolean(item.page_url),
        invoke: () => openPageUrl(item.page_url || ''),
      }),
      nativeCardAction('delete', {
        title: t('common.delete'),
        icon: 'mdi-delete',
        color: 'error',
        invoke: () => deleteSingleItem(item),
      }),
    ],
  }
}

type InfiniteScrollStatus = 'ok' | 'empty' | 'loading' | 'error'
type CacheManagerType = 'torrent' | 'recognition'

const MOBILE_CACHE_PAGE_SIZE = 20
const CACHE_BATCH_SIZE = 100
const cachePage = ref(1)
const hasMoreCache = ref(false)
let cacheLoadGeneration = 0

const activeCacheType = ref<CacheManagerType>('torrent')

// 国际化
const { t } = useI18n()

// PWA模式检测
const { appMode } = usePWA()

// 显示器宽度
const display = useDisplay()
const isMobile = computed(() => display.smAndDown.value)

// 全局设置
const globalSettingsStore = useGlobalSettingsStore()
const globalSettings = globalSettingsStore.globalSettings

// 确认框
const createConfirm = useConfirm()

// 提示框
const $toast = useToast()

// 缓存数据
const cacheData = ref<TorrentCacheData>({
  count: 0,
  sites: 0,
  data: [],
})

// 筛选条件
const titleFilter = ref<string | null>(null)
const siteFilter = ref<string | null>(null)

// 获取所有站点选项
const siteOptions = computed(() => {
  const sites = new Set<string>()
  cacheData.value.data.forEach(item => {
    if (item.site_name) {
      sites.add(item.site_name)
    }
  })
  return cacheData.value.site_names ?? Array.from(sites).sort()
})

// 筛选后的数据
const filteredData = computed(() => {
  return cacheData.value.data.filter(item => {
    const titleMatch = !titleFilter.value || item.title?.toLowerCase().includes(titleFilter.value?.toLowerCase())
    const siteMatch = !siteFilter.value || item.site_name === siteFilter.value
    return titleMatch && siteMatch
  })
})

// 选中的缓存项
const selectedItems = ref<TorrentCacheItem[]>([])

// 加载状态
const loading = ref(false)

const currentReidentifyItem = ref<TorrentCacheItem | null>(null)

// 移动端已经追加到虚拟列表的数据条数
const mobileVisibleCount = ref(MOBILE_CACHE_PAGE_SIZE)

let reidentifyDialogController: ReturnType<typeof openSharedDialog> | null = null

const tableStyle = computed(() => {
  return appMode.value ? '' : 'height: calc(100vh - 21rem - env(safe-area-inset-bottom))'
})

// 移动端虚拟列表数据
const mobileVisibleData = computed(() => filteredData.value.slice(0, mobileVisibleCount.value))

// 移动端是否还有未追加的数据页
const mobileHasMore = computed(() => mobileVisibleData.value.length < filteredData.value.length)

// 移动端无限滚动组件刷新键
const mobileInfiniteKey = ref(0)

/** 重置移动端分页，让筛选或刷新后的列表从第一页开始展示。 */
function resetMobilePagination() {
  mobileVisibleCount.value = MOBILE_CACHE_PAGE_SIZE
  mobileInfiniteKey.value++
}

/** 调用 API 加载缓存数据。 */
async function loadCacheData(append = false) {
  const generation = ++cacheLoadGeneration
  const page = append ? cachePage.value + 1 : 1
  try {
    loading.value = true
    const data = await api.get<TorrentCacheData | null>('torrent/cache', {
      feedback: 'silent',
      params: {
        page,
        count: CACHE_BATCH_SIZE,
        title: titleFilter.value || undefined,
        site: siteFilter.value || undefined,
        brief: true,
      },
    })
    if (generation !== cacheLoadGeneration) return
    if (data) {
      const previous = append ? cacheData.value.data : []
      const unique = new Map([...previous, ...data.data].map(item => [getCacheItemIdentity(item), item]))
      cacheData.value = { ...data, data: Array.from(unique.values()) }
      cachePage.value = page
      hasMoreCache.value =
        data.total !== undefined
          ? cacheData.value.data.length < data.total && data.data.length > 0
          : data.data.length === CACHE_BATCH_SIZE
    }
    if (!append) resetMobilePagination()
  } catch (e) {
    if (generation !== cacheLoadGeneration) return
    console.log(e)
    $toast.error(t('setting.cache.loadFailed'))
  } finally {
    if (generation === cacheLoadGeneration) loading.value = false
  }
}

let filterTimer: ReturnType<typeof setTimeout> | undefined
watch([titleFilter, siteFilter], () => {
  cacheLoadGeneration++
  clearTimeout(filterTimer)
  filterTimer = setTimeout(() => {
    void loadCacheData()
  }, 300)
})
onBeforeUnmount(() => {
  cacheLoadGeneration++
  clearTimeout(filterTimer)
})

/** 追加移动端下一页数据，并通过虚拟滚动限制实际渲染节点数量。 */
function loadMoreMobileCache({ done }: { done: (status: InfiniteScrollStatus) => void }) {
  if (loading.value) {
    done('ok')
    return
  }

  if (!mobileHasMore.value) {
    done('empty')
    return
  }

  mobileVisibleCount.value = Math.min(mobileVisibleCount.value + MOBILE_CACHE_PAGE_SIZE, filteredData.value.length)
  done(mobileHasMore.value ? 'ok' : 'empty')
}

/** 清空所有缓存。 */
async function clearAllCache() {
  const isConfirmed = await createConfirm({
    type: 'warn',
    title: t('common.confirm'),
    content: t('setting.cache.clearConfirm'),
  })

  if (!isConfirmed) return
  try {
    loading.value = true
    await api.delete<null>('torrent/cache', { feedback: 'silent' })
    $toast.success(t('setting.cache.clearSuccess'))
    await loadCacheData()
    selectedItems.value = []
  } catch (e) {
    console.log(e)
    $toast.error(t('setting.cache.clearFailed'))
  } finally {
    loading.value = false
  }
}

/** 刷新缓存数据。 */
async function refreshCache() {
  try {
    loading.value = true
    await api.post<null>('torrent/cache/refresh', undefined, { feedback: 'silent' })
    $toast.success(t('setting.cache.refreshSuccess'))
    await loadCacheData()
  } catch (e) {
    console.log(e)
    $toast.error(t('setting.cache.refreshFailed'))
  } finally {
    loading.value = false
  }
}

/** 删除桌面端表格中选中的缓存项。 */
async function deleteSelectedItems() {
  if (selectedItems.value.length === 0) {
    $toast.warning(t('setting.cache.selectDeleteWarning'))
    return
  }

  try {
    loading.value = true
    const deletePromises = selectedItems.value.map(item =>
      api.delete<null>(`torrent/cache/${item.domain}/${item.hash}`, { feedback: 'silent' }),
    )

    await Promise.all(deletePromises)
    $toast.success(t('setting.cache.deleteSelectedSuccess', { count: selectedItems.value.length }))
    await loadCacheData()
    selectedItems.value = []
  } catch (e) {
    console.log(e)
    $toast.error(t('setting.cache.deleteSelectedFailed'))
  } finally {
    loading.value = false
  }
}

/** 删除单个缓存项。 */
async function deleteSingleItem(item: TorrentCacheItem) {
  try {
    loading.value = true
    await api.delete<null>(`torrent/cache/${item.domain}/${item.hash}`, { feedback: 'silent' })
    $toast.success(t('setting.cache.deleteSuccess'))
    await loadCacheData()
    const itemIdentity = getCacheItemIdentity(item)
    const index = selectedItems.value.findIndex(selectedItem => getCacheItemIdentity(selectedItem) === itemIdentity)
    if (index > -1) {
      selectedItems.value.splice(index, 1)
    }
  } catch (e) {
    console.log(e)
    $toast.error(t('setting.cache.deleteFailed'))
  } finally {
    loading.value = false
  }
}

/** 组合站点和内容哈希，确保跨站点相同资源仍可独立选择。 */
function getCacheItemIdentity(item: TorrentCacheItem): string {
  return JSON.stringify([item.domain, item.hash])
}

/** 打开重新识别对话框。 */
function openReidentifyDialog(item: TorrentCacheItem) {
  currentReidentifyItem.value = item
  reidentifyDialogController?.close()
  reidentifyDialogController = openSharedDialog(
    CacheReidentifyDialog,
    {
      itemTitle: item.title,
      loading: loading.value,
      recognizeSource: item.media_source || globalSettings.RECOGNIZE_SOURCE,
      musicType: item.music_type === 'album' ? 'album' : 'recording',
    },
    {
      close: () => {
        reidentifyDialogController = null
      },
      confirm: performReidentify,
      'update:modelValue': (value: boolean) => {
        if (!value) reidentifyDialogController = null
      },
    },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

/** 执行缓存项重新识别。 */
async function performReidentify(
  payload: {
    mediaSource?: MediaDataSource
    mediaId?: string
    musicType?: Exclude<MusicEntityType, 'artist'>
  } = {},
) {
  if (!currentReidentifyItem.value) return

  try {
    loading.value = true
    reidentifyDialogController?.updateProps({ loading: true })
    const params: {
      media_source?: MediaDataSource
      media_id?: string
      music_type?: Exclude<MusicEntityType, 'artist'>
    } = {}
    if (payload.mediaSource && payload.mediaId) {
      params.media_source = payload.mediaSource
      params.media_id = payload.mediaId
    }
    if (payload.musicType) params.music_type = payload.musicType

    await api.post(
      `torrent/cache/reidentify/${currentReidentifyItem.value.domain}/${currentReidentifyItem.value.hash}`,
      null,
      {
        params,
        feedback: 'silent',
      },
    )

    $toast.success(t('setting.cache.reidentifySuccess'))
    await loadCacheData()
    reidentifyDialogController?.close()
    reidentifyDialogController = null
  } catch (e) {
    console.log(e)
    $toast.error(t('setting.cache.reidentifyFailed'))
  } finally {
    loading.value = false
    reidentifyDialogController?.updateProps({ loading: false })
  }
}

/** 获取媒体类型对应的主题颜色。 */
function getMediaTypeColor(type: string): string {
  switch (type) {
    case 'movie':
    case t('setting.cache.mediaType.movie'):
      return 'primary'
    case 'tv':
    case t('setting.cache.mediaType.tv'):
      return 'success'
    default:
      return 'default'
  }
}

/** 获取移动端类型角标对应的语义样式类，避免硬编码色值。 */
function getMobileMediaTypeChipClass(type: string): string {
  switch (type) {
    case 'movie':
    case t('setting.cache.mediaType.movie'):
      return 'cache-mobile-card__type--movie'
    case 'tv':
    case t('setting.cache.mediaType.tv'):
      return 'cache-mobile-card__type--tv'
    default:
      return 'cache-mobile-card__type--other'
  }
}

/** 生成移动端缓存卡片的稳定渲染键。 */
function getMobileCacheItemKey(item: TorrentCacheItem, index: number): string {
  return item.hash ? getCacheItemIdentity(item) : [item.domain, item.title, index].join('-')
}

/** 获取移动端缓存卡片使用的媒体标题。 */
function getMobileMediaTitle(item: TorrentCacheItem): string {
  return item.media_name || item.description || t('setting.cache.unrecognized')
}

/** 获取移动端缓存卡片展示的识别补充信息。 */
function getMobileMediaMeta(item: TorrentCacheItem): string {
  return [item.media_year, item.season_episode].filter(Boolean).join(' · ')
}

/** 获取移动端缓存卡片展示的资源补充信息。 */
function getMobileResourceMeta(item: TorrentCacheItem): string {
  return [formatDateDifference(item.pubdate || ''), item.resource_term, item.site_name].filter(Boolean).join(' · ')
}

/** 打开缓存项的站点详情页面。 */
function openPageUrl(url: string) {
  window.open(url, '_blank')
}

onMounted(() => {
  loadCacheData()
})

watch([titleFilter, siteFilter], () => {
  resetMobilePagination()
})
</script>

<template>
  <section class="cache-manager">
    <header class="cache-manager__header">
      <VBtnToggle
        v-model="activeCacheType"
        mandatory
        divided
        density="comfortable"
        variant="text"
        color="primary"
        class="cache-manager__switcher"
        :aria-label="t('setting.cache.cacheType')"
      >
        <VBtn value="torrent" prepend-icon="mdi-download-box-outline">
          {{ t('setting.cache.torrentCache') }}
        </VBtn>
        <VBtn value="recognition" prepend-icon="mdi-movie-search-outline">
          {{ t('setting.cache.recognitionCache') }}
        </VBtn>
      </VBtnToggle>
    </header>

    <div class="cache-manager__content">
      <RecognitionCachePanel v-if="activeCacheType === 'recognition'" />

      <template v-else>
        <div v-if="hasMoreCache" class="d-flex align-center justify-space-between pa-2 gap-2">
          <span class="text-caption num">{{ t('common.loadedCount', { count: cacheData.data.length }) }}</span>
          <VBtn variant="text" :loading="loading" :disabled="loading" @click="loadCacheData(true)">{{
            t('common.loadMore')
          }}</VBtn>
        </div>
        <section v-if="isMobile" class="cache-mobile-page">
          <div class="cache-mobile-stats">
            <div class="cache-mobile-stat cache-mobile-stat--primary">
              <VIcon icon="mdi-database" size="32" />
              <div>
                <strong class="num">{{ cacheData.count }}</strong>
                <span>{{ t('setting.cache.totalCount') }}</span>
              </div>
            </div>

            <div class="cache-mobile-stat cache-mobile-stat--success">
              <VIcon icon="mdi-web" size="32" />
              <div>
                <strong class="num">{{ cacheData.sites }}</strong>
                <span>{{ t('setting.cache.siteCount') }}</span>
              </div>
            </div>
          </div>

          <div class="cache-mobile-filters">
            <VTextField
              v-model="titleFilter"
              class="cache-mobile-filter"
              :placeholder="t('setting.cache.filterByTitle')"
              :aria-label="t('setting.cache.filterByTitle')"
              prepend-inner-icon="mdi-magnify"
              clearable
              density="comfortable"
              variant="outlined"
              single-line
              hide-details
            />

            <VAutocomplete
              v-model="siteFilter"
              class="cache-mobile-filter"
              :placeholder="t('setting.cache.filterBySite')"
              :aria-label="t('setting.cache.filterBySite')"
              :items="siteOptions"
              prepend-inner-icon="mdi-web"
              clearable
              density="comfortable"
              variant="outlined"
              single-line
              hide-details
            />
          </div>

          <div class="cache-mobile-actions">
            <VBtn variant="tonal" color="primary" :loading="loading" prepend-icon="mdi-refresh" @click="refreshCache">
              {{ t('setting.cache.refresh') }}
            </VBtn>
            <VBtn
              variant="tonal"
              color="error"
              :loading="loading"
              prepend-icon="mdi-delete-variant"
              @click="clearAllCache"
            >
              {{ t('setting.cache.clearAll') }}
            </VBtn>
          </div>

          <VInfiniteScroll
            v-if="mobileVisibleData.length > 0 || loading"
            :key="mobileInfiniteKey"
            mode="intersect"
            side="end"
            :items="mobileVisibleData"
            class="cache-mobile-scroll"
            @load="loadMoreMobileCache"
          >
            <template #loading>
              <div class="cache-mobile-load-state">
                <VProgressCircular indeterminate color="primary" size="22" width="3" />
                <span>{{ t('setting.cache.loadingMore') }}</span>
              </div>
            </template>

            <template #empty />

            <ProgressiveCardGrid
              v-if="mobileVisibleData.length > 0"
              :items="mobileVisibleData"
              :columns="1"
              :gap="12"
              :estimated-item-height="168"
              :overscan-rows="5"
              :get-item-key="getMobileCacheItemKey"
            >
              <template #default="{ item }">
                <article v-native-card-menu="nativeCacheMenu(item)" class="cache-mobile-card">
                  <div class="cache-mobile-card__poster rounded-md">
                    <VChip
                      v-if="item.media_type"
                      variant="flat"
                      size="small"
                      :class="getMobileMediaTypeChipClass(item.media_type)"
                      class="cache-mobile-card__type"
                    >
                      {{
                        item.media_type === 'movie'
                          ? t('setting.cache.mediaType.movie')
                          : item.media_type === 'tv'
                            ? t('setting.cache.mediaType.tv')
                            : item.media_type
                      }}
                    </VChip>
                    <VImg
                      v-if="item.poster_path"
                      :src="item.poster_path"
                      :alt="item.media_name || item.title"
                      cover
                      class="h-100 w-100 rounded-md"
                    >
                      <template #placeholder>
                        <VSkeletonLoader class="h-100 w-100" />
                      </template>
                    </VImg>
                    <VIcon
                      v-else
                      :icon="item.media_type === 'movie' ? 'mdi-movie-open' : 'mdi-television-play'"
                      size="34"
                    />
                  </div>

                  <div class="cache-mobile-card__content">
                    <div class="cache-mobile-card__torrent">
                      {{ item.title }}
                    </div>

                    <div class="cache-mobile-card__main">
                      {{ getMobileMediaTitle(item) }}
                      <span v-if="getMobileMediaMeta(item)" class="num">{{ getMobileMediaMeta(item) }}</span>
                    </div>

                    <div class="cache-mobile-card__meta">
                      <span class="num">{{ getMobileResourceMeta(item) }}</span>
                      <strong class="num">{{ formatFileSize(item.size) }}</strong>
                    </div>
                  </div>

                  <VMenu location="bottom end">
                    <template #activator="{ props: menuProps }">
                      <VBtn
                        v-bind="menuProps"
                        data-native-card-menu-trigger
                        icon
                        variant="text"
                        class="cache-mobile-card__menu"
                        :aria-label="t('setting.cache.actions')"
                      >
                        <VIcon icon="mdi-dots-vertical" />
                      </VBtn>
                    </template>

                    <VList density="compact">
                      <VListItem @click="openReidentifyDialog(item)">
                        <template #prepend>
                          <VIcon icon="mdi-text-recognition" color="primary" />
                        </template>
                        <VListItemTitle>{{ t('setting.cache.reidentify') }}</VListItemTitle>
                      </VListItem>
                      <VListItem v-if="item.page_url" @click="openPageUrl(item.page_url || '')">
                        <template #prepend>
                          <VIcon icon="mdi-open-in-new" color="info" />
                        </template>
                        <VListItemTitle>{{ t('common.openInNewWindow') }}</VListItemTitle>
                      </VListItem>
                      <VListItem @click="deleteSingleItem(item)">
                        <template #prepend>
                          <VIcon icon="mdi-delete" color="error" />
                        </template>
                        <VListItemTitle>{{ t('common.delete') }}</VListItemTitle>
                      </VListItem>
                    </VList>
                  </VMenu>
                </article>
              </template>
            </ProgressiveCardGrid>
          </VInfiniteScroll>

          <div v-else class="cache-mobile-empty">
            <VIcon icon="mdi-database-off" size="42" />
            <span>{{ t('setting.cache.noData') }}</span>
            <small>{{ t('setting.cache.noDataHint') }}</small>
          </div>
        </section>

        <div v-else class="cache-desktop-page">
          <div class="cache-desktop-toolbar">
            <div class="cache-desktop-stats">
              <div class="cache-desktop-stat cache-desktop-stat--primary">
                <VIcon icon="mdi-database-outline" size="22" />
                <div>
                  <strong class="num">{{ cacheData.count }}</strong>
                  <span>{{ t('setting.cache.totalCount') }}</span>
                </div>
              </div>

              <div class="cache-desktop-stat cache-desktop-stat--success">
                <VIcon icon="mdi-web" size="22" />
                <div>
                  <strong class="num">{{ cacheData.sites }}</strong>
                  <span>{{ t('setting.cache.siteCount') }}</span>
                </div>
              </div>
            </div>

            <div class="cache-desktop-actions">
              <VBtn icon variant="text" color="primary" :loading="loading" @click="refreshCache">
                <VIcon icon="mdi-refresh" />
                <VTooltip activator="parent" location="bottom">{{ t('setting.cache.refresh') }}</VTooltip>
              </VBtn>

              <VBtn
                icon
                variant="text"
                color="warning"
                :loading="loading"
                :disabled="selectedItems.length === 0"
                @click="deleteSelectedItems"
              >
                <VIcon icon="mdi-delete-sweep-outline" />
                <VTooltip activator="parent" location="bottom">
                  {{ t('setting.cache.deleteSelected') }} ({{ selectedItems.length }})
                </VTooltip>
              </VBtn>

              <VBtn icon variant="text" color="error" :loading="loading" @click="clearAllCache">
                <VIcon icon="mdi-delete-variant" />
                <VTooltip activator="parent" location="bottom">{{ t('setting.cache.clearAll') }}</VTooltip>
              </VBtn>
            </div>
          </div>

          <!-- 筛选框 -->
          <VRow class="cache-desktop-filters">
            <VCol cols="6">
              <VTextField
                v-model="titleFilter"
                :label="t('setting.cache.filterByTitle')"
                prepend-inner-icon="mdi-magnify"
                clearable
                density="compact"
                variant="outlined"
                hide-details
              />
            </VCol>
            <VCol cols="6">
              <VAutocomplete
                v-model="siteFilter"
                :label="t('setting.cache.filterBySite')"
                :items="siteOptions"
                prepend-inner-icon="mdi-web"
                clearable
                density="compact"
                variant="outlined"
                hide-details
                :placeholder="t('setting.cache.selectSite')"
              />
            </VCol>
          </VRow>

          <!-- 缓存列表 -->
          <VDataTable
            v-model="selectedItems"
            :headers="[
              { title: '', key: 'data-table-select', sortable: false, width: '48px' },
              { title: t('setting.cache.poster'), key: 'poster', sortable: false, width: '80px' },
              { title: t('setting.cache.torrentTitle'), key: 'title', sortable: true },
              { title: t('setting.cache.site'), key: 'site_name', sortable: true, width: '120px' },
              { title: t('setting.cache.size'), key: 'size', sortable: true, width: '100px' },
              { title: t('setting.cache.publishTime'), key: 'pubdate', sortable: true, width: '150px' },
              { title: t('setting.cache.recognitionResult'), key: 'media_info', sortable: false, width: '200px' },
              { title: t('setting.cache.actions'), key: 'actions', sortable: false, width: '150px' },
            ]"
            :items="filteredData"
            :loading="loading"
            :item-value="getCacheItemIdentity"
            return-object
            show-select
            hover
            fixed-header
            :items-per-page-text="t('common.itemsPerPage')"
            :no-data-text="t('common.noDataText')"
            :loading-text="t('common.loadingText')"
            :style="tableStyle"
          >
            <!-- 全选复选框 -->
            <template #header.data-table-select="{ allSelected, selectAll, someSelected }">
              <VCheckbox
                :indeterminate="someSelected && !allSelected"
                :model-value="allSelected"
                @update:model-value="(value: boolean | null) => selectAll(value as boolean)"
              />
            </template>

            <!-- 海报列 -->
            <template #item.poster="{ item }">
              <div class="text-center">
                <VImg
                  v-if="item.poster_path"
                  :src="item.poster_path"
                  :alt="item.media_name || item.title"
                  cover
                  class="w-12 my-1 ms-auto rounded-md"
                />
                <VIcon v-else size="x-large" color="medium-emphasis">
                  {{ item.media_type === 'movie' ? 'mdi-movie-open' : 'mdi-television-play' }}
                </VIcon>
              </div>
            </template>

            <!-- 标题列 -->
            <template #item.title="{ item }">
              <div class="d-flex flex-column min-w-40">
                <div class="text-subtitle-2 font-weight-bold">
                  {{ item.title }}
                </div>
                <div v-if="item.description" class="text-caption text-medium-emphasis">
                  {{ item.description }}
                </div>
                <div v-if="item.season_episode || item.resource_term" class="text-caption text-primary mt-1">
                  {{ item.season_episode }} {{ item.resource_term }}
                </div>
              </div>
            </template>

            <!-- 大小列 -->
            <template #item.size="{ item }">
              <span class="num">{{ formatFileSize(item.size) }}</span>
            </template>

            <!-- 发布时间列 -->
            <template #item.pubdate="{ item }">
              <span class="num">{{ formatDateDifference(item.pubdate || '') }}</span>
            </template>

            <!-- 识别结果列 -->
            <template #item.media_info="{ item }">
              <div v-if="item.media_name" class="d-flex flex-column">
                <div class="text-subtitle-2">
                  {{ item.media_name }}
                  <span v-if="item.media_year" class="text-caption text-medium-emphasis num">
                    ({{ item.media_year }})
                  </span>
                </div>
                <div>
                  <VChip
                    v-if="item.media_type"
                    :color="getMediaTypeColor(item.media_type)"
                    variant="tonal"
                    size="x-small"
                  >
                    {{ item.media_type }}
                  </VChip>
                </div>
              </div>
              <div v-else class="text-caption text-medium-emphasis">
                {{ t('setting.cache.unrecognized') }}
              </div>
            </template>

            <!-- 操作列 -->
            <template #item.actions="{ item }">
              <div class="d-flex gap-1">
                <VBtn icon size="small" color="primary" variant="text" @click="openReidentifyDialog(item)">
                  <VIcon size="16">mdi-text-recognition</VIcon>
                </VBtn>

                <VBtn icon size="small" color="error" variant="text" @click="deleteSingleItem(item)">
                  <VIcon size="16">mdi-delete</VIcon>
                </VBtn>

                <VBtn
                  v-if="item.page_url"
                  icon
                  size="small"
                  color="info"
                  variant="text"
                  @click="openPageUrl(item.page_url || '')"
                  target="_blank"
                >
                  <VIcon size="16">mdi-open-in-new</VIcon>
                </VBtn>
              </div>
            </template>

            <!-- 空状态 -->
            <template #no-data>
              <div class="text-center pa-4">
                <VIcon size="64" class="mb-4"> mdi-database-off </VIcon>
                <div class="text-body-2 text-medium-emphasis">
                  {{ t('setting.cache.noData') }}
                </div>
              </div>
            </template>
          </VDataTable>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.cache-manager {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  block-size: 100%;
  inline-size: 100%;
  min-block-size: 0;
}

.cache-manager__header {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  border-block-end: 1px solid var(--mp-border);
  padding-block: 0.75rem;
  padding-inline: 1.25rem;
}

.cache-manager__switcher {
  overflow: hidden;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius);
  background: var(--mp-muted);
  box-shadow: none;
}

.cache-manager__switcher :deep(.v-btn) {
  min-inline-size: 11.25rem;
}

.cache-manager__switcher :deep(.v-btn__content) {
  overflow-wrap: anywhere;
  white-space: normal;
}

.cache-manager__content {
  display: flex;
  overflow: hidden;
  flex: 1 1 auto;
  flex-direction: column;
  min-block-size: 0;
}

.cache-desktop-page {
  padding: 1.25rem;
}

.cache-desktop-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.cache-desktop-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 0.625rem;
}

.cache-desktop-stat {
  display: flex;
  align-items: center;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-surface-radius);
  background: var(--mp-muted);
  box-shadow: none;
  gap: 0.625rem;
  min-block-size: 3.625rem;
  min-inline-size: 7.875rem;
  padding-block: 0.625rem;
  padding-inline: 0.875rem;
}

.cache-desktop-stat strong,
.cache-desktop-stat span {
  display: block;
}

.cache-desktop-stat strong {
  color: var(--mp-fg);
  font-size: var(--mp-text-heading);
  line-height: 1.15;
}

.cache-desktop-stat span {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  margin-block-start: 3px;
}

.cache-desktop-stat--primary {
  color: var(--mp-primary-fg);
}

.cache-desktop-stat--success {
  color: var(--mp-success-fg);
}

.cache-desktop-actions {
  display: flex;
  gap: 2px;
}

.cache-desktop-filters {
  margin-block: 1rem;
}

.cache-desktop-filters :deep(.v-field) {
  border-radius: var(--app-field-radius);
  background: var(--mp-muted);
}

.cache-desktop-page :deep(.v-data-table) {
  overflow: hidden;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-surface-radius);
  box-shadow: none;
}

@media (width <= 959.98px) {
  .cache-manager__header {
    padding-inline: 1rem;
  }

  .cache-manager__switcher {
    inline-size: 100%;
  }

  .cache-manager__switcher :deep(.v-btn) {
    flex: 1 1 0;
    align-items: center;
    block-size: auto;
    min-inline-size: 0;
    padding-block: 0.375rem;
    padding-inline: 0.625rem;
  }

  .cache-manager__switcher :deep(.v-btn__prepend),
  .cache-manager__switcher :deep(.v-btn__content) {
    align-self: center;
  }

  .cache-manager__switcher :deep(.v-btn__content) {
    display: flex;
    align-items: center;
    line-height: 1.25;
  }
}

.cache-mobile-page {
  --cache-mobile-control-bg: var(--mp-muted);
  --cache-mobile-page-bg: transparent;
  --cache-mobile-surface-bg: var(--mp-muted);

  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  background: var(--cache-mobile-page-bg);
  block-size: 100%;
  gap: 1rem;
  inline-size: 100%;
  min-block-size: 0;
  overflow-y: auto;
  padding-block: 0.875rem calc(1.125rem + env(safe-area-inset-bottom));
  padding-inline: 1rem;
}

.cache-mobile-stats {
  display: grid;
  gap: 0.75rem;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.cache-mobile-stat {
  display: flex;
  align-items: center;
  padding: 1.125rem;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-surface-radius);
  background: var(--cache-mobile-surface-bg);
  box-shadow: none;
  gap: 0.875rem;
  min-block-size: 5.75rem;
}

.cache-mobile-stat strong {
  display: block;
  color: var(--mp-fg);
  font-size: var(--mp-text-display);
  font-weight: 800;
  line-height: 1.05;
}

.cache-mobile-stat span {
  display: block;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  margin-block-start: 0.5rem;
}

.cache-mobile-stat--primary {
  color: var(--mp-primary-fg);
}

.cache-mobile-stat--success {
  color: var(--mp-success-fg);
}

.cache-mobile-filters {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}

.cache-mobile-filter :deep(.v-field) {
  border-radius: var(--app-field-radius);
  background: var(--cache-mobile-control-bg);
  box-shadow: none;
}

.cache-mobile-filter :deep(.v-field__outline) {
  color: rgba(var(--v-theme-on-surface), 0.18);
}

.cache-mobile-filter :deep(.v-field__input) {
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: var(--mp-text-title);
  min-block-size: 3.375rem;
}

.cache-mobile-actions {
  display: grid;
  gap: 0.625rem;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.cache-mobile-actions :deep(.v-btn) {
  min-block-size: 2.75rem;
}

.cache-mobile-scroll {
  overflow: visible !important;
  min-block-size: 20rem;
}

.cache-mobile-scroll :deep(.v-infinite-scroll__container),
.cache-mobile-scroll :deep(.progressive-card-grid),
.cache-mobile-scroll :deep(.progressive-card-grid__track) {
  overflow: visible !important;
}

.cache-mobile-scroll :deep(.v-infinite-scroll__side) {
  padding-block: 0.875rem 2px;
}

.cache-mobile-card {
  position: relative;
  display: grid;
  overflow: visible;
  align-items: start;
  padding: 0.875rem;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-surface-radius);
  background: var(--cache-mobile-surface-bg);
  box-shadow: none;
  gap: 0.875rem;
  grid-template-columns: 72px minmax(0, 1fr);
}

.cache-mobile-card__poster {
  position: relative;
  display: flex;
  overflow: hidden;
  align-items: center;
  justify-content: center;
  background: rgba(var(--v-theme-on-surface), 0.06);
  block-size: 6.5rem;
  color: var(--mp-muted-fg);
  inline-size: 4.5rem;
}

.cache-mobile-card__type {
  position: absolute;
  z-index: 1;
  color: #fff !important;
  font-weight: 600;
  inset-block-end: 5px;
  inset-inline-start: 50%;
  transform: translateX(-50%);
}

.cache-mobile-card__type--movie {
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 88%, transparent) !important;
}

.cache-mobile-card__type--tv {
  background: color-mix(in srgb, rgb(var(--v-theme-info)) 88%, transparent) !important;
}

.cache-mobile-card__type--other {
  background: color-mix(in srgb, rgb(var(--v-theme-secondary)) 88%, transparent) !important;
}

.cache-mobile-card__content {
  min-inline-size: 0;
}

.cache-mobile-card__torrent {
  color: rgba(var(--v-theme-on-surface), 0.58);
  font-size: var(--mp-text-body);
  font-weight: 700;
  line-height: 1.35;
  overflow-wrap: anywhere;
  padding-inline-end: 2.125rem;
  white-space: normal;
  word-break: break-word;
}

.cache-mobile-card__main {
  color: rgba(var(--v-theme-on-surface), 0.88);
  font-size: var(--mp-text-title);
  font-weight: 700;
  line-height: 1.32;
  margin-block-start: 0.375rem;
  overflow-wrap: anywhere;
  white-space: normal;
  word-break: break-word;
}

.cache-mobile-card__main span {
  color: rgba(var(--v-theme-on-surface), 0.58);
  font-size: var(--mp-text-body);
  font-weight: 500;
  margin-inline-start: 0.375rem;
}

.cache-mobile-card__meta {
  display: grid;
  align-items: end;
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: var(--mp-text-body);
  gap: 0.625rem;
  grid-template-columns: minmax(0, 1fr) auto;
  line-height: 1.35;
  margin-block-start: 0.5rem;
}

.cache-mobile-card__meta span {
  min-inline-size: 0;
  overflow-wrap: anywhere;
  white-space: normal;
}

.cache-mobile-card__meta strong {
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: var(--mp-text-body);
  font-weight: 700;
  text-align: end;
  white-space: nowrap;
}

.cache-mobile-card__menu {
  position: absolute;
  color: rgba(var(--v-theme-on-surface), 0.5);
  inset-block-start: 8px;
  inset-inline-end: 8px;
}

.cache-mobile-load-state,
.cache-mobile-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(var(--v-theme-on-surface), 0.58);
  text-align: center;
}

.cache-mobile-load-state {
  flex-direction: column;
  font-size: var(--mp-text-title);
  font-weight: 700;
  gap: 0.5rem;
  min-block-size: 4.375rem;
}

.cache-mobile-empty {
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.5rem;
  min-block-size: 16rem;
}

.cache-mobile-empty span {
  color: rgba(var(--v-theme-on-surface), 0.78);
  font-size: var(--mp-text-title);
  font-weight: 700;
}

.cache-mobile-empty small {
  color: rgba(var(--v-theme-on-surface), 0.52);
  font-size: var(--mp-text-subbody);
}

@media (width <= 374.98px) {
  .cache-manager__header {
    padding-inline: 0.75rem;
  }

  .cache-mobile-page {
    padding-inline: 0.75rem;
  }

  .cache-mobile-card {
    padding: 0.75rem;
    grid-template-columns: 64px minmax(0, 1fr);
  }

  .cache-mobile-card__poster {
    block-size: 6rem;
    inline-size: 4rem;
  }
}
</style>
