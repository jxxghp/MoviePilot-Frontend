import { closeGlobalAudioPlayer } from '@/composables/useGlobalAudioPlayer'
import { clearSharedDialogs } from '@/composables/useSharedDialog'
import { clearAgentPetCache } from '@/utils/agentPetCache'
import { defineStore } from 'pinia'
import type { authState } from '@/stores/types'
import { usePluginSidebarNavStore } from '@/stores/pluginSidebarNav'
import { useUserStore } from '@/stores/user'
import { clearCachedMediaSubscribeStatuses } from '@/utils/mediaStatusCache'
import { resetMediaSourceCatalog } from '@/utils/mediaId'
import { invalidateSharedData } from '@/utils/sharedDataCache'
import { revokeNativeNotificationBinding } from '@/native/notifications'
import { endNativeWidgetSession } from '@/native/widgets'
import {
  BROWSER_PUSH_REVOKE_WARNING_EVENT,
  notifyBrowserPushLogin,
  revokeBrowserPushBinding,
} from '@/utils/browserPush'

export const useAuthStore = defineStore('auth', {
  state: (): authState => ({
    token: null,
    remember: false,
    originalPath: null,
  }),

  // 全局持久化
  persist: true,

  actions: {
    /** 登录或刷新时替换当前认证令牌，持久化由原 store 插件统一管理。 */
    setToken(token: string | null) {
      if (this.token === token) return
      closeGlobalAudioPlayer()
      clearSharedDialogs()
      invalidateSharedData()
      clearCachedMediaSubscribeStatuses()
      this.token = token
      // 先提交认证状态，避免原生导航在退出时因目录失效再次请求旧账号数据。
      resetMediaSourceCatalog()
    },
    /** 清除本地认证，调用方负责先撤销需要旧身份的系统绑定。 */
    clearToken() {
      closeGlobalAudioPlayer()
      clearSharedDialogs()
      this.setToken(null)
    },
    /** 保存用户明确选择的登录记忆偏好。 */
    setRemember(remember: boolean) {
      this.remember = remember
    },
    /** 保存登录完成后的原业务目的地。 */
    setOriginalPath(originalPath: string | null) {
      this.originalPath = originalPath
    },
    /** 接受既有认证接口结果，不创建另一套容器认证。 */
    login(payload: authState) {
      notifyBrowserPushLogin()
      this.setToken(payload.token)
      this.setRemember(payload.remember)
    },
    /** 重启或认证失效时清理会话与账号缓存，保留独立于登录态的通知绑定。 */
    resetSession() {
      endNativeWidgetSession()
      this.clearToken()
      this.setOriginalPath(null)
      // 身份和权限属于登录会话；退出后不得被同一浏览器中的下一个账号继承。
      const userStore = useUserStore()
      clearAgentPetCache(userStore.userName)
      userStore.reset()
      clearCachedMediaSubscribeStatuses()
      usePluginSidebarNavStore().reset()
    },
    /** 用户主动退出时先撤销本机及配对网页通知，再清理当前登录会话。 */
    logout() {
      // 撤销需要当前认证；重启和认证失效只调用 resetSession，不能借此解绑设备。
      revokeNativeNotificationBinding(this.token)
      void revokeBrowserPushBinding(this.token, String(useUserStore().userID)).then(confirmed => {
        if (!confirmed) window.dispatchEvent(new Event(BROWSER_PUSH_REVOKE_WARNING_EVENT))
      })
      this.resetSession()
    },
  },

  getters: {
    getToken: state => state.token,
    getRemember: state => state.remember,
    getOriginalPath: state => state.originalPath,
  },
})
