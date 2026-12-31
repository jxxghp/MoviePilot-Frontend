import { defineStore } from 'pinia'
import type { globalSettingsState } from '@/stores/types'
import { fetchGlobalSettings } from '@/utils/globalSetting'
import { useVersionChecker } from '@/composables/useVersionChecker'
import api from '@/api'
import { createSessionRequest } from '@/utils/sharedDataCache'

const userSettingsLoad = createSessionRequest<void>()

/**
 * 原地替换全局设置对象的键值，保持 `state.data` 引用不变，
 * 避免组件在 setup 阶段缓存 `globalSettingsStore.globalSettings` 后因异步初始化而读到旧空对象。
 */
function replaceSettingsData(target: Record<string, unknown>, next: Record<string, unknown>) {
  for (const key of Object.keys(target)) {
    if (!(key in next)) {
      delete target[key]
    }
  }
  Object.assign(target, next)
}

/** 全局与用户设置共享同一响应式对象，供已挂载组件持续读取最新配置。 */
export const useGlobalSettingsStore = defineStore('globalSettings', {
  state: (): globalSettingsState => ({
    data: {},
    initialized: false,
    loading: false,
    userSettingsLoaded: false,
  }),

  actions: {
    /** 首次加载全局配置，保留组件已缓存的设置引用。 */
    async initialize() {
      if (this.initialized || this.loading) return

      this.loading = true
      try {
        const result = await fetchGlobalSettings()
        replaceSettingsData(this.data, result || {})
        this.initialized = true

        // 检查版本更新
        if (result.FRONTEND_VERSION) {
          const isBackendDev = Boolean(result.BACKEND_DEV)
          const skipVersionCheck = import.meta.env.DEV || isBackendDev

          if (skipVersionCheck) {
            console.log('[VersionChecker] 开发环境下跳过版本一致性检查')
            return
          }

          const { checkVersion } = useVersionChecker()
          await checkVersion(result.FRONTEND_VERSION)
        }
      } catch (error) {
        console.error('Failed to initialize global settings', error)
      } finally {
        this.loading = false
      }
    },

    /** 登录后合并用户配置，保留已加载的全局设置，且不受并发路由切换中止。 */
    async loadUserSettings() {
      return userSettingsLoad.run(this, async (signal, isCurrent) => {
        if (!isCurrent()) return
        try {
          const result = await api.get<Record<string, unknown>>('system/global/user', {
            signal,
            feedback: 'silent',
            skipNavigationCancellation: true,
          })
          if (!isCurrent()) return
          if (result) {
            Object.assign(this.data, result)
          }
          this.userSettingsLoaded = true
        } catch (error) {
          if (!signal.aborted) console.error('Failed to load user settings', error)
        }
      })
    },

    /** 在音乐路由门禁判定前按需补齐登录后返回的开关配置。 */
    async ensureUserSettingsLoaded() {
      if (this.userSettingsLoaded || this.data.MUSIC_ENABLE !== undefined) return
      await this.loadUserSettings()
    },

    /** 替换全部设置并移除旧键，保持响应式对象引用不变。 */
    setData(data: Record<string, unknown>) {
      replaceSettingsData(this.data, data || {})
      this.initialized = true
    },

    /** 读取指定配置项。 */
    get(key: string) {
      return this.data[key]
    },

    /** 清空配置和加载状态，让已挂载组件同步回到未初始化状态。 */
    reset() {
      userSettingsLoad.reset(this)
      replaceSettingsData(this.data, {})
      this.initialized = false
      this.loading = false
      this.userSettingsLoaded = false
    },
  },

  getters: {
    isInitialized: state => state.initialized,
    isLoading: state => state.loading,
    getData: state => state.data,
    globalSettings: state => state.data,
  },
})
