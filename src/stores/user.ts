import type { User } from '@/api/types'
import { clearSharedDialogs } from '@/composables/useSharedDialog'
import { defineStore } from 'pinia'
import type { userState } from '@/stores/types'
import { createSessionRequest } from '@/utils/sharedDataCache'
import { DEFAULT_PERMISSIONS, sessionPermissions } from '@/utils/permission'

const userHydration = createSessionRequest<boolean>()
// Pinia 恢复旧快照时会合并缺省值，无法靠字段存在性区分旧快照和明确撤销。
// 每个浏览器会话首次访问时重新确认一次，登录响应已经包含最新权限。
const verifiedUsers = new WeakSet<object>()

export const useUserStore = defineStore('user', {
  state: (): userState => ({
    superUser: false,
    userID: -1,
    userName: '',
    avatar: '',
    level: 1,
    permissions: {
      ...DEFAULT_PERMISSIONS,
      features: { ...DEFAULT_PERMISSIONS.features },
    },
  }),

  // 全局持久化
  persist: true,

  actions: {
    setSuperUser(superUser: boolean) {
      this.superUser = superUser
    },
    setUserID(userID: number) {
      if (this.userID !== userID) clearSharedDialogs()
      this.userID = userID
    },
    setUserName(userName: string) {
      this.userName = userName
    },
    setAvatar(avatar: string) {
      this.avatar = avatar
    },
    setLevel(level: number) {
      this.level = level
    },
    setPermissions(permissions: object) {
      const mergedPermissions = { ...DEFAULT_PERMISSIONS, ...permissions }
      this.permissions = {
        ...mergedPermissions,
        features: { ...mergedPermissions.features },
      }
    },
    loginUser(payload: userState) {
      this.setSuperUser(payload.superUser)
      this.setUserID(payload.userID)
      this.setUserName(payload.userName)
      this.setAvatar(payload.avatar)
      this.setLevel(payload.level)
      this.setPermissions(payload.permissions)
      verifiedUsers.add(this)
    },
    /** 令牌仍在但本地用户快照缺失时，从服务端补回当前账号身份与权限并落盘。 */
    async ensureCurrentUserLoaded(): Promise<boolean> {
      const ready = () => this.userID >= 0 && verifiedUsers.has(this)
      if (ready()) return true
      return userHydration.run(this, async (signal, isCurrent) => {
        try {
          // 按需动态引入 api，避免 stores/index -> auth -> user -> api -> stores 的顶层循环依赖。
          const { default: api } = await import('@/api')
          if (!isCurrent() || ready()) return false
          const current = await api.get<User>('user/current', {
            signal,
            feedback: 'silent',
            skipNavigationCancellation: true,
          })
          if (!isCurrent() || ready() || !current || typeof current.id !== 'number') return false
          this.loginUser({
            superUser: Boolean(current.is_superuser),
            userID: current.id,
            userName: current.name || '',
            avatar: current.avatar || '',
            level: this.level,
            permissions: sessionPermissions(current.permissions),
          })
          this.$persist?.()
          return true
        } catch {
          return false
        }
      })
    },
    reset() {
      verifiedUsers.delete(this)
      userHydration.reset(this)
      this.setSuperUser(false)
      this.setUserID(-1)
      this.setUserName('')
      this.setAvatar('')
      this.setLevel(1)
      this.setPermissions(DEFAULT_PERMISSIONS)
    },
  },

  getters: {
    getSuperUser: state => state.superUser,
    getUserID: state => state.userID,
    getUserName: state => state.userName,
    getAvatar: state => state.avatar,
    getLevel: state => state.level,
    getPermissions: state => state.permissions,
  },
})
