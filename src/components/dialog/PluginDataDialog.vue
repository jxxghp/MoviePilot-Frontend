<script setup lang="ts">
import { providePluginHostSDK } from '@/composables/usePluginHostSDK'
import { useDisplay } from 'vuetify'
import type { Plugin, RenderProps } from '@/api/types'
import PageRender from '@/components/render/PageRender.vue'
import api, { createPluginInstanceApi } from '@/api'
import { loadRemoteComponent } from '@/utils/federationLoader'
import { usePWA } from '@/composables/usePWA'
import { useRetryableRemoteComponent } from '@/composables/useRetryableRemoteComponent'
import { usePluginSidebarNavStore } from '@/stores/pluginSidebarNav'

// 输入参数
const props = defineProps({
  plugin: {
    type: Object as PropType<Plugin>,
  },
  show_switch: {
    type: Boolean,
    default: true,
  },
})

// 定义事件
const emit = defineEmits(['close', 'save', 'saved', 'switch'])

const pluginSidebarNavStore = usePluginSidebarNavStore()

// 显示器宽度
const display = useDisplay()
// APP
// PWA模式检测
const { appMode } = usePWA()

// 统一 SDK 与兼容注入共用同一组宿主服务。
const hostSdk = providePluginHostSDK({
  surface: 'page',
  pluginId: () => props.plugin?.id,
  sourcePluginId: () => props.plugin?.source_plugin_id,
  api: () => scopedPluginApi.value,
})
const nativeSubscribe = hostSdk.subscriptions.create
const subscriptionManager = hostSdk.subscriptions.manage

// 数据页沿用源插件组件，同时把其动态 API 限定到当前实例。
const scopedPluginApi = computed(() => createPluginInstanceApi(props.plugin?.id || '', props.plugin?.source_plugin_id))

// 是否刷新
const isRefreshed = ref(false)
// 只有成功取得合法页面响应时才允许展示空页面状态。
const loadError = ref(false)
// 组件是否已加载成功
const componentLoaded = ref(false)
// 是否正在加载数据
const isLoading = ref(false)

// 渲染模式: 'vuetify' 或 'vue'
type PluginRenderMode = 'vue' | 'vuetify'
const renderMode = ref<PluginRenderMode>('vuetify')

// 数据页默认沿用原有宽度；联邦页面可按内容密度覆盖。
const dialogMaxWidth = ref('80rem')

interface PluginDataLayout {
  /** 联邦数据页期望的最大宽度，使用合法 CSS 尺寸。 */
  maxWidth?: string
}

// 插件数据页面配置项
const pluginPageItems = ref<RenderProps[]>([])

/** 只接受宿主支持的两种页面模式，非法响应保留错误与重试入口。 */
function isPluginRenderMode(value: unknown): value is PluginRenderMode {
  return value === 'vue' || value === 'vuetify'
}

/** 联邦数据页可声明更适合自身布局的宿主弹窗宽度。 */
function handleVueComponentLayout(layout?: PluginDataLayout | null) {
  const maxWidth = typeof layout?.maxWidth === 'string' ? layout.maxWidth.trim() : ''
  dialogMaxWidth.value = maxWidth || '80rem'
}

// Vue 模式：动态加载的组件
const dynamicComponent = useRetryableRemoteComponent(async () => {
  try {
    if (!props.plugin?.id) {
      throw new Error('插件ID不存在')
    }

    // 动态加载远程组件
    const module = await loadRemoteComponent(props.plugin.id, 'Page')
    componentLoaded.value = true
    return module
  } catch (error) {
    console.error('加载远程组件失败:', error)
    componentLoaded.value = false
    throw error
  }
})

/** 读取当前插件实例的页面声明，加载状态和错误不替代业务内容。 */
async function loadPluginUIData() {
  // 如果正在加载，则不重复加载
  if (isLoading.value) return

  isLoading.value = true
  isRefreshed.value = false
  loadError.value = false
  pluginPageItems.value = []

  try {
    // 如果已经是vue模式且组件已加载成功，不需要再请求模式
    if (renderMode.value === 'vue' && componentLoaded.value) {
      isRefreshed.value = true
      isLoading.value = false
      return
    }

    const result = (await api.get(`plugin/page/${props.plugin?.id}`)) as {
      page?: RenderProps[]
      render_mode?: string
    }
    if (!result || !isPluginRenderMode(result.render_mode)) {
      console.error(`插件 ${props.plugin?.plugin_name} UI数据加载失败：无效的响应`)
      loadError.value = true
      return
    }
    renderMode.value = result.render_mode
    if (renderMode.value === 'vuetify') {
      // Vuetify模式
      pluginPageItems.value = result.page || []
    }
  } catch (error) {
    console.error(error)
    loadError.value = true
  } finally {
    isRefreshed.value = true
    isLoading.value = false
  }
}

/** 原页面动作只重新加载当前插件；已加载的联邦组件继续持有其自身状态。 */
function handleAction() {
  // 避免在组件已加载的情况下重复调用loadPluginUIData
  if (renderMode.value === 'vue' && componentLoaded.value) {
    return
  }
  void loadPluginUIData()
}

/** 联邦页面自行完成保存后通知宿主同步状态，弹窗保持开启，侧栏刷新失败不影响保存结果。 */
function handleVueComponentSaved() {
  emit('saved')
  void pluginSidebarNavStore.ensureSidebarNav(true).catch(error => console.error(error))
}

onMounted(() => {
  void loadPluginUIData()
})
</script>
<template>
  <VDialog
    scrollable
    :aria-label="props.plugin?.plugin_name"
    :max-width="dialogMaxWidth"
    :fullscreen="!display.mdAndUp.value"
  >
    <!-- Vuetify 渲染模式 -->
    <VCard v-if="renderMode === 'vuetify'" :title="`${props.plugin?.plugin_name}`">
      <VDialogCloseBtn @click="emit('close')" />
      <LoadingBanner v-if="!isRefreshed" class="mt-5" />
      <VCardText v-else-if="loadError" class="min-h-40">
        <VAlert type="error" title="数据加载失败">
          <div>插件数据加载失败，请稍后重试</div>
          <VBtn class="mt-3" color="error" variant="tonal" @click="loadPluginUIData">重试</VBtn>
        </VAlert>
      </VCardText>
      <VCardText v-else class="min-h-40">
        <div>
          <PageRender @action="handleAction" v-for="(item, index) in pluginPageItems" :key="index" :config="item" />
          <div v-if="!pluginPageItems || pluginPageItems.length === 0">此插件没有详情页面</div>
        </div>
      </VCardText>
      <VFab
        v-if="show_switch"
        icon="mdi-cog"
        location="bottom"
        size="x-large"
        fixed
        app
        appear
        @click="emit('switch')"
        :class="{ 'mb-10': appMode }"
      />
    </VCard>
    <!-- Vue 渲染模式 -->
    <VCard v-else-if="renderMode === 'vue'">
      <!-- 原生栏始终调用宿主的关闭事件，联邦内容加载或更换标题栏时也不能丢失关闭能力。 -->
      <button hidden aria-hidden="true" type="button" data-native-dialog-close @click="emit('close')" />
      <VCardText class="pa-0">
        <component
          :is="dynamicComponent"
          :api="scopedPluginApi"
          :host-sdk="hostSdk"
          :subscription-manager="subscriptionManager"
          :plugin-id="props.plugin?.id"
          :source-plugin-id="props.plugin?.source_plugin_id"
          :native-subscribe="nativeSubscribe"
          :show_switch="show_switch"
          @action="handleAction"
          @saved="handleVueComponentSaved"
          @layout="handleVueComponentLayout"
          @switch="emit('switch')"
          @close="emit('close')"
        />
      </VCardText>
    </VCard>
  </VDialog>
</template>
