// 1. 配置与兼容性
import '@/@core/utils/compatibility'
import '@/plugins/webfontloader'

// 2. 核心插件和 UI 框架
import { createApp, defineAsyncComponent } from 'vue'
import vuetify from '@/plugins/vuetify'
import router from '@/router'
import pinia from '@/stores/index'
import i18n from '@/plugins/i18n'

// 3. 全局组件
import App from '@/App.vue'
import { PerfectScrollbarPlugin } from 'vue3-perfect-scrollbar'

// 4. 其他插件和功能模块
import Toast, { TYPE, type PluginOptions } from 'vue-toastification'
import ConfirmDialog from '@/composables/useConfirm'
import { configureApexChartsTheme } from '@/utils/apexCharts'
import {
  canUseAgentAssistantBubble,
  emitAgentAssistantToastBubble,
  type AgentAssistantBubbleVariant,
} from '@/utils/agentAssistantBubble'
import { initializeServiceWorker } from '@/composables/useVersionChecker'

// 5. 注册自定义组件
import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import ScrollToTopBtn from '@/@core/components/ScrollToTopBtn.vue'
import PageContentTitle from './@core/components/PageContentTitle.vue'

// 6. 样式文件 - 合并为单一导入
import '@/styles/main.scss'
import { installPluginStyleGuard } from '@/utils/pluginStyleGuard'
import { waitForLaunchStyles } from '@/utils/launchStyles'

// 7. 状态恢复插件
import stateRestorePlugin from '@/plugins/stateRestore'

type ToastFilterPayload = Parameters<NonNullable<PluginOptions['filterBeforeCreate']>>[0]

/** 把非首屏任务交给空闲调度，不支持时在下一个任务执行。 */
function runWhenBrowserIdle(callback: () => void, timeout = 1500) {
  const requestIdle = globalThis.requestIdleCallback
  if (requestIdle) {
    requestIdle(callback, { timeout })
    return
  }

  globalThis.setTimeout(callback, 0)
}

/** 在应用挂载后异步载入图标全集。 */
function loadIconBundle() {
  import('@/@iconify/icons-bundle').catch(error => {
    console.error('Failed to load icon bundle', error)
  })
}

/** 已登录时加载联邦插件入口。 */
function loadRemoteComponentsAfterLogin() {
  import('./utils/federationLoader')
    .then(({ loadRemoteComponents }) => loadRemoteComponents())
    .catch(error => {
      console.error('Failed to load remote components', error)
    })
}

/** 在用户设置已就绪且允许显示助手时接管通知。 */
function shouldUseAgentAssistantToastBubble() {
  const settings = pinia.state.value.globalSettings
  if (!settings?.initialized) return false

  return (
    (pinia.state.value.user?.superUser === true || pinia.state.value.user?.permissions?.agent === true) &&
    settings.data?.AI_AGENT_ENABLE === true &&
    settings.data?.AI_AGENT_HIDE_ENTRY !== true &&
    canUseAgentAssistantBubble()
  )
}

/** 将提示类型映射为助手气泡样式。 */
function getAgentAssistantToastVariant(type?: ToastFilterPayload['type']): AgentAssistantBubbleVariant {
  const variants: Record<string, AgentAssistantBubbleVariant> = {
    [TYPE.DEFAULT]: 'default',
    [TYPE.ERROR]: 'error',
    [TYPE.INFO]: 'info',
    [TYPE.SUCCESS]: 'success',
    [TYPE.WARNING]: 'warning',
  }

  return variants[type || TYPE.DEFAULT] || 'default'
}

/** 沿用通知时长及手动关闭偏好。 */
function getToastBubbleDuration(type?: ToastFilterPayload['type'], timeout?: ToastFilterPayload['timeout']) {
  if (typeof timeout === 'number') return timeout
  if (timeout === false) return undefined

  return type === TYPE.ERROR || type === TYPE.WARNING ? 7000 : 4500
}

/** 只向气泡传递可以直接展示的文本。 */
function getToastTextContent(content: ToastFilterPayload['content']) {
  if (typeof content === 'string') return content

  // 组件型 toast 可能包含操作按钮或复杂布局，无法可靠转成气泡文本时继续使用原生 toast。
  return ''
}

/** 只在助手已接管本条通知时抑制原提示。 */
function routeToastToAgentAssistantBubble(toast: ToastFilterPayload) {
  const text = getToastTextContent(toast.content)
  if (!text || !shouldUseAgentAssistantToastBubble()) return toast

  const variant = getAgentAssistantToastVariant(toast.type)

  emitAgentAssistantToastBubble({
    id: `toast-${String(toast.id)}`,
    kind: 'toast',
    variant,
    text,
    duration: getToastBubbleDuration(toast.type, toast.timeout),
    keepOpen: toast.timeout === false,
  })

  return false
}

let remoteComponentsInitialized = false

const AsyncAceEditor = defineAsyncComponent(async () => {
  await import('./ace-config')
  return (await import('vue3-ace-editor')).VAceEditor
})

const AsyncApexChart = defineAsyncComponent(async () => {
  const component = (await import('vue3-apexcharts')).default
  configureApexChartsTheme()
  return component
})

const AsyncCronVuetify = defineAsyncComponent(async () => {
  return (await import('@vue-js-cron/vuetify')).CronVuetify
})

const AsyncCronField = defineAsyncComponent(async () => {
  return (await import('./components/field/CronField.vue')).default
})

const AsyncPathField = defineAsyncComponent(async () => {
  return (await import('./components/field/PathField.vue')).default
})

/** 在主样式就绪后按原顺序安装插件并挂载，避免把等待传递给其他联邦模块。 */
function startApplication() {
  installPluginStyleGuard()
  const app = createApp(App)

  // 1. 注册pinia
  app.use(pinia)

  // 2. 注册 UI 框架
  app.use(vuetify)

  // 3. 注册路由
  app.use(router)

  // 4. 注册状态恢复插件
  app.use(stateRestorePlugin)

  // 5. 注册全局组件
  app
    .component('VAceEditor', AsyncAceEditor)
    .component('VApexChart', AsyncApexChart)
    .component('VCronVuetify', AsyncCronVuetify)
    .component('VDialogCloseBtn', DialogCloseBtn)
    .component('VScrollToTopBtn', ScrollToTopBtn)
    .component('VCronField', AsyncCronField)
    .component('VPathField', AsyncPathField)
    .component('VPageContentTitle', PageContentTitle)

  // 6. 注册其他插件
  app
    .use(PerfectScrollbarPlugin)
    .use(Toast, {
      position: 'bottom-right',
      hideProgressBar: true,
      filterBeforeCreate: routeToastToAgentAssistantBubble,
    })
    .use(ConfirmDialog)
    .use(i18n)

  // UI 通知依赖安装完成后立即绑定更新监听并启动唯一的 Service Worker 注册。
  void initializeServiceWorker()

  app.mount('#app')

  // 图标全集很大，延后到首屏挂载后的空闲时间加载，避免阻塞登录页首次渲染。
  runWhenBrowserIdle(loadIconBundle)

  // 插件远程入口只在登录后有用，延后初始化可以减少未登录首屏请求和解析成本。
  router.isReady().then(() => {
    /** 首次认证成功后仅调度一次远程组件加载。 */
    const loadIfAuthenticated = () => {
      if (!remoteComponentsInitialized && pinia.state.value.auth?.token) {
        remoteComponentsInitialized = true
        runWhenBrowserIdle(loadRemoteComponentsAfterLogin)
      }
    }

    loadIfAuthenticated()
    router.afterEach(loadIfAuthenticated)
  })
}

const launchStyles = waitForLaunchStyles()
if (launchStyles) void launchStyles.then(startApplication)
else startApplication()
