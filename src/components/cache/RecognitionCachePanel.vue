<script setup lang="ts">
import { isMusicEnabled } from '@/utils/musicFeature'
const musicEnabled = computed(isMusicEnabled)

import { useToast } from 'vue-toastification'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'
import api from '@/api'
import type {
  MusicRecognitionCacheData,
  MusicRecognitionCacheItem,
  RecognitionCacheData,
  RecognitionCacheItem,
} from '@/api/types'
import { useConfirm } from '@/composables/useConfirm'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import MusicRecognitionCachePanel from '@/components/cache/MusicRecognitionCachePanel.vue'
import { useGlobalSettingsStore } from '@/stores'
import { getDisplayImageUrl, getTmdbImageUrl } from '@/utils/imageUtils'

type RecognitionStatusFilter = 'all' | 'recognized' | 'unrecognized'
type RecognitionTypeFilter = 'all' | 'media' | 'music'
type InfiniteScrollStatus = 'ok' | 'empty' | 'loading' | 'error'

const MOBILE_CACHE_PAGE_SIZE = 20
const TMDB_CACHE_ENDPOINT = 'tmdb/cache'
const MUSIC_CACHE_ENDPOINT = 'music/cache'

const { t } = useI18n()
const display = useDisplay()
const createConfirm = useConfirm()
const $toast = useToast()
const globalSettingsStore = useGlobalSettingsStore()

const isMobile = computed(() => display.smAndDown.value)
const recognitionSourceName = computed(() => t('setting.cache.recognitionSource.themoviedb'))
const musicSourceName = computed(() => t('setting.cache.recognitionSource.musicbrainz'))
const recognitionIdLabel = computed(() => t('setting.cache.tmdbId'))
const recognitionFilterPlaceholder = computed(() => t('setting.cache.filterAllRecognitionCache'))
const loading = ref(false)
const searchFilter = ref<string | null>('')
const statusFilter = ref<RecognitionStatusFilter>('all')
// 类型筛选：全部 / 影视（TMDB）/ 音乐（MusicBrainz），切换后对应表格切换显示
const typeFilter = ref<RecognitionTypeFilter>('all')
const selectedItems = ref<string[]>([])
const selectedMusicItems = ref<string[]>([])
// 即时关闭时撤销音乐选择，避免“清空全部”继续操作隐藏的音乐缓存。
watch(
  musicEnabled,
  enabled => {
    if (!enabled) {
      typeFilter.value = 'media'
      selectedMusicItems.value = []
    }
  },
  { immediate: true },
)

const cacheData = ref<RecognitionCacheData>({
  count: 0,
  recognized: 0,
  unrecognized: 0,
  shared_recognized: 0,
  shared_recognize_enabled: false,
  data: [],
})
const musicCacheData = ref<MusicRecognitionCacheData>({
  count: 0,
  recognized: 0,
  unrecognized: 0,
  data: [],
})
const mobileVisibleCount = ref(MOBILE_CACHE_PAGE_SIZE)
const mobileInfiniteKey = ref(0)
let cacheLoadRequestId = 0

const statusOptions = computed(() => [
  { title: t('setting.cache.allStatuses'), value: 'all' },
  { title: t('setting.cache.recognizedOnly'), value: 'recognized' },
  { title: t('setting.cache.unrecognizedOnly'), value: 'unrecognized' },
])

const typeOptions = computed(() => {
  const options = [
    { title: t('setting.cache.recognitionTypeOptions.media'), value: 'media' },
    { title: t('setting.cache.recognitionTypeOptions.music'), value: 'music' },
  ]
  // 小屏幕下不提供"全部"选项，避免两个列表同时渲染导致重叠
  if (!isMobile.value) {
    options.unshift({ title: t('setting.cache.recognitionTypeOptions.all'), value: 'all' })
  }
  return options.filter(option => musicEnabled.value || option.value !== 'music')
})

// 影视与音乐缓存统计汇总展示
const totalCount = computed(() => cacheData.value.count + (musicEnabled.value ? musicCacheData.value.count : 0))
const recognizedCount = computed(
  () => cacheData.value.recognized + (musicEnabled.value ? musicCacheData.value.recognized : 0),
)
const unrecognizedCount = computed(
  () => cacheData.value.unrecognized + (musicEnabled.value ? musicCacheData.value.unrecognized : 0),
)
const totalSelectedCount = computed(() => selectedItems.value.length + selectedMusicItems.value.length)

const showMediaSection = computed(() => !musicEnabled.value || typeFilter.value !== 'music')
const showMusicSection = computed(() => musicEnabled.value && typeFilter.value !== 'media')

const tableHeaders = computed(() => [
  { title: '', key: 'data-table-select', sortable: false, width: '48px' },
  { title: t('setting.cache.poster'), key: 'poster', sortable: false, width: '76px' },
  { title: t('setting.cache.cacheKey'), key: 'key', sortable: true },
  { title: t('setting.cache.recognitionResult'), key: 'result', sortable: false, width: '220px' },
  { title: recognitionIdLabel.value, key: 'recognition_id', sortable: true, width: '120px' },
  { title: t('setting.cache.recognitionStatus'), key: 'status', sortable: true, width: '120px' },
  { title: t('setting.cache.actions'), key: 'actions', sortable: false, width: '72px' },
])

const filteredData = computed(() => {
  const keyword = (searchFilter.value ?? '').trim().toLowerCase()
  return cacheData.value.data.filter(item => {
    const matchesKeyword =
      !keyword ||
      [item.key, item.title, item.year, getRecognitionId(item)].some(value => value.toLowerCase().includes(keyword))
    const matchesStatus =
      statusFilter.value === 'all' || (statusFilter.value === 'recognized' ? isRecognized(item) : !isRecognized(item))
    return matchesKeyword && matchesStatus
  })
})

const filteredMusicData = computed(() => {
  const keyword = (searchFilter.value ?? '').trim().toLowerCase()
  return musicCacheData.value.data.filter(item => {
    const matchesKeyword =
      !keyword ||
      [item.key, item.title, item.album, item.media_id, getMusicArtistText(item), String(item.year ?? '')].some(value =>
        (value || '').toLowerCase().includes(keyword),
      )
    const matchesStatus =
      statusFilter.value === 'all' ||
      (statusFilter.value === 'recognized' ? isMusicRecognized(item) : !isMusicRecognized(item))
    return matchesKeyword && matchesStatus
  })
})

const mobileVisibleData = computed(() => filteredData.value.slice(0, mobileVisibleCount.value))
const mobileHasMore = computed(() => mobileVisibleData.value.length < filteredData.value.length)

/** 重置移动端分页，让筛选或刷新后的识别缓存从第一页开始展示。 */
function resetMobilePagination() {
  mobileVisibleCount.value = MOBILE_CACHE_PAGE_SIZE
  mobileInfiniteKey.value++
}

/** 追加移动端下一页识别缓存，并由虚拟滚动限制实际渲染节点。 */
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

/** 并行加载影视（TMDB）与音乐（MusicBrainz）识别缓存。 */
async function loadCacheData(showSuccess = false) {
  const requestId = ++cacheLoadRequestId
  try {
    loading.value = true
    const [responseData, musicData] = await Promise.all([
      api.get<RecognitionCacheData>(TMDB_CACHE_ENDPOINT),
      musicEnabled.value
        ? api.get<MusicRecognitionCacheData>(MUSIC_CACHE_ENDPOINT)
        : Promise.resolve({ count: 0, recognized: 0, unrecognized: 0, data: [] }),
    ])
    if (requestId !== cacheLoadRequestId) return
    cacheData.value = {
      ...responseData,
      shared_recognized: responseData.shared_recognized ?? 0,
      shared_recognize_enabled: responseData.shared_recognize_enabled ?? false,
      data: responseData.data.map(item => ({ ...item, recognition_id: getRecognitionId(item) })),
    }
    musicCacheData.value = {
      ...musicData,
      data: (musicData.data ?? []).map(item => ({ ...item })),
    }
    selectedItems.value = selectedItems.value.filter(key => cacheData.value.data.some(item => item.key === key))
    selectedMusicItems.value = selectedMusicItems.value.filter(key =>
      musicCacheData.value.data.some(item => item.key === key),
    )
    resetMobilePagination()
    if (showSuccess) $toast.success(t('setting.cache.listRefreshSuccess'))
  } catch (error) {
    if (requestId !== cacheLoadRequestId) return
    console.error(error)
    $toast.error(t('setting.cache.loadFailed'))
  } finally {
    if (requestId === cacheLoadRequestId) loading.value = false
  }
}

/** 清空当前类型筛选范围内的识别缓存，全部类型时影视与音乐一并清空。 */
async function clearAllCache() {
  const clearTargets: string[] = []
  if (typeFilter.value !== 'music') clearTargets.push(TMDB_CACHE_ENDPOINT)
  if (musicEnabled.value && typeFilter.value !== 'media') clearTargets.push(MUSIC_CACHE_ENDPOINT)
  const content =
    typeFilter.value === 'all'
      ? t('setting.cache.recognitionClearAllConfirm')
      : t('setting.cache.recognitionClearConfirm', {
          source: typeFilter.value === 'media' ? recognitionSourceName.value : musicSourceName.value,
        })
  const confirmed = await createConfirm({
    type: 'warn',
    title: t('common.confirm'),
    content,
  })
  if (!confirmed) return

  try {
    loading.value = true
    await Promise.all(clearTargets.map(endpoint => api.delete<null>(endpoint, { feedback: 'silent' })))
    $toast.success(t('setting.cache.clearSuccess'))
    await loadCacheData()
    selectedItems.value = []
    selectedMusicItems.value = []
  } catch (error) {
    console.error(error)
    $toast.error(t('setting.cache.clearFailed'))
  } finally {
    loading.value = false
  }
}

/** 请求接口删除指定影视识别缓存。 */
async function deleteCacheItem(key: string) {
  await api.delete<null>(`${TMDB_CACHE_ENDPOINT}/${encodeURIComponent(key)}`, { feedback: 'silent' })
}

/** 请求接口删除指定音乐识别缓存。 */
async function deleteMusicCacheItem(key: string) {
  await api.delete<null>(`${MUSIC_CACHE_ENDPOINT}/${encodeURIComponent(key)}`, { feedback: 'silent' })
}

/** 删除两个表格中选中的识别缓存。 */
async function deleteSelectedItems() {
  if (totalSelectedCount.value === 0) {
    $toast.warning(t('setting.cache.selectDeleteWarning'))
    return
  }

  const deleteCount = totalSelectedCount.value
  try {
    loading.value = true
    await Promise.all([
      ...selectedItems.value.map(deleteCacheItem),
      ...selectedMusicItems.value.map(deleteMusicCacheItem),
    ])
    $toast.success(t('setting.cache.deleteSelectedSuccess', { count: deleteCount }))
    await loadCacheData()
    selectedItems.value = []
    selectedMusicItems.value = []
  } catch (error) {
    console.error(error)
    $toast.error(t('setting.cache.deleteSelectedFailed'))
  } finally {
    loading.value = false
  }
}

/** 删除单条影视识别缓存。 */
async function deleteSingleItem(item: RecognitionCacheItem) {
  try {
    loading.value = true
    await deleteCacheItem(item.key)
    $toast.success(t('setting.cache.deleteSuccess'))
    await loadCacheData()
  } catch (error) {
    console.error(error)
    $toast.error(t('setting.cache.deleteFailed'))
  } finally {
    loading.value = false
  }
}

/** 删除单条音乐识别缓存，由音乐表格组件上抛事件触发。 */
async function deleteMusicItem(key: string) {
  try {
    loading.value = true
    await deleteMusicCacheItem(key)
    $toast.success(t('setting.cache.deleteSuccess'))
    await loadCacheData()
  } catch (error) {
    console.error(error)
    $toast.error(t('setting.cache.deleteFailed'))
  } finally {
    loading.value = false
  }
}

/** 获取识别缓存海报的可展示地址。 */
function getPosterUrl(item: RecognitionCacheItem): string {
  if (!item.poster_path) return ''
  const sourceUrl = item.poster_path.startsWith('/')
    ? getTmdbImageUrl(item.poster_path, 'w300', globalSettingsStore.globalSettings.TMDB_IMAGE_DOMAIN)
    : item.poster_path
  return getDisplayImageUrl(sourceUrl, globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE)
}

/** 获取识别缓存对应的 TMDB ID。 */
function getRecognitionId(item: RecognitionCacheItem): string {
  return item.tmdb_id ? String(item.tmdb_id) : ''
}

/** 判断影视识别缓存条目是否包含有效媒体 ID。 */
function isRecognized(item: RecognitionCacheItem): boolean {
  const recognitionId = getRecognitionId(item)
  return Boolean(recognitionId && recognitionId !== '0')
}

/** 判断音乐识别缓存条目是否包含有效媒体 ID。 */
function isMusicRecognized(item: MusicRecognitionCacheItem): boolean {
  return Boolean(item.media_id)
}

/** 获取音乐缓存条目的艺术家展示文本，参与关键词搜索。 */
function getMusicArtistText(item: MusicRecognitionCacheItem): string {
  return (item.artists || []).join(' / ')
}

/** 获取移动端识别缓存卡片的稳定渲染 key。 */
function getRecognitionCacheItemKey(item: RecognitionCacheItem): string {
  return item.key
}

/** 获取本地化的媒体类型名称。 */
function getMediaTypeLabel(mediaType: string): string {
  if (mediaType === 'movie') return t('setting.cache.mediaType.movie')
  if (mediaType === 'tv') return t('setting.cache.mediaType.tv')
  return t('setting.cache.mediaType.unknown')
}

/** 获取媒体类型对应的主题颜色。 */
function getMediaTypeColor(mediaType: string): string {
  if (mediaType === 'movie') return 'primary'
  if (mediaType === 'tv') return 'success'
  return 'secondary'
}

/** 获取识别状态的本地化名称。 */
function getRecognitionStatusLabel(item: RecognitionCacheItem): string {
  return isRecognized(item) ? t('setting.cache.recognized') : t('setting.cache.unrecognized')
}

onMounted(() => {
  void loadCacheData()
})

// 小屏幕下切换到"全部"时回退为影视，避免两个列表同时渲染
watch(
  isMobile,
  mobile => {
    if (mobile && typeFilter.value === 'all') {
      typeFilter.value = 'media'
    }
  },
  { immediate: true },
)

watch([searchFilter, statusFilter, typeFilter], () => {
  resetMobilePagination()
})
</script>

<template>
  <section class="recognition-cache-panel">
    <div class="cache-panel-toolbar">
      <div class="cache-panel-stats">
        <div class="cache-panel-stat cache-panel-stat--primary">
          <VIcon icon="mdi-database-outline" :size="isMobile ? 32 : 22" />
          <div>
            <strong class="num">{{ totalCount }}</strong>
            <span>{{ t('setting.cache.totalCount') }}</span>
          </div>
        </div>
        <div class="cache-panel-stat cache-panel-stat--success">
          <VIcon icon="mdi-check-decagram-outline" :size="isMobile ? 32 : 22" />
          <div>
            <strong class="num">{{ recognizedCount }}</strong>
            <span>{{ t('setting.cache.recognized') }}</span>
          </div>
        </div>
        <div v-if="!isMobile || cacheData.shared_recognize_enabled" class="cache-panel-stat cache-panel-stat--warning">
          <VIcon icon="mdi-help-circle-outline" size="22" />
          <div>
            <strong class="num">{{ unrecognizedCount }}</strong>
            <span>{{ t('setting.cache.unrecognized') }}</span>
          </div>
        </div>
        <div v-if="cacheData.shared_recognize_enabled" class="cache-panel-stat cache-panel-stat--info">
          <VIcon icon="mdi-cloud-check-outline" :size="isMobile ? 32 : 22" />
          <div>
            <strong class="num">{{ cacheData.shared_recognized }}</strong>
            <span>{{ t('setting.cache.sharedRecognized') }}</span>
          </div>
        </div>
      </div>

      <div v-if="!isMobile" class="cache-panel-actions">
        <VBtn icon variant="text" color="primary" :loading="loading" @click="loadCacheData(true)">
          <VIcon icon="mdi-refresh" />
          <VTooltip activator="parent" location="bottom">{{ t('setting.cache.refreshList') }}</VTooltip>
        </VBtn>
        <VBtn
          icon
          variant="text"
          color="warning"
          :disabled="totalSelectedCount === 0"
          :loading="loading"
          @click="deleteSelectedItems"
        >
          <VIcon icon="mdi-delete-sweep-outline" />
          <VTooltip activator="parent" location="bottom">
            {{ t('setting.cache.deleteSelected') }} ({{ totalSelectedCount }})
          </VTooltip>
        </VBtn>
        <VBtn icon variant="text" color="error" :loading="loading" @click="clearAllCache">
          <VIcon icon="mdi-delete-variant" />
          <VTooltip activator="parent" location="bottom">{{ t('setting.cache.clearAll') }}</VTooltip>
        </VBtn>
      </div>
    </div>

    <div class="cache-panel-filters">
      <VTextField
        v-model="searchFilter"
        class="cache-panel-filter"
        :label="isMobile ? undefined : recognitionFilterPlaceholder"
        :placeholder="isMobile ? recognitionFilterPlaceholder : undefined"
        prepend-inner-icon="mdi-magnify"
        variant="outlined"
        :density="isMobile ? 'comfortable' : 'compact'"
        :single-line="isMobile"
        clearable
        hide-details
      />
      <VSelect
        v-model="typeFilter"
        class="cache-panel-filter"
        :label="isMobile ? undefined : t('setting.cache.recognitionType')"
        :placeholder="isMobile ? t('setting.cache.recognitionType') : undefined"
        :items="typeOptions"
        prepend-inner-icon="mdi-shape-outline"
        variant="outlined"
        :density="isMobile ? 'comfortable' : 'compact'"
        :single-line="isMobile"
        hide-details
      />
      <VSelect
        v-model="statusFilter"
        class="cache-panel-filter"
        :label="isMobile ? undefined : t('setting.cache.recognitionStatus')"
        :placeholder="isMobile ? t('setting.cache.recognitionStatus') : undefined"
        :items="statusOptions"
        prepend-inner-icon="mdi-list-status"
        variant="outlined"
        :density="isMobile ? 'comfortable' : 'compact'"
        :single-line="isMobile"
        hide-details
      />
    </div>

    <div v-if="isMobile" class="cache-panel-mobile-actions">
      <VBtn variant="tonal" color="primary" :loading="loading" prepend-icon="mdi-refresh" @click="loadCacheData(true)">
        {{ t('setting.cache.refresh') }}
      </VBtn>
      <VBtn variant="tonal" color="error" :loading="loading" prepend-icon="mdi-delete-variant" @click="clearAllCache">
        {{ t('setting.cache.clearAll') }}
      </VBtn>
    </div>

    <template v-if="showMediaSection">
      <div v-if="typeFilter === 'all'" class="recognition-cache-section-title">
        <VIcon icon="mdi-movie-search-outline" size="18" />
        <span>{{ recognitionSourceName }}</span>
      </div>

      <template v-if="isMobile">
        <VInfiniteScroll
          v-if="mobileVisibleData.length > 0 || loading"
          :key="mobileInfiniteKey"
          mode="intersect"
          side="end"
          :items="mobileVisibleData"
          class="recognition-cache-mobile-scroll"
          @load="loadMoreMobileCache"
        >
          <template #loading>
            <div class="cache-panel-load-state">
              <VProgressCircular indeterminate color="primary" size="22" width="3" />
              <span>{{ t('setting.cache.loadingMore') }}</span>
            </div>
          </template>

          <template #empty />

          <ProgressiveCardGrid
            v-if="mobileVisibleData.length > 0"
            :items="mobileVisibleData"
            :columns="1"
            :gap="10"
            :estimated-item-height="152"
            :overscan-rows="5"
            :get-item-key="getRecognitionCacheItemKey"
          >
            <template #default="{ item }">
              <article class="recognition-cache-mobile-item">
                <div class="recognition-cache-poster rounded-md">
                  <VImg v-if="getPosterUrl(item)" :src="getPosterUrl(item)" :alt="item.title || item.key" cover />
                  <VIcon v-else icon="mdi-image-off-outline" size="28" />
                </div>

                <div class="recognition-cache-mobile-item__content">
                  <div class="recognition-cache-mobile-item__title">
                    {{ item.title || t('setting.cache.unrecognized') }}
                  </div>
                  <div class="recognition-cache-mobile-item__meta">
                    <VChip size="x-small" variant="tonal" :color="getMediaTypeColor(item.media_type)">
                      {{ getMediaTypeLabel(item.media_type) }}
                    </VChip>
                    <span v-if="item.year" class="num">{{ item.year }}</span>
                    <span v-if="isRecognized(item)" class="num"
                      >{{ recognitionIdLabel }} #{{ getRecognitionId(item) }}</span
                    >
                  </div>
                  <div class="recognition-cache-mobile-item__key">{{ item.key }}</div>
                </div>

                <VBtn
                  icon
                  size="small"
                  variant="text"
                  color="error"
                  :aria-label="t('common.delete')"
                  @click="deleteSingleItem(item)"
                >
                  <VIcon icon="mdi-delete-outline" size="20" />
                </VBtn>
              </article>
            </template>
          </ProgressiveCardGrid>
        </VInfiniteScroll>

        <div v-else class="cache-panel-empty">
          <VIcon icon="mdi-database-search-outline" size="42" />
          <strong>{{ t('setting.cache.noRecognitionCache', { source: recognitionSourceName }) }}</strong>
          <span>{{ t('setting.cache.noRecognitionCacheHint') }}</span>
        </div>
      </template>

      <VDataTable
        v-else
        v-model="selectedItems"
        class="recognition-cache-table"
        :headers="tableHeaders"
        :items="filteredData"
        :loading="loading"
        item-value="key"
        show-select
        hover
        :items-per-page-text="t('common.itemsPerPage')"
        :no-data-text="t('common.noDataText')"
        :loading-text="t('common.loadingText')"
      >
        <template #item.poster="{ item }">
          <div class="recognition-cache-table__poster rounded-md">
            <VImg v-if="getPosterUrl(item)" :src="getPosterUrl(item)" :alt="item.title || item.key" cover />
            <VIcon v-else icon="mdi-image-off-outline" />
          </div>
        </template>

        <template #item.key="{ item }">
          <div class="recognition-cache-table__key">{{ item.key }}</div>
        </template>

        <template #item.result="{ item }">
          <div class="recognition-cache-result">
            <strong>{{ item.title || t('setting.cache.unrecognized') }}</strong>
            <span v-if="item.year" class="num">{{ item.year }}</span>
            <VChip size="x-small" variant="tonal" :color="getMediaTypeColor(item.media_type)">
              {{ getMediaTypeLabel(item.media_type) }}
            </VChip>
          </div>
        </template>

        <template #item.recognition_id="{ item }">
          <span v-if="isRecognized(item)" class="font-weight-medium num">#{{ getRecognitionId(item) }}</span>
          <span v-else class="text-medium-emphasis">-</span>
        </template>

        <template #item.status="{ item }">
          <VChip size="small" variant="tonal" :color="isRecognized(item) ? 'success' : 'warning'">
            {{ getRecognitionStatusLabel(item) }}
          </VChip>
        </template>

        <template #item.actions="{ item }">
          <VBtn icon size="small" variant="text" color="error" @click="deleteSingleItem(item)">
            <VIcon icon="mdi-delete-outline" size="18" />
            <VTooltip activator="parent" location="start">{{ t('common.delete') }}</VTooltip>
          </VBtn>
        </template>

        <template #no-data>
          <div class="cache-panel-empty">
            <VIcon icon="mdi-database-search-outline" size="42" />
            <strong>{{ t('setting.cache.noRecognitionCache', { source: recognitionSourceName }) }}</strong>
            <span>{{ t('setting.cache.noRecognitionCacheHint') }}</span>
          </div>
        </template>
      </VDataTable>
    </template>

    <template v-if="showMusicSection">
      <div v-if="typeFilter === 'all'" class="recognition-cache-section-title">
        <VIcon icon="mdi-music-note-outline" size="18" />
        <span>{{ musicSourceName }}</span>
      </div>

      <MusicRecognitionCachePanel
        :items="filteredMusicData"
        :loading="loading"
        :selected-items="selectedMusicItems"
        @update:selected-items="selectedMusicItems = $event"
        @delete="deleteMusicItem"
      />
    </template>
  </section>
</template>

<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.recognition-cache-panel {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  padding: 1.25rem;
  gap: 1rem;
  min-block-size: 0;
  overflow-y: auto;
}

.recognition-cache-section-title {
  display: flex;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: var(--mp-text-body);
  font-weight: 700;
  gap: 0.5rem;
  margin-block-start: 0.25rem;
}

.cache-panel-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.cache-panel-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 0.625rem;
}

.cache-panel-stat {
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

.cache-panel-stat strong,
.cache-panel-stat span {
  display: block;
}

.cache-panel-stat strong {
  color: var(--mp-fg);
  font-size: var(--mp-text-heading);
  line-height: 1.15;
}

.cache-panel-stat span {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  margin-block-start: 3px;
}

.cache-panel-stat--primary {
  color: var(--mp-primary-fg);
}

.cache-panel-stat--success {
  color: var(--mp-success-fg);
}

.cache-panel-stat--warning {
  color: var(--mp-warning-fg);
}

.cache-panel-stat--info {
  color: var(--mp-info-fg);
}

.cache-panel-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 2px;
}

.cache-panel-filters {
  display: grid;
  gap: 0.75rem;
  grid-template-columns: minmax(0, 1fr) minmax(150px, 0.28fr) minmax(150px, 0.28fr);
}

.cache-panel-filters :deep(.v-field) {
  border-radius: var(--app-field-radius);
  background: var(--mp-muted);
}

.cache-panel-mobile-actions {
  display: grid;
  gap: 0.625rem;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.cache-panel-mobile-actions :deep(.v-btn) {
  min-block-size: 2.75rem;
}

.recognition-cache-table {
  overflow: hidden;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-surface-radius);
  box-shadow: none;
}

.recognition-cache-table__poster,
.recognition-cache-poster {
  display: flex;
  overflow: hidden;
  align-items: center;
  justify-content: center;
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.36);
}

.recognition-cache-table__poster {
  block-size: 3.875rem;
  inline-size: 2.75rem;
  margin-block: 0.25rem;
}

.recognition-cache-table__poster :deep(.v-img),
.recognition-cache-poster :deep(.v-img) {
  block-size: 100%;
  inline-size: 100%;
}

.recognition-cache-table__key {
  color: rgba(var(--v-theme-on-surface), 0.68);
  font-family: monospace;
  font-size: var(--mp-text-caption);
  max-inline-size: 36rem;
  overflow-wrap: anywhere;
}

.recognition-cache-result {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem;
}

.recognition-cache-result strong {
  color: rgba(var(--v-theme-on-surface), 0.88);
  inline-size: 100%;
}

.recognition-cache-result span {
  color: rgba(var(--v-theme-on-surface), 0.56);
  font-size: var(--mp-text-caption);
}

.cache-panel-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 1.5rem;
  color: rgba(var(--v-theme-on-surface), 0.48);
  gap: 0.5rem;
  min-block-size: 14rem;
  text-align: center;
}

.cache-panel-empty strong {
  color: rgba(var(--v-theme-on-surface), 0.78);
  font-size: var(--mp-text-title);
}

.cache-panel-empty span {
  font-size: var(--mp-text-subbody);
  max-inline-size: 30rem;
}

@media (width <= 959.98px) {
  .recognition-cache-panel {
    block-size: 100%;
    padding-block: 0.875rem calc(1.125rem + env(safe-area-inset-bottom));
    padding-inline: 1rem;
  }

  .cache-panel-toolbar {
    align-items: flex-start;
  }

  .cache-panel-stats {
    display: grid;
    flex: 1 1 auto;
    gap: 0.75rem;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .cache-panel-stat {
    flex-direction: row;
    align-items: center;
    padding: 1.125rem;
    gap: 0.875rem;
    min-block-size: 5.75rem;
    min-inline-size: 0;
  }

  .cache-panel-stat strong {
    font-size: var(--mp-text-display);
    font-weight: 800;
    line-height: 1.05;
    white-space: nowrap;
  }

  .cache-panel-stat span {
    font-size: var(--mp-text-body);
    font-weight: 600;
    margin-block-start: 0.5rem;
  }

  .cache-panel-filters {
    gap: 0.625rem;
    grid-template-columns: 1fr;
  }

  .cache-panel-filter :deep(.v-field__outline) {
    color: rgba(var(--v-theme-on-surface), 0.18);
  }

  .cache-panel-filter :deep(.v-field__input) {
    color: rgba(var(--v-theme-on-surface), 0.72);
    font-size: var(--mp-text-title);
    min-block-size: 3.375rem;
  }

  .recognition-cache-mobile-scroll {
    overflow: visible !important;
    min-block-size: 20rem;
  }

  .recognition-cache-mobile-scroll :deep(.v-infinite-scroll__container),
  .recognition-cache-mobile-scroll :deep(.progressive-card-grid),
  .recognition-cache-mobile-scroll :deep(.progressive-card-grid__track) {
    overflow: visible !important;
  }

  .recognition-cache-mobile-scroll :deep(.v-infinite-scroll__side) {
    padding-block: 0.875rem 2px;
  }

  .cache-panel-load-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    color: rgba(var(--v-theme-on-surface), 0.58);
    font-size: var(--mp-text-title);
    font-weight: 700;
    gap: 0.5rem;
    min-block-size: 4.375rem;
  }

  .recognition-cache-mobile-item {
    display: grid;
    align-items: start;
    padding: 0.75rem;
    border: 1px solid var(--mp-border);
    border-radius: var(--app-surface-radius);
    background: var(--mp-muted);
    box-shadow: none;
    gap: 0.75rem;
    grid-template-columns: 54px minmax(0, 1fr) 36px;
  }

  .recognition-cache-poster {
    block-size: 4.875rem;
    inline-size: 3.375rem;
  }

  .recognition-cache-mobile-item__content {
    min-inline-size: 0;
  }

  .recognition-cache-mobile-item__title {
    color: rgba(var(--v-theme-on-surface), 0.9);
    font-size: var(--mp-text-title);
    font-weight: 700;
    overflow-wrap: anywhere;
  }

  .recognition-cache-mobile-item__meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    color: rgba(var(--v-theme-on-surface), 0.58);
    font-size: var(--mp-text-caption);
    gap: 0.4375rem;
    margin-block-start: 0.4375rem;
  }

  .recognition-cache-mobile-item__key {
    color: rgba(var(--v-theme-on-surface), 0.48);
    font-family: monospace;
    font-size: var(--mp-text-micro);
    line-height: 1.35;
    margin-block-start: 0.5rem;
    overflow-wrap: anywhere;
  }
}

@media (width <= 374.98px) {
  .recognition-cache-panel {
    padding-inline: 0.75rem;
  }

  .cache-panel-stat {
    padding: 0.75rem;
    gap: 0.625rem;
  }
}
</style>
