<script lang="ts" setup>
import api, { isApiRequestCancellation } from '@/api'
import { getMediaSubscribeStatusKey, getMediaStatus } from '@/api/mediaStatus'
import { useNativePageHeader } from '@/native/page'
import type { MediaDataSource, MediaInfo, MusicAlbumInfo } from '@/api/types'
import MediaCardSlideView from '@/views/discover/MediaCardSlideView.vue'
import MusicArtistSlideView from '@/views/discover/MusicArtistSlideView.vue'
import MusicDetailLayout from '@/views/discover/MusicDetailLayout.vue'
import MusicTrackList from '@/components/music/MusicTrackList.vue'
import NoDataFound from '@/components/states/NoDataFound.vue'
import { useMediaSubscribe } from '@/composables/useMediaSubscribe'
import { useMusicSiteSearch } from '@/composables/useMusicSiteSearch'
import { useUserStore } from '@/stores'
import { buildUserPermissionContext, hasFeaturePermission, hasPermission, PERMISSION_FEATURE } from '@/utils/permission'
import { canUseNativeMediaPlayback, playMusicTrack } from '@/utils/mediaPlayback'
import { useToast } from 'vue-toastification'
import {
  buildMusicAlbumRoute,
  buildMusicArtistRoute,
  buildMusicResourceRoute,
  formatMusicDuration,
  getMusicArtistLinks,
  getMusicSourceLabel,
} from '@/utils/music'

const { t } = useI18n()
const router = useRouter()
const $toast = useToast()

const props = defineProps<{
  // 音乐数据源原生单曲 ID
  mediaId?: string
  // 音乐元数据来源
  mediaSource?: MediaDataSource
}>()

const userStore = useUserStore()
const userPermissions = computed(() => buildUserPermissionContext(userStore.superUser, userStore.permissions))
const canSearch = computed(() => hasPermission(userPermissions.value, 'search'))
const canSubscribe = computed(() =>
  hasFeaturePermission(userPermissions.value, PERMISSION_FEATURE.SUBSCRIBE_MUSIC, 'subscribe'),
)

const isRefreshed = ref(false)
const music = ref<MediaInfo>()
const album = ref<MusicAlbumInfo>()
const isSubscribed = ref(false)
// 同一详情组件可被连续路由复用，识别、所属专辑和订阅结果只属于发起它们的那次加载。
let detailRevision = 0
const isStartingPlayback = ref(false)
const canPlayInApp = computed(
  () => canUseNativeMediaPlayback() && Boolean(music.value?.media_id) && music.value?.music_type !== 'album',
)

// 可点击跳转的艺术家
const artistLinks = computed(() => getMusicArtistLinks(music.value))

// 关联浏览统一以首个艺术家为入口，MusicBrainz 的主署名艺术家排在最前
const primaryArtistId = computed(() => artistLinks.value.find(artist => artist.id)?.id)

// 头部属性行只展示各音乐源已映射到标准模型的字段
const attributes = computed(() => {
  const values: string[] = []
  if (music.value?.metadata_category) values.push(music.value.metadata_category)
  const releaseDate = music.value?.release_date || music.value?.year?.toString()
  if (releaseDate) values.push(releaseDate)
  const duration = formatMusicDuration(music.value?.duration)
  if (duration) values.push(duration)
  return values
})

// 专辑内除当前单曲外仍然展示完整曲目，方便对照曲序
const albumTracks = computed(() => album.value?.tracks ?? [])
const sourceLabel = computed(() => getMusicSourceLabel(props.mediaSource, t))
const encodedMediaSource = computed(() => (props.mediaSource ? encodeURIComponent(props.mediaSource) : ''))

function getSubscribeStatusKey(season?: number | null) {
  return getMediaSubscribeStatusKey(music.value, season)
}

const subscribeActions = useMediaSubscribe({
  media: () => music.value,
  canSubscribe: () => canSubscribe.value,
  isSubscribed,
  getSubscribeStatusKey,
})

const { openMusicSiteSearch } = useMusicSiteSearch(sites =>
  music.value ? buildMusicResourceRoute(music.value, sites) : undefined,
)

/** 加载单曲详情，并按所属专辑补全曲目列表。 */
async function loadMusicDetail() {
  const revision = ++detailRevision
  isSubscribed.value = false
  music.value = undefined
  album.value = undefined
  if (!props.mediaSource || !props.mediaId) {
    isRefreshed.value = true
    return
  }
  isRefreshed.value = false
  try {
    const detail = await api.post<MediaInfo>('music/recognize', {
      media_source: props.mediaSource,
      media_id: props.mediaId,
      music_type: 'recording',
    })
    if (revision !== detailRevision) return
    music.value = detail
  } catch (error) {
    if (revision !== detailRevision) return
    if (!isApiRequestCancellation(error)) console.error(error)
    return
  } finally {
    if (revision === detailRevision) isRefreshed.value = true
  }
  // 订阅只保存来源和 ID，专辑订阅同样会进入本页，识别为专辑后改由专辑详情页承载
  if (music.value?.music_type === 'album' && music.value.media_id) {
    router.replace(buildMusicAlbumRoute(music.value.media_id, music.value.title, props.mediaSource))
    return
  }
  await Promise.all([loadAlbum(revision), checkSubscribeStatus(revision)])
}

/** 加载所属专辑，用于展示专辑信息和专辑内的其它音乐。 */
async function loadAlbum(revision: number) {
  const albumId = music.value?.album_id
  if (!albumId) return
  try {
    const result = await api.get<MusicAlbumInfo>(`music/album/${albumId}`, {
      params: { media_source: props.mediaSource },
    })
    if (revision === detailRevision) album.value = result
  } catch (error) {
    if (revision === detailRevision && !isApiRequestCancellation(error)) console.error(error)
  }
}

/** 查询订阅状态，决定心形图标是实心还是空心。 */
async function checkSubscribeStatus(revision: number) {
  if (!canSubscribe.value || !music.value?.media_id) return
  try {
    const status = await getMediaStatus(music.value)
    if (revision !== detailRevision) return
    if (status.legacyFailures?.subscribe) throw new Error(status.legacyFailures.subscribe)
    isSubscribed.value = status.subscribed
  } catch (error) {
    if (revision === detailRevision && !isApiRequestCancellation(error)) console.error(error)
  }
}

/** 在媒体库中匹配这首录音，并交给 App 原生音频播放器。 */
async function playCurrentTrack() {
  if (!music.value || isStartingPlayback.value) return
  isStartingPlayback.value = true
  try {
    await playMusicTrack(music.value, albumTracks.value)
  } catch (error) {
    console.error(error)
    $toast.error(t('music.playbackFailed'))
  } finally {
    isStartingPlayback.value = false
  }
}

/** 打开所属专辑详情页。 */
function goAlbum() {
  if (!music.value?.album_id || !props.mediaSource) return
  router.push(buildMusicAlbumRoute(music.value.album_id, music.value.album, props.mediaSource))
}

/** 打开艺术家详情页。 */
function goArtist(artistId?: string, name?: string) {
  if (!artistId || !props.mediaSource) return
  router.push(buildMusicArtistRoute(artistId, name, props.mediaSource))
}

watch(() => [props.mediaSource, props.mediaId], loadMusicDetail, { immediate: true })
onBeforeUnmount(() => {
  detailRevision++
})
useNativePageHeader({
  actions: computed(() => [
    {
      title: t('music.play'),
      icon: 'mdi-play',
      show: canPlayInApp.value,
      action: () => {
        void playCurrentTrack()
      },
    },
    {
      title: t('music.searchResources'),
      icon: 'mdi-magnify',
      permission: 'search',
      show: Boolean(music.value),
      action: openMusicSiteSearch,
    },
    {
      title: isSubscribed.value ? t('music.unsubscribe') : t('music.subscribe'),
      icon: isSubscribed.value ? 'mdi-heart' : 'mdi-heart-outline',
      permission: 'subscribe',
      show: Boolean(music.value),
      action: () => {
        void subscribeActions.handleSubscribe()
      },
    },
  ]),
})
</script>

<template>
  <LoadingBanner v-if="!isRefreshed" class="mt-12" />
  <MusicDetailLayout
    v-else-if="music"
    :cover="music.cover_url || music.poster_path"
    :title="music.title"
    :attributes="attributes"
  >
    <template #subtitle>
      <template v-if="artistLinks.length">
        <template v-for="(artist, index) in artistLinks" :key="`${artist.name}-${index}`">
          <span v-if="index > 0"> / </span>
          <a
            v-if="artist.id"
            class="music-link"
            role="link"
            tabindex="0"
            @click="goArtist(artist.id, artist.name)"
            @keydown.enter="goArtist(artist.id, artist.name)"
            >{{ artist.name }}</a
          >
          <span v-else>{{ artist.name }}</span>
        </template>
      </template>
      <span v-else>{{ t('common.unknown') }}</span>
    </template>

    <template #actions>
      <VBtn
        v-if="canPlayInApp"
        color="primary"
        variant="flat"
        prepend-icon="mdi-play"
        :loading="isStartingPlayback"
        :disabled="isStartingPlayback"
        @click="playCurrentTrack"
      >
        {{ t('music.play') }}
      </VBtn>
      <VBtn v-if="canSearch" variant="tonal" color="primary" prepend-icon="mdi-magnify" @click="openMusicSiteSearch">
        {{ t('music.searchResources') }}
      </VBtn>
      <VBtn
        v-if="canSubscribe"
        variant="tonal"
        :color="isSubscribed ? 'error' : 'primary'"
        :prepend-icon="isSubscribed ? 'mdi-heart' : 'mdi-heart-outline'"
        @click="subscribeActions.handleSubscribe()"
      >
        {{ isSubscribed ? t('music.unsubscribe') : t('music.subscribe') }}
      </VBtn>
    </template>

    <template #facts>
      <div v-if="music.album" class="music-fact">
        <span>{{ t('music.album') }}</span>
        <span class="music-fact-value">
          <a v-if="music.album_id" class="music-link" role="link" tabindex="0" @click="goAlbum">{{ music.album }}</a>
          <span v-else>{{ music.album }}</span>
        </span>
      </div>
      <div v-if="music.album_artist" class="music-fact">
        <span>{{ t('music.albumArtist') }}</span>
        <span class="music-fact-value">{{ music.album_artist }}</span>
      </div>
      <div v-if="music.release_date || music.year" class="music-fact">
        <span>{{ t('music.releaseDate') }}</span>
        <span class="music-fact-value num">{{ music.release_date || music.year }}</span>
      </div>
      <div v-if="music.duration" class="music-fact">
        <span>{{ t('music.duration') }}</span>
        <span class="music-fact-value num">{{ formatMusicDuration(music.duration) }}</span>
      </div>
      <div v-if="music.track_number" class="music-fact">
        <span>{{ t('music.track') }}</span>
        <span class="music-fact-value num">
          {{ music.disc_number ? `${music.disc_number}-${music.track_number}` : music.track_number }}
        </span>
      </div>
      <div v-if="music.isrc" class="music-fact">
        <span>ISRC</span>
        <span class="music-fact-value num">{{ music.isrc }}</span>
      </div>
      <div v-if="music.listen_count" class="music-fact">
        <span>{{ t('music.listenCount') }}</span>
        <span class="music-fact-value num">{{ music.listen_count.toLocaleString() }}</span>
      </div>
      <div class="music-fact music-fact--last">
        <span>{{ sourceLabel }} ID</span>
        <span class="music-fact-value music-fact-id num">{{ music.media_id }}</span>
      </div>
    </template>

    <template #body>
      <div v-if="music.genres?.length" class="d-flex flex-wrap ga-2">
        <VChip v-for="genre in music.genres.slice(0, 12)" :key="genre" size="small" variant="tonal">
          {{ genre }}
        </VChip>
      </div>
      <div v-if="music.detail_link" class="mt-4">
        <a :href="music.detail_link" target="_blank" rel="noopener noreferrer" class="music-external-link">
          <VIcon icon="mdi-link" />
          <span class="ms-1">{{ sourceLabel }}</span>
        </a>
      </div>

      <div v-if="albumTracks.length" class="music-section">
        <h2 class="music-section-heading">{{ t('music.albumTracks') }}</h2>
        <MusicTrackList :tracks="albumTracks" :active-media-id="music.media_id" hide-artists />
      </div>
    </template>

    <div v-if="primaryArtistId && props.mediaSource === 'musicbrainz'" class="music-section">
      <MusicArtistSlideView
        :apipath="`music/artist/${primaryArtistId}/related?media_source=musicbrainz`"
        :title="t('music.relatedArtists')"
      />
    </div>

    <div v-if="primaryArtistId && props.mediaSource" class="music-section">
      <MediaCardSlideView
        :apipath="`music/artist/${primaryArtistId}/albums?media_source=${encodedMediaSource}`"
        :linkurl="`/browse/music/artist/${primaryArtistId}/albums?media_source=${encodedMediaSource}&title=${encodeURIComponent(t('music.artistAlbums'))}`"
        :title="t('music.artistAlbums')"
      />
    </div>
  </MusicDetailLayout>
  <NoDataFound v-else error-code="404" :error-title="t('music.noResults')" :error-description="t('error.networkError')">
    <template #button>
      <VBtn prepend-icon="mdi-refresh" variant="tonal" @click="loadMusicDetail">{{ t('common.retry') }}</VBtn>
    </template>
  </NoDataFound>
</template>

<style scoped>
.music-link {
  color: var(--mp-primary-fg);
  cursor: pointer;
  text-decoration: none;
}

.music-link:hover {
  text-decoration: underline;
}

.music-fact {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  border-block-end: 1px solid var(--mp-border);
  padding-block: 0.5rem;
  padding-inline: 1rem;
}

.music-fact--last {
  border-block-end: 0;
}

.music-fact-value {
  font-weight: 400;
  text-align: end;
  overflow-wrap: anywhere;
}

.music-fact-id {
  font-size: var(--mp-text-caption);
}

.music-external-link {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--mp-border);
  border-radius: 9999px;
  background: var(--mp-muted);
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  padding-block: 0.25rem;
  padding-inline: 0.75rem;
  text-decoration: none;
}

.music-section {
  margin-block-start: 2rem;
}

/* 章节标题对齐影视详情页：h2 + 上下留白，避免曲目列表贴着标题 */
.music-section-heading {
  font-size: var(--mp-text-page-title);
  font-weight: 600;
  line-height: 1.75rem;
  margin: 0;
  padding-block: 1rem;
}
</style>
