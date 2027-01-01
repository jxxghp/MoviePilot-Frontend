<script lang="ts" setup>
import { useRoute } from 'vue-router'
import { useDynamicHeaderTab } from '@/composables/useDynamicHeaderTab'
import { nativeChromeActive } from '@/native/layout'
import { getSettingTabs } from '@/router/i18n-menu'
import { isMusicEnabled } from '@/utils/musicFeature'
import SettingWorkbenchNav from '@/views/setting/components/SettingWorkbenchNav.vue'
import {
  SETTING_TABS,
  SETTING_WORKBENCH_NAV_KEY,
  getSettingTabMeta,
  resolveSettingTab,
  type SettingJumpTarget,
  type SettingTabId,
} from '@/views/setting/settingCatalog'

const { t } = useI18n()
const route = useRoute()

// 设置页各业务类目按需拆包，切换类目时只下载目标面板代码。
const AccountSettingGeneral = defineAsyncComponent(() => import('@/views/setting/AccountSettingGeneral.vue'))
const AccountSettingServices = defineAsyncComponent(() => import('@/views/setting/AccountSettingServices.vue'))
const AccountSettingAgent = defineAsyncComponent(() => import('@/views/setting/AccountSettingAgent.vue'))
const AccountSettingDirectory = defineAsyncComponent(() => import('@/views/setting/AccountSettingDirectory.vue'))
const AccountSettingMedia = defineAsyncComponent(() => import('@/views/setting/AccountSettingMedia.vue'))
const AccountSettingSite = defineAsyncComponent(() => import('@/views/setting/AccountSettingSite.vue'))
const AccountSettingRule = defineAsyncComponent(() => import('@/views/setting/AccountSettingRule.vue'))
const AccountSettingSearch = defineAsyncComponent(() => import('@/views/setting/AccountSettingSearch.vue'))
const AccountSettingSubscribe = defineAsyncComponent(() => import('@/views/setting/AccountSettingSubscribe.vue'))
const AccountSettingMessaging = defineAsyncComponent(() => import('@/views/setting/AccountSettingMessaging.vue'))
const AccountSettingNetwork = defineAsyncComponent(() => import('@/views/setting/AccountSettingNetwork.vue'))
const AccountSettingMaintenance = defineAsyncComponent(() => import('@/views/setting/AccountSettingMaintenance.vue'))

const settingTabComponents = [
  { value: 'general' as SettingTabId, component: AccountSettingGeneral },
  { value: 'services' as SettingTabId, component: AccountSettingServices },
  { value: 'agent' as SettingTabId, component: AccountSettingAgent },
  { value: 'directory' as SettingTabId, component: AccountSettingDirectory },
  { value: 'media' as SettingTabId, component: AccountSettingMedia },
  { value: 'site' as SettingTabId, component: AccountSettingSite },
  { value: 'rule' as SettingTabId, component: AccountSettingRule },
  { value: 'search' as SettingTabId, component: AccountSettingSearch },
  { value: 'subscribe' as SettingTabId, component: AccountSettingSubscribe },
  { value: 'messaging' as SettingTabId, component: AccountSettingMessaging },
  { value: 'network' as SettingTabId, component: AccountSettingNetwork },
  { value: 'maintenance' as SettingTabId, component: AccountSettingMaintenance },
]

const settingTabs = computed(() => getSettingTabs(t))
const defaultTab = computed<SettingTabId>(() => {
  const firstTab = settingTabs.value[0]?.tab
  return resolveSettingTab(firstTab) ?? SETTING_TABS[0].tab
})

const activeTab = ref<SettingTabId>(resolveSettingTab(route.query.tab) ?? defaultTab.value)
const visitedTabs = ref(new Set<SettingTabId>([activeTab.value]))
const activeMeta = computed(() => getSettingTabMeta(activeTab.value))
const visibleAnchors = computed(() => activeMeta.value.anchors.filter(anchor => !anchor.musicOnly || isMusicEnabled()))

/** 记录已访问分类，保留重型面板草稿状态并避免首次进入全量挂载。 */
function markTabVisited(tab: SettingTabId) {
  if (!tab || visitedTabs.value.has(tab)) return
  const next = new Set(visitedTabs.value)
  next.add(tab)
  visitedTabs.value = next
}

/** 保持注册给水平导航与原生容器的页签同步，网页端由右侧设置导航与移动端切换条承担。 */
const { registerHeaderTab } = useDynamicHeaderTab()
const headerTabModel = computed<string>({
  get: () => activeTab.value,
  set: value => {
    const resolved = resolveSettingTab(value)
    if (resolved) handleSelectTab(resolved)
  },
})

registerHeaderTab({
  items: settingTabs,
  modelValue: headerTabModel as unknown as Ref<string>,
  hideWebTabBar: true,
})

let highlightTimer: ReturnType<typeof setTimeout> | null = null
let jumpSequence = 0

/** 等待异步子面板渲染完成后滚动至目标区块或字段，并施加短暂焦点脉冲高亮。 */
async function scrollAndHighlight(target: { sectionId?: string; settingKey?: string }) {
  const seq = ++jumpSequence
  const selectors: string[] = []
  if (target.settingKey) selectors.push(`[data-setting-key="${target.settingKey}"]`)
  if (target.sectionId) selectors.push(`[data-setting-anchor="${target.sectionId}"]`)
  if (!selectors.length) return

  let el: HTMLElement | null = null
  for (let attempt = 0; attempt < 20; attempt++) {
    if (seq !== jumpSequence) return
    await nextTick()
    // 等待渲染期间页面可能已卸载或发起新定位，恢复后先确认任务仍有效。
    if (seq !== jumpSequence) return
    for (const selector of selectors) {
      el = document.querySelector<HTMLElement>(selector)
      if (el) break
    }
    if (el) break
    await new Promise(resolve => setTimeout(resolve, 40))
  }

  if (!el || seq !== jumpSequence) return
  el.scrollIntoView({ behavior: 'smooth', block: target.settingKey ? 'center' : 'start' })
  el.classList.remove('mp-setting-highlight')
  // 强制重排以支持连续定位同一区块时重播高亮动画。
  void el.offsetWidth
  el.classList.add('mp-setting-highlight')
  if (highlightTimer) clearTimeout(highlightTimer)
  highlightTimer = setTimeout(() => {
    el?.classList.remove('mp-setting-highlight')
  }, 1900)
}

function handleJump(target: SettingJumpTarget) {
  if (target.tab !== activeTab.value) {
    activeTab.value = target.tab
  }
  void scrollAndHighlight(target)
}

function handleSelectTab(tab: SettingTabId) {
  if (tab === activeTab.value) return
  activeTab.value = tab
  // 纵向或水平布局滚动到中下部后切换分类时回到顶部，避免新分类直接停留在中部或底部。
  if (typeof window !== 'undefined' && window.scrollY > 0) {
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
}

provide(SETTING_WORKBENCH_NAV_KEY, {
  navigateTo: handleJump,
})

onMounted(() => {
  const resolved = resolveSettingTab(activeTab.value)
  if (!resolved) {
    activeTab.value = defaultTab.value
  }
  markTabVisited(activeTab.value)
})

onBeforeUnmount(() => {
  // 让等待异步面板或重试定时器的定位任务失效，避免离页后继续访问 DOM。
  jumpSequence++
  if (highlightTimer) clearTimeout(highlightTimer)
})

watch(activeTab, tab => {
  const resolved = resolveSettingTab(tab)
  if (resolved && resolved !== tab) {
    activeTab.value = resolved
    return
  }
  markTabVisited(tab)
})

watch(
  () => route.query.tab,
  value => {
    const nextTab = resolveSettingTab(value)
    if (nextTab && nextTab !== activeTab.value) {
      activeTab.value = nextTab
    }
  },
  { immediate: true },
)
</script>

<template>
  <div class="mp-settings-workbench" :class="{ 'mp-settings-workbench--native': nativeChromeActive }">
    <SettingWorkbenchNav
      :active-tab="activeTab"
      :hide-mobile-bar="nativeChromeActive"
      @update:active-tab="handleSelectTab"
      @jump="handleJump"
    />

    <main class="mp-settings-workspace">
      <VCard tag="header" class="mp-settings-header">
        <div class="mp-settings-header__title-group">
          <h1 class="mp-settings-header__title">{{ t(activeMeta.titleKey) }}</h1>
          <p class="mp-settings-header__desc">{{ t(activeMeta.descriptionKey) }}</p>
        </div>

        <nav
          v-if="visibleAnchors.length > 1"
          class="mp-settings-anchors"
          :aria-label="t('setting.workbench.sectionJumpAria')"
        >
          <button
            v-for="anchor in visibleAnchors"
            :key="anchor.id"
            type="button"
            class="mp-settings-anchor-pill"
            @click="scrollAndHighlight({ sectionId: anchor.id })"
          >
            <VIcon v-if="anchor.icon" :icon="anchor.icon" size="15" />
            <span>{{ t(anchor.titleKey) }}</span>
          </button>
        </nav>
      </VCard>

      <VWindow v-model="activeTab" class="settings-content-window disable-tab-transition" :touch="false">
        <VWindowItem v-for="item in settingTabComponents" :key="item.value" :value="item.value">
          <component :is="item.component" v-if="visitedTabs.has(item.value)" :active="activeTab === item.value" />
        </VWindowItem>
      </VWindow>
    </main>
  </div>
</template>

<style lang="scss">
.page-content-container > .main-content-wrapper:has(.mp-settings-workbench) {
  inline-size: 100% !important;
  min-inline-size: 0;
}

@media (width >= 960px) {
  // 水平模式下应用主导航在顶部，设置导航回到左侧，右侧设置内容依然占满剩余宽度。
  .layout-wrapper.layout-horizontal-nav-active .mp-settings-workbench {
    flex-direction: row;
  }
}

// 玻璃主题水平导航离顶后下移悬浮，粘性设置导航与锚点滚动需同步避让。
html[data-theme='glass']
  .layout-wrapper.layout-horizontal-nav-active.layout-navbar-floating-eligible.layout-navbar-away-from-top
  .mp-settings-workbench {
  --mp-settings-sticky-top: calc(
    var(--layout-navbar-safe-area-top, env(safe-area-inset-top, 0px)) + 4rem +
      var(--shell-floating-navbar-inset, 1rem) + 0.75rem
  );
}
</style>

<style scoped lang="scss">
.mp-settings-workbench {
  --mp-settings-sticky-top: calc(var(--layout-navbar-safe-area-top, env(safe-area-inset-top, 0px)) + 4.5rem);

  display: flex;
  flex-direction: row-reverse;
  align-items: flex-start;
  gap: 1.5rem;
  inline-size: 100%;
  min-block-size: 0;
  padding-block-end: var(--mp-bottom-clearance, 1.5rem);
}

.mp-settings-workspace {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.mp-settings-header {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  margin-block-end: 1.25rem;
  padding: 1rem 1.25rem;
}

.mp-settings-header__title-group {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.mp-settings-header__title {
  margin: 0;
  color: var(--mp-fg);
  font-size: var(--mp-text-page-title);
  font-weight: 600;
  line-height: 1.3;
  text-wrap: balance;
}

.mp-settings-header__desc {
  margin: 0;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  line-height: 1.45;
  text-wrap: pretty;
}

.mp-settings-anchors {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4375rem;
}

.mp-settings-anchor-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  border: 1px solid var(--mp-border-subtle);
  border-radius: 9999px;
  background: var(--mp-muted);
  color: var(--mp-muted-fg);
  cursor: pointer;
  font: inherit;
  font-size: var(--mp-text-caption);
  font-weight: 500;
  line-height: 1.25;
  padding-block: 0.3125rem;
  padding-inline: 0.75rem;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;

  &:hover {
    border-color: var(--mp-primary-border);
    background: var(--mp-primary-soft);
    color: var(--mp-primary-fg);
  }

  &:focus-visible {
    outline: 2px solid var(--mp-ring);
    outline-offset: 2px;
  }
}

@media (width < 960px) {
  .mp-settings-workbench {
    flex-direction: column;
    align-items: stretch;
    gap: 0;
  }

  .mp-settings-header {
    padding: 0.875rem 1rem;
    margin-block-end: 1rem;
  }

  .mp-settings-anchors {
    flex-wrap: nowrap;
    overflow-x: auto;
    padding-block-end: 0.125rem;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  }

  .mp-settings-anchor-pill {
    flex: 0 0 auto;
    white-space: nowrap;
  }
}
</style>
