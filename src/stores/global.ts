import { defineStore } from 'pinia'
import type { globalSettingsState } from '@/stores/types'
import { fetchGlobalSettings } from '@/utils/globalSetting'
import { useVersionChecker } from '@/composables/useVersionChecker'
import api from '@/api'

/**
 * 原地替换全局设置对象的键值，保持 `state.data` 引用不变，
 * 避免组件在 setup 阶段缓存 `globalSettingsStore.globalSettings` 后因异步初始化而读到旧空对象。
 */
function replaceSettingsData(target: { [key: string]: any }, next: { [key: string]: any }) {
  for (const key of Object.keys(target)) {
    if (!(key in next)) {
      delete target[key]
    }
  }
  Object.assign(target, next)
}

export const useGlobalSettingsStore = defineStore('globalSettings', {
  state: (): globalSettingsState => ({
    data: {},
    initialized: false,
    loading: false,
  }),

  actions: {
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

    // 登录后加载用户相关设置
    async loadUserSettings() {
      try {
        const result: { [key: string]: any } = await api.get('system/global/user')
        if (result) {
          Object.assign(this.data, result)
        }
      } catch (error) {
        console.error('Failed to load user settings', error)
      }
    },

    setData(data: { [key: string]: any }) {
      replaceSettingsData(this.data, data || {})
      this.initialized = true
    },

    get(key: string) {
      return this.data[key]
    },

    reset() {
      replaceSettingsData(this.data, {})
      this.initialized = false
      this.loading = false
    },
  },

  getters: {
    isInitialized: state => state.initialized,
    isLoading: state => state.loading,
    getData: state => state.data,
    globalSettings: state => state.data,
  },
})
