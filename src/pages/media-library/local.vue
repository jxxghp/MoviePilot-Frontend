<script setup lang="ts">
import api from '@/api'
import { getApiErrorMessage } from '@/api/client'
import { useUserStore } from '@/stores'
import { LOCAL_SERVER, librarySelection, localResource } from '@/utils/localLibrary'
import LocalLibraryPlayer from '@/components/LocalLibraryPlayer.vue'
import noImage from '@images/no-image.jpeg'

/** 媒体库列表、收藏、季集和继续观看的共同卡片结构。 */
interface Item {
  item_id: string
  title: string
  original_title?: string
  subtitle?: string
  item_type: string
  media_type?: string
  year?: number | string
  rating?: number
  duration_ms?: number
  overview?: string
  tagline?: string
  genres?: string[]
  studios?: string[]
  poster?: string
  backdrop?: string
  thumb?: string
  image?: string
  series_id?: string
  series_name?: string
  season_id?: string
  season_name?: string
  season_number?: number
  episode_number?: number
  season_count?: number
  episode_count?: number
  unplayed_count?: number
  played?: boolean
  favorite?: boolean
  played_percentage?: number
  percent?: number
  media_sources?: { id: string; name: string; container: string; size?: number }[]
}

/** 目录或季集分页窗口与总数。 */
interface Page {
  items: Item[]
  total_count?: number
  has_more: boolean
  next_start_index: number
}

/** 媒体库动态筛选项。 */
interface FilterOptions {
  item_types?: string[]
  genres?: string[]
  years?: number[]
  sort_options?: string[]
}

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const base = '/media-library/local'
const userStore = useUserStore()
const userID = userStore.userID

const folders = ref<{ id: string; name: string; item_count?: number }[]>([])
const selected = ref('')
const shelf = ref('browse')
const search = ref('')
const keyword = ref('')
const sort = ref('date_created')
const played = ref('')
const itemType = ref('')
const genre = ref('')
const yearFilter = ref<string | number>('')
const filterOptions = ref<FilterOptions>({})
const totalCount = ref<number | null>(null)
const pageSize = 36

const parent = ref<Item>()
const detail = ref<Item>()
const source = ref('')
const playing = ref(false)
const items = ref<Item[]>([])
const busy = ref(false)
const writing = ref(false)
const error = ref('')
const more = ref(false)

const sources = computed(() => detail.value?.media_sources ?? [])
const currentItem = computed(() => detail.value || parent.value)
const heroBackdrop = computed(() => {
  const target = currentItem.value
  return localResource(target?.backdrop || target?.thumb || target?.poster || target?.image)
})
const isEpisodeGrid = computed(
  () =>
    parent.value?.item_type === 'Season' ||
    (items.value.length > 0 && items.value.every(i => i.item_type === 'Episode')),
)
const isSeasonGrid = computed(
  () =>
    parent.value?.item_type === 'Series' && items.value.length > 0 && items.value.every(i => i.item_type === 'Season'),
)
const activeFolderName = computed(() => folders.value.find(row => row.id === selected.value)?.name || '')

const statusOptions = computed(() => [
  { title: t('localLibrary.all'), value: '' },
  { title: t('localLibrary.unplayed'), value: 'unplayed' },
  { title: t('localLibrary.played'), value: 'played' },
])
const typeOptions = computed(() => [
  { title: t('localLibrary.all'), value: '' },
  { title: t('localLibrary.typeMovie'), value: 'Movie' },
  { title: t('localLibrary.typeSeries'), value: 'Series' },
])
const sortOptions = computed(() => [
  { title: t('localLibrary.latest'), value: 'date_created' },
  { title: t('localLibrary.premiereDate'), value: 'premiere_date' },
  { title: t('localLibrary.ratingSort'), value: 'rating' },
  { title: t('localLibrary.byName'), value: 'name' },
])
const showTypeFilter = computed(() => {
  const types = filterOptions.value.item_types ?? []
  return types.length > 1
})

let sequence = 0
let next = 0

/** 格式化毫秒时长为分钟文本。 */
function formatDuration(ms?: number): string {
  if (!ms || ms < 60000) return ''
  return t('localLibrary.durationMinutes', { minutes: Math.max(1, Math.round(ms / 60000)) })
}

/** 格式化单集编号标签。 */
function formatEpisodeCode(row: Item): string {
  if (row.season_number !== undefined && row.episode_number !== undefined) {
    return `S${String(row.season_number).padStart(2, '0')}E${String(row.episode_number).padStart(2, '0')}`
  }
  if (row.episode_number !== undefined) {
    return t('localLibrary.episodeLabel', { num: row.episode_number })
  }
  return ''
}

/** 格式化卡片副标题元数据（年份与媒体维度）。 */
function formatCardMeta(row: Item): string {
  const parts: string[] = []
  if (row.subtitle) return row.subtitle
  if (row.item_type === 'Episode') {
    const code = formatEpisodeCode(row)
    if (code) parts.push(code)
    const duration = formatDuration(row.duration_ms)
    if (duration) parts.push(duration)
    return parts.join(' · ')
  }
  if (row.year) parts.push(String(row.year))
  if (row.item_type === 'Series') {
    parts.push(
      row.season_count ? t('localLibrary.seasonCount', { count: row.season_count }) : t('localLibrary.typeSeries'),
    )
  } else if (row.item_type === 'Movie') {
    parts.push(t('localLibrary.typeMovie'))
  } else if (row.item_type === 'Season' && row.episode_count) {
    parts.push(t('localLibrary.episodeCount', { count: row.episode_count }))
  }
  return parts.join(' · ')
}

/** 以路由保存剧集层级，浏览器的后退操作会回到上一季或库列表。 */
function open(item: Item) {
  void router.push({ path: base, query: { ...route.query, library: selected.value, item: item.item_id } })
}

/** 返回媒体库根视图或指定父级条目。 */
function navigateToRoot(folderId?: string) {
  const targetFolder = folderId !== undefined ? folderId : selected.value
  void router.push({ path: base, query: targetFolder ? { library: targetFolder } : {} })
}

/** 切换目录文件夹并重置筛选。 */
function selectFolder(folderId: string) {
  selected.value = folderId
  itemType.value = ''
  genre.value = ''
  yearFilter.value = ''
  librarySelection(userID, LOCAL_SERVER, folderId)
  void router.replace({ path: base, query: folderId ? { library: folderId } : {} })
}

/** 目录与主页切换时清除下钻状态。 */
function selectShelf() {
  search.value = ''
  keyword.value = ''
  if (route.query.item) void router.push({ path: base, query: selected.value ? { library: selected.value } : {} })
  else void load()
}

/** 拉取当前库的风格、年份和媒体维度筛选选项。 */
async function loadFilterOptions(libraryId: string) {
  try {
    const options = await api.get<FilterOptions>('mediaserver/filters', {
      params: { server: LOCAL_SERVER, library_id: libraryId || undefined },
      feedback: 'silent',
    })
    filterOptions.value = options ?? {}
  } catch {
    filterOptions.value = {}
  }
}

/** 读取授权目录，服务端返回的目录范围优先于旧链接。 */
async function load(append = false) {
  const id = ++sequence
  busy.value = true
  error.value = ''
  if (!append) {
    next = 0
    items.value = []
    totalCount.value = null
    playing.value = false
    detail.value = undefined
    parent.value = undefined
    more.value = false
  }
  try {
    const server = LOCAL_SERVER
    const itemid = String(route.query.item || '')
    if (!append) {
      const rows = await api.get<{ id: string; name: string; item_count?: number }[]>('mediaserver/library', {
        params: { server },
      })
      if (sequence !== id) return
      folders.value = rows ?? []
      const explicit = typeof route.query.library === 'string'
      const folder = explicit ? String(route.query.library) : itemid ? '' : librarySelection(userID, LOCAL_SERVER)
      selected.value = folder && folders.value.some(row => row.id === folder) ? folder : ''
      if (explicit && (!folder || selected.value)) librarySelection(userID, LOCAL_SERVER, selected.value)
      if (!itemid && shelf.value === 'browse') {
        void loadFilterOptions(selected.value)
      }
      if (itemid) {
        const item = await api.get<Item>('mediaserver/detail', { params: { server, itemid } })
        if (sequence !== id) return
        if (['Movie', 'Episode'].includes(item.item_type)) {
          source.value = item.media_sources?.[0]?.id ?? ''
          detail.value = item
          return
        }
        parent.value = item
      }
    }
    if (!parent.value && shelf.value !== 'browse') {
      const rows = await api.get<Item[]>('mediaserver/' + shelf.value, {
        params: { server, count: shelf.value === 'playing' ? 100 : pageSize, page: next + 1 },
      })
      if (sequence !== id) return
      items.value.push(...(rows ?? []))
      totalCount.value = items.value.length
      next++
      more.value = shelf.value === 'favorites' && (rows?.length ?? 0) === pageSize
      return
    }
    const page = await api.get<Page>('mediaserver/browse', {
      params: {
        server,
        start_index: next,
        limit: pageSize,
        parent_id: parent.value?.item_id,
        library_id: selected.value || undefined,
        item_type: parent.value ? undefined : itemType.value || undefined,
        genre: parent.value ? undefined : genre.value || undefined,
        year: parent.value ? undefined : yearFilter.value || undefined,
        keyword: parent.value ? undefined : keyword.value || undefined,
        sort_by: sort.value,
        sort_order: sort.value === 'name' ? 'asc' : 'desc',
        played_filter: parent.value ? undefined : played.value || undefined,
      },
    })
    if (sequence !== id) return
    items.value.push(...(page.items ?? []))
    totalCount.value = typeof page.total_count === 'number' ? page.total_count : items.value.length
    next = page.next_start_index
    more.value = page.has_more
  } catch (e) {
    if (id === sequence) error.value = getApiErrorMessage(e) || t('localLibrary.failed')
  } finally {
    if (id === sequence) busy.value = false
  }
}

/** 先取得服务端回执，再更新当前条目。 */
async function toggle(field: 'played' | 'favorite') {
  const row = detail.value || parent.value
  if (!row || writing.value) return
  writing.value = true
  const value = !row[field]
  try {
    await api.post('mediaserver/' + field, {
      server: LOCAL_SERVER,
      item_id: row.item_id,
      [field]: value,
      item_type: row.item_type,
      server_type: 'local',
      title: row.title,
    })
    row[field] = value
    if (field === 'played') void load()
  } catch (e) {
    error.value = getApiErrorMessage(e) || t('localLibrary.failed')
  } finally {
    writing.value = false
  }
}

/** 使用明确的空字符串，防止清空事件早于双向绑定更新。 */
function clearFilter() {
  search.value = ''
  filter()
}

/** 只在提交关键词时查询，保证翻页时条件固定。 */
function filter() {
  keyword.value = search.value?.trim() ?? ''
  void load()
}

watch(
  () => route.fullPath,
  () => {
    if (route.path !== base) return
    void load()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  sequence++
})
</script>

<template>
  <VContainer fluid class="local-library">
    <!-- 顶栏导航、面包屑与操作按钮 -->
    <div class="local-header d-flex align-center gap-3 mb-4 flex-wrap">
      <VBtn
        v-if="route.query.item"
        variant="tonal"
        size="small"
        icon="mdi-arrow-left"
        :aria-label="t('localLibrary.back')"
        @click="router.options.history.state.back?.toString().startsWith(base) ? router.back() : router.replace(base)"
      />
      <div class="d-flex flex-column min-w-0">
        <div
          v-if="route.query.item"
          class="local-breadcrumb text-caption text-medium-emphasis d-flex align-center gap-1 flex-wrap"
        >
          <button type="button" class="local-breadcrumb__link" @click="navigateToRoot('')">
            {{ t('localLibrary.title') }}
          </button>
          <template v-if="activeFolderName">
            <VIcon icon="mdi-chevron-right" size="14" />
            <button type="button" class="local-breadcrumb__link" @click="navigateToRoot(selected)">
              {{ activeFolderName }}
            </button>
          </template>
          <template v-if="currentItem?.series_id && currentItem.series_name && currentItem.item_type !== 'Series'">
            <VIcon icon="mdi-chevron-right" size="14" />
            <button
              type="button"
              class="local-breadcrumb__link"
              @click="router.push({ path: base, query: { library: selected, item: currentItem.series_id } })"
            >
              {{ currentItem.series_name }}
            </button>
          </template>
          <template v-if="currentItem?.season_id && currentItem.season_name && currentItem.item_type === 'Episode'">
            <VIcon icon="mdi-chevron-right" size="14" />
            <button
              type="button"
              class="local-breadcrumb__link"
              @click="router.push({ path: base, query: { library: selected, item: currentItem.season_id } })"
            >
              {{ currentItem.season_name }}
            </button>
          </template>
        </div>
        <div class="d-flex align-center gap-2 flex-wrap">
          <h2 class="text-h5 font-weight-bold text-truncate">
            {{ detail?.title || parent?.title || t('localLibrary.title') }}
          </h2>
          <VChip v-if="!route.query.item && totalCount !== null && !busy" size="small" variant="tonal" color="primary">
            {{ t('localLibrary.itemCount', { count: totalCount }) }}
          </VChip>
        </div>
      </div>

      <VSpacer />

      <template v-if="detail || parent">
        <VBtn
          :disabled="writing"
          :color="(detail || parent)?.favorite ? 'error' : undefined"
          variant="tonal"
          rounded="pill"
          :prepend-icon="(detail || parent)?.favorite ? 'mdi-heart' : 'mdi-heart-outline'"
          @click="toggle('favorite')"
        >
          {{ (detail || parent)?.favorite ? t('localLibrary.unfavorite') : t('localLibrary.favorite') }}
        </VBtn>
        <VBtn
          :disabled="writing || playing"
          :color="(detail || parent)?.played ? 'success' : undefined"
          variant="tonal"
          rounded="pill"
          :prepend-icon="(detail || parent)?.played ? 'mdi-check-circle' : 'mdi-check-circle-outline'"
          @click="toggle('played')"
        >
          {{ (detail || parent)?.played ? t('localLibrary.markNew') : t('localLibrary.markPlayed') }}
        </VBtn>
      </template>
      <template v-else-if="userStore.superUser">
        <VBtn
          variant="tonal"
          size="small"
          rounded="pill"
          prepend-icon="mdi-cog-outline"
          @click="router.push({ path: '/setting', query: { tab: 'system' } })"
        >
          {{ t('localLibrary.manage') }}
        </VBtn>
      </template>
    </div>

    <!-- 浏览顶部的分页标签、媒体库胶囊栏和筛选条 -->
    <template v-if="!route.query.item">
      <div class="d-flex align-center justify-space-between flex-wrap gap-3 mb-3">
        <VTabs v-model="shelf" density="comfortable" @update:model-value="selectShelf">
          <VTab v-for="tab in ['browse', 'playing', 'favorites']" :key="tab" :value="tab">
            {{ t('localLibrary.' + tab) }}
          </VTab>
        </VTabs>

        <div
          v-if="shelf === 'browse' && folders.length > 1"
          class="local-folder-pills d-flex align-center gap-2 overflow-x-auto"
        >
          <VChip
            :color="selected === '' ? 'primary' : undefined"
            :variant="selected === '' ? 'flat' : 'tonal'"
            size="small"
            class="flex-shrink-0"
            @click="selectFolder('')"
          >
            {{ t('localLibrary.all') }}
          </VChip>
          <VChip
            v-for="folder in folders"
            :key="folder.id"
            :color="selected === folder.id ? 'primary' : undefined"
            :variant="selected === folder.id ? 'flat' : 'tonal'"
            size="small"
            prepend-icon="mdi-folder-play-outline"
            class="flex-shrink-0"
            @click="selectFolder(folder.id)"
          >
            {{ folder.name }}
          </VChip>
        </div>
      </div>

      <div v-if="shelf === 'browse'" class="local-filters mb-5">
        <VTextField
          v-model="search"
          :label="t('common.search')"
          density="compact"
          append-inner-icon="mdi-magnify"
          clearable
          hide-details
          @click:append-inner="filter"
          @keydown.enter="filter"
          @click:clear="clearFilter"
        />
        <VSelect
          v-if="showTypeFilter"
          v-model="itemType"
          :label="t('localLibrary.typeFilter')"
          :items="typeOptions"
          density="compact"
          hide-details
          @update:model-value="filter"
        />
        <VSelect
          v-model="played"
          :label="t('localLibrary.status')"
          :items="statusOptions"
          density="compact"
          hide-details
          @update:model-value="filter"
        />
        <VSelect
          v-if="(filterOptions.genres?.length ?? 0) > 0"
          v-model="genre"
          :label="t('localLibrary.genreFilter')"
          :items="[
            { title: t('localLibrary.all'), value: '' },
            ...(filterOptions.genres ?? []).map(g => ({ title: g, value: g })),
          ]"
          density="compact"
          hide-details
          @update:model-value="filter"
        />
        <VSelect
          v-model="sort"
          :items="sortOptions"
          :label="t('localLibrary.sort')"
          density="compact"
          hide-details
          @update:model-value="filter"
        />
      </div>
    </template>

    <VAlert v-if="error" type="warning" variant="tonal" class="mb-4">
      {{ error }}
      <template #append>
        <VBtn variant="text" size="small" @click="load()">{{ t('common.retry') }}</VBtn>
      </template>
    </VAlert>

    <VProgressLinear v-if="busy" indeterminate color="primary" class="mb-3 rounded" />

    <!-- 电影 / 单集详情与内嵌播放视图 -->
    <VCard v-if="detail" class="local-hero-card overflow-hidden" data-glass-optical-boundary>
      <template v-if="playing">
        <div class="local-player-toolbar d-flex align-center gap-3 px-4 py-2 flex-wrap">
          <VIcon icon="mdi-play-circle" color="primary" />
          <span class="text-subtitle-2 font-weight-semibold text-truncate">{{ detail.title }}</span>
          <VSpacer />
          <VSelect
            v-if="sources.length > 1"
            v-model="source"
            :items="sources"
            item-title="name"
            item-value="id"
            density="compact"
            variant="outlined"
            hide-details
            style="max-inline-size: 280px"
          />
          <VBtn size="small" variant="tonal" prepend-icon="mdi-stop-circle-outline" @click="playing = false">
            {{ t('localLibrary.stop') }}
          </VBtn>
        </div>
        <LocalLibraryPlayer
          :key="source"
          :item="detail.item_id"
          :source="source"
          :hls="sources.find(s => s.id === source)?.container === 'hls'"
        />
      </template>

      <div class="local-hero-body" :class="{ 'local-hero-body--compact': playing }">
        <div
          v-if="!playing && heroBackdrop"
          class="local-hero-backdrop"
          :style="{ backgroundImage: `url(${heroBackdrop})` }"
          aria-hidden="true"
        />
        <div class="local-hero-content d-flex gap-6 align-start flex-wrap flex-md-nowrap">
          <div v-if="!playing" class="local-hero-poster flex-shrink-0">
            <VImg
              :src="localResource(detail.poster || detail.thumb) || noImage"
              :aspect-ratio="detail.item_type === 'Episode' && detail.thumb ? 16 / 9 : 2 / 3"
              cover
              class="rounded-lg elevation-4"
            />
          </div>

          <div class="local-hero-meta flex-grow-1 min-w-0">
            <div
              v-if="detail.original_title && detail.original_title !== detail.title"
              class="text-body-2 text-medium-emphasis mb-1"
            >
              {{ detail.original_title }}
            </div>
            <div v-if="detail.tagline" class="text-body-2 font-italic text-medium-emphasis mb-3">
              “{{ detail.tagline }}”
            </div>

            <div class="d-flex align-center gap-2 flex-wrap mb-4">
              <VChip v-if="detail.year" size="small" variant="tonal" prepend-icon="mdi-calendar-blank">
                {{ detail.year }}
              </VChip>
              <VChip v-if="detail.rating" size="small" variant="tonal" color="warning" prepend-icon="mdi-star">
                {{ detail.rating.toFixed(1) }}
              </VChip>
              <VChip
                v-if="formatDuration(detail.duration_ms)"
                size="small"
                variant="tonal"
                prepend-icon="mdi-clock-outline"
              >
                {{ formatDuration(detail.duration_ms) }}
              </VChip>
              <VChip v-if="formatEpisodeCode(detail)" size="small" variant="tonal" color="primary">
                {{ formatEpisodeCode(detail) }}
              </VChip>
              <VChip v-for="tag in (detail.genres ?? []).slice(0, 5)" :key="tag" size="small" variant="outlined">
                {{ tag }}
              </VChip>
            </div>

            <div class="local-hero-actions d-flex align-center gap-3 flex-wrap mb-4">
              <VBtn
                v-if="!playing"
                color="primary"
                size="large"
                rounded="pill"
                prepend-icon="mdi-play"
                :disabled="!source"
                @click="playing = true"
              >
                {{ detail.played_percentage ? t('localLibrary.resumePlay') : t('localLibrary.play') }}
              </VBtn>
              <VSelect
                v-if="!playing && sources.length > 0"
                v-model="source"
                :items="sources"
                item-title="name"
                item-value="id"
                :label="t('localLibrary.version')"
                density="comfortable"
                variant="outlined"
                hide-details
                class="local-version-select"
              />
            </div>

            <VProgressLinear
              v-if="detail.played_percentage && !playing"
              :model-value="detail.played_percentage"
              color="primary"
              height="6"
              rounded
              class="mb-4"
              style="max-inline-size: 360px"
            />

            <p v-if="detail.overview" class="local-hero-overview text-body-1 mb-0">
              {{ detail.overview }}
            </p>
          </div>
        </div>
      </div>
    </VCard>

    <!-- 剧集 / 季的头部信息卡 + 子项网格 -->
    <template v-else>
      <VCard
        v-if="parent"
        class="local-hero-card local-hero-card--series overflow-hidden mb-5"
        data-glass-optical-boundary
      >
        <div
          v-if="heroBackdrop"
          class="local-hero-backdrop"
          :style="{ backgroundImage: `url(${heroBackdrop})` }"
          aria-hidden="true"
        />
        <div class="local-hero-content d-flex gap-5 align-start flex-wrap flex-sm-nowrap">
          <div class="local-series-poster flex-shrink-0">
            <VImg
              :src="localResource(parent.poster || parent.image) || noImage"
              :aspect-ratio="2 / 3"
              cover
              class="rounded-lg elevation-3"
            />
          </div>
          <div class="flex-grow-1 min-w-0">
            <div class="d-flex align-center gap-2 flex-wrap mb-2">
              <VChip v-if="parent.year" size="small" variant="tonal">{{ parent.year }}</VChip>
              <VChip v-if="parent.rating" size="small" variant="tonal" color="warning" prepend-icon="mdi-star">
                {{ parent.rating.toFixed(1) }}
              </VChip>
              <VChip v-if="parent.season_count" size="small" variant="tonal" color="primary">
                {{ t('localLibrary.seasonCount', { count: parent.season_count }) }}
              </VChip>
              <VChip v-if="parent.episode_count" size="small" variant="tonal">
                {{ t('localLibrary.episodeCount', { count: parent.episode_count }) }}
              </VChip>
              <VChip v-for="tag in (parent.genres ?? []).slice(0, 5)" :key="tag" size="small" variant="outlined">
                {{ tag }}
              </VChip>
            </div>
            <p v-if="parent.overview" class="local-hero-overview text-body-2 text-medium-emphasis mb-0">
              {{ parent.overview }}
            </p>
          </div>
        </div>
      </VCard>

      <!-- 单集横版 16:9 网格（季下钻） -->
      <div v-if="isEpisodeGrid" class="local-episode-grid">
        <VCard
          v-for="row in items"
          :key="row.item_id"
          :aria-label="row.title"
          class="local-media-card local-episode-card"
          @click="open(row)"
        >
          <div class="local-card-media">
            <VImg
              :src="localResource(row.thumb || row.backdrop || row.poster || row.image) || noImage"
              :aspect-ratio="16 / 9"
              cover
            >
              <div class="local-card-play-overlay" aria-hidden="true">
                <VIcon icon="mdi-play-circle" size="42" color="white" />
              </div>
              <div v-if="formatEpisodeCode(row)" class="local-card-badge local-card-badge--tl">
                {{ formatEpisodeCode(row) }}
              </div>
              <div v-if="row.played" class="local-card-badge local-card-badge--tr local-card-badge--success">
                <VIcon icon="mdi-check" size="14" />
              </div>
              <div v-else-if="formatDuration(row.duration_ms)" class="local-card-badge local-card-badge--tr">
                {{ formatDuration(row.duration_ms) }}
              </div>
              <VProgressLinear
                v-if="row.played_percentage || row.percent"
                :model-value="row.played_percentage || row.percent"
                color="primary"
                height="4"
                class="local-card-progress"
              />
            </VImg>
          </div>
          <div class="pa-3">
            <div class="text-body-2 font-weight-semibold text-truncate">{{ row.title }}</div>
            <div v-if="row.overview" class="local-episode-overview text-caption text-medium-emphasis mt-1">
              {{ row.overview }}
            </div>
          </div>
        </VCard>
      </div>

      <!-- 海报网格（电影、剧集、季、继续观看、收藏） -->
      <div v-else class="local-grid" :class="{ 'local-grid--seasons': isSeasonGrid }">
        <VCard
          v-for="row in items"
          :key="row.item_id"
          :aria-label="row.title"
          class="local-media-card"
          @click="open(row)"
        >
          <div class="local-card-media">
            <VImg :src="localResource(row.poster || row.image || row.thumb) || noImage" :aspect-ratio="2 / 3" cover>
              <div class="local-card-play-overlay" aria-hidden="true">
                <VIcon icon="mdi-play-circle" size="44" color="white" />
              </div>
              <div v-if="row.rating" class="local-card-badge local-card-badge--tl local-card-badge--rating">
                <VIcon icon="mdi-star" size="12" color="warning" class="me-1" />
                {{ row.rating.toFixed(1) }}
              </div>
              <div v-if="row.played" class="local-card-badge local-card-badge--tr local-card-badge--success">
                <VIcon icon="mdi-check" size="14" />
              </div>
              <div
                v-else-if="row.unplayed_count && row.unplayed_count > 0"
                class="local-card-badge local-card-badge--tr local-card-badge--count"
              >
                {{ row.unplayed_count }}
              </div>
              <VProgressLinear
                v-if="row.played_percentage || row.percent"
                :model-value="row.played_percentage || row.percent"
                color="primary"
                height="4"
                class="local-card-progress"
              />
            </VImg>
          </div>
          <div class="pa-2">
            <div class="text-body-2 font-weight-semibold text-truncate">{{ row.title }}</div>
            <div v-if="formatCardMeta(row)" class="text-caption text-medium-emphasis text-truncate mt-0.5">
              {{ formatCardMeta(row) }}
            </div>
          </div>
        </VCard>
      </div>
    </template>

    <div v-if="!busy && !detail && !error && !items.length" class="local-empty text-center py-16">
      <VIcon icon="mdi-movie-open-off-outline" size="48" class="text-medium-emphasis mb-3" />
      <div class="text-body-1 text-medium-emphasis">{{ t('common.noData') }}</div>
    </div>

    <div v-if="more" class="text-center mt-6">
      <VBtn variant="tonal" rounded="pill" :loading="busy" @click="load(true)">
        {{ t('common.loadMore') }}
      </VBtn>
    </div>
  </VContainer>
</template>

<style scoped>
.local-library {
  max-inline-size: 1560px;
}

.local-breadcrumb__link {
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  padding: 0;
  transition: color 0.15s ease;
}

.local-breadcrumb__link:hover {
  color: var(--mp-primary-fg);
}

.local-folder-pills {
  max-inline-size: 100%;
  scrollbar-width: none;
}

.local-folder-pills::-webkit-scrollbar {
  display: none;
}

.local-filters {
  display: grid;
  gap: 12px;
  grid-template-columns: minmax(200px, 1.4fr) repeat(auto-fit, minmax(140px, 1fr));
}

.local-grid {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(auto-fill, minmax(min(168px, 100%), 1fr));
}

.local-episode-grid {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(auto-fill, minmax(min(268px, 100%), 1fr));
}

.local-media-card {
  cursor: pointer;
  overflow: hidden;
  transition:
    transform 0.2s ease,
    box-shadow 0.2s ease;
}

.local-media-card:hover {
  transform: translateY(-3px);
}

.local-card-media {
  position: relative;
  overflow: hidden;
}

.local-card-play-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(8, 12, 20, 0.36);
  opacity: 0;
  transition: opacity 0.18s ease;
}

.local-media-card:hover .local-card-play-overlay {
  opacity: 1;
}

.local-card-badge {
  position: absolute;
  display: inline-flex;
  align-items: center;
  padding-block: 2px;
  padding-inline: 7px;
  border-radius: 999px;
  backdrop-filter: blur(8px);
  background: rgba(13, 16, 23, 0.74);
  color: var(--mp-on-media);
  font-size: var(--mp-text-micro);
  font-weight: 600;
  line-height: 1.3;
}

.local-card-badge--tl {
  inset-block-start: 8px;
  inset-inline-start: 8px;
}

.local-card-badge--tr {
  inset-block-start: 8px;
  inset-inline-end: 8px;
}

.local-card-badge--success {
  background: rgba(var(--v-theme-success), 0.92);
  padding-inline: 5px;
}

.local-card-badge--count {
  background: rgba(var(--v-theme-primary), 0.92);
  min-inline-size: 22px;
  justify-content: center;
}

.local-card-progress {
  position: absolute;
  inset-block-end: 0;
  inset-inline: 0;
}

.local-episode-overview {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-height: 1.45;
}

.local-hero-card {
  position: relative;
}

.local-hero-body {
  position: relative;
  padding: 24px;
}

.local-hero-body--compact {
  padding: 16px 24px;
}

.local-hero-backdrop {
  position: absolute;
  inset: 0;
  background-position: center;
  background-size: cover;
  filter: blur(22px) saturate(1.2);
  opacity: 0.18;
  pointer-events: none;
  transform: scale(1.08);
}

.local-hero-content {
  position: relative;
  z-index: 1;
}

.local-hero-card--series .local-hero-content {
  padding: 20px;
}

.local-hero-poster {
  inline-size: 210px;
}

.local-series-poster {
  inline-size: 132px;
}

.local-version-select {
  min-inline-size: 240px;
  max-inline-size: 420px;
  flex: 1 1 260px;
}

.local-hero-overview {
  line-height: 1.65;
  max-inline-size: 72ch;
}

.local-player-toolbar {
  border-block-end: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

@media (max-width: 760px) {
  .local-filters {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .local-grid {
    grid-template-columns: repeat(auto-fill, minmax(126px, 1fr));
    gap: 12px;
  }

  .local-episode-grid {
    grid-template-columns: 1fr;
    gap: 12px;
  }

  .local-hero-body {
    padding: 16px;
  }

  .local-hero-poster {
    inline-size: 144px;
  }

  .local-series-poster {
    inline-size: 96px;
  }

  .local-version-select {
    min-inline-size: 0;
    inline-size: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .local-media-card,
  .local-card-play-overlay {
    transition: none;
  }
}
</style>
