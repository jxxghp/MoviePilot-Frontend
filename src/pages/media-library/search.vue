<script setup lang="ts">
import api from '@/api'
import type { MediaServerPlayItem, TmdbEpisode } from '@/api/types'
import type { PlayableEpisode } from '@/types/playback'
import LocalLibraryCard, { type LocalLibraryCardItem } from '@/components/cards/LocalLibraryCard.vue'
import MediaEpisodePickerDialog from '@/components/dialog/MediaEpisodePickerDialog.vue'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import NoDataFound from '@/components/states/NoDataFound.vue'
import GlassMediaBackdrop from '@/components/theme/GlassMediaBackdrop.vue'
import { usePosterCardLayout } from '@/composables/usePosterCardLayout'
import noImage from '@images/no-image.jpeg'
import { useGlobalSettingsStore } from '@/stores'
import { useNativePageHeader } from '@/native/page'
import { getProxyImageUrl, getTmdbImageUrl } from '@/utils/imageUtils'
import {
  canUseNativeMediaPlayback,
  getNativePlaybackArtworkURL,
  playMediaServerLibraryItem,
} from '@/utils/mediaPlayback'
import { formatMediaServerName, isLocalServer, LOCAL_SERVER, localResource } from '@/utils/localLibrary'
import { isMusicEnabled } from '@/utils/musicFeature'
import { useI18n } from 'vue-i18n'

/** 媒体库搜索支持的结果筛选类型。 */
type LibraryFilter = 'all' | '电影' | '电视剧' | '音乐'

/** 媒体服务器提供的季、集与真实单集条目标识。 */
interface EpisodeMap {
  [season: number]: Record<number, string>
}

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const settings = useGlobalSettingsStore()
const musicEnabled = computed(isMusicEnabled)
const { minItemWidth: gridMinItemWidth, gap: gridGap } = usePosterCardLayout()

const searchText = ref<string | null>('')
const activeFilter = ref<LibraryFilter>('all')
const results = ref<MediaServerPlayItem[]>([])
const loading = ref(false)
const failed = ref(false)
const brokenPosters = ref(new Set<string>())
const requestGeneration = ref(0)
const episodeDialog = ref(false)
const selectedSeries = ref<MediaServerPlayItem | null>(null)
const episodeMap = ref<EpisodeMap>({})
const selectedSeason = ref<number | null>(null)
const episodesLoading = ref(false)
const episodesFailed = ref(false)
const episodeMetadata = ref<Record<number, TmdbEpisode[]>>({})
let episodeGeneration = 0

const keyword = computed(() => route.query.query?.toString().trim() || '')
const isNativePlayback = computed(() => canUseNativeMediaPlayback())
const webPageTitle = computed(() =>
  keyword.value ? `${t('dialog.searchBar.mediaLibrary')}: ${keyword.value}` : t('dialog.searchBar.mediaLibrary'),
)
const webCards = computed<LocalLibraryCardItem[]>(() =>
  results.value
    .filter(item => Boolean(item.item_id ?? item.id))
    .map(item => ({
      item_id: String(item.item_id ?? item.id),
      title: item.title,
      subtitle: item.subtitle,
      item_type: resolveLocalItemType(item),
      year: item.year,
      image: item.image,
      played: item.played,
      percent: item.percent,
      unplayed_count: item.unplayed_count,
    })),
)
const filterOptions = computed<Array<{ value: LibraryFilter; label: string }>>(() => [
  { value: 'all', label: t('common.all') },
  { value: '电影', label: t('localLibrary.typeMovie') },
  { value: '电视剧', label: t('mediaType.tv') },
  ...(musicEnabled.value ? [{ value: '音乐' as const, label: t('mediaType.music') }] : []),
])
const seasons = computed(() =>
  Object.keys(episodeMap.value)
    .map(Number)
    .sort((left, right) => (left === 0 ? 1 : right === 0 ? -1 : left - right)),
)
const selectedEpisodes = computed(() => {
  if (selectedSeason.value === null) return []
  return Object.entries(episodeMap.value[selectedSeason.value] || {})
    .map(([episode, itemId]): PlayableEpisode => {
      const number = Number(episode)
      const metadata = episodeMetadata.value[selectedSeason.value!]?.find(item => item.episode_number === number)
      return {
        episode: number,
        itemId,
        name: metadata?.name,
        stillPath: metadata?.still_path,
        overview: metadata?.overview,
        airDate: metadata?.air_date,
        runtime: metadata?.runtime,
      }
    })
    .filter(item => Boolean(item.itemId))
    .sort((left, right) => left.episode - right.episode)
})
const seasonOptions = computed(() =>
  seasons.value.map(value => ({
    value,
    title: value === 0 ? t('media.specials') : t('media.seasonNumber', { number: value }),
  })),
)

/** 仅补充已选服务器对应系列的集元数据；旧后端或未匹配元数据时仍可按真实集号播放。 */
async function loadEpisodeMetadata(season: number) {
  const series = selectedSeries.value
  const itemId = series?.item_id || series?.id
  if (!itemId || !series?.server || episodeMetadata.value[season]) return
  const generation = episodeGeneration
  try {
    const metadata = await api.get<TmdbEpisode[]>('mediaserver/episode-metadata', {
      params: { itemid: String(itemId), server: series.server, season },
      feedback: 'silent',
    })
    if (generation === episodeGeneration) episodeMetadata.value[season] = metadata || []
  } catch {
    // 元数据属于可选展示，保留当前可播放映射，不改用标题猜测其它剧集。
  }
}

/** 切季只补充该季展示信息，不重新查询或替换媒体服务器的可播放条目标识。 */
function changeEpisodeSeason(season: number) {
  selectedSeason.value = season
  void loadEpisodeMetadata(season)
}

/** 与详情页采用相同的集海报尺寸和配置域名。 */
function episodeImage(path: string) {
  return getTmdbImageUrl(path, 'w500', settings.globalSettings.TMDB_IMAGE_DOMAIN)
}

/** 将后端媒体库搜索条目的中文业务类型规范为本地媒体库卡片类型。 */
function resolveLocalItemType(item: MediaServerPlayItem): string {
  if (item.item_type) return item.item_type
  if (item.type === '电影') return 'Movie'
  if (item.type === '电视剧') return 'Series'
  if (item.type === '音乐') return 'Audio'
  return 'Movie'
}

/** 为渐进卡片网格提供稳定的本地条目键。 */
function cardKey(item: LocalLibraryCardItem): string {
  return item.item_id
}

/** 原生端保留跨服务器搜索，Web 仅请求本地媒体库并展示统一媒体卡片。 */
async function searchLibrary() {
  const query = keyword.value
  const generation = ++requestGeneration.value
  if (!query) {
    results.value = []
    loading.value = false
    failed.value = false
    return
  }
  loading.value = true
  failed.value = false
  try {
    const defaultTypes = musicEnabled.value ? ['电影', '电视剧', '音乐'] : ['电影', '电视剧']
    const native = canUseNativeMediaPlayback()
    const types = native && activeFilter.value !== 'all' ? [activeFilter.value] : defaultTypes
    const items = await api.get<MediaServerPlayItem[]>('mediaserver/search', {
      params: { keyword: query, type: types, limit: 40, ...(!native ? { server: LOCAL_SERVER } : {}) },
      paramsSerializer: { indexes: null },
      feedback: 'silent',
    })
    if (generation === requestGeneration.value) {
      // 兼容不识别 server 参数的旧服务，纯 Web 下只展示本地媒体库结果。
      results.value = (items || []).filter(item => native || isLocalServer(item.server, item.server_type))
    }
  } catch (error) {
    console.error(error)
    if (generation === requestGeneration.value) {
      results.value = []
      failed.value = true
    }
  } finally {
    if (generation === requestGeneration.value) loading.value = false
  }
}

/** 提交输入框中的关键词并回到完整媒体库结果；同词再次提交时直接重查以便失败后重试。 */
function submitSearch() {
  const query = (searchText.value ?? '').trim()
  if (!query) return
  if (query === keyword.value) {
    if (activeFilter.value !== 'all') activeFilter.value = 'all'
    else void searchLibrary()
    return
  }
  activeFilter.value = 'all'
  void router.replace({ path: '/media-library/search', query: { query } })
}

/** 为媒体服务器图片添加统一代理、缓存和缩略参数。 */
function posterSource(item: MediaServerPlayItem): string {
  const key = `${item.server || ''}:${item.item_id || item.id || item.title}`
  if (brokenPosters.value.has(key) || !item.image) return noImage
  if (isLocalServer(item.server, item.server_type)) return localResource(item.image) || noImage
  return getProxyImageUrl(item.image, {
    useCache: settings.globalSettings.GLOBAL_IMAGE_CACHE,
    useCookies: item.use_cookies,
    maxWidth: 240,
    quality: 80,
  })
}

/** 图片失败后回退到项目内置占位海报。 */
function markPosterUnavailable(item: MediaServerPlayItem) {
  const key = `${item.server || ''}:${item.item_id || item.id || item.title}`
  brokenPosters.value = new Set(brokenPosters.value).add(key)
}

/** 电视剧先读取媒体服务器的已入库季集映射，再让用户选择准确单集。 */
async function openEpisodePicker(item: MediaServerPlayItem) {
  const generation = ++episodeGeneration
  selectedSeries.value = item
  episodeMap.value = {}
  selectedSeason.value = null
  episodeMetadata.value = {}
  episodesFailed.value = false
  episodeDialog.value = true
  const itemId = item.item_id || item.id
  if (!itemId || !item.server) {
    episodesFailed.value = true
    return
  }
  episodesLoading.value = true
  try {
    const data = await api.get<EpisodeMap>('mediaserver/episodes', {
      params: { itemid: String(itemId), server: item.server },
      feedback: 'silent',
    })
    if (generation !== episodeGeneration) return
    episodeMap.value = data || {}
    selectedSeason.value = seasons.value[0] ?? null
    episodesFailed.value = seasons.value.length === 0
    if (selectedSeason.value !== null) void loadEpisodeMetadata(selectedSeason.value)
  } catch (error) {
    console.error(error)
    if (generation === episodeGeneration) episodesFailed.value = true
  } finally {
    if (generation === episodeGeneration) episodesLoading.value = false
  }
}

/** 按曲目构造原生播放队列，纯 Web 进入所选本地歌曲。 */
function playTrack(item: MediaServerPlayItem) {
  const itemId = item.item_id || item.id
  if (!itemId || !item.server) return
  const queue = results.value
    .filter(track => track.type === '音乐' && (track.item_id || track.id) && track.server)
    .map(track => ({
      itemId: String(track.item_id || track.id),
      title: track.title,
      server: track.server,
      ...(getNativePlaybackArtworkURL(track.image, track.use_cookies)
        ? { artworkURL: getNativePlaybackArtworkURL(track.image, track.use_cookies) }
        : {}),
    }))
  const opened = playMediaServerLibraryItem(
    String(itemId),
    item.title,
    item.server,
    getNativePlaybackArtworkURL(item.image, item.use_cookies),
    queue,
  )
  if (!opened) openLocal(String(itemId), item.server)
}

/** 纯 Web 会话在同源播放器中打开本地结果，外部来源保留原生端播放约定。 */
function openLocal(item: string, server: string) {
  if (isLocalServer(server)) void router.push({ path: '/media-library/play', query: { item } })
}

/** 纯 Web 下点击媒体库卡片直接进入本地媒体库项目详情页。 */
function openLocalDetail(item: Pick<LocalLibraryCardItem, 'item_id'>) {
  if (!item.item_id) return
  void router.push({ path: '/media-library/local', query: { item: item.item_id } })
}

/** 按所选季集条目打开原生视频播放器，并将服务器来源一并传给后端。 */
function playEpisode(item: PlayableEpisode) {
  const series = selectedSeries.value
  const season = selectedSeason.value
  if (!series || !series.server || season === null) return
  const label = `S${String(season).padStart(2, '0')}E${String(item.episode).padStart(2, '0')}`
  episodeDialog.value = false
  const opened = playMediaServerLibraryItem(
    item.itemId,
    `${series.title} · ${label}${item.name ? ` · ${item.name}` : ''}`,
    series.server,
  )
  if (!opened) openLocal(item.itemId, series.server)
}

/** 电视剧先选集，电影和单曲按所选服务的精确条目标识播放。 */
function openResult(item: MediaServerPlayItem) {
  if (item.type === '电视剧') void openEpisodePicker(item)
  else if (item.type === '电影') {
    const id = item.item_id || item.id
    if (!id || !item.server) return
    if (!playMediaServerLibraryItem(String(id), item.title, item.server)) openLocal(String(id), item.server)
  } else playTrack(item)
}

watch(
  keyword,
  value => {
    searchText.value = value
  },
  { immediate: true },
)
watch(
  [keyword, activeFilter, musicEnabled],
  () => {
    if (!musicEnabled.value && activeFilter.value === '音乐') {
      activeFilter.value = 'all'
      return
    }
    void searchLibrary()
  },
  { immediate: true },
)
watch(episodeDialog, visible => {
  if (!visible) episodeGeneration++
})
onUnmounted(() => {
  episodeGeneration++
})

useNativePageHeader({ title: () => t('dialog.searchBar.mediaLibrary') })
</script>

<template>
  <!-- Web 端与媒体信息搜索结果页保持一致：页头标题 + 本地媒体库海报卡片网格，点击进入项目详情 -->
  <div v-if="!isNativePlayback">
    <VPageContentTitle :title="webPageTitle" />
    <LoadingBanner v-if="loading" class="mt-12" />
    <div v-else-if="failed" class="d-flex flex-column align-center ga-2 py-8">
      <span class="text-body-2 text-medium-emphasis">{{ t('error.networkError') }}</span>
      <VBtn prepend-icon="mdi-refresh" size="small" variant="tonal" @click="searchLibrary">
        {{ t('common.retry') }}
      </VBtn>
    </div>
    <div v-else class="library-search-web-grid pt-3 px-0 px-sm-2">
      <GlassMediaBackdrop v-if="webCards.length > 0">
        <ProgressiveCardGrid
          :items="webCards"
          :min-item-width="gridMinItemWidth"
          :gap="gridGap"
          :item-aspect-ratio="1.5"
          :get-item-key="cardKey"
          tabindex="0"
        >
          <template #default="{ item }">
            <LocalLibraryCard
              :item="item"
              variant="poster"
              @open="openLocalDetail(item)"
              @play="openLocalDetail(item)"
            />
          </template>
        </ProgressiveCardGrid>
      </GlassMediaBackdrop>
      <NoDataFound v-else error-code="404" :error-title="t('common.noData')" />
    </div>
    <Teleport to="body">
      <VScrollToTopBtn />
    </Teleport>
  </div>

  <!-- 原生 App 端保留跨服务器搜索与选集直播 -->
  <main v-else class="library-search-page app-surface">
    <header class="library-search-header">
      <form class="library-search-form" role="search" @submit.prevent="submitSearch">
        <VTextField
          v-model="searchText"
          class="library-search-input"
          :aria-label="t('dialog.searchBar.searchPlaceholder')"
          :placeholder="t('dialog.searchBar.searchPlaceholder')"
          prepend-inner-icon="mdi-magnify"
          variant="outlined"
          density="comfortable"
          rounded="pill"
          hide-details
          clearable
        />
        <VBtn
          class="library-search-submit"
          color="primary"
          variant="flat"
          rounded="pill"
          :aria-label="t('common.search')"
          type="submit"
        >
          {{ t('common.search') }}
        </VBtn>
      </form>
      <div class="library-search-toolbar">
        <div class="library-search-filters" role="group" :aria-label="t('dialog.searchBar.mediaLibrary')">
          <button
            v-for="option in filterOptions"
            :key="option.value"
            type="button"
            class="library-filter-pill"
            :class="{ 'is-active': activeFilter === option.value }"
            :aria-pressed="activeFilter === option.value"
            @click="activeFilter = option.value"
          >
            {{ option.label }}
          </button>
        </div>
        <span v-if="!loading && !failed && results.length" class="library-search-count">
          {{ results.length }}
        </span>
      </div>
    </header>

    <section class="library-search-results" aria-live="polite">
      <LoadingBanner v-if="loading" class="py-8" />
      <div v-else-if="results.length" class="library-result-list">
        <div v-for="item in results" :key="`${item.server}:${item.item_id || item.id}`" class="library-result-item">
          <button
            class="library-result-row"
            type="button"
            :aria-label="`${item.title}, ${item.type}`"
            @click="openResult(item)"
          >
            <img
              class="library-result-poster"
              :class="{ 'library-result-poster--square': item.type === '音乐' }"
              :src="posterSource(item)"
              :alt="item.title"
              loading="lazy"
              @error="markPosterUnavailable(item)"
            />
            <span class="library-result-copy">
              <span class="library-result-title">{{ item.title }}</span>
              <span v-if="item.subtitle" class="library-result-subtitle">{{ item.subtitle }}</span>
              <span class="library-result-meta">
                <span class="library-result-badge">{{ item.type }}</span>
                <span v-if="item.year" class="library-result-year">{{ item.year }}</span>
                <span v-if="item.server" class="library-result-server">
                  <VIcon
                    :icon="
                      isLocalServer(item.server, item.server_type) ? 'mdi-folder-play-outline' : 'mdi-server-outline'
                    "
                    size="13"
                    aria-hidden="true"
                  />
                  <span>{{ formatMediaServerName(item.server, t('localLibrary.sourceLocal')) }}</span>
                </span>
              </span>
            </span>
            <VIcon
              class="library-result-action"
              :icon="item.type === '电视剧' ? 'mdi-chevron-right' : 'mdi-play-circle-outline'"
              size="24"
              aria-hidden="true"
            />
          </button>
        </div>
      </div>
      <VAlert
        v-else-if="failed"
        class="library-search-alert"
        type="error"
        variant="tonal"
        density="comfortable"
        rounded="lg"
      >
        <div class="library-search-alert__body">
          <span>{{ t('common.requestFailed') }}</span>
          <VBtn variant="text" size="small" color="error" @click="searchLibrary">
            {{ t('common.retry') }}
          </VBtn>
        </div>
      </VAlert>
      <div v-else-if="!loading" class="library-search-empty">
        <div class="library-search-empty__icon" aria-hidden="true">
          <VIcon :icon="keyword ? 'mdi-movie-open-outline' : 'mdi-magnify'" size="26" />
        </div>
        <span class="library-search-empty__text">
          {{ keyword ? t('common.noData') : t('dialog.searchBar.librarySearch') }}
        </span>
      </div>
    </section>

    <MediaEpisodePickerDialog
      v-model="episodeDialog"
      :season="selectedSeason"
      :seasons="seasonOptions"
      :episodes="selectedEpisodes"
      :loading="episodesLoading"
      :failed="episodesFailed"
      :image-source="episodeImage"
      @update:season="changeEpisodeSeason"
      @play="playEpisode"
    />
  </main>
</template>

<style scoped>
.library-search-web-grid {
  padding-block-end: calc(1.5rem + var(--mp-bottom-clearance, 0px));
}

.library-search-page {
  max-inline-size: 56rem;
  margin-block: 0.5rem calc(1.5rem + var(--mp-bottom-clearance, 0px));
  margin-inline: auto;
  padding: 1.25rem 1.375rem;
  border-radius: var(--app-surface-radius);
  background: var(--mp-surface);
  color: var(--mp-fg);
}

.library-search-header {
  display: grid;
  gap: 0.875rem;
  padding-block-end: 1rem;
}

.library-search-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.625rem;
}

.library-search-submit {
  block-size: 2.75rem;
  padding-inline: 1.25rem;
  font-weight: 600;
}

.library-search-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.library-search-filters {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  overflow-x: auto;
  padding-block: 0.125rem;
  scrollbar-width: none;
}

.library-search-filters::-webkit-scrollbar {
  display: none;
}

.library-filter-pill {
  flex: 0 0 auto;
  block-size: 2rem;
  padding-inline: 0.875rem;
  border: 1px solid var(--mp-filter-pill-border);
  border-radius: 9999px;
  background: var(--mp-filter-pill-bg);
  box-shadow: var(--mp-filter-pill-shadow);
  color: var(--mp-filter-pill-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;
}

.library-filter-pill:hover {
  background: var(--mp-list-row-hover);
}

.library-filter-pill.is-active {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
  font-weight: 600;
}

.library-filter-pill:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: 2px;
}

.library-search-count {
  flex: 0 0 auto;
  padding: 0.125rem 0.5rem;
  border: 1px solid var(--mp-border-subtle);
  border-radius: 9999px;
  background: var(--mp-muted);
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.library-result-list {
  display: grid;
  gap: 0.125rem;
  padding-block-start: 0.5rem;
  border-block-start: 1px solid var(--mp-list-row-divider);
}

.library-result-item {
  position: relative;
  display: flex;
  align-items: center;
  border-radius: 0.75rem;
  transition: background-color 150ms ease;
}

.library-result-item + .library-result-item::before {
  position: absolute;
  inset-block-start: -0.0625rem;
  inset-inline: 0.75rem;
  block-size: 1px;
  background: var(--mp-list-row-divider);
  content: '';
  pointer-events: none;
  transition: opacity 150ms ease;
}

.library-result-item:hover,
.library-result-item:focus-within {
  background: var(--mp-list-row-hover);
}

.library-result-item:hover::before,
.library-result-item:hover + .library-result-item::before,
.library-result-item:focus-within::before,
.library-result-item:focus-within + .library-result-item::before {
  opacity: 0;
}

.library-result-row {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: 3.5rem minmax(0, 1fr) 1.5rem;
  align-items: center;
  gap: 0.875rem;
  min-inline-size: 0;
  min-block-size: 5.75rem;
  padding: 0.625rem 0.75rem;
  border: 0;
  border-radius: 0.75rem;
  background: transparent;
  color: inherit;
  text-align: start;
  cursor: pointer;
}

.library-result-row:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: -2px;
}

.library-result-poster {
  inline-size: 3.5rem;
  aspect-ratio: 2 / 3;
  border: 1px solid var(--mp-border-subtle);
  border-radius: 0.5rem;
  background: var(--mp-muted);
  object-fit: cover;
}

.library-result-poster--square {
  aspect-ratio: 1 / 1;
}

.library-result-copy {
  display: grid;
  min-inline-size: 0;
  gap: 0.25rem;
}

.library-result-title,
.library-result-subtitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.library-result-title {
  color: var(--mp-fg);
  font-size: var(--mp-text-title);
  font-weight: 600;
  line-height: var(--mp-leading-tight);
}

.library-result-subtitle {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  line-height: var(--mp-leading-snug);
}

.library-result-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin-block-start: 0.125rem;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
}

.library-result-badge {
  display: inline-flex;
  align-items: center;
  padding: 0.0625rem 0.4375rem;
  border: 1px solid var(--mp-border-subtle);
  border-radius: 9999px;
  background: var(--mp-muted);
  color: var(--mp-fg);
  font-size: var(--mp-text-micro);
  font-weight: 500;
  line-height: 1.4;
}

.library-result-year {
  font-variant-numeric: tabular-nums;
}

.library-result-server {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  min-inline-size: 0;
}

.library-result-action {
  color: var(--mp-muted-fg);
  transition:
    color 150ms ease,
    transform 150ms ease;
}

.library-result-item:hover .library-result-action,
.library-result-row:focus-visible .library-result-action {
  color: var(--mp-primary-fg);
  transform: translateX(1px);
}

.library-search-alert {
  margin-block-start: 0.5rem;
}

.library-search-alert__body {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.library-search-empty {
  display: grid;
  justify-items: center;
  gap: 0.75rem;
  padding: 3.5rem 1rem;
  color: var(--mp-muted-fg);
  text-align: center;
}

.library-search-empty__icon {
  display: grid;
  place-items: center;
  inline-size: 3.5rem;
  block-size: 3.5rem;
  border: 1px solid var(--mp-border-subtle);
  border-radius: 9999px;
  background: var(--mp-muted);
  color: var(--mp-muted-fg);
}

.library-search-empty__text {
  font-size: var(--mp-text-body);
}

@media (width <= 600px) {
  .library-search-web-grid {
    padding-block-end: calc(1.5rem + var(--mp-bottom-clearance, 0px));
  }

  .library-search-page {
    padding: 0.875rem;
  }

  .library-search-form {
    gap: 0.5rem;
  }

  .library-search-submit {
    padding-inline: 0.875rem;
  }

  .library-result-row {
    grid-template-columns: 3.25rem minmax(0, 1fr) 1.375rem;
    gap: 0.75rem;
    min-block-size: 5.25rem;
    padding: 0.5rem 0.5rem;
  }

  .library-result-poster {
    inline-size: 3.25rem;
  }
}
</style>
