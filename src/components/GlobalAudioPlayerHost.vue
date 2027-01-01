<script setup lang="ts">
import LocalAudioMiniPlayer from '@/components/LocalAudioMiniPlayer.vue'
import { registerGlobalAudioController, useGlobalAudioPlayer } from '@/composables/useGlobalAudioPlayer'

interface Props {
  /** 桌面固定左侧导航的预留宽度，避免浮动条与侧栏重叠。 */
  navInset?: string
}

withDefaults(defineProps<Props>(), {
  navInset: '0px',
})

const {
  queue,
  currentId,
  fallbackCover,
  fallbackUseCookies,
  server,
  viewMode,
  isActive,
  setCurrentId,
  setPlaying,
  setViewMode,
  close,
} = useGlobalAudioPlayer()

const playerRef = ref<{ togglePlay: () => void; pause: () => void } | null>(null)
let unregisterController: (() => void) | null = null

watch(
  playerRef,
  instance => {
    unregisterController?.()
    unregisterController = null
    if (instance) {
      unregisterController = registerGlobalAudioController({
        togglePlay: () => instance.togglePlay(),
        pause: () => instance.pause(),
      })
    }
  },
  { flush: 'sync' },
)

onBeforeUnmount(() => {
  unregisterController?.()
  unregisterController = null
})
</script>

<template>
  <LocalAudioMiniPlayer
    v-if="isActive"
    ref="playerRef"
    :queue="queue"
    :current-id="currentId"
    :fallback-cover="fallbackCover"
    :fallback-use-cookies="fallbackUseCookies"
    :server="server"
    :view-mode="viewMode"
    :nav-inset="navInset"
    @update:current-id="setCurrentId"
    @update:playing="setPlaying"
    @update:view-mode="setViewMode"
    @close="close"
  />
</template>
