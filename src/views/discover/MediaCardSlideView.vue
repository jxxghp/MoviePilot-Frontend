<script lang="ts" setup>
import api from '@/api'
import { nativeReadonlyCache } from '@/native/cache'
import type { MediaInfo } from '@/api/types'
import MediaCard from '@/components/cards/MediaCard.vue'
import VirtualSlideView from '@/components/slide/VirtualSlideView.vue'
import { usePosterCardLayout } from '@/composables/usePosterCardLayout'
import { useIntersectionObserver, until } from '@vueuse/core'

const { minItemWidth, gap } = usePosterCardLayout()

// 输入参数
const props = defineProps({
  apipath: String,
  linkurl: String,
  title: String,
  ready: {
    type: Boolean,
    default: true,
  },
})

// 提供给子组件的属性
provide('rankingPropsKey', reactive({ ...props }))

// 组件加载完成
const componentLoaded = ref(false)
// 是否已尝试加载
const hasTriedLoading = ref(false)
const loadingStarted = ref(false)

// 使用 shallowRef 避免横向卡片区的大数组深层代理
const dataList = shallowRef<MediaInfo[]>([])

// 容器引用
const containerRef = ref<HTMLElement | null>(null)

/** 首次进入或空榜单重试沿用原请求生命周期，只有已协商 App 复用短时榜单快照。 */
async function fetchData() {
  if (loadingStarted.value) return

  loadingStarted.value = true
  try {
    if (!props.apipath) return
    dataList.value = await nativeReadonlyCache.get<MediaInfo[]>(api, props.apipath)
    if (dataList.value.length > 0) {
      // 数据获取后，等待 ready 信号再渲染，避免阻塞动画
      await until(() => props.ready).toBe(true)
    }
    componentLoaded.value = true
  } catch (error) {
    console.error(error)
    componentLoaded.value = true
  } finally {
    loadingStarted.value = false
    hasTriedLoading.value = true
  }
}

/** 在观察器延迟时判断首屏附近的列表，避免重复触发离屏请求。 */
function isNearViewport(element: HTMLElement, rootMargin = 300) {
  const rect = element.getBoundingClientRect()
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight

  return rect.bottom >= -rootMargin && rect.top <= viewportHeight + rootMargin
}

/** IntersectionObserver 未及时回调时，首屏附近内容仍需主动发起数据请求。 */
function loadIfNearViewport() {
  const element = containerRef.value
  if (!element || loadingStarted.value || hasTriedLoading.value) return

  if (isNearViewport(element)) {
    fetchData()
    stop()
  }
}

// 使用 IntersectionObserver 实现懒加载
const { stop } = useIntersectionObserver(
  containerRef,
  ([{ isIntersecting }]) => {
    if (isIntersecting) {
      fetchData()
      stop()
    }
  },
  {
    rootMargin: '300px', // 提前加载距离
  },
)

onMounted(() => {
  requestAnimationFrame(loadIfNearViewport)
  window.setTimeout(loadIfNearViewport, 600)
})

onActivated(() => {
  loadIfNearViewport()
  if (dataList.value.length == 0 && hasTriedLoading.value) {
    fetchData()
  }
})
</script>

<template>
  <div ref="containerRef">
    <VirtualSlideView
      :items="dataList"
      :min-item-width="minItemWidth"
      :item-gap="gap"
      :loading="!componentLoaded"
      :get-item-key="item => `${item.media_source || 'unknown'}:${item.media_id || item.title || ''}`"
    >
      <template #item="{ item }">
        <MediaCard :media="item" />
      </template>
      <template #loading="{ itemWidth }">
        <div v-for="i in 10" :key="i" :style="{ width: `${itemWidth}px` }">
          <VCard class="outline-none overflow-hidden">
            <div style="padding-bottom: 150%"></div>
          </VCard>
        </div>
      </template>
    </VirtualSlideView>
  </div>
</template>
