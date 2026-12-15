<script setup lang="ts">
import { isMusicEnabled } from '@/utils/musicFeature'
const musicEnabled = computed(isMusicEnabled)

import api from '@/api'
import type { TransferHistory } from '@/api/types'
import noImage from '@images/no-image.jpeg'
import { formatDateDifference, formatFileSize } from '@/@core/utils/formatters'
import { useI18n } from 'vue-i18n'
import { formatMusicAudioSpecs } from '@/utils/music'
import { useKeepAliveRefresh } from '@/composables/useKeepAliveRefresh'
import { getProxyImageUrl } from '@/utils/imageUtils'

const { t } = useI18n()

// 仪表板最多展示十条记录，超出部分通过列表滚动查看。
const RECENT_IMPORT_LIMIT = 10

// 最近成功整理入库的记录。
const recentImports = ref<TransferHistory[]>([])

/** 查询最近成功整理的媒体记录。 */
async function loadRecentImports() {
  try {
    const response = await api.get<{ list?: TransferHistory[] }>('history/transfer', {
      params: { page: 1, count: RECENT_IMPORT_LIMIT, status: true },
    })
    recentImports.value = (response.list ?? []).slice(0, RECENT_IMPORT_LIMIT)
  } catch (error) {
    console.error(error)
  }
}

/** 返回经过后端图片代理的海报地址。 */
function getPosterUrl(item: TransferHistory) {
  if (!item.image) return noImage

  return getProxyImageUrl(item.image, { maxWidth: 185, quality: 80 })
}

/** 组合媒体类型、季集和文件大小作为记录副标题。 */
function getImportMeta(item: TransferHistory) {
  const values = [item.type, item.seasons, item.episodes]
  if (item.type === '音乐') values.push(formatMusicAudioSpecs(item))
  const fileSize = Number(item.src_fileitem?.size ?? 0)
  if (fileSize > 0) values.push(formatFileSize(fileSize))

  return values.filter(Boolean).join(' · ')
}

const { refresh: refreshRecentImports } = useKeepAliveRefresh(loadRecentImports)

onMounted(refreshRecentImports)
</script>

<template>
  <VCard class="dashboard-list-card dashboard-work-card dashboard-grid-fill">
    <VCardItem class="dashboard-card-heading">
      <VCardTitle>{{ t('dashboard.recentImports') }}</VCardTitle>
      <template #append>
        <VBtn size="small" variant="outlined" to="/history">{{ t('dashboard.viewAll') }}</VBtn>
      </template>
    </VCardItem>

    <VCardText class="recent-import-list">
      <!-- 非空列表作为自然内容尺寸源；超过卡片可用高度时由列表容器滚动。 -->
      <div v-if="recentImports.length > 0" data-layout-size-source>
        <div
          v-for="item in recentImports.filter(item => musicEnabled || item.type !== '音乐')"
          :key="item.id"
          class="recent-import-item"
        >
          <VImg :src="getPosterUrl(item)" :alt="item.title" class="recent-import-poster" cover />
          <div class="recent-import-copy">
            <div class="recent-import-title">
              {{ item.title }}<span v-if="item.year"> ({{ item.year }})</span>
            </div>
            <div class="recent-import-meta">{{ getImportMeta(item) }}</div>
          </div>
          <div class="recent-import-time">
            {{ item.date ? formatDateDifference(item.date) : '' }}
            <VIcon icon="mdi-check-circle" color="success" size="16" />
          </div>
        </div>
      </div>

      <div v-if="recentImports.length === 0" class="recent-import-empty text-medium-emphasis">
        <VIcon icon="mdi-movie-open-plus-outline" size="32" />
        <span>{{ t('dashboard.noRecentImports') }}</span>
      </div>
    </VCardText>
  </VCard>
</template>

<style scoped>
.dashboard-list-card {
  display: flex;
  flex-direction: column;
  block-size: 100%;
  max-block-size: 21.875rem;
  min-block-size: 21.875rem;
}

.dashboard-card-heading {
  padding-block: 0.9rem 0.55rem;
}

.recent-import-list {
  display: flex;
  overflow: hidden auto;
  flex: 1 1 auto;
  flex-direction: column;
  min-block-size: 0;
  overscroll-behavior: contain;
  padding-block-start: 0.25rem;
  scrollbar-width: none;
}

.recent-import-item {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.75rem;
  min-block-size: 3.875rem;
  padding-block: 0.4rem;
}

.recent-import-item + .recent-import-item {
  border-block-start: 1px solid rgba(var(--v-border-color), calc(var(--v-border-opacity) * 0.7));
}

.recent-import-poster {
  border-radius: 0.375rem;
  block-size: 3.375rem;
  inline-size: 2.5rem;
}

.recent-import-copy {
  min-inline-size: 0;
}

.recent-import-title {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: var(--mp-text-body);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-import-meta,
.recent-import-time {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: var(--mp-text-caption);
}

.recent-import-meta {
  overflow: hidden;
  margin-block-start: 0.2rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-import-time {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  white-space: nowrap;
}

.recent-import-empty {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 0.5rem;
}

@supports not (scrollbar-width: none) {
  .recent-import-list::-webkit-scrollbar {
    display: none;
  }
}
</style>
