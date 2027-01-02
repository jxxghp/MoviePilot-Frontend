<script setup lang="ts">
import { useDisplay } from 'vuetify'
import { useGlobalSettingsStore } from '@/stores'
import { isMusicEnabled } from '@/utils/musicFeature'
import {
  SETTING_GROUPS,
  SETTING_SEARCH_INDEX,
  getSettingTabMeta,
  getVisibleSettingAnchors,
  type SettingJumpTarget,
  type SettingSearchEntry,
  type SettingTabId,
} from '@/views/setting/settingCatalog'

const props = defineProps<{
  activeTab: SettingTabId
  /** 当前视口所在或刚点击跳转的二级区块锚点 ID。 */
  activeSectionId?: string
  /** 原生壳接管顶栏页签时隐藏网页端移动端切换条，避免双导航冲突。 */
  hideMobileBar?: boolean
}>()

const emit = defineEmits<{
  'update:activeTab': [tab: SettingTabId]
  jump: [target: SettingJumpTarget]
}>()

const { t } = useI18n()
const display = useDisplay()
const globalSettingsStore = useGlobalSettingsStore()

// Vuetify clearable 清空输入框时会把 modelValue 置为 null，统一保留可空类型并在计算时按空串归一。
const searchQuery = ref<string | null>('')
const mobileSheetOpen = ref(false)
const mobileSearchOpen = ref(false)
const expandedTab = ref<SettingTabId | null>(props.activeTab)
const sidebarScrollRef = ref<HTMLElement | null>(null)
const isDesktop = computed(() => display.mdAndUp.value)
const aiAgentEnabled = computed(() => globalSettingsStore.get('AI_AGENT_ENABLE') === true)
const activeMeta = computed(() => getSettingTabMeta(props.activeTab))

watch(
  () => props.activeTab,
  tab => {
    expandedTab.value = tab
  },
)

// 页面滚动导致二级焦点变化时，仅在侧栏内部轻推滚动条确保激活项始终可见，不干扰主页面滚动。
watch(
  () => [props.activeTab, props.activeSectionId, expandedTab.value] as const,
  async () => {
    if (!isDesktop.value) return
    await nextTick()
    const container = sidebarScrollRef.value
    if (!container || typeof container.scrollBy !== 'function') return
    const activeEl = container.querySelector<HTMLElement>('.mp-settings-subnav__item--active')
    if (!activeEl) return
    const cRect = container.getBoundingClientRect()
    const eRect = activeEl.getBoundingClientRect()
    const pad = 12
    if (eRect.top < cRect.top + pad) {
      container.scrollBy({ top: eRect.top - cRect.top - pad, behavior: 'smooth' })
    } else if (eRect.bottom > cRect.bottom - pad) {
      container.scrollBy({ top: eRect.bottom - cRect.bottom + pad, behavior: 'smooth' })
    }
  },
)

/** 读取指定一级分类下当前可见的二级快速导航区块。 */
function getTabAnchors(tab: SettingTabId) {
  return getVisibleSettingAnchors(tab, {
    musicEnabled: isMusicEnabled(),
    aiAgentEnabled: aiAgentEnabled.value,
  })
}

function isTabExpanded(tab: SettingTabId) {
  return props.activeTab === tab && expandedTab.value === tab && getTabAnchors(tab).length > 1
}

function isAnchorActive(tab: SettingTabId, anchorId: string, index: number) {
  if (props.activeTab !== tab) return false
  if (props.activeSectionId) return props.activeSectionId === anchorId
  return index === 0
}

/** 切换一级分类并自动展开其二级锚点；再次点击当前分类时折叠或展开二级目录。 */
function selectTab(tab: SettingTabId, closeMobileSheet = true) {
  const hasSubNav = getTabAnchors(tab).length > 1
  if (tab === props.activeTab) {
    if (hasSubNav) {
      expandedTab.value = expandedTab.value === tab ? null : tab
    }
    return
  }
  expandedTab.value = tab
  emit('update:activeTab', tab)
  if (closeMobileSheet) {
    mobileSheetOpen.value = false
  }
}

function selectSection(tab: SettingTabId, sectionId: string) {
  emit('jump', { tab, sectionId })
  mobileSheetOpen.value = false
}

function selectSearchEntry(entry: SettingSearchEntry) {
  emit('jump', {
    tab: entry.tab,
    sectionId: entry.sectionId,
    settingKey: entry.id,
  })
  searchQuery.value = ''
  mobileSearchOpen.value = false
  mobileSheetOpen.value = false
}

const normalizedSearchQuery = computed(() => (searchQuery.value ?? '').trim().toLowerCase())

/** 根据关键词跨 12 个分类实时检索匹配设置项（支持中英文标题、说明与环境变量名）。 */
const searchResults = computed(() => {
  const q = normalizedSearchQuery.value
  if (!q) return []
  const musicOn = isMusicEnabled()
  return SETTING_SEARCH_INDEX.filter(entry => {
    if (entry.musicOnly && !musicOn) return false
    const tabMeta = getSettingTabMeta(entry.tab)
    const haystack = [t(entry.titleKey), entry.descKey ? t(entry.descKey) : '', t(tabMeta.titleKey), ...entry.keywords]
      .join(' ')
      .toLowerCase()
    return haystack.includes(q)
  })
})
</script>

<template>
  <!-- 桌面端：粘性分组导航与即时设置搜索（纵向模式居右，水平模式居左） -->
  <aside v-if="isDesktop" class="mp-settings-sidebar" :aria-label="t('navItems.settings')">
    <VCard class="mp-settings-sidebar__card">
      <div class="mp-settings-sidebar__search">
        <VTextField
          v-model="searchQuery"
          :placeholder="t('setting.workbench.searchPlaceholder')"
          prepend-inner-icon="mdi-magnify"
          density="compact"
          variant="outlined"
          hide-details
          clearable
          single-line
          :mobile-layout="false"
          :aria-label="t('setting.workbench.searchPlaceholder')"
        />
      </div>

      <div ref="sidebarScrollRef" class="mp-settings-sidebar__scroll">
        <!-- 实时检索结果模式 -->
        <div v-if="normalizedSearchQuery" class="mp-settings-search-results">
          <div class="mp-settings-sidebar__group-label">
            {{ t('setting.workbench.searchResultsCount', { count: searchResults.length }) }}
          </div>
          <div v-if="!searchResults.length" class="mp-settings-search-empty">
            <VIcon icon="mdi-magnify-close" size="22" class="mb-1" />
            <span>{{ t('setting.workbench.searchEmpty') }}</span>
          </div>
          <button
            v-for="entry in searchResults"
            :key="`${entry.tab}-${entry.id}`"
            type="button"
            class="mp-settings-search-item"
            @click="selectSearchEntry(entry)"
          >
            <div class="mp-settings-search-item__title">{{ t(entry.titleKey) }}</div>
            <div class="mp-settings-search-item__meta">
              <VIcon :icon="getSettingTabMeta(entry.tab).icon" size="13" />
              <span>{{ t(getSettingTabMeta(entry.tab).titleKey) }}</span>
            </div>
          </button>
        </div>

        <!-- 默认 4 大分组折叠二级导航树 -->
        <nav v-else class="mp-settings-nav-groups">
          <div v-for="group in SETTING_GROUPS" :key="group.id" class="mp-settings-nav-group">
            <div class="mp-settings-sidebar__group-label">{{ t(group.titleKey) }}</div>
            <div v-for="item in group.tabs" :key="item.tab" class="mp-settings-nav-node">
              <button
                type="button"
                class="mp-settings-nav-item"
                :class="{ 'mp-settings-nav-item--active': activeTab === item.tab }"
                :aria-current="activeTab === item.tab ? 'page' : undefined"
                :aria-expanded="
                  activeTab === item.tab && getTabAnchors(item.tab).length > 1 ? isTabExpanded(item.tab) : undefined
                "
                @click="selectTab(item.tab)"
              >
                <VIcon :icon="item.icon" size="18" class="mp-settings-nav-item__icon" />
                <span class="mp-settings-nav-item__label">{{ t(item.titleKey) }}</span>
                <span
                  v-if="item.tab === 'agent' && aiAgentEnabled"
                  class="mp-settings-nav-item__dot"
                  :title="t('setting.system.aiAgentStatusEnabled')"
                  aria-hidden="true"
                />
                <VIcon
                  v-if="activeTab === item.tab && getTabAnchors(item.tab).length > 1"
                  :icon="isTabExpanded(item.tab) ? 'mdi-chevron-up' : 'mdi-chevron-down'"
                  size="16"
                  class="mp-settings-nav-item__chevron"
                  aria-hidden="true"
                />
              </button>

              <div
                v-if="isTabExpanded(item.tab)"
                class="mp-settings-subnav"
                role="group"
                :aria-label="t('setting.workbench.sectionJumpAria')"
              >
                <button
                  v-for="(anchor, idx) in getTabAnchors(item.tab)"
                  :key="anchor.id"
                  type="button"
                  class="mp-settings-subnav__item"
                  :class="{ 'mp-settings-subnav__item--active': isAnchorActive(item.tab, anchor.id, idx) }"
                  :aria-current="isAnchorActive(item.tab, anchor.id, idx) ? 'location' : undefined"
                  @click="selectSection(item.tab, anchor.id)"
                >
                  <span class="mp-settings-subnav__label">{{ t(anchor.titleKey) }}</span>
                </button>
              </div>
            </div>
          </div>
        </nav>
      </div>
    </VCard>
  </aside>

  <!-- 移动端 / PWA：顶部紧凑切换与搜索条 + 分组底部抽屉 -->
  <VCard v-else-if="!hideMobileBar" class="mp-settings-mobile-bar">
    <div class="mp-settings-mobile-bar__row">
      <button
        type="button"
        class="mp-settings-mobile-trigger"
        :aria-expanded="mobileSheetOpen"
        @click="mobileSheetOpen = true"
      >
        <span class="mp-settings-mobile-trigger__icon">
          <VIcon :icon="activeMeta.icon" size="18" />
        </span>
        <span class="mp-settings-mobile-trigger__copy">
          <span class="mp-settings-mobile-trigger__title">{{ t(activeMeta.titleKey) }}</span>
          <span class="mp-settings-mobile-trigger__hint">{{ t('setting.workbench.switchCategory') }}</span>
        </span>
        <VIcon icon="mdi-chevron-down" size="20" class="mp-settings-mobile-trigger__chevron" />
      </button>

      <VBtn
        :icon="mobileSearchOpen ? 'mdi-close' : 'mdi-magnify'"
        variant="tonal"
        color="default"
        size="small"
        class="mp-settings-mobile-search-btn"
        :aria-label="t('setting.workbench.searchPlaceholder')"
        @click="
          () => {
            mobileSearchOpen = !mobileSearchOpen
            if (!mobileSearchOpen) searchQuery = ''
          }
        "
      />
    </div>

    <div v-if="mobileSearchOpen" class="mp-settings-mobile-search-panel">
      <VTextField
        v-model="searchQuery"
        :placeholder="t('setting.workbench.searchPlaceholder')"
        prepend-inner-icon="mdi-magnify"
        density="compact"
        variant="outlined"
        hide-details
        clearable
        single-line
        autofocus
        :mobile-layout="false"
      />
      <div v-if="normalizedSearchQuery" class="mp-settings-mobile-results">
        <div v-if="!searchResults.length" class="mp-settings-search-empty py-4">
          <span>{{ t('setting.workbench.searchEmpty') }}</span>
        </div>
        <button
          v-for="entry in searchResults"
          :key="`${entry.tab}-${entry.id}`"
          type="button"
          class="mp-settings-search-item"
          @click="selectSearchEntry(entry)"
        >
          <div class="mp-settings-search-item__title">{{ t(entry.titleKey) }}</div>
          <div class="mp-settings-search-item__meta">
            <VIcon :icon="getSettingTabMeta(entry.tab).icon" size="13" />
            <span>{{ t(getSettingTabMeta(entry.tab).titleKey) }}</span>
          </div>
        </button>
      </div>
    </div>

    <VBottomSheet v-model="mobileSheetOpen" scrollable>
      <VCard class="mp-settings-mobile-sheet">
        <div class="mp-settings-mobile-sheet__head">
          <div class="mp-settings-mobile-sheet__title">{{ t('navItems.settings') }}</div>
          <VBtn
            icon="mdi-close"
            variant="text"
            size="small"
            :aria-label="t('common.close')"
            @click="mobileSheetOpen = false"
          />
        </div>
        <VDivider />
        <VCardText class="pa-3">
          <div v-for="group in SETTING_GROUPS" :key="group.id" class="mp-settings-nav-group">
            <div class="mp-settings-sidebar__group-label">{{ t(group.titleKey) }}</div>
            <div v-for="item in group.tabs" :key="item.tab" class="mp-settings-nav-node">
              <button
                type="button"
                class="mp-settings-nav-item mp-settings-nav-item--sheet"
                :class="{ 'mp-settings-nav-item--active': activeTab === item.tab }"
                :aria-expanded="
                  activeTab === item.tab && getTabAnchors(item.tab).length > 1 ? isTabExpanded(item.tab) : undefined
                "
                @click="selectTab(item.tab)"
              >
                <VIcon :icon="item.icon" size="20" class="mp-settings-nav-item__icon" />
                <span class="mp-settings-nav-item__copy">
                  <span class="mp-settings-nav-item__label">{{ t(item.titleKey) }}</span>
                  <span class="mp-settings-nav-item__desc">{{ t(item.descriptionKey) }}</span>
                </span>
                <VIcon
                  v-if="activeTab === item.tab && getTabAnchors(item.tab).length > 1"
                  :icon="isTabExpanded(item.tab) ? 'mdi-chevron-up' : 'mdi-chevron-down'"
                  size="18"
                  class="mp-settings-nav-item__chevron"
                  aria-hidden="true"
                />
                <VIcon v-else-if="activeTab === item.tab" icon="mdi-check" size="18" />
              </button>

              <div
                v-if="isTabExpanded(item.tab)"
                class="mp-settings-subnav mp-settings-subnav--sheet"
                role="group"
                :aria-label="t('setting.workbench.sectionJumpAria')"
              >
                <button
                  v-for="(anchor, idx) in getTabAnchors(item.tab)"
                  :key="anchor.id"
                  type="button"
                  class="mp-settings-subnav__item"
                  :class="{ 'mp-settings-subnav__item--active': isAnchorActive(item.tab, anchor.id, idx) }"
                  :aria-current="isAnchorActive(item.tab, anchor.id, idx) ? 'location' : undefined"
                  @click="selectSection(item.tab, anchor.id)"
                >
                  <span class="mp-settings-subnav__label">{{ t(anchor.titleKey) }}</span>
                </button>
              </div>
            </div>
          </div>
        </VCardText>
      </VCard>
    </VBottomSheet>
  </VCard>
</template>

<style scoped lang="scss">
.mp-settings-sidebar {
  flex: 0 0 15.25rem;
  inline-size: 15.25rem;
  position: sticky;
  inset-block-start: var(--mp-settings-sticky-top, 4.5rem);
  align-self: flex-start;
  max-block-size: calc(100dvh - var(--mp-settings-sticky-top, 4.5rem) - 1rem);
  display: flex;
  flex-direction: column;
  transition:
    inset-block-start var(--shell-floating-navbar-motion-duration, 150ms)
      var(--shell-floating-navbar-motion-easing, cubic-bezier(0.2, 0, 0, 1)),
    max-block-size var(--shell-floating-navbar-motion-duration, 150ms)
      var(--shell-floating-navbar-motion-easing, cubic-bezier(0.2, 0, 0, 1));
}

@media (960px <= width < 1200px) {
  .mp-settings-sidebar {
    flex-basis: 13.75rem;
    inline-size: 13.75rem;
  }
}

.mp-settings-sidebar__card {
  display: flex;
  flex-direction: column;
  max-block-size: 100%;
  overflow: hidden;
}

.mp-settings-sidebar__search {
  flex: 0 0 auto;
  padding: 0.75rem;
  border-block-end: 1px solid var(--mp-border-subtle);
}

.mp-settings-sidebar__scroll {
  flex: 1 1 auto;
  min-block-size: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0.625rem 0.5rem 0.875rem;
  scrollbar-width: thin;
}

.mp-settings-nav-groups {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
}

.mp-settings-nav-group {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;

  & + & {
    margin-block-start: 0.375rem;
  }
}

.mp-settings-sidebar__group-label {
  color: var(--mp-faint);
  font-size: var(--mp-text-micro);
  font-weight: 600;
  line-height: 1.3;
  padding-block: 0.25rem 0.3125rem;
  padding-inline: 0.625rem;
}

.mp-settings-nav-item {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  inline-size: 100%;
  border: 0;
  border-radius: max(0.5rem, calc(var(--app-control-radius, 0.75rem) - 0.125rem));
  background: transparent;
  color: var(--mp-muted-fg);
  cursor: pointer;
  font: inherit;
  font-size: var(--mp-text-body);
  font-weight: 500;
  line-height: 1.35;
  padding-block: 0.5rem;
  padding-inline: 0.6875rem;
  text-align: start;
  transition:
    background-color 140ms ease,
    color 140ms ease,
    box-shadow 140ms ease;

  &:hover:not(&--active) {
    background: var(--mp-list-row-hover, rgba(var(--v-theme-on-surface), 0.05));
    color: var(--mp-fg);
  }

  &:focus-visible {
    outline: 2px solid var(--mp-ring);
    outline-offset: -2px;
  }

  &--active {
    background: var(--mp-primary-soft);
    box-shadow: inset 0 0 0 1px var(--mp-primary-border);
    color: var(--mp-primary-fg);
    font-weight: 600;

    .mp-settings-nav-item__icon {
      color: var(--mp-primary-fg);
      opacity: 1;
    }
  }

  &--sheet {
    padding-block: 0.625rem;
  }
}

.mp-settings-nav-item__icon {
  flex: 0 0 auto;
  opacity: 0.8;
}

.mp-settings-nav-item__copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.125rem;
  min-inline-size: 0;
}

.mp-settings-nav-item__label {
  flex: 1 1 auto;
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-settings-nav-item__desc {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 400;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-settings-nav-node {
  display: flex;
  flex-direction: column;
}

.mp-settings-nav-item__dot {
  flex: 0 0 auto;
  block-size: 0.4375rem;
  inline-size: 0.4375rem;
  border-radius: 50%;
  background: var(--mp-success-fg);
}

.mp-settings-nav-item__chevron {
  flex: 0 0 auto;
  opacity: 0.8;
}

.mp-settings-subnav {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  margin-block: 0.25rem 0.375rem;
  margin-inline-start: 1.1875rem;
  padding-inline-start: 0.625rem;

  &::before {
    position: absolute;
    inset-block: 0.25rem;
    inset-inline-start: 0;
    inline-size: 2px;
    border-radius: 9999px;
    background: var(--mp-border-subtle);
    content: '';
  }

  &--sheet {
    margin-inline-start: 1.375rem;
    padding-inline-start: 0.75rem;
  }
}

.mp-settings-subnav__item {
  position: relative;
  display: flex;
  align-items: center;
  inline-size: 100%;
  border: 0;
  border-radius: max(0.4375rem, calc(var(--app-control-radius, 0.75rem) - 0.1875rem));
  background: transparent;
  color: var(--mp-muted-fg);
  cursor: pointer;
  font: inherit;
  font-size: var(--mp-text-subbody);
  font-weight: 400;
  line-height: 1.35;
  padding-block: 0.4375rem;
  padding-inline: 0.625rem;
  text-align: start;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &:hover:not(&--active) {
    background: var(--mp-list-row-hover, rgba(var(--v-theme-on-surface), 0.05));
    color: var(--mp-fg);
  }

  &:focus-visible {
    outline: 2px solid var(--mp-ring);
    outline-offset: -2px;
  }

  &--active {
    background: var(--mp-primary-soft);
    color: var(--mp-primary-fg);
    font-weight: 600;

    &::before {
      position: absolute;
      inset-block: 0.3125rem;
      inset-inline-start: -0.625rem;
      inline-size: 2px;
      border-radius: 9999px;
      background: var(--mp-primary-fg);
      content: '';
    }
  }
}

.mp-settings-subnav--sheet .mp-settings-subnav__item--active::before {
  inset-inline-start: -0.75rem;
}

.mp-settings-subnav__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-settings-search-results,
.mp-settings-mobile-results {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.mp-settings-search-item {
  display: flex;
  flex-direction: column;
  gap: 0.1875rem;
  inline-size: 100%;
  border: 0;
  border-radius: max(0.5rem, calc(var(--app-control-radius, 0.75rem) - 0.125rem));
  background: transparent;
  color: var(--mp-fg);
  cursor: pointer;
  font: inherit;
  padding-block: 0.5rem;
  padding-inline: 0.625rem;
  text-align: start;
  transition: background-color 140ms ease;

  &:hover {
    background: var(--mp-list-row-hover, rgba(var(--v-theme-on-surface), 0.05));
  }

  &:focus-visible {
    outline: 2px solid var(--mp-ring);
    outline-offset: -2px;
  }
}

.mp-settings-search-item__title {
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  line-height: 1.35;
}

.mp-settings-search-item__meta {
  display: flex;
  align-items: center;
  gap: 0.3125rem;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-micro);
}

.mp-settings-search-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  padding-block: 1.5rem;
  text-align: center;
}

.mp-settings-mobile-bar {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  margin-block-end: 0.875rem;
  padding: 0.5rem 0.625rem;
}

.mp-settings-mobile-bar__row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.mp-settings-mobile-trigger {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 0.625rem;
  min-inline-size: 0;
  border: 0;
  border-radius: var(--app-control-radius, 0.75rem);
  background: transparent;
  color: var(--mp-fg);
  cursor: pointer;
  font: inherit;
  padding: 0.25rem;
  text-align: start;
}

.mp-settings-mobile-trigger__icon {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  block-size: 2rem;
  inline-size: 2rem;
  border-radius: 0.5rem;
  border: 1px solid var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

.mp-settings-mobile-trigger__copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-inline-size: 0;
}

.mp-settings-mobile-trigger__title {
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-settings-mobile-trigger__hint {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-micro);
  line-height: 1.25;
}

.mp-settings-mobile-trigger__chevron {
  flex: 0 0 auto;
  color: var(--mp-muted-fg);
}

.mp-settings-mobile-search-btn {
  flex: 0 0 auto;
}

.mp-settings-mobile-search-panel {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding-block-start: 0.25rem;
}

.mp-settings-mobile-results {
  max-block-size: 16rem;
  overflow-y: auto;
}

.mp-settings-mobile-sheet {
  border-end-start-radius: 0 !important;
  border-end-end-radius: 0 !important;
}

.mp-settings-mobile-sheet__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-block: 0.75rem;
  padding-inline: 1rem 0.5rem;
}

.mp-settings-mobile-sheet__title {
  color: var(--mp-fg);
  font-size: var(--mp-text-title);
  font-weight: 600;
}
</style>
