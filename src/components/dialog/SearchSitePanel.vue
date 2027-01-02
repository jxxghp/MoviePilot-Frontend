<script setup lang="ts">
import type { Site } from '@/api/types'
import type { SiteSearchType } from '@/composables/useGlobalSearch'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const props = withDefaults(
  defineProps<{
    sites: Site[]
    selected: number[]
    defaults?: number[]
    searchType: SiteSearchType
    keyword: string
    loading?: boolean
    failed?: boolean
    isMobile?: boolean
  }>(),
  {
    defaults: () => [],
    loading: false,
    failed: false,
    isMobile: false,
  },
)

const emit = defineEmits<{
  back: []
  search: [sites: number[]]
  reload: []
}>()

const siteFilter = ref('')
const siteFilterInput = ref<HTMLInputElement | null>(null)
const selectedSites = ref<number[]>([])

/** 依据当前启用站点列表清洗已选项，防止停用或失效站点干扰计数。 */
function normalizeSelectedSites(selectedIds: number[] = []): number[] {
  const availableIds = new Set(props.sites.map(site => site.id))
  const normalized: number[] = []
  for (const id of selectedIds) {
    if (availableIds.has(id) && !normalized.includes(id)) {
      normalized.push(id)
    }
  }
  return normalized
}

watch(
  [() => props.selected, () => props.sites],
  ([nextSelected]) => {
    selectedSites.value = normalizeSelectedSites(nextSelected)
  },
  { immediate: true },
)

const panelTitle = computed(() => {
  if (props.searchType === 'music') return t('dialog.searchBar.selectMusicSitesTitle')
  if (props.searchType === 'subtitle') return t('dialog.searchBar.selectSubtitleSitesTitle')
  return t('dialog.searchBar.selectTorrentSitesTitle')
})

const filteredSites = computed(() => {
  const query = siteFilter.value.trim().toLowerCase()
  if (!query) return props.sites
  return props.sites.filter(site => site.name.toLowerCase().includes(query))
})

const allSelected = computed(() => props.sites.length > 0 && selectedSites.value.length === props.sites.length)

const normalizedDefaults = computed(() => normalizeSelectedSites(props.defaults))

const isDifferentFromDefaults = computed(() => {
  if (normalizedDefaults.value.length === 0) return false
  if (normalizedDefaults.value.length !== selectedSites.value.length) return true
  const currentSet = new Set(selectedSites.value)
  return normalizedDefaults.value.some(id => !currentSet.has(id))
})

/** 以完整站点目录切换全选或清空，不受当前过滤词限制。 */
function toggleSelectAll() {
  if (allSelected.value) {
    selectedSites.value = []
  } else {
    selectedSites.value = props.sites.map(site => site.id)
  }
}

/** 恢复当前搜索类型的系统默认站点偏好。 */
function restoreDefaultSites() {
  selectedSites.value = [...normalizedDefaults.value]
}

/** 切换单个站点的勾选状态。 */
function toggleSiteSelection(siteId: number) {
  const idx = selectedSites.value.indexOf(siteId)
  if (idx === -1) {
    selectedSites.value = [...selectedSites.value, siteId]
  } else {
    selectedSites.value = selectedSites.value.filter(id => id !== siteId)
  }
}

/** 提交当前有效选中站点执行资源搜索。 */
function confirmSearch() {
  const normalized = normalizeSelectedSites(selectedSites.value)
  if (normalized.length === 0) return
  emit('search', normalized)
}

/** 处理过滤输入框按键：Esc 返回上一级搜索视图，组合回车直接搜索。 */
function handleFilterKeydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    event.stopPropagation()
    emit('back')
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('back')
    return
  }
  if (event.key === 'Enter' && !event.isComposing && selectedSites.value.length > 0) {
    event.preventDefault()
    confirmSearch()
  }
}

/** 桌面端进入子视图自动聚焦站点过滤框；移动端避免意外弹出软键盘遮挡站点列表。 */
function focusFilterInput() {
  if (props.isMobile) return
  nextTick(() => siteFilterInput.value?.focus())
}

onMounted(() => {
  focusFilterInput()
})

defineExpose({ focusFilterInput })
</script>

<template>
  <div class="mp-site-panel" :class="{ 'mp-site-panel--mobile': isMobile }">
    <!-- 顶部返回与标题栏 -->
    <div class="mp-site-panel__header">
      <button
        type="button"
        class="mp-site-panel__back-btn"
        :aria-label="t('dialog.searchBar.backToSearch')"
        @click="emit('back')"
      >
        <VIcon icon="mdi-arrow-left" size="20" />
      </button>

      <div class="mp-site-panel__heading">
        <span class="mp-site-panel__title">{{ panelTitle }}</span>
        <span v-if="keyword" class="mp-site-panel__keyword" :title="keyword">“{{ keyword }}”</span>
      </div>

      <span class="mp-site-panel__counter num">
        {{ t('dialog.searchSite.searchAllSites', { selected: selectedSites.length, total: sites.length }) }}
      </span>
    </div>

    <!-- 站点过滤与批量操作栏 -->
    <div class="mp-site-panel__toolbar">
      <div class="mp-site-panel__filter">
        <VIcon icon="mdi-magnify" size="18" class="mp-site-panel__filter-icon" />
        <input
          ref="siteFilterInput"
          v-model="siteFilter"
          type="search"
          inputmode="search"
          enterkeyhint="search"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          spellcheck="false"
          class="mp-site-panel__filter-input"
          :aria-label="t('dialog.searchBar.filterSitesPlaceholder')"
          :placeholder="t('dialog.searchBar.filterSitesPlaceholder')"
          @keydown="handleFilterKeydown"
        />
        <button
          v-if="siteFilter"
          type="button"
          class="mp-site-panel__filter-clear"
          :aria-label="t('torrent.clearFilters')"
          @click="siteFilter = ''"
        >
          <VIcon icon="mdi-close-circle" size="16" />
        </button>
      </div>

      <div class="mp-site-panel__batch-actions">
        <button type="button" class="mp-site-panel__pill-btn" :disabled="sites.length === 0" @click="toggleSelectAll">
          <VIcon :icon="allSelected ? 'mdi-close-circle-outline' : 'mdi-check-all'" size="14" />
          <span>{{ allSelected ? t('dialog.searchSite.deselectAll') : t('dialog.searchSite.selectAll') }}</span>
        </button>

        <button
          v-if="isDifferentFromDefaults"
          type="button"
          class="mp-site-panel__pill-btn"
          @click="restoreDefaultSites"
        >
          <VIcon icon="mdi-restore" size="14" />
          <span>{{ t('dialog.searchBar.restoreDefaultSites') }}</span>
        </button>
      </div>
    </div>

    <!-- 站点列表主体 -->
    <div class="mp-site-panel__body">
      <div v-if="loading" class="mp-site-panel__state">
        <VProgressCircular indeterminate size="26" width="2.5" color="primary" />
        <span class="mp-site-panel__state-text">{{ t('common.loading') }}</span>
      </div>

      <div v-else-if="filteredSites.length > 0" class="mp-site-panel__grid" role="group" :aria-label="panelTitle">
        <button
          v-for="site in filteredSites"
          :key="site.id"
          type="button"
          class="mp-site-card"
          :class="{ 'mp-site-card--selected': selectedSites.includes(site.id) }"
          :aria-pressed="selectedSites.includes(site.id)"
          @click="toggleSiteSelection(site.id)"
        >
          <VIcon
            :icon="selectedSites.includes(site.id) ? 'mdi-check-circle' : 'mdi-checkbox-blank-circle-outline'"
            size="16"
            class="mp-site-card__check"
          />
          <span class="mp-site-card__name">{{ site.name }}</span>
        </button>
      </div>

      <div v-else class="mp-site-panel__state">
        <div class="mp-site-panel__state-icon">
          <VIcon :icon="failed ? 'mdi-alert-circle-outline' : 'mdi-web-off'" size="24" />
        </div>
        <div class="mp-site-panel__state-title">
          {{ siteFilter ? t('torrent.noMatchingResults') : t('site.sitesWillBeShownHere') }}
        </div>
        <div class="mp-site-panel__state-text">
          {{ siteFilter ? t('site.noFilterData') : failed ? t('common.retry') : t('common.noData') }}
        </div>
        <VBtn
          v-if="siteFilter"
          size="small"
          variant="tonal"
          color="primary"
          rounded="pill"
          class="mt-2"
          @click="siteFilter = ''"
        >
          {{ t('torrent.clearFilters') }}
        </VBtn>
        <VBtn v-else size="small" variant="tonal" color="primary" rounded="pill" class="mt-2" @click="emit('reload')">
          {{ t('common.retry') }}
        </VBtn>
      </div>
    </div>

    <!-- 底部操作栏（移动端/PWA 贴底并避让安全区） -->
    <div class="mp-site-panel__footer">
      <VBtn variant="text" size="small" class="mp-site-panel__cancel-btn" @click="emit('back')">
        {{ t('dialog.searchBar.backToSearch') }}
      </VBtn>
      <VBtn
        color="primary"
        variant="flat"
        rounded="pill"
        :disabled="selectedSites.length === 0 || loading"
        prepend-icon="mdi-magnify"
        class="mp-site-panel__submit-btn"
        @click="confirmSearch"
      >
        {{ t('common.search') }}
      </VBtn>
    </div>
  </div>
</template>

<style scoped>
.mp-site-panel {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-block-size: 0;
}

.mp-site-panel__header {
  display: flex;
  align-items: center;
  border-block-end: 1px solid var(--mp-border-subtle);
  gap: 0.625rem;
  min-block-size: 3.375rem;
  padding-block: 0.625rem;
  padding-inline: 0.75rem 1rem;
}

.mp-site-panel__back-btn {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  background: transparent;
  block-size: 2.25rem;
  color: var(--mp-fg);
  cursor: pointer;
  inline-size: 2.25rem;
  touch-action: manipulation;
  transition: background-color 0.15s ease;
}

.mp-site-panel__back-btn:hover {
  background: var(--mp-muted);
}

.mp-site-panel__back-btn:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: 1px;
}

.mp-site-panel__heading {
  display: flex;
  flex: 1 1 auto;
  align-items: baseline;
  gap: 0.375rem;
  min-inline-size: 0;
}

.mp-site-panel__title {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  white-space: nowrap;
}

.mp-site-panel__keyword {
  overflow: hidden;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-site-panel__counter {
  flex-shrink: 0;
  border: 1px solid var(--mp-border);
  border-radius: 9999px;
  background: var(--mp-muted);
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 500;
  padding-block: 0.1875rem;
  padding-inline: 0.625rem;
  white-space: nowrap;
}

.mp-site-panel__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  border-block-end: 1px solid var(--mp-border-subtle);
  gap: 0.5rem;
  padding-block: 0.625rem;
  padding-inline: 1rem;
}

.mp-site-panel__filter {
  display: flex;
  flex: 1 1 12rem;
  align-items: center;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius, 0.75rem);
  background: var(--mp-muted);
  block-size: 2.25rem;
  gap: 0.375rem;
  min-inline-size: 0;
  padding-inline: 0.625rem;
  transition: border-color 0.15s ease;
}

.mp-site-panel__filter:focus-within {
  border-color: var(--mp-ring);
}

.mp-site-panel__filter-icon {
  flex-shrink: 0;
  color: var(--mp-faint);
}

.mp-site-panel__filter-input {
  flex: 1 1 auto;
  border: none;
  background: transparent;
  color: var(--mp-fg);
  font-size: var(--mp-text-title);
  line-height: 1.4;
  min-inline-size: 0;
  outline: none;
}

.mp-site-panel__filter-input::-webkit-search-cancel-button {
  appearance: none;
  display: none;
}

.mp-site-panel__filter-input::placeholder {
  color: var(--mp-faint);
  font-size: var(--mp-text-subbody);
}

.mp-site-panel__filter-clear {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  background: transparent;
  block-size: 1.5rem;
  color: var(--mp-faint);
  cursor: pointer;
  inline-size: 1.5rem;
}

.mp-site-panel__filter-clear:hover {
  color: var(--mp-fg);
}

.mp-site-panel__batch-actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 0.375rem;
}

.mp-site-panel__pill-btn {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--mp-border);
  border-radius: 9999px;
  background: transparent;
  block-size: 2rem;
  color: var(--mp-muted-fg);
  cursor: pointer;
  font-size: var(--mp-text-caption);
  font-weight: 500;
  gap: 0.25rem;
  padding-inline: 0.625rem;
  touch-action: manipulation;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
  white-space: nowrap;
}

.mp-site-panel__pill-btn:hover:not(:disabled) {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

.mp-site-panel__pill-btn:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.mp-site-panel__body {
  flex: 1 1 auto;
  max-block-size: min(46vh, 23rem);
  min-block-size: 12rem;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-block: 0.75rem;
  padding-inline: 1rem;
}

.mp-site-panel--mobile .mp-site-panel__body {
  max-block-size: none;
  min-block-size: 0;
}

.mp-site-panel__grid {
  display: grid;
  gap: 0.5rem;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.mp-site-panel--mobile .mp-site-panel__grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.mp-site-card {
  display: flex;
  align-items: center;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius, 0.75rem);
  background: var(--mp-muted);
  color: var(--mp-fg);
  cursor: pointer;
  gap: 0.5rem;
  min-block-size: 2.625rem;
  padding-block: 0.5rem;
  padding-inline: 0.6875rem;
  text-align: start;
  touch-action: manipulation;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}

.mp-site-card:hover {
  border-color: var(--mp-primary-border);
}

.mp-site-card:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: 1px;
}

.mp-site-card--selected {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

.mp-site-card__check {
  flex-shrink: 0;
  color: var(--mp-faint);
}

.mp-site-card--selected .mp-site-card__check {
  color: var(--mp-primary-fg);
}

.mp-site-card__name {
  overflow: hidden;
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-site-panel__state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  min-block-size: 10rem;
  padding-block: 1.5rem;
  text-align: center;
}

.mp-site-panel__state-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--mp-muted);
  block-size: 3rem;
  color: var(--mp-muted-fg);
  inline-size: 3rem;
  margin-block-end: 0.25rem;
}

.mp-site-panel__state-title {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
}

.mp-site-panel__state-text {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
}

.mp-site-panel__footer {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  border-block-start: 1px solid var(--mp-border-subtle);
  background: var(--mp-muted);
  gap: 0.75rem;
  padding-block: 0.625rem;
  padding-inline: 1rem;
}

.mp-site-panel--mobile .mp-site-panel__footer {
  padding-block-end: calc(0.75rem + env(safe-area-inset-bottom, 0px));
}

.mp-site-panel__cancel-btn {
  color: var(--mp-muted-fg);
}

.mp-site-panel__submit-btn {
  padding-inline: 1.25rem;
}

@media (width <= 600px) {
  .mp-site-panel__header {
    padding-inline: 0.5rem 0.75rem;
  }

  .mp-site-panel__toolbar {
    padding-inline: 0.75rem;
  }

  .mp-site-panel__body {
    padding-inline: 0.75rem;
  }

  .mp-site-panel__footer {
    padding-inline: 0.75rem;
  }

  .mp-site-panel__submit-btn {
    flex: 1 1 auto;
    max-inline-size: 14rem;
  }
}
</style>
