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
import Toast from 'vue-toastification'
import ConfirmDialog from '@/composables/useConfirm'
import { configureApexChartsTheme } from '@/utils/apexCharts'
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

/** 在空闲时执行非首屏任务，并为旧浏览器保留回退。 */
function runWhenBrowserIdle(callback: () => void, timeout = 1500) {
  const requestIdle = globalThis.requestIdleCallback
  if (requestIdle) {
    requestIdle(callback, { timeout })
    return
  }

  globalThis.setTimeout(callback, 0)
}

/** 首屏就绪后加载图标集。 */
function loadIconBundle() {
  import('@/@iconify/icons-bundle').catch(error => {
    console.error('Failed to load icon bundle', error)
  })
}

/** 登录后加载插件远程入口。 */
function loadRemoteComponentsAfterLogin() {
  import('./utils/federationLoader')
    .then(({ loadRemoteComponents }) => loadRemoteComponents())
    .catch(error => {
      console.error('Failed to load remote components', error)
    })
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
