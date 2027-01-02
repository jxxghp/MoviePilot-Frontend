<script lang="ts" setup>
import DefaultLayout from './default/components/DefaultLayout.vue'
import { usePagePresentationMotion } from '@/composables/usePagePresentationMotion'

const route = useRoute()
const pagePresentationMotion = usePagePresentationMotion()

// 全屏影院播放页复用于主布局树内，切入播放时仅隐藏主壳而不卸载，保留底层媒体库与仪表板 KeepAlive 缓存。
const isStandaloneRoute = computed(() => Boolean(route.meta.standaloneLayout))
// 独立新标签页直达全屏播放页时不挂载主壳；从站内进入过主壳后再切入播放页时保持挂载。
const hasVisitedMainShell = ref(!isStandaloneRoute.value)

watch(
  isStandaloneRoute,
  standalone => {
    if (!standalone) hasVisitedMainShell.value = true
  },
  { flush: 'sync' },
)

const isKeepAliveRoute = computed(() => {
  if (isStandaloneRoute.value) return false
  const { keepAlive } = route.meta
  return typeof keepAlive === 'function' ? Boolean(keepAlive(route)) : Boolean(keepAlive)
})

// keep-alive 缓存按页面身份命中，避免 query 变化导致同一页面反复新建实例。
const routeCacheKey = computed(() => {
  if (typeof route.meta.keepAliveKey === 'function') return String(route.meta.keepAliveKey(route))
  if (route.meta.keepAliveKey) return route.meta.keepAliveKey.toString()

  // 部分列表页的 query 会参与接口参数，缓存 key 需要保留完整路由避免串用旧数据。
  if (route.meta.keepAliveByFullPath) return route.fullPath

  return route.path
})

// 页面身份按缓存键同步给材质层；keep-alive 页面避免 query 变化时重复提交。
const routeTransitionKey = computed(() => (isKeepAliveRoute.value ? routeCacheKey.value : route.fullPath))

/** 即时提交路由呈现状态，材质层随后按新页面几何自行更新。 */
function syncPagePresentation() {
  pagePresentationMotion.start(routeTransitionKey.value)
}

watch(routeTransitionKey, syncPagePresentation, { flush: 'post' })

onMounted(syncPagePresentation)

onBeforeUnmount(() => {
  pagePresentationMotion.cancel()
})
</script>

<template>
  <router-view v-slot="{ Component }">
    <div v-if="hasVisitedMainShell" class="mp-default-shell" :class="{ 'mp-default-shell--hidden': isStandaloneRoute }">
      <DefaultLayout>
        <div class="mp-page-route">
          <keep-alive :max="24">
            <component :is="Component" v-if="isKeepAliveRoute" :key="routeCacheKey" />
          </keep-alive>
          <component :is="Component" v-if="!isStandaloneRoute && !isKeepAliveRoute" :key="route.fullPath" />
        </div>
      </DefaultLayout>
    </div>
    <div v-if="isStandaloneRoute" class="layout-wrapper layout-blank">
      <div :key="route.fullPath" class="mp-page-route">
        <component :is="Component" />
      </div>
    </div>
  </router-view>
</template>

<style lang="scss">
// As we are using `layouts` plugin we need its styles to be imported
@use '@layouts/styles/default-layout';

.mp-default-shell {
  display: contents;
}

.mp-default-shell--hidden {
  display: none;
}

.layout-wrapper.layout-blank {
  flex-direction: column;
}
</style>
