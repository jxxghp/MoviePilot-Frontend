<script setup lang="ts">
import { providePluginHostSDK } from '@/composables/usePluginHostSDK'
import { useDisplay } from 'vuetify'
import type { Plugin, RenderProps } from '@/api/types'
import { isNullOrEmptyObject } from '@/@core/utils'
import api, { createPluginInstanceApi } from '@/api'
import FormRender from '../render/FormRender.vue'
import ProgressDialog from '../dialog/ProgressDialog.vue'
import { useI18n } from 'vue-i18n'
import { loadRemoteComponent } from '@/utils/federationLoader'
import { usePluginSidebarNavStore } from '@/stores/pluginSidebarNav'
import { useRetryableRemoteComponent } from '@/composables/useRetryableRemoteComponent'

// 国际化
const { t } = useI18n()

// 输入参数
const props = defineProps({
  plugin: {
    type: Object as PropType<Plugin>,
  },
})

// 定义事件
const emit = defineEmits(['close', 'save', 'saved', 'switch'])

// 显示器宽度
const display = useDisplay()

// 插件配置表单数据
const pluginConfigForm = ref<Record<string, unknown>>({})

// 插件表单配置项
const pluginFormItems = ref<RenderProps[]>([])

// 进度框
const progressDialog = ref(false)

// 进度文字
const progressText = ref('')

// 统一 SDK 与兼容注入共用同一组宿主服务。
const hostSdk = providePluginHostSDK({
  surface: 'config',
  pluginId: () => props.plugin?.id,
  sourcePluginId: () => props.plugin?.source_plugin_id,
  api: () => scopedPluginApi.value,
})
const nativeSubscribe = hostSdk.subscriptions.create
const subscriptionManager = hostSdk.subscriptions.manage
const $toast = hostSdk.ui.toast

const pluginSidebarNavStore = usePluginSidebarNavStore()

// 联邦插件可继续使用源插件硬编码路径，宿主会把它映射到当前实例。
const scopedPluginApi = computed(() => createPluginInstanceApi(props.plugin?.id || '', props.plugin?.source_plugin_id))

// 是否刷新
const isRefreshed = ref(false)

// 只有成功取得合法表单响应时才允许展示空配置状态。
const loadError = ref(false)

// 渲染模式: 'vuetify' 或 'vue'
type PluginRenderMode = 'vue' | 'vuetify'
const renderMode = ref<PluginRenderMode>('vuetify')

// 插件未声明布局偏好时沿用标准配置弹窗宽度。
const dialogMaxWidth = ref('60rem')

interface PluginConfigLayout {
  /** 插件配置界面期望的最大宽度，使用合法 CSS 尺寸。 */
  maxWidth?: string
}

/** 只接受宿主支持的页面模式，非法响应保留错误与重试入口。 */
function isPluginRenderMode(value: unknown): value is PluginRenderMode {
  return value === 'vue' || value === 'vuetify'
}

// Vue 模式：动态加载的组件
const dynamicComponent = useRetryableRemoteComponent(async () => {
  try {
    if (!props.plugin?.id) {
      throw new Error('插件ID不存在')
    }

    // 动态加载远程组件
    const module = await loadRemoteComponent(props.plugin.id, 'Config')

    // 直接返回加载的组件，无需再获取default
    return module
  } catch (error) {
    console.error('加载远程组件失败:', error)
    throw error
  }
})

//调用API读取UI和配置数据
async function loadPluginUIData() {
  // 重置
  isRefreshed.value = false
  loadError.value = false
  pluginFormItems.value = []
  pluginConfigForm.value = {}
  renderMode.value = 'vuetify'
  dialogMaxWidth.value = '60rem'

  try {
    // 获取UI定义
    const result = (await api.get(`plugin/form/${props.plugin?.id}`)) as {
      conf?: RenderProps[]
      model?: Record<string, unknown>
      render_mode?: string
    }
    if (!result || !isPluginRenderMode(result.render_mode)) {
      console.error(`插件 ${props.plugin?.plugin_name} UI数据加载失败：无效的响应`)
      loadError.value = true
      return
    }
    renderMode.value = result.render_mode
    if (renderMode.value === 'vue') {
      // Vue模式下，初始配置在同一个API返回
      if (result.model && !isNullOrEmptyObject(result.model)) {
        pluginConfigForm.value = result.model
      }
    } else {
      // Vuetify模式
      pluginFormItems.value = result.conf || []
      if (result.model) {
        pluginConfigForm.value = result.model
      }
    }
  } catch (error) {
    console.error(error)
    loadError.value = true
  } finally {
    isRefreshed.value = true
  }
}

// 处理 Vue 组件触发的保存事件
function handleVueComponentSave(newConfig: Record<string, unknown>) {
  pluginConfigForm.value = newConfig
  savePluginConf()
}

// 联邦组件自行完成保存后通知宿主同步状态，不重复提交配置也不关闭弹窗。
function handleVueComponentSaved(newConfig?: Record<string, unknown>) {
  if (newConfig && typeof newConfig === 'object' && !Array.isArray(newConfig)) {
    pluginConfigForm.value = newConfig
  }
  emit('saved')
  // 导航声明可能由插件配置控制；刷新失败不改变已经成功的配置保存结果。
  void pluginSidebarNavStore.ensureSidebarNav(true).catch(error => console.error(error))
}

// 联邦配置组件可按自身布局密度覆盖宿主弹窗宽度。
function handleVueComponentLayout(layout?: PluginConfigLayout | null) {
  const maxWidth = typeof layout?.maxWidth === 'string' ? layout.maxWidth.trim() : ''
  dialogMaxWidth.value = maxWidth || '60rem'
}

// 调用API保存配置数据
async function savePluginConf() {
  // 显示等待提示框
  progressDialog.value = true
  progressText.value = t('dialog.pluginConfig.saving', { name: props.plugin?.plugin_name })
  try {
    await api.put(`plugin/${props.plugin?.id}`, pluginConfigForm.value, { feedback: 'silent' })
    $toast.success(t('dialog.pluginConfig.saveSuccess', { name: props.plugin?.plugin_name }))
    // 通知父组件刷新
    emit('save')
    // 导航声明可能由插件配置控制；刷新失败不改变已经成功的配置保存结果。
    void pluginSidebarNavStore.ensureSidebarNav(true).catch(error => console.error(error))
  } catch (error) {
    console.error(error)
    const message = error instanceof Error ? error.message : String(error)
    $toast.error(t('dialog.pluginConfig.saveFailed', { name: props.plugin?.plugin_name, message }))
  } finally {
    progressDialog.value = false
  }
}

onBeforeMount(async () => {
  await loadPluginUIData()
})
</script>
<template>
  <VDialog scrollable :max-width="dialogMaxWidth" :fullscreen="!display.mdAndUp.value">
    <!-- Vuetify 渲染模式 -->
    <VCard v-if="renderMode === 'vuetify'" :title="`${props.plugin?.plugin_name} - ${t('dialog.pluginConfig.title')}`">
      <VDialogCloseBtn @click="emit('close')" />
      <VDivider />
      <LoadingBanner v-if="!isRefreshed" class="mt-5" />
      <VCardText v-else-if="loadError">
        <VAlert type="error" title="配置加载失败">
          <div>插件配置加载失败，请稍后重试</div>
          <VBtn class="mt-3" color="error" variant="tonal" @click="loadPluginUIData">重试</VBtn>
        </VAlert>
      </VCardText>
      <VCardText v-else>
        <div>
          <FormRender v-for="(item, index) in pluginFormItems" :key="index" :config="item" :model="pluginConfigForm" />
          <div v-if="!pluginFormItems || pluginFormItems.length === 0">此插件没有可配置项</div>
        </div>
      </VCardText>
      <VCardActions class="app-dialog-actions">
        <VBtn
          v-if="props.plugin?.has_page"
          color="info"
          variant="tonal"
          prepend-icon="mdi-database-eye-outline"
          @click="emit('switch')"
        >
          {{ t('dialog.pluginConfig.viewData') }}
        </VBtn>
        <VSpacer />
        <!-- 只有Vuetify模式显示默认保存按钮，Vue模式由组件内部控制 -->
        <VBtn
          v-if="isRefreshed && !loadError && renderMode === 'vuetify'"
          color="primary"
          variant="flat"
          @click="savePluginConf"
          prepend-icon="mdi-content-save"
          class="px-5"
        >
          保存
        </VBtn>
      </VCardActions>
    </VCard>
    <!-- Vue 渲染模式 -->
    <VCard v-else-if="renderMode === 'vue'">
      <VCardText class="pa-0">
        <component
          :is="dynamicComponent"
          :initial-config="pluginConfigForm"
          :api="scopedPluginApi"
          :host-sdk="hostSdk"
          :subscription-manager="subscriptionManager"
          :plugin-id="props.plugin?.id"
          :source-plugin-id="props.plugin?.source_plugin_id"
          :native-subscribe="nativeSubscribe"
          @save="handleVueComponentSave"
          @saved="handleVueComponentSaved"
          @layout="handleVueComponentLayout"
          @switch="emit('switch')"
          @close="emit('close')"
        />
      </VCardText>
    </VCard>

    <!-- 进度框 -->
    <ProgressDialog v-if="progressDialog" v-model="progressDialog" :text="progressText" />
  </VDialog>
</template>
