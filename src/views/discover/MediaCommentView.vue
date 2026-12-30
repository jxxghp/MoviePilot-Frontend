<script lang="ts" setup>
import api from '@/api'
import type {
  MediaComment,
  MediaCommentAuthor,
  MediaCommentPage,
  MediaCommentTarget,
  MediaReview,
  MediaReviewPage,
} from '@/api/types'
import { useGlobalSettingsStore } from '@/stores'
import { getDisplayImageUrl } from '@/utils/imageUtils'

// 输入参数
const props = defineProps({
  // 豆瓣ID
  doubanid: String,
  // TMDB ID：豆瓣ID缺失时用于反查豆瓣条目
  tmdbid: [String, Number],
  // 媒体类型：电影、电视剧
  type: String,
})

// 实际用于请求的豆瓣 ID：优先用传入的 doubanid，缺失时经 TMDB ID 反查补齐
const resolvedDoubanId = ref(props.doubanid ?? '')

// 当前标签页：短评或影评
const activeTab = ref<'interests' | 'reviews'>('interests')

// 短评数据
const interests = ref<MediaComment[]>([])

// 影评数据
const reviews = ref<MediaReview[]>([])

// 短评总数
const interestsTotal = ref(0)

// 影评总数
const reviewsTotal = ref(0)

// 每个标签页独立记录请求状态，切换期间不重复追加同一页。
const tabLoading = ref({ interests: false, reviews: false })
const tabTriedLoading = ref({ interests: false, reviews: false })
const loading = computed(() => tabLoading.value[activeTab.value])
const hasTriedLoading = computed(() => tabTriedLoading.value[activeTab.value])

// 每页数量
const PAGE_SIZE = 10

// 容器引用
const containerRef = ref<HTMLElement | null>(null)

// 全局设置：用于读取图片缓存开关
const globalSettingsStore = useGlobalSettingsStore()

// 头像加载失败的原始地址；豆瓣 CDN 有防盗链，直连会返回 418，失败后回退到首字母
const failedAvatarUrls = ref<Set<string>>(new Set())

/**
 * 计算作者头像的可显示地址。
 * 豆瓣头像域名对非同源 Referer 返回 418，必须统一走后端图片代理，否则头像区域会留空。
 * @param author 评论作者
 * @returns 可用的图片地址；无头像或此前已加载失败时返回空字符串以回退到首字母
 */
function getAvatarSrc(author?: MediaCommentAuthor): string {
  const rawAvatar = author?.avatar
  if (!rawAvatar || failedAvatarUrls.value.has(rawAvatar)) return ''
  return getDisplayImageUrl(rawAvatar, globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE)
}

/**
 * 记录加载失败的头像，触发模板回退到首字母展示。
 * @param author 评论作者
 */
function handleAvatarError(author?: MediaCommentAuthor) {
  const rawAvatar = author?.avatar
  if (!rawAvatar) return
  // 替换整个 Set 以触发响应式更新
  failedAvatarUrls.value = new Set(failedAvatarUrls.value).add(rawAvatar)
}

/**
 * 通过 TMDB ID 反查豆瓣条目 ID。
 * 详情页的 TMDB 来源只带 tmdb_id，缺 douban_id 时无法直接请求豆瓣评论。
 * @returns 豆瓣条目 ID；未命中、超时或失败时返回空字符串
 */
async function resolveDoubanIdByTmdb(): Promise<string> {
  if (!props.tmdbid) return ''
  try {
    const target: MediaCommentTarget = await api.get(`douban/match/${props.tmdbid}/${props.type}`)
    return target?.douban_id ?? ''
  } catch (error) {
    // 反查失败不阻塞页面，保持评论区不展示
    console.error(error)
    return ''
  }
}

// 拉取指定标签页数据；短评与影评共用分页协议，按已加载条数作为偏移
async function fetchData(targetTab: 'interests' | 'reviews' = activeTab.value): Promise<boolean> {
  if (!resolvedDoubanId.value || tabLoading.value[targetTab]) return false
  tabLoading.value[targetTab] = true
  try {
    if (targetTab === 'interests') {
      const page: MediaCommentPage = await api.get(
        `douban/interests/${resolvedDoubanId.value}/${props.type}?start=${interests.value.length}&count=${PAGE_SIZE}`,
      )
      interests.value.push(...(page.items ?? []))
      interestsTotal.value = page.total ?? interests.value.length
    } else {
      const page: MediaReviewPage = await api.get(
        `douban/reviews/${resolvedDoubanId.value}/${props.type}?start=${reviews.value.length}&count=${PAGE_SIZE}`,
      )
      reviews.value.push(...(page.items ?? []))
      reviewsTotal.value = page.total ?? reviews.value.length
    }
    return true
  } catch (error) {
    console.error(error)
    return false
  } finally {
    tabLoading.value[targetTab] = false
    tabTriedLoading.value[targetTab] = true
  }
}

// 切换标签页时按需加载，避免同时请求两个接口
function handleTabChange(value: unknown) {
  const tab = value === 'reviews' ? 'reviews' : 'interests'
  activeTab.value = tab
  const loaded = tab === 'interests' ? interests.value.length : reviews.value.length
  if (loaded === 0 && !tabTriedLoading.value[tab]) {
    fetchData(tab)
  }
}

// VWindow 支持左右滑动切换，滑动不会经过 VTabs 的 update 事件，
// 必须单独监听窗口切换，否则滑到影评时既不加载数据也不移动标签光标。
function handleWindowChange(value: unknown) {
  if (value === activeTab.value) return
  handleTabChange(value)
}

// 当前标签页是否还有更多数据
const hasMore = computed(() => {
  if (activeTab.value === 'interests') {
    return interests.value.length < interestsTotal.value
  }
  return reviews.value.length < reviewsTotal.value
})

// 是否已拉取到任意短评或影评；无数据时隐藏整个评论区，避免显示空白标签页
const hasComments = computed(() => interests.value.length > 0 || reviews.value.length > 0)

// 当前标签页是否为空
const isEmpty = computed(() => {
  if (!hasTriedLoading.value) return false
  return activeTab.value === 'interests' ? interests.value.length === 0 : reviews.value.length === 0
})

// 评分按五星制展示
function getRatingStars(rating?: number) {
  return rating ?? 0
}

const { stop } = useIntersectionObserver(
  containerRef,
  async ([{ isIntersecting }]) => {
    if (!isIntersecting) return
    stop()
    if (!resolvedDoubanId.value) {
      resolvedDoubanId.value = await resolveDoubanIdByTmdb()
    }
    // 反查不到豆瓣条目时静默放弃，不渲染空白标签页
    if (!resolvedDoubanId.value) return
    const loadedInterests = await fetchData('interests')
    // 短评无数据时自动探测影评；两类均无数据时保持整体隐藏
    if (loadedInterests && interests.value.length === 0) {
      await fetchData('reviews')
      if (reviews.value.length > 0) {
        activeTab.value = 'reviews'
      }
    }
  },
  {
    rootMargin: '300px',
  },
)
</script>

<template>
  <div ref="containerRef">
    <template v-if="hasComments">
      <div class="comment-header">
        <VTabs
          :model-value="activeTab"
          class="comment-tabs"
          density="compact"
          hide-slider
          @update:model-value="handleTabChange"
        >
          <VTab value="interests" class="comment-tab" :ripple="false">
            <span class="comment-tab-label">{{ $t('media.comments') }}</span>
            <span v-if="interestsTotal" class="comment-count">{{ interestsTotal }}</span>
          </VTab>
          <VTab value="reviews" class="comment-tab" :ripple="false">
            <span class="comment-tab-label">{{ $t('media.reviews') }}</span>
            <span v-if="reviewsTotal" class="comment-count">{{ reviewsTotal }}</span>
          </VTab>
        </VTabs>
      </div>
      <VWindow :model-value="activeTab" class="comment-window" @update:model-value="handleWindowChange">
        <VWindowItem value="interests">
          <VList v-if="interests.length > 0" density="compact" class="comment-list">
            <VListItem v-for="item in interests" :key="item.id" class="comment-item">
              <template #prepend>
                <VAvatar size="32">
                  <VImg
                    v-if="getAvatarSrc(item.author)"
                    :src="getAvatarSrc(item.author)"
                    cover
                    @error="handleAvatarError(item.author)"
                  />
                  <span v-else>{{ item.author?.name?.charAt(0) ?? '?' }}</span>
                </VAvatar>
              </template>
              <VListItemTitle class="comment-author">
                {{ item.author?.name }}
                <VRating
                  v-if="item.rating"
                  :model-value="getRatingStars(item.rating)"
                  density="compact"
                  length="5"
                  readonly
                  size="x-small"
                  class="ms-2"
                />
              </VListItemTitle>
              <div class="comment-text">{{ item.comment }}</div>
              <VListItemSubtitle class="comment-meta">
                <span v-if="item.create_time">{{ item.create_time }}</span>
                <span v-if="item.vote_count" class="ms-2">{{
                  $t('media.usefulCount', { count: item.vote_count })
                }}</span>
              </VListItemSubtitle>
            </VListItem>
          </VList>
        </VWindowItem>
        <VWindowItem value="reviews">
          <VList v-if="reviews.length > 0" density="compact" class="comment-list">
            <VListItem v-for="item in reviews" :key="item.id" class="comment-item">
              <template #prepend>
                <VAvatar size="32">
                  <VImg
                    v-if="getAvatarSrc(item.author)"
                    :src="getAvatarSrc(item.author)"
                    cover
                    @error="handleAvatarError(item.author)"
                  />
                  <span v-else>{{ item.author?.name?.charAt(0) ?? '?' }}</span>
                </VAvatar>
              </template>
              <VListItemTitle class="comment-author">
                {{ item.author?.name }}
                <VRating
                  v-if="item.rating"
                  :model-value="getRatingStars(item.rating)"
                  density="compact"
                  length="5"
                  readonly
                  size="x-small"
                  class="ms-2"
                />
              </VListItemTitle>
              <!-- 影评标题单独一行：VListItemTitle 是单行截断容器，长标题会被裁掉 -->
              <div v-if="item.title" class="comment-title">{{ item.title }}</div>
              <!-- 摘要用普通块级元素承载：VListItemSubtitle 是 -webkit-box 行数截断容器，会把正文压成一行 -->
              <div class="comment-text">{{ item.abstract }}</div>
              <VListItemSubtitle class="comment-meta">
                <span v-if="item.create_time">{{ item.create_time }}</span>
                <span v-if="item.useful_count" class="ms-2">
                  {{ $t('media.usefulCount', { count: item.useful_count }) }}
                </span>
              </VListItemSubtitle>
            </VListItem>
          </VList>
        </VWindowItem>
      </VWindow>
      <div v-if="loading" class="comment-loading">
        <VProgressCircular indeterminate size="24" />
      </div>
      <div v-else-if="hasMore" class="comment-more">
        <VBtn variant="text" size="small" @click="fetchData()">{{ $t('common.loadMore') }}</VBtn>
      </div>
      <div v-else-if="isEmpty" class="comment-empty">
        <span>{{ $t('common.noData') }}</span>
      </div>
    </template>
  </div>
</template>

<style lang="scss" scoped>
.comment-header {
  display: inline-flex;
  align-items: center;
  max-inline-size: 100%;
  margin-block: 0.75rem 0.625rem;
  padding: 0.25rem;
  border: 1px solid var(--mp-reading-border);
  border-radius: 9999px;
  background: var(--mp-reading-surface);
  backdrop-filter: var(--app-grouped-list-backdrop-filter, blur(8px));
}

.comment-tabs {
  --v-tabs-height: 2rem;

  border-block-end: 0 !important;
  background: transparent;
}

.comment-tabs :deep(.v-slide-group__content) {
  gap: 0.25rem;
}

.comment-tabs :deep(.v-tab.comment-tab) {
  min-inline-size: 0;
  block-size: 2rem;
  padding-inline: 0.9375rem;
  border-radius: 9999px !important;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  letter-spacing: 0;
  text-transform: none;
  transition:
    background-color 160ms var(--mp-motion-ease-standard, ease),
    color 160ms var(--mp-motion-ease-standard, ease),
    box-shadow 160ms var(--mp-motion-ease-standard, ease);
}

.comment-tabs :deep(.v-tab.comment-tab .v-btn__overlay),
.comment-tabs :deep(.v-tab.comment-tab .v-btn__underlay) {
  border-radius: 9999px;
}

.comment-tabs :deep(.v-tab.comment-tab .v-tab__slider) {
  display: none;
}

.comment-tabs :deep(.v-tab.comment-tab:hover:not(.v-tab--selected)) {
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgb(var(--v-theme-on-surface));
}

.comment-tabs :deep(.v-tab.comment-tab.v-tab--selected) {
  background: rgba(var(--v-theme-primary), 0.18);
  box-shadow: inset 0 0 0 1px rgba(var(--v-theme-primary), 0.3);
  color: var(--mp-primary-fg) !important;
  font-weight: 600;
}

.comment-tabs :deep(.v-tab.comment-tab.v-tab--selected .v-btn__overlay) {
  opacity: 0;
}

.comment-tab-label {
  line-height: 1;
}

.comment-count {
  display: inline-flex;
  align-items: center;
  margin-inline-start: 0.375rem;
  padding-block: 0.0625rem;
  padding-inline: 0.375rem;
  border-radius: 9999px;
  background: rgba(var(--v-theme-on-surface), 0.08);
  font-size: var(--mp-text-micro);
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  line-height: 1.25;
  opacity: 0.85;
}

.comment-tabs :deep(.v-tab.comment-tab.v-tab--selected) .comment-count {
  background: rgba(var(--v-theme-primary), 0.18);
  color: var(--mp-primary-fg);
  opacity: 1;
}

:global(html[data-theme-radius='none']) .comment-header {
  border-radius: 0.5rem;
}

:global(html[data-theme-radius='none']) .comment-tabs :deep(.v-tab.comment-tab),
:global(html[data-theme-radius='none']) .comment-tabs :deep(.v-tab.comment-tab .v-btn__overlay),
:global(html[data-theme-radius='none']) .comment-tabs :deep(.v-tab.comment-tab .v-btn__underlay) {
  border-radius: 0.25rem !important;
}

.comment-window {
  overflow: visible;
}

.comment-list {
  padding: 0;
}

.comment-item {
  padding-inline: 0;
  /* 头像与用户名同行，长评论时头像保持在顶部而不是垂直居中 */
  align-items: flex-start;
}

.comment-item :deep(.v-list-item__prepend) {
  align-self: flex-start;
  /* 抵消 VListItem 默认的垂直居中内边距，让头像顶部与用户名首行对齐 */
  padding-block: 0;
}

.comment-author {
  font-size: var(--mp-text-body);
  font-weight: 600;
  color: var(--mp-primary-fg);
}

.comment-title {
  display: block;
  margin-block-start: 0.25rem;
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.4;
  /* 影评标题可能较长，允许折行而不是被单行截断 */
  white-space: normal;
  overflow-wrap: anywhere;
}

.comment-text {
  display: block;
  margin-block-start: 0.375rem;
  /* pre-line 保留豆瓣正文里的段落换行，同时让长句正常折行 */
  white-space: pre-line;
  overflow: visible;
  overflow-wrap: anywhere;
  font-size: var(--mp-text-body);
  line-height: 1.5;
  opacity: 1;
}

.comment-meta {
  font-size: var(--mp-text-caption);
  opacity: 0.6;
}

.comment-loading,
.comment-more,
.comment-empty {
  display: flex;
  justify-content: center;
  padding-block: 0.75rem;
}

.comment-empty {
  opacity: 0.6;
  font-size: var(--mp-text-body);
}
</style>
