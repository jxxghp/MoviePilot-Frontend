<script setup lang="ts">
import type { Plugin, Subscribe } from '@/api/types'
import type { NavMenu } from '@/@layouts/types'
import SearchSiteDialog from '@/components/dialog/SearchSiteDialog.vue'
import SearchSitePanel from '@/components/dialog/SearchSitePanel.vue'
import {
  useGlobalSearch,
  type MediaSearchAction,
  type MediaSearchSource,
  type MediaSearchType,
  type QuickLaunchMenuItem,
  type SearchScope,
  type SiteSearchAction,
  type SiteSearchType,
} from '@/composables/useGlobalSearch'
import { usePWA } from '@/composables/usePWA'
import { splitHighlightSegments } from '@/utils/searchMatcher'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

const display = useDisplay()
const { t } = useI18n()
const { appMode, isStandaloneMode } = usePWA()

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    showActivator?: boolean
  }>(),
  {
    showActivator: false,
  },
)

const emit = defineEmits(['close', 'update:modelValue'])

const dialog = computed({
  get: () => props.modelValue,
  set: val => emit('update:modelValue', val),
})

const isDesktop = computed(() => display.mdAndUp.value)
const isMobilePwa = computed(() => !isDesktop.value && (appMode.value || isStandaloneMode.value))

/** 关闭搜索浮层并通知外层入口同步状态。 */
function emitClose() {
  dialog.value = false
  emit('close')
}

const {
  hasSearchPermission,
  hasDiscoveryPermission,
  hasSubscribePermission,
  hasSharePermission,
  hasManagePermission,
  searchWord,
  activeScope,
  parsedQuery,
  effectiveKeyword,
  hasActiveQuery,
  resolvedScope,
  availableScopes,
  cycleScope,
  activeView,
  chooseSiteDialog,
  selectedSites,
  allSites,
  siteSearchType,
  sitePickerLoading,
  sitePickerFailed,
  sitePickerDefaults,
  nativeSiteSelection,
  selectedMediaSearchSources,
  mediaSearchSourceOptions,
  mediaSearchActions,
  siteSearchActions,
  toggleMediaSearchSource,
  recentSearches,
  metaKey,
  getRecentSearchIcon,
  removeRecentSearch,
  clearRecentSearches,
  quickLaunchMenus,
  matchedMenuItems,
  matchedPluginItems,
  matchedSubscribeItems,
  shouldPrioritizeWorkspace,
  getSiteSummaryBadge,
  refreshSearchMetadata,
  openWebSitePicker,
  closeWebSitePicker,
  reloadSearchSites,
  searchSites,
  runSiteSearch,
  searchMedia,
  searchHistory,
  searchSubscribeShares,
  showPlugin,
  goPage,
  goSubscribe,
  closeSearch,
  nativePanel,
  nativeSearchPage,
} = useGlobalSearch({ onClose: emitClose })

const LOCAL_SECTION_PREVIEW_LIMIT = 4

// 桌面输入框与结果滚动区引用
const searchWordInput = ref<HTMLInputElement | null>(null)
const searchBodyRef = ref<HTMLElement | null>(null)

// 键盘与指针交互状态
const activeIndex = ref(-1)
const suppressHoverSelect = ref(false)
const touchStartY = ref(0)

// 移动端 PWA 软键盘弹起时动态跟踪 visualViewport 高度，避免底部结果与选站操作栏被遮挡。
const mobileViewportHeight = ref<number | null>(null)

function syncMobileViewportHeight() {
  if (typeof window === 'undefined' || isDesktop.value || !dialog.value) {
    mobileViewportHeight.value = null
    return
  }
  const viewport = window.visualViewport
  if (viewport && viewport.height > 0) {
    mobileViewportHeight.value = Math.round(viewport.height)
  } else {
    mobileViewportHeight.value = null
  }
}

const mobileCardStyle = computed(() => {
  if (isDesktop.value || !mobileViewportHeight.value) return undefined
  return {
    '--mp-search-visual-height': `${mobileViewportHeight.value}px`,
  }
})

/** 同步根元素标记，在移动端/PWA 打开全屏搜索时隐藏底部导航 Dock，避免透叠和抢焦点。 */
function syncGlobalSearchRootAttr(active: boolean) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (active) {
    root.setAttribute('data-global-search-open', 'true')
  } else {
    root.removeAttribute('data-global-search-open')
  }
}

watch(
  [dialog, isDesktop],
  ([isOpen, desktop]) => {
    syncGlobalSearchRootAttr(isOpen && !desktop)
    syncMobileViewportHeight()
  },
  { immediate: true },
)

onMounted(() => {
  window.visualViewport?.addEventListener('resize', syncMobileViewportHeight)
})

onBeforeUnmount(() => {
  syncGlobalSearchRootAttr(false)
  window.visualViewport?.removeEventListener('resize', syncMobileViewportHeight)
})

// -------------------- 展示分段与扁平键盘索引 --------------------

interface KeyboardEntry {
  id: string
  actionLabel: string
  siteType?: SiteSearchType
  run: () => void
}

const showMediaSection = computed(
  () =>
    hasDiscoveryPermission.value &&
    Boolean(effectiveKeyword.value) &&
    (resolvedScope.value === 'all' || resolvedScope.value === 'media'),
)

const showSiteSection = computed(
  () =>
    hasSearchPermission.value &&
    Boolean(effectiveKeyword.value) &&
    (resolvedScope.value === 'all' || resolvedScope.value === 'sites'),
)

const showMoreSection = computed(
  () =>
    Boolean(effectiveKeyword.value) &&
    (hasSharePermission.value || hasManagePermission.value) &&
    (resolvedScope.value === 'all' || resolvedScope.value === 'media'),
)

const visibleSubscribes = computed<Subscribe[]>(() => {
  if (!hasSubscribePermission.value) return []
  if (resolvedScope.value !== 'all' && resolvedScope.value !== 'subscribe') return []
  if (resolvedScope.value === 'all') {
    return matchedSubscribeItems.value.slice(0, LOCAL_SECTION_PREVIEW_LIMIT)
  }
  return matchedSubscribeItems.value
})

const hasMoreSubscribes = computed(
  () => resolvedScope.value === 'all' && matchedSubscribeItems.value.length > LOCAL_SECTION_PREVIEW_LIMIT,
)

const visibleMenus = computed<NavMenu[]>(() => {
  if (resolvedScope.value !== 'all' && resolvedScope.value !== 'workspace') return []
  if (resolvedScope.value === 'all') {
    return matchedMenuItems.value.slice(0, LOCAL_SECTION_PREVIEW_LIMIT)
  }
  return matchedMenuItems.value
})

const hasMoreMenus = computed(
  () => resolvedScope.value === 'all' && matchedMenuItems.value.length > LOCAL_SECTION_PREVIEW_LIMIT,
)

const visiblePlugins = computed<Plugin[]>(() => {
  if (resolvedScope.value !== 'all' && resolvedScope.value !== 'workspace') return []
  if (resolvedScope.value === 'all') {
    return matchedPluginItems.value.slice(0, LOCAL_SECTION_PREVIEW_LIMIT)
  }
  return matchedPluginItems.value
})

const hasMorePlugins = computed(
  () => resolvedScope.value === 'all' && matchedPluginItems.value.length > LOCAL_SECTION_PREVIEW_LIMIT,
)

type SectionKey = 'media' | 'sites' | 'subscriptions' | 'functions' | 'plugins' | 'more'

/** 根据当前作用域和查询意图决定区块渲染顺序；高分命中功能/插件时自动将站内直达置顶。 */
const orderedSectionKeys = computed<SectionKey[]>(() => {
  if (resolvedScope.value === 'media') return ['media', 'more']
  if (resolvedScope.value === 'sites') return ['sites']
  if (resolvedScope.value === 'subscribe') return ['subscriptions']
  if (resolvedScope.value === 'workspace') return ['functions', 'plugins']
  if (shouldPrioritizeWorkspace.value) {
    return ['functions', 'plugins', 'subscriptions', 'media', 'sites', 'more']
  }
  return ['media', 'subscriptions', 'sites', 'functions', 'plugins', 'more']
})

/** 按视觉渲染顺序构造所有可键盘导航条目，保证 ↑/↓ 与回车语义完全一致。 */
const keyboardEntries = computed<KeyboardEntry[]>(() => {
  if (!hasActiveQuery.value) {
    return quickLaunchMenus.value.map(item => ({
      id: `quick-${item.to}`,
      actionLabel: t('dialog.searchBar.enterOpenPage'),
      run: () => goPage(item.to),
    }))
  }

  const entries: KeyboardEntry[] = []

  const appendSection = (key: SectionKey) => {
    if (key === 'media' && showMediaSection.value) {
      for (const action of mediaSearchActions.value) {
        entries.push({
          id: `media-${action.type}`,
          actionLabel: `${t('common.search')} ${action.title}`,
          run: () => searchMedia(action.type),
        })
      }
      return
    }
    if (key === 'sites' && showSiteSection.value) {
      for (const action of siteSearchActions.value) {
        entries.push({
          id: `site-${action.type}`,
          actionLabel: t('dialog.searchBar.enterSearchSites'),
          siteType: action.type,
          run: () => runSiteSearch(action.type),
        })
      }
      return
    }
    if (key === 'subscriptions') {
      for (const subscribe of visibleSubscribes.value) {
        entries.push({
          id: `subscribe-${subscribe.id}`,
          actionLabel: t('dialog.searchBar.enterOpenSubscribe'),
          run: () => goSubscribe(subscribe),
        })
      }
      return
    }
    if (key === 'functions') {
      for (const menu of visibleMenus.value) {
        entries.push({
          id: `menu-${menu.to}-${menu.title}`,
          actionLabel: t('dialog.searchBar.enterOpenPage'),
          run: () => goPage(String(menu.to ?? '')),
        })
      }
      return
    }
    if (key === 'plugins') {
      for (const plugin of visiblePlugins.value) {
        entries.push({
          id: `plugin-${plugin.id}`,
          actionLabel: t('dialog.searchBar.enterOpenPlugin'),
          run: () => showPlugin(plugin.id ?? ''),
        })
      }
      return
    }
    if (key === 'more' && showMoreSection.value) {
      if (hasSharePermission.value) {
        entries.push({
          id: 'more-shares',
          actionLabel: t('subscribe.searchShares'),
          run: searchSubscribeShares,
        })
      }
      if (hasManagePermission.value) {
        entries.push({
          id: 'more-history',
          actionLabel: t('navItems.history'),
          run: searchHistory,
        })
      }
    }
  }

  for (const key of orderedSectionKeys.value) {
    appendSection(key)
  }

  return entries
})

const entryIndexMap = computed(() => {
  const map = new Map<string, number>()
  keyboardEntries.value.forEach((entry, index) => map.set(entry.id, index))
  return map
})

const activeEntry = computed<KeyboardEntry | null>(() => {
  if (activeIndex.value >= 0 && activeIndex.value < keyboardEntries.value.length) {
    return keyboardEntries.value[activeIndex.value]
  }
  return null
})

const activeOptionDomId = computed(() => (activeEntry.value ? `mp-search-opt-${activeEntry.value.id}` : undefined))

const hasVisibleResults = computed(() => keyboardEntries.value.length > 0)

/** 搜索词、作用域或结果列表变化时重置高亮位置：有查询词默认高亮首项，空态默认不预选。 */
watch([searchWord, resolvedScope, () => keyboardEntries.value.length], () => {
  if (hasActiveQuery.value && keyboardEntries.value.length > 0) {
    activeIndex.value = 0
  } else {
    activeIndex.value = -1
  }
})

/** 将键盘选中的结果行滚动到列表可视范围内。 */
function scrollActiveOptionIntoView() {
  nextTick(() => {
    const id = activeOptionDomId.value
    if (!id) return
    const element = document.getElementById(id)
    element?.scrollIntoView?.({ block: 'nearest' })
  })
}

/** 鼠标真实移动时才恢复悬停高亮，避免键盘上下移动时被静止鼠标抢走选区。 */
function handleBodyPointerMove() {
  if (suppressHoverSelect.value) suppressHoverSelect.value = false
}

function handleOptionHover(entryId: string) {
  if (suppressHoverSelect.value) return
  const idx = entryIndexMap.value.get(entryId)
  if (idx !== undefined) activeIndex.value = idx
}

function isEntryActive(entryId: string): boolean {
  return activeEntry.value?.id === entryId
}

/** 移动端拖动结果列表时主动收起软键盘，让出更多浏览空间。 */
function handleBodyTouchStart(event: TouchEvent) {
  touchStartY.value = event.touches[0]?.clientY ?? 0
}

function handleBodyTouchMove(event: TouchEvent) {
  if (isDesktop.value) return
  const currentY = event.touches[0]?.clientY ?? 0
  if (Math.abs(currentY - touchStartY.value) > 18) {
    searchWordInput.value?.blur()
  }
}

/** 打开搜索浮层并聚焦输入框。 */
function openModal() {
  dialog.value = true
}

/** 聚焦搜索输入框并在已有搜索词时选中文本，方便直接覆写新一轮搜索。 */
function focusSearchInput(selectExisting = false) {
  nextTick(() => {
    const input = searchWordInput.value
    if (!input) return
    input.focus()
    if (selectExisting && input.value) {
      input.select()
    }
  })
}

/** 清空搜索词并保持输入框焦点。 */
function clearSearchWord() {
  searchWord.value = ''
  activeScope.value = 'all'
  focusSearchInput()
}

/** 点击近期搜索标签主体回填关键词并聚焦输入框；点到删除按钮不触发回填。 */
function selectRecentSearch(word: string) {
  searchWord.value = word
  activeScope.value = 'all'
  focusSearchInput()
}

/** 点击前缀提示一键填入快捷前缀。 */
function applyPrefixShortcut(prefixChar: '>' | '@' | '#') {
  searchWord.value = `${prefixChar} `
  focusSearchInput()
}

/** 从选站子视图返回后恢复主输入框焦点。 */
function handleSitePickerBack() {
  closeWebSitePicker()
  focusSearchInput()
}

/** 统一处理搜索输入框键盘导航（支持 IME 防误触、↑↓、Enter、Cmd+Enter、Tab、Esc）。 */
function handleInputKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return

  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    event.stopPropagation()
    closeSearch()
    return
  }

  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (activeView.value === 'sites') {
      handleSitePickerBack()
      return
    }
    closeSearch()
    return
  }

  if (event.key === 'Tab' && hasActiveQuery.value && activeView.value === 'search') {
    event.preventDefault()
    cycleScope(event.shiftKey ? -1 : 1)
    return
  }

  if (event.key === 'ArrowDown') {
    if (keyboardEntries.value.length === 0) return
    event.preventDefault()
    suppressHoverSelect.value = true
    activeIndex.value = activeIndex.value < keyboardEntries.value.length - 1 ? activeIndex.value + 1 : 0
    scrollActiveOptionIntoView()
    return
  }

  if (event.key === 'ArrowUp') {
    if (keyboardEntries.value.length === 0) return
    event.preventDefault()
    suppressHoverSelect.value = true
    activeIndex.value = activeIndex.value > 0 ? activeIndex.value - 1 : keyboardEntries.value.length - 1
    scrollActiveOptionIntoView()
    return
  }

  if (event.key === 'Enter') {
    event.preventDefault()
    const target = activeEntry.value ?? (hasActiveQuery.value ? keyboardEntries.value[0] : null)
    if (!target) return
    if ((event.metaKey || event.ctrlKey) && target.siteType && hasManagePermission.value) {
      void openWebSitePicker(target.siteType)
      return
    }
    target.run()
  }
}

/** 渲染订阅图标。 */
function getSubscribeIcon(subscribe: Subscribe): string {
  if (subscribe.type === '电影') return 'mdi-movie-roll'
  if (subscribe.type === '音乐') return 'mdi-music-note'
  return 'mdi-television-classic'
}

/** 切换弹窗开合时懒加载/静默刷新搜索索引数据，并同步聚焦与子视图状态。 */
watch(
  dialog,
  async isOpen => {
    if (isOpen) {
      activeView.value = 'search'
      void refreshSearchMetadata()
      await nextTick()
      focusSearchInput(true)
    } else {
      activeView.value = 'search'
      activeScope.value = 'all'
    }
  },
  { immediate: true },
)

/** 兼容现有外部调用与回归测试（B004 访问 selectedMediaSearchSources）。 */
defineExpose({
  focusSearchInput,
  nativePanel,
  nativeSearchPage,
  selectedMediaSearchSources,
})

function handleScopeSelect(scope: SearchScope) {
  if (parsedQuery.value.prefix) {
    searchWord.value = effectiveKeyword.value
  }
  activeScope.value = scope
  focusSearchInput()
}

function getMediaDescription(action: MediaSearchAction): string {
  return action.description
}

function getSiteDescription(action: SiteSearchAction): string {
  return action.description
}

function getHighlightParts(text: string | null | undefined) {
  return splitHighlightSegments(text ?? '', effectiveKeyword.value)
}

function handleQuickLaunchClick(item: QuickLaunchMenuItem) {
  goPage(item.to)
}

function handleMediaSourceClick(type: MediaSearchType, sourceValue: MediaSearchSource) {
  toggleMediaSearchSource(type, sourceValue)
}
</script>

<template>
  <!-- 顶栏触发入口（非原生接管态可见） -->
  <template v-if="showActivator">
    <IconBtn
      v-if="!isDesktop"
      class="search-icon-trigger"
      :aria-label="t('dialog.searchBar.openSearch')"
      @click="openModal"
    >
      <VIcon icon="mdi-magnify" />
    </IconBtn>

    <div v-else class="search-desktop-activator">
      <button
        type="button"
        class="search-input-wrapper search-trigger-btn"
        :aria-label="t('dialog.searchBar.openSearch')"
        @click="openModal"
      >
        <VIcon icon="mdi-magnify" size="20" class="search-input-icon" />
        <span
          class="search-trigger-placeholder"
          :class="{ 'search-trigger-placeholder--filled': Boolean(searchWord?.trim()) }"
        >
          {{ searchWord?.trim() || t('dialog.searchBar.searchPlaceholder') }}
        </span>
        <kbd class="search-shortcut-badge">{{ metaKey }}</kbd>
      </button>
    </div>
  </template>

  <!-- 统一命令搜索浮窗（桌面居中偏上 Spotlight / 移动与 PWA 全屏安全区 Sheet） -->
  <VDialog
    v-model="dialog"
    :fullscreen="!isDesktop"
    :max-width="isDesktop ? '43rem' : undefined"
    :width="isDesktop ? 'calc(100vw - 2rem)' : undefined"
    :class="['mp-search-dialog-root', isDesktop ? 'mp-search-dialog-root--desktop' : 'mp-search-dialog-root--mobile']"
    :content-class="
      isDesktop ? 'mp-search-overlay mp-search-overlay--desktop' : 'mp-search-overlay mp-search-overlay--mobile'
    "
    close-on-back
    scrim
  >
    <VCard
      class="mp-search-card"
      :class="{
        'mp-search-card--desktop': isDesktop,
        'mp-search-card--mobile': !isDesktop,
        'mp-search-card--pwa': isMobilePwa,
      }"
      :style="mobileCardStyle"
    >
      <!-- 主搜索视图 -->
      <template v-if="activeView === 'search'">
        <!-- 顶部一体化搜索输入行 -->
        <div class="mp-search-header">
          <div class="mp-search-input-bar">
            <VIcon
              icon="mdi-magnify"
              size="21"
              class="mp-search-input-bar__icon"
              :class="{ 'mp-search-input-bar__icon--active': hasActiveQuery }"
            />
            <input
              ref="searchWordInput"
              id="global-media-search"
              v-model="searchWord"
              type="search"
              inputmode="search"
              enterkeyhint="search"
              autocomplete="off"
              autocorrect="off"
              autocapitalize="off"
              spellcheck="false"
              role="combobox"
              aria-autocomplete="list"
              aria-controls="mp-search-listbox"
              :aria-expanded="dialog"
              :aria-activedescendant="activeOptionDomId"
              :aria-label="t('dialog.searchBar.searchPlaceholder')"
              :placeholder="t('dialog.searchBar.searchPlaceholder')"
              class="mp-search-native-input"
              @keydown="handleInputKeydown"
            />
            <button
              v-if="hasActiveQuery"
              type="button"
              class="mp-search-clear-btn"
              :aria-label="t('dialog.searchBar.clearInput')"
              @click="clearSearchWord"
            >
              <VIcon icon="mdi-close-circle" size="18" />
            </button>
            <button
              v-if="isDesktop && activeEntry && hasActiveQuery"
              type="button"
              class="mp-search-enter-pill"
              @click="activeEntry.run()"
            >
              <span>{{ activeEntry.actionLabel }}</span>
              <kbd class="mp-search-kbd mp-search-kbd--inline">↵</kbd>
            </button>
          </div>

          <button v-if="!isDesktop" type="button" class="mp-search-mobile-cancel" @click="closeSearch">
            {{ t('common.cancel') }}
          </button>
        </div>

        <!-- 作用域切换条（有关键词或快捷前缀时出现） -->
        <div
          v-if="hasActiveQuery"
          class="mp-search-scopes"
          role="tablist"
          :aria-label="t('dialog.searchBar.scopeFilter')"
        >
          <button
            v-for="scope in availableScopes"
            :key="scope.id"
            type="button"
            role="tab"
            class="mp-search-scope-pill"
            :class="{ 'mp-search-scope-pill--active': resolvedScope === scope.id }"
            :aria-selected="resolvedScope === scope.id"
            @click="handleScopeSelect(scope.id)"
          >
            <span>{{ scope.label }}</span>
            <span v-if="scope.count" class="mp-search-scope-pill__count num">{{ scope.count }}</span>
          </button>
        </div>

        <!-- 可滚动结果主体 -->
        <div
          ref="searchBodyRef"
          id="mp-search-listbox"
          role="listbox"
          class="mp-search-body"
          @pointermove="handleBodyPointerMove"
          @touchstart.passive="handleBodyTouchStart"
          @touchmove.passive="handleBodyTouchMove"
        >
          <!-- 状态 A：有查询词或前缀 -->
          <template v-if="hasActiveQuery">
            <template v-if="hasVisibleResults">
              <template v-for="sectionKey in orderedSectionKeys" :key="sectionKey">
                <!-- 1. 媒体搜索 -->
                <section v-if="sectionKey === 'media' && showMediaSection" class="mp-search-section">
                  <div class="mp-search-section__header">
                    <span class="mp-search-section__title">{{ t('common.media') }}</span>
                  </div>

                  <div
                    v-for="action in mediaSearchActions"
                    :id="`mp-search-opt-media-${action.type}`"
                    :key="action.type"
                    role="option"
                    :aria-selected="isEntryActive(`media-${action.type}`)"
                    class="mp-search-row mp-search-row--media"
                    :class="{ 'mp-search-row--active': isEntryActive(`media-${action.type}`) }"
                    @mouseenter="handleOptionHover(`media-${action.type}`)"
                    @click="searchMedia(action.type)"
                  >
                    <div class="mp-search-row__main">
                      <div class="mp-search-row__icon">
                        <VIcon :icon="action.icon" size="18" />
                      </div>
                      <div class="mp-search-row__content">
                        <div class="mp-search-row__headline">
                          <span class="mp-search-row__title">{{ action.title }}</span>
                          <span class="mp-search-row__desc">{{ getMediaDescription(action) }}</span>
                        </div>
                        <!-- 常驻轻量数据源胶囊条，零高度跳动且无二次 backdrop-filter -->
                        <div
                          v-if="mediaSearchSourceOptions[action.type].length > 0"
                          class="mp-source-strip"
                          role="group"
                          :aria-label="t('dialog.searchBar.mediaSourceFor', { type: action.title })"
                          @click.stop
                          @keydown.stop
                        >
                          <button
                            v-for="source in mediaSearchSourceOptions[action.type]"
                            :key="source.value"
                            type="button"
                            class="mp-source-pill"
                            :class="{
                              'media-source-button--active mp-source-pill--active': selectedMediaSearchSources[
                                action.type
                              ].includes(source.value),
                            }"
                            :aria-pressed="selectedMediaSearchSources[action.type].includes(source.value)"
                            :aria-label="t('dialog.searchBar.searchWithSource', { source: source.name })"
                            :title="t('dialog.searchBar.searchWithSource', { source: source.name })"
                            @click="handleMediaSourceClick(action.type, source.value)"
                          >
                            {{ source.label }}
                          </button>
                        </div>
                      </div>
                      <div v-if="isDesktop && isEntryActive(`media-${action.type}`)" class="mp-search-row__trail">
                        <kbd class="mp-search-kbd">↵</kbd>
                      </div>
                    </div>
                  </div>
                </section>

                <!-- 2. 站点资源搜索 -->
                <section v-else-if="sectionKey === 'sites' && showSiteSection" class="mp-search-section">
                  <div class="mp-search-section__header">
                    <span class="mp-search-section__title">{{ t('dialog.searchBar.siteResources') }}</span>
                  </div>

                  <div
                    v-for="action in siteSearchActions"
                    :id="`mp-search-opt-site-${action.type}`"
                    :key="action.type"
                    role="option"
                    :aria-selected="isEntryActive(`site-${action.type}`)"
                    class="mp-search-row"
                    :class="{ 'mp-search-row--active': isEntryActive(`site-${action.type}`) }"
                    @mouseenter="handleOptionHover(`site-${action.type}`)"
                    @click="runSiteSearch(action.type)"
                  >
                    <div class="mp-search-row__main">
                      <div class="mp-search-row__icon">
                        <VIcon :icon="action.icon" size="18" />
                      </div>
                      <div class="mp-search-row__content">
                        <div class="mp-search-row__headline">
                          <span class="mp-search-row__title">{{ action.title }}</span>
                          <span v-if="isDesktop && getSiteSummaryBadge(action.type)" class="mp-search-row__badge num">
                            {{ getSiteSummaryBadge(action.type) }}
                          </span>
                        </div>
                        <div class="mp-search-row__subtitle">
                          <span>{{ getSiteDescription(action) }}</span>
                          <template v-if="!isDesktop && getSiteSummaryBadge(action.type)">
                            <span aria-hidden="true"> · </span>
                            <span class="num">{{ getSiteSummaryBadge(action.type) }}</span>
                          </template>
                        </div>
                      </div>
                      <div class="mp-search-row__trail">
                        <button
                          v-if="hasManagePermission"
                          type="button"
                          class="mp-site-picker-trigger"
                          @click.stop="openWebSitePicker(action.type)"
                        >
                          <span>{{ t('dialog.searchBar.selectSites') }}</span>
                          <VIcon icon="mdi-chevron-right" size="14" />
                        </button>
                      </div>
                    </div>
                  </div>
                </section>

                <!-- 3. 匹配的订阅 -->
                <section
                  v-else-if="sectionKey === 'subscriptions' && visibleSubscribes.length > 0"
                  class="mp-search-section"
                >
                  <div class="mp-search-section__header">
                    <span class="mp-search-section__title">{{ t('dialog.searchBar.subscriptions') }}</span>
                    <button
                      v-if="hasMoreSubscribes"
                      type="button"
                      class="mp-search-section__more"
                      @click="handleScopeSelect('subscribe')"
                    >
                      {{ t('dialog.searchBar.viewAllCount', { count: matchedSubscribeItems.length }) }}
                    </button>
                  </div>

                  <div
                    v-for="subscribe in visibleSubscribes"
                    :id="`mp-search-opt-subscribe-${subscribe.id}`"
                    :key="subscribe.id"
                    role="option"
                    :aria-selected="isEntryActive(`subscribe-${subscribe.id}`)"
                    class="mp-search-row"
                    :class="{ 'mp-search-row--active': isEntryActive(`subscribe-${subscribe.id}`) }"
                    @mouseenter="handleOptionHover(`subscribe-${subscribe.id}`)"
                    @click="goSubscribe(subscribe)"
                  >
                    <div class="mp-search-row__main">
                      <div class="mp-search-row__icon">
                        <VIcon :icon="getSubscribeIcon(subscribe)" size="18" />
                      </div>
                      <div class="mp-search-row__content">
                        <div class="mp-search-row__headline">
                          <span class="mp-search-row__title">
                            <template
                              v-for="(seg, segIdx) in getHighlightParts(subscribe.name)"
                              :key="`${subscribe.id}-${segIdx}`"
                            >
                              <mark v-if="seg.match" class="mp-search-highlight">{{ seg.text }}</mark>
                              <template v-else>{{ seg.text }}</template>
                            </template>
                          </span>
                          <span v-if="subscribe.season" class="mp-search-row__badge num">
                            {{ t('resource.season') }} {{ subscribe.season }}
                          </span>
                        </div>
                        <div class="mp-search-row__subtitle">{{ subscribe.type }}</div>
                      </div>
                      <div v-if="isDesktop && isEntryActive(`subscribe-${subscribe.id}`)" class="mp-search-row__trail">
                        <kbd class="mp-search-kbd">↵</kbd>
                      </div>
                    </div>
                  </div>
                </section>

                <!-- 4. 匹配的功能与设置 -->
                <section v-else-if="sectionKey === 'functions' && visibleMenus.length > 0" class="mp-search-section">
                  <div class="mp-search-section__header">
                    <span class="mp-search-section__title">{{ t('dialog.searchBar.functions') }}</span>
                    <button
                      v-if="hasMoreMenus"
                      type="button"
                      class="mp-search-section__more"
                      @click="handleScopeSelect('workspace')"
                    >
                      {{ t('dialog.searchBar.viewAllCount', { count: matchedMenuItems.length }) }}
                    </button>
                  </div>

                  <div
                    v-for="menu in visibleMenus"
                    :id="`mp-search-opt-menu-${menu.to}-${menu.title}`"
                    :key="`${menu.to}-${menu.title}`"
                    role="option"
                    :aria-selected="isEntryActive(`menu-${menu.to}-${menu.title}`)"
                    class="mp-search-row"
                    :class="{ 'mp-search-row--active': isEntryActive(`menu-${menu.to}-${menu.title}`) }"
                    @mouseenter="handleOptionHover(`menu-${menu.to}-${menu.title}`)"
                    @click="goPage(String(menu.to ?? ''))"
                  >
                    <div class="mp-search-row__main">
                      <div class="mp-search-row__icon">
                        <VIcon :icon="String(menu.icon || 'mdi-apps')" size="18" />
                      </div>
                      <div class="mp-search-row__content">
                        <div class="mp-search-row__headline">
                          <span class="mp-search-row__title">
                            <template
                              v-for="(seg, segIdx) in getHighlightParts(menu.title)"
                              :key="`${menu.to}-${segIdx}`"
                            >
                              <mark v-if="seg.match" class="mp-search-highlight">{{ seg.text }}</mark>
                              <template v-else>{{ seg.text }}</template>
                            </template>
                          </span>
                        </div>
                        <div v-if="menu.description" class="mp-search-row__subtitle">
                          <template
                            v-for="(seg, segIdx) in getHighlightParts(menu.description)"
                            :key="`${menu.to}-d-${segIdx}`"
                          >
                            <mark v-if="seg.match" class="mp-search-highlight">{{ seg.text }}</mark>
                            <template v-else>{{ seg.text }}</template>
                          </template>
                        </div>
                      </div>
                      <div
                        v-if="isDesktop && isEntryActive(`menu-${menu.to}-${menu.title}`)"
                        class="mp-search-row__trail"
                      >
                        <kbd class="mp-search-kbd">↵</kbd>
                      </div>
                    </div>
                  </div>
                </section>

                <!-- 5. 匹配的插件 -->
                <section v-else-if="sectionKey === 'plugins' && visiblePlugins.length > 0" class="mp-search-section">
                  <div class="mp-search-section__header">
                    <span class="mp-search-section__title">{{ t('dialog.searchBar.plugins') }}</span>
                    <button
                      v-if="hasMorePlugins"
                      type="button"
                      class="mp-search-section__more"
                      @click="handleScopeSelect('workspace')"
                    >
                      {{ t('dialog.searchBar.viewAllCount', { count: matchedPluginItems.length }) }}
                    </button>
                  </div>

                  <div
                    v-for="plugin in visiblePlugins"
                    :id="`mp-search-opt-plugin-${plugin.id}`"
                    :key="plugin.id"
                    role="option"
                    :aria-selected="isEntryActive(`plugin-${plugin.id}`)"
                    class="mp-search-row"
                    :class="{ 'mp-search-row--active': isEntryActive(`plugin-${plugin.id}`) }"
                    @mouseenter="handleOptionHover(`plugin-${plugin.id}`)"
                    @click="showPlugin(plugin.id ?? '')"
                  >
                    <div class="mp-search-row__main">
                      <div class="mp-search-row__icon">
                        <VIcon icon="mdi-puzzle-outline" size="18" />
                      </div>
                      <div class="mp-search-row__content">
                        <div class="mp-search-row__headline">
                          <span class="mp-search-row__title">
                            <template
                              v-for="(seg, segIdx) in getHighlightParts(plugin.plugin_name)"
                              :key="`${plugin.id}-${segIdx}`"
                            >
                              <mark v-if="seg.match" class="mp-search-highlight">{{ seg.text }}</mark>
                              <template v-else>{{ seg.text }}</template>
                            </template>
                          </span>
                        </div>
                        <div v-if="plugin.plugin_desc" class="mp-search-row__subtitle">
                          <template
                            v-for="(seg, segIdx) in getHighlightParts(plugin.plugin_desc)"
                            :key="`${plugin.id}-d-${segIdx}`"
                          >
                            <mark v-if="seg.match" class="mp-search-highlight">{{ seg.text }}</mark>
                            <template v-else>{{ seg.text }}</template>
                          </template>
                        </div>
                      </div>
                      <div v-if="isDesktop && isEntryActive(`plugin-${plugin.id}`)" class="mp-search-row__trail">
                        <kbd class="mp-search-kbd">↵</kbd>
                      </div>
                    </div>
                  </div>
                </section>

                <!-- 6. 更多范围（订阅分享、整理历史） -->
                <section v-else-if="sectionKey === 'more' && showMoreSection" class="mp-search-section">
                  <div class="mp-search-section__header">
                    <span class="mp-search-section__title">{{ t('dialog.searchBar.moreScopes') }}</span>
                  </div>

                  <div
                    v-if="hasSharePermission"
                    id="mp-search-opt-more-shares"
                    role="option"
                    :aria-selected="isEntryActive('more-shares')"
                    class="mp-search-row"
                    :class="{ 'mp-search-row--active': isEntryActive('more-shares') }"
                    @mouseenter="handleOptionHover('more-shares')"
                    @click="searchSubscribeShares"
                  >
                    <div class="mp-search-row__main">
                      <div class="mp-search-row__icon">
                        <VIcon icon="mdi-share-variant-outline" size="18" />
                      </div>
                      <div class="mp-search-row__content">
                        <div class="mp-search-row__headline">
                          <span class="mp-search-row__title">{{ t('subscribe.searchShares') }}</span>
                        </div>
                        <div class="mp-search-row__subtitle">{{ t('dialog.searchBar.subscribeShareSearch') }}</div>
                      </div>
                      <div v-if="isDesktop && isEntryActive('more-shares')" class="mp-search-row__trail">
                        <kbd class="mp-search-kbd">↵</kbd>
                      </div>
                    </div>
                  </div>

                  <div
                    v-if="hasManagePermission"
                    id="mp-search-opt-more-history"
                    role="option"
                    :aria-selected="isEntryActive('more-history')"
                    class="mp-search-row"
                    :class="{ 'mp-search-row--active': isEntryActive('more-history') }"
                    @mouseenter="handleOptionHover('more-history')"
                    @click="searchHistory"
                  >
                    <div class="mp-search-row__main">
                      <div class="mp-search-row__icon">
                        <VIcon icon="mdi-history" size="18" />
                      </div>
                      <div class="mp-search-row__content">
                        <div class="mp-search-row__headline">
                          <span class="mp-search-row__title">{{ t('navItems.history') }}</span>
                        </div>
                        <div class="mp-search-row__subtitle">{{ t('dialog.searchBar.historySearch') }}</div>
                      </div>
                      <div v-if="isDesktop && isEntryActive('more-history')" class="mp-search-row__trail">
                        <kbd class="mp-search-kbd">↵</kbd>
                      </div>
                    </div>
                  </div>
                </section>
              </template>
            </template>

            <!-- 当前分类无命中时的安静空态 -->
            <div v-else class="mp-search-empty-result">
              <VIcon icon="mdi-magnify-close" size="26" class="mp-search-empty-result__icon" />
              <div class="mp-search-empty-result__title">
                {{
                  resolvedScope === 'subscribe'
                    ? t('dialog.searchBar.noSubscriptionsFound')
                    : resolvedScope === 'workspace'
                      ? t('dialog.searchBar.noFunctionsFound')
                      : t('dialog.searchBar.emptySearchHint')
                }}
              </div>
              <VBtn
                v-if="resolvedScope !== 'all'"
                size="small"
                variant="tonal"
                color="primary"
                rounded="pill"
                class="mt-2"
                @click="handleScopeSelect('all')"
              >
                {{ t('dialog.searchBar.switchToAllScopes') }}
              </VBtn>
            </div>
          </template>

          <!-- 状态 B：空态启动台（最近搜索 + 快捷入口 + 前缀提示） -->
          <div v-else class="mp-search-launchpad">
            <section v-if="recentSearches.length > 0" class="mp-search-launchpad__section">
              <div class="mp-search-section__header mp-search-section__header--compact">
                <span class="mp-search-section__title">{{ t('dialog.searchBar.recentSearches') }}</span>
                <VBtn
                  variant="text"
                  color="medium-emphasis"
                  size="small"
                  class="recent-searches-clear"
                  @click.stop="clearRecentSearches"
                >
                  <VIcon icon="mdi-delete-sweep-outline" size="15" start />
                  {{ t('dialog.searchBar.clearRecentSearches') }}
                </VBtn>
              </div>
              <div class="mp-recent-chips">
                <div v-for="(word, index) in recentSearches" :key="`${word}-${index}`" class="mp-recent-chip">
                  <button type="button" class="mp-recent-chip__main" @click="selectRecentSearch(word)">
                    <VIcon :icon="getRecentSearchIcon(word)" size="14" class="mp-recent-chip__icon" />
                    <span class="mp-recent-chip__text">{{ word }}</span>
                  </button>
                  <button
                    type="button"
                    class="mp-recent-chip__close"
                    :aria-label="t('dialog.searchBar.removeRecentSearch', { keyword: word })"
                    @click.stop="removeRecentSearch(index)"
                  >
                    <VIcon icon="mdi-close" size="13" />
                  </button>
                </div>
              </div>
            </section>

            <section v-if="quickLaunchMenus.length > 0" class="mp-search-launchpad__section">
              <div class="mp-search-section__header mp-search-section__header--compact">
                <span class="mp-search-section__title">{{ t('dialog.searchBar.quickJump') }}</span>
              </div>
              <div class="mp-quick-grid">
                <button
                  v-for="item in quickLaunchMenus"
                  :id="`mp-search-opt-quick-${item.to}`"
                  :key="item.to"
                  type="button"
                  role="option"
                  :aria-selected="isEntryActive(`quick-${item.to}`)"
                  class="mp-quick-tile"
                  :class="{ 'mp-quick-tile--active': isEntryActive(`quick-${item.to}`) }"
                  @mouseenter="handleOptionHover(`quick-${item.to}`)"
                  @click="handleQuickLaunchClick(item)"
                >
                  <span class="mp-quick-tile__icon">
                    <VIcon :icon="item.icon" size="18" />
                  </span>
                  <span class="mp-quick-tile__title">{{ item.title }}</span>
                  <VIcon icon="mdi-chevron-right" size="15" class="mp-quick-tile__arrow" />
                </button>
              </div>
            </section>

            <div class="mp-search-prefix-tips">
              <span class="mp-search-prefix-tips__label">{{ t('dialog.searchBar.emptySearchHint') }}</span>
              <div class="mp-search-prefix-tips__chips">
                <button type="button" class="mp-prefix-chip" @click="applyPrefixShortcut('>')">
                  <kbd class="mp-search-kbd">&gt;</kbd>
                  <span>{{ t('dialog.searchBar.scopeWorkspace') }}</span>
                </button>
                <button
                  v-if="hasSubscribePermission"
                  type="button"
                  class="mp-prefix-chip"
                  @click="applyPrefixShortcut('@')"
                >
                  <kbd class="mp-search-kbd">@</kbd>
                  <span>{{ t('dialog.searchBar.subscriptions') }}</span>
                </button>
                <button
                  v-if="hasSearchPermission"
                  type="button"
                  class="mp-prefix-chip"
                  @click="applyPrefixShortcut('#')"
                >
                  <kbd class="mp-search-kbd">#</kbd>
                  <span>{{ t('dialog.searchBar.scopeSites') }}</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- 桌面底部键盘快捷键提示栏（移动/PWA 自动隐藏） -->
        <div v-if="isDesktop" class="mp-search-footer">
          <div class="mp-search-footer__hints">
            <span class="mp-search-footer__item">
              <kbd class="mp-search-kbd">↑</kbd><kbd class="mp-search-kbd">↓</kbd>
              {{ t('dialog.searchBar.hintNavigate') }}
            </span>
            <span class="mp-search-footer__item">
              <kbd class="mp-search-kbd">↵</kbd>
              {{ t('dialog.searchBar.hintSelect') }}
            </span>
            <span v-if="hasActiveQuery" class="mp-search-footer__item">
              <kbd class="mp-search-kbd">Tab</kbd>
              {{ t('dialog.searchBar.hintScope') }}
            </span>
            <span class="mp-search-footer__item">
              <kbd class="mp-search-kbd">Esc</kbd>
              {{ t('dialog.searchBar.escClose') }}
            </span>
          </div>
          <span v-if="activeEntry?.siteType && hasManagePermission" class="mp-search-footer__context">
            <kbd class="mp-search-kbd">{{ metaKey.replace('K', '↵') }}</kbd>
            {{ t('dialog.searchBar.selectSites') }}
          </span>
        </div>
      </template>

      <!-- 内嵌选站子视图（平滑替代 Web 端二层弹窗） -->
      <SearchSitePanel
        v-else
        :sites="allSites"
        :selected="selectedSites"
        :defaults="sitePickerDefaults"
        :search-type="siteSearchType"
        :keyword="effectiveKeyword"
        :loading="sitePickerLoading"
        :failed="sitePickerFailed"
        :is-mobile="!isDesktop"
        @back="handleSitePickerBack"
        @search="searchSites"
        @reload="reloadSearchSites"
      />
    </VCard>
  </VDialog>

  <!-- 兼容原生 iOS App 搜索页独立选站契约 -->
  <SearchSiteDialog
    v-if="chooseSiteDialog"
    v-model="chooseSiteDialog"
    :sites="allSites"
    :selected="selectedSites"
    :selection-only="nativeSiteSelection !== null"
    @search="searchSites"
    @close="chooseSiteDialog = false"
    @reload="reloadSearchSites"
  />
</template>

<style scoped>
/* stylelint-disable no-descending-specificity */

/* -------------------- 顶栏触发入口 -------------------- */
.search-desktop-activator {
  flex: 0 1 22rem;
  inline-size: clamp(15rem, 32vw, 22rem);
  max-inline-size: calc(100vw - 10rem);
}

.search-icon-trigger {
  flex: 0 0 auto;
}

.search-input-wrapper {
  display: flex;
  align-items: center;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-search-input-radius);
  background-color: var(--app-search-input-background);
  block-size: 2.625rem;
  inline-size: 100%;
  padding-inline: 0.875rem 0.5rem;
  text-align: start;
  transition:
    border-color 0.2s ease,
    background-color 0.2s ease,
    box-shadow 0.2s ease;
}

.search-trigger-btn {
  cursor: pointer;
  touch-action: manipulation;
}

.search-trigger-btn:hover {
  border-color: var(--mp-primary-border);
}

.search-trigger-btn:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: 2px;
}

.search-input-icon {
  flex-shrink: 0;
  color: var(--mp-faint);
  margin-inline-end: 0.625rem;
}

.search-trigger-placeholder {
  flex: 1 1 auto;
  overflow: hidden;
  color: var(--mp-faint);
  font-size: var(--mp-text-body);
  line-height: 1.4;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-trigger-placeholder--filled {
  color: var(--mp-fg);
}

.search-shortcut-badge {
  flex-shrink: 0;
  border: 1px solid var(--mp-border);
  border-radius: 0.375rem;
  background-color: var(--mp-muted);
  color: var(--mp-muted-fg);
  font-family: inherit;
  font-size: var(--mp-text-micro);
  font-weight: 500;
  line-height: 1;
  margin-inline-start: 0.625rem;
  padding-block: 0.25rem;
  padding-inline: 0.375rem;
  white-space: nowrap;
}

/* -------------------- 浮窗主体容器 -------------------- */
.mp-search-card {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  background-color: var(--mp-popover);
}

.mp-search-card--desktop {
  max-block-size: min(80vh, 45.5rem);
}

.mp-search-card--mobile {
  block-size: var(--mp-search-visual-height, 100dvh);
  max-block-size: var(--mp-search-visual-height, 100dvh);
  padding-block-start: env(safe-area-inset-top, 0px);
}

/* -------------------- 顶部搜索输入行 -------------------- */
.mp-search-header {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  border-block-end: 1px solid var(--mp-border-subtle);
  gap: 0.5rem;
  padding-block: 0.75rem;
  padding-inline: 1rem;
}

.mp-search-card--mobile .mp-search-header {
  padding-block: 0.625rem;
  padding-inline: 0.75rem;
}

.mp-search-input-bar {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 0.625rem;
  min-block-size: 2.5rem;
  min-inline-size: 0;
}

.mp-search-card--mobile .mp-search-input-bar {
  border: 1px solid var(--mp-border);
  border-radius: var(--app-search-input-radius, 9999px);
  background: var(--mp-muted);
  min-block-size: 2.75rem;
  padding-inline: 0.875rem 0.5rem;
}

.mp-search-card--mobile .mp-search-input-bar:focus-within {
  border-color: var(--mp-ring);
}

.mp-search-input-bar__icon {
  flex-shrink: 0;
  color: var(--mp-faint);
  transition: color 0.15s ease;
}

.mp-search-input-bar__icon--active {
  color: var(--mp-primary-fg);
}

.mp-search-native-input {
  flex: 1 1 auto;
  border: none;
  background: transparent;
  color: var(--mp-fg);
  /* 保持 1rem (16px) 防止 iOS Safari / PWA 聚焦输入框时触发页面自动放大。 */
  font-size: var(--mp-text-title);
  line-height: 1.5;
  min-inline-size: 0;
  outline: none;
}

.mp-search-native-input::-webkit-search-cancel-button {
  appearance: none;
  display: none;
}

.mp-search-native-input::placeholder {
  color: var(--mp-faint);
}

.mp-search-clear-btn {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  background: transparent;
  block-size: 2rem;
  color: var(--mp-faint);
  cursor: pointer;
  inline-size: 2rem;
  touch-action: manipulation;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.mp-search-clear-btn:hover {
  background: var(--mp-muted);
  color: var(--mp-fg);
}

.mp-search-enter-pill {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  border: 1px solid var(--mp-primary-border);
  border-radius: 9999px;
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
  cursor: pointer;
  font-size: var(--mp-text-caption);
  font-weight: 500;
  gap: 0.375rem;
  max-inline-size: 11rem;
  padding-block: 0.25rem;
  padding-inline: 0.625rem 0.4375rem;
  white-space: nowrap;
}

.mp-search-enter-pill span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.mp-search-mobile-cancel {
  flex-shrink: 0;
  border: none;
  border-radius: var(--app-control-radius, 0.75rem);
  background: transparent;
  block-size: 2.75rem;
  color: var(--mp-primary-fg);
  cursor: pointer;
  font-size: var(--mp-text-body);
  font-weight: 500;
  padding-inline: 0.5rem;
  touch-action: manipulation;
  white-space: nowrap;
}

/* -------------------- 作用域切换胶囊栏 -------------------- */
.mp-search-scopes {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  border-block-end: 1px solid var(--mp-border-subtle);
  gap: 0.375rem;
  overflow-x: auto;
  overflow-y: hidden;
  padding-block: 0.5rem;
  padding-inline: 1rem;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}

.mp-search-scopes::-webkit-scrollbar {
  display: none;
}

.mp-search-card--mobile .mp-search-scopes {
  padding-inline: 0.75rem;
}

.mp-search-scope-pill {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  border: 1px solid transparent;
  border-radius: 9999px;
  background: transparent;
  block-size: 1.875rem;
  color: var(--mp-muted-fg);
  cursor: pointer;
  font-size: var(--mp-text-caption);
  font-weight: 500;
  gap: 0.3125rem;
  padding-inline: 0.75rem;
  touch-action: manipulation;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
  white-space: nowrap;
}

.mp-search-card--mobile .mp-search-scope-pill {
  block-size: 2rem;
  font-size: var(--mp-text-caption);
  padding-inline: 0.6875rem;
}

.mp-search-scope-pill:hover {
  background: var(--mp-muted);
  color: var(--mp-fg);
}

.mp-search-scope-pill--active {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

.mp-search-scope-pill__count {
  border-radius: 9999px;
  background: var(--mp-muted);
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-micro);
  line-height: 1.25;
  padding-block: 0.0625rem;
  padding-inline: 0.375rem;
}

.mp-search-scope-pill--active .mp-search-scope-pill__count {
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

/* -------------------- 滚动主体与区块 -------------------- */
.mp-search-body {
  flex: 1 1 auto;
  min-block-size: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-block: 0.5rem 0.75rem;
  padding-inline: 0.625rem;
  -webkit-overflow-scrolling: touch;
}

.mp-search-card--mobile .mp-search-body {
  padding-block-end: calc(1rem + env(safe-area-inset-bottom, 0px));
  padding-inline: 0.5rem;
}

.mp-search-section + .mp-search-section {
  border-block-start: 1px solid var(--mp-border-subtle);
  margin-block-start: 0.5rem;
  padding-block-start: 0.5rem;
}

.mp-search-section__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding-block: 0.25rem 0.375rem;
  padding-inline: 0.5rem;
}

.mp-search-section__header--compact {
  padding-inline: 0.25rem;
}

.mp-search-section__title {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  letter-spacing: 0;
}

.mp-search-section__more {
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: var(--mp-primary-fg);
  cursor: pointer;
  font-size: var(--mp-text-caption);
  font-weight: 500;
  padding-block: 0.125rem;
  padding-inline: 0.5rem;
  touch-action: manipulation;
}

.mp-search-section__more:hover {
  background: var(--mp-primary-soft);
}

/* -------------------- 结果条目行 -------------------- */
.mp-search-row {
  position: relative;
  border-radius: var(--app-control-radius, 0.75rem);
  cursor: pointer;
  padding-block: 0.4375rem;
  padding-inline: 0.625rem;
  touch-action: manipulation;
  transition: background-color 0.14s ease;
  -webkit-tap-highlight-color: transparent;
}

.mp-search-row::before {
  position: absolute;
  border-radius: 9999px;
  background: transparent;
  content: '';
  inline-size: 0.1875rem;
  inset-block: 0.5rem;
  inset-inline-start: 0.125rem;
  transition: background-color 0.14s ease;
}

.mp-search-row:hover {
  background: var(--mp-muted);
}

.mp-search-row--active,
.mp-search-row--active:hover {
  background: var(--mp-primary-soft);
}

.mp-search-row--active::before {
  background: var(--mp-primary-fg);
}

.mp-search-row__main {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  min-inline-size: 0;
}

.mp-search-row__icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 0.5625rem;
  background: var(--mp-muted);
  block-size: 2.125rem;
  color: var(--mp-muted-fg);
  inline-size: 2.125rem;
  margin-block-start: 0.0625rem;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

.mp-search-row--active .mp-search-row__icon {
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

.mp-search-row__content {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.125rem;
  min-inline-size: 0;
}

.mp-search-row__headline {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  min-inline-size: 0;
}

.mp-search-row__title {
  overflow: hidden;
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 500;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-search-row__desc {
  overflow: hidden;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-search-row__subtitle {
  overflow: hidden;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-search-row__badge {
  flex-shrink: 0;
  border: 1px solid var(--mp-border);
  border-radius: 9999px;
  background: var(--mp-muted);
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-micro);
  font-weight: 500;
  line-height: 1.2;
  padding-block: 0.125rem;
  padding-inline: 0.4375rem;
  white-space: nowrap;
}

.mp-search-row__trail {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  align-self: center;
  gap: 0.375rem;
}

/* -------------------- 常驻轻量数据源多选条（零高度跳动、零嵌套模糊） -------------------- */
.mp-source-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.3125rem;
  margin-block-start: 0.3125rem;
}

.mp-source-pill {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  border: 1px solid var(--mp-border);
  border-radius: 9999px;
  background: transparent;
  block-size: 1.5rem;
  color: var(--mp-muted-fg);
  cursor: pointer;
  font-size: var(--mp-text-micro);
  font-weight: 500;
  line-height: 1;
  padding-inline: 0.5rem;
  touch-action: manipulation;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease,
    color 0.14s ease;
  white-space: nowrap;
}

.mp-search-card--mobile .mp-source-pill {
  block-size: 1.75rem;
  font-size: var(--mp-text-caption);
  padding-inline: 0.625rem;
}

.mp-source-pill:hover {
  border-color: var(--mp-primary-border);
  color: var(--mp-fg);
}

.mp-source-pill--active {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

/* -------------------- 选站点入口胶囊 -------------------- */
.mp-site-picker-trigger {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--mp-primary-border);
  border-radius: 9999px;
  background: var(--mp-primary-soft);
  block-size: 1.75rem;
  color: var(--mp-primary-fg);
  cursor: pointer;
  font-size: var(--mp-text-caption);
  font-weight: 500;
  gap: 0.125rem;
  padding-inline: 0.625rem 0.375rem;
  touch-action: manipulation;
  transition: opacity 0.14s ease;
  white-space: nowrap;
}

.mp-search-card--mobile .mp-site-picker-trigger {
  block-size: 2rem;
}

.mp-site-picker-trigger:hover {
  opacity: 0.88;
}

.mp-search-highlight {
  border-radius: 0.25rem;
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
  font-weight: 600;
  padding-inline: 0.0625rem;
}

/* -------------------- 空态启动台 -------------------- */
.mp-search-launchpad {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding-block: 0.375rem 0.5rem;
  padding-inline: 0.5rem;
}

.mp-search-launchpad__section {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
}

.mp-recent-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.mp-recent-chip {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--mp-border);
  border-radius: 9999px;
  background: var(--mp-muted);
  max-inline-size: 100%;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.mp-recent-chip:hover {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
}

.mp-recent-chip__main {
  display: inline-flex;
  align-items: center;
  border: none;
  background: transparent;
  block-size: 2rem;
  color: var(--mp-fg);
  cursor: pointer;
  font-size: var(--mp-text-subbody);
  gap: 0.375rem;
  max-inline-size: 14rem;
  min-inline-size: 0;
  padding-inline: 0.75rem 0.25rem;
  touch-action: manipulation;
}

.mp-recent-chip:hover .mp-recent-chip__main {
  color: var(--mp-primary-fg);
}

.mp-recent-chip__icon {
  flex-shrink: 0;
  color: var(--mp-muted-fg);
}

.mp-recent-chip:hover .mp-recent-chip__icon {
  color: var(--mp-primary-fg);
}

.mp-recent-chip__text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-recent-chip__close {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  background: transparent;
  block-size: 1.75rem;
  color: var(--mp-faint);
  cursor: pointer;
  inline-size: 1.75rem;
  margin-inline-end: 0.125rem;
  touch-action: manipulation;
  transition: color 0.14s ease;
}

.mp-recent-chip__close:hover {
  color: var(--mp-fg);
}

.mp-quick-grid {
  display: grid;
  gap: 0.5rem;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.mp-search-card--mobile .mp-quick-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.mp-quick-tile {
  display: flex;
  align-items: center;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius, 0.75rem);
  background: var(--mp-muted);
  color: var(--mp-fg);
  cursor: pointer;
  gap: 0.5rem;
  min-block-size: 2.75rem;
  padding-block: 0.5rem;
  padding-inline: 0.625rem;
  text-align: start;
  touch-action: manipulation;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease,
    color 0.14s ease;
}

.mp-quick-tile:hover,
.mp-quick-tile--active {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

.mp-quick-tile__icon {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  color: var(--mp-muted-fg);
}

.mp-quick-tile:hover .mp-quick-tile__icon,
.mp-quick-tile--active .mp-quick-tile__icon {
  color: var(--mp-primary-fg);
}

.mp-quick-tile__title {
  flex: 1 1 auto;
  overflow: hidden;
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-quick-tile__arrow {
  flex-shrink: 0;
  color: var(--mp-faint);
  opacity: 0.75;
}

.mp-search-prefix-tips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  border-block-start: 1px solid var(--mp-border-subtle);
  gap: 0.5rem;
  padding-block-start: 0.75rem;
}

.mp-search-prefix-tips__label {
  color: var(--mp-faint);
  font-size: var(--mp-text-caption);
}

.mp-search-prefix-tips__chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem;
}

.mp-prefix-chip {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--mp-border);
  border-radius: 9999px;
  background: transparent;
  color: var(--mp-muted-fg);
  cursor: pointer;
  font-size: var(--mp-text-caption);
  gap: 0.3125rem;
  padding-block: 0.1875rem;
  padding-inline: 0.375rem 0.5625rem;
  touch-action: manipulation;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease,
    color 0.14s ease;
}

.mp-prefix-chip:hover {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

/* -------------------- 分类无匹配空态 -------------------- */
.mp-search-empty-result {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  min-block-size: 11rem;
  padding-block: 2rem;
  text-align: center;
}

.mp-search-empty-result__icon {
  color: var(--mp-faint);
}

.mp-search-empty-result__title {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-body);
}

/* -------------------- 桌面底部快捷键提示栏 -------------------- */
.mp-search-footer {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  border-block-start: 1px solid var(--mp-border-subtle);
  background: var(--mp-muted);
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-micro);
  gap: 0.75rem;
  padding-block: 0.5rem;
  padding-inline: 1rem;
}

.mp-search-footer__hints {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.875rem;
}

.mp-search-footer__item,
.mp-search-footer__context {
  display: inline-flex;
  align-items: center;
  gap: 0.3125rem;
  white-space: nowrap;
}

.mp-search-footer__context {
  color: var(--mp-primary-fg);
  font-weight: 500;
}

.mp-search-kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--mp-border);
  border-radius: 0.3125rem;
  background: var(--mp-popover);
  color: var(--mp-muted-fg);
  font-family: inherit;
  font-size: var(--mp-text-micro);
  font-weight: 500;
  line-height: 1;
  min-inline-size: 1.25rem;
  padding-block: 0.1875rem;
  padding-inline: 0.3125rem;
}

.mp-search-kbd--inline {
  border-color: var(--mp-primary-border);
  background: transparent;
  color: var(--mp-primary-fg);
}

@media (prefers-reduced-motion: reduce) {
  .search-input-wrapper,
  .mp-search-row,
  .mp-search-row::before,
  .mp-search-row__icon,
  .mp-search-scope-pill,
  .mp-source-pill,
  .mp-recent-chip,
  .mp-quick-tile,
  .mp-prefix-chip {
    transition: none;
  }
}
</style>
