import type { AxiosInstance, AxiosRequestConfig } from 'axios'
import { useToast } from 'vue-toastification'
import router from '@/router'
import { useAuthStore } from '@/stores'
import { initializeRequestOptimizer } from '@/utils/requestOptimizer'
import { invalidateSharedData } from '@/utils/sharedDataCache'
import { useGlobalOfflineStatus } from '@/composables/useOfflineStatus'
import i18n, { getCurrentLocale } from '@/plugins/i18n'
import {
  ApiRequestError,
  createApiClients,
  getApiErrorMessage,
  getApiBusinessErrorMessage,
  isApiBusinessFailure,
  isApiRequestCancellation,
  isApiResponse,
  type ApiFeedbackMode,
  type ApiFallbackMessageKey,
  type DataApiClient,
  type PluginApiClient,
} from './client'
import { createScopedPluginApi } from './pluginInstance'

/** 带连接探测和反馈策略的 MoviePilot 请求配置。 */
export interface ConnectionAwareRequestConfig extends AxiosRequestConfig {
  feedback?: ApiFeedbackMode
  skipConnectionTracking?: boolean
}

const globalOfflineStatus = useGlobalOfflineStatus()
const toast = useToast()
const fallbackMessageKeys: Record<ApiFallbackMessageKey, string> = {
  'invalid-envelope': 'common.invalidApiResponse',
  'network-error': 'common.networkConnectionFailed',
  'request-failed': 'common.apiRequestFailed',
  timeout: 'common.requestTimeout',
}

/** 只有认证失效（401）才清理会话并回到登录页；授权拒绝（403）保留会话交给业务处理。 */
function handleUnauthorized(): true {
  const authStore = useAuthStore()
  if (authStore.token) {
    authStore.resetSession()
    // 原生认证接管独立于 Vue Router，避免后端重启或桥重新协商时卡在网页恢复状态。
    const transport = window.MoviePilotNative
    if (transport?.transportVersion === 1 && transport.authenticationRequired) {
      try {
        transport.authenticationRequired()
        return true
      } catch {
        // 旧宿主或认证 handler 已失效时仍保留既有路由恢复流程。
      }
    }
    void router.push('/login')
  }
  return true
}

const { api, pluginApi } = createApiClients({
  baseURL: import.meta.env.VITE_API_BASE_URL,
  setupInstance: initializeClient,
  hooks: {
    markServerOnline: globalOfflineStatus.markServerOnline,
    reportConnectionFailure: globalOfflineStatus.reportNetworkError,
    onUnauthorized: handleUnauthorized,
  },
  notifier: {
    error: message => toast.error(message),
    success: message => toast.success(message),
  },
  resolveFallbackMessage: key => i18n.global.t(fallbackMessageKeys[key]),
})
const pluginInstanceApis = new Map<string, PluginApiClient>()

declare global {
  interface Window {
    MoviePilotAPI: PluginApiClient
  }
}

/** 为两个客户端安装同一套取消、认证和语言请求头。 */
function initializeClient(instance: AxiosInstance | DataApiClient) {
  initializeRequestOptimizer(instance)
  instance.interceptors.response.use(response => {
    const method = response.config.method?.toLowerCase()
    const path = response.config.url?.replace(/^\//, '') ?? ''
    if (
      method &&
      !['get', 'head', 'options'].includes(method) &&
      /^(site(?:\/|$)|subscribe(?:\/|$)|mediaserver\/local-libraries(?:\/|$)|system\/(env|setting)(?:\/|$))/.test(path) &&
      isApiResponse(response.data) &&
      response.data.success
    ) {
      if (path.startsWith('subscribe')) {
        invalidateSharedData('media-status')
      } else if (
        /^mediaserver\/local-libraries(?:\/|$)/.test(path) ||
        /^system\/setting\/MediaServers(?:\/|$)/.test(path)
      ) {
        // 媒体服务器与本地媒体库配置变更会直接改变入库归属和可播放状态，需同时失效配置与媒体状态快照。
        invalidateSharedData('configuration')
        invalidateSharedData('media-status')
      } else {
        invalidateSharedData('configuration')
      }
    }
    return response
  })
  instance.interceptors.request.use(config => {
    const authStore = useAuthStore()
    if (authStore.token) config.headers.Authorization = `Bearer ${authStore.token}`

    const locale = getCurrentLocale()
    config.headers['X-MoviePilot-Locale'] = locale
    config.headers['Accept-Language'] = locale
    return config
  })
}

/** 返回复用同一拦截器链、但把源插件 API 映射到实例命名空间的客户端。 */
function createPluginInstanceApi(instanceId: string, sourcePluginId?: string): PluginApiClient {
  if (!sourcePluginId || instanceId === sourcePluginId) return pluginApi
  const cacheKey = `${instanceId}\u0000${sourcePluginId}`
  let scopedApi = pluginInstanceApis.get(cacheKey)
  if (!scopedApi) {
    scopedApi = createScopedPluginApi(pluginApi, instanceId, sourcePluginId)
    pluginInstanceApis.set(cacheKey, scopedApi)
  }
  return scopedApi
}

// 插件远程组件接收 endpoint 的最终 payload，内部页面默认使用严格 envelope 解包客户端。
if (typeof window !== 'undefined') window.MoviePilotAPI = pluginApi

export {
  ApiRequestError,
  createPluginInstanceApi,
  getApiErrorMessage,
  getApiBusinessErrorMessage,
  isApiRequestCancellation,
  isApiBusinessFailure,
  isApiResponse,
  pluginApi,
}
export type { ApiFeedbackMode, DataApiClient, PluginApiClient }

export default api
