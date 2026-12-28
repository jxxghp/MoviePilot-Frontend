import { ref } from 'vue'

/** 仪表板媒体库、最近入库与继续观看共享的媒体服务器筛选值（空字符串代表全部服务器）。 */
export const dashboardMediaServer = ref('')

let dashboardServerOwner: number | null = null

/** 按实例路径和当前账号隔离选择，存储受限时仍可正常浏览。 */
function librarySelection(userId: number, scope: string, value?: string): string {
  if (userId < 0) return ''
  const key = JSON.stringify(['MP_LIBRARY_SELECTION_V1', import.meta.env.BASE_URL, userId, scope])
  try {
    if (value !== undefined) localStorage.setItem(key, value)
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

/** 读取当前账号的仪表板媒体服务器筛选状态并保持跨卡片同步。 */
export function syncDashboardMediaServer(userId: number): string {
  if (dashboardServerOwner !== userId) {
    dashboardServerOwner = userId
    dashboardMediaServer.value = librarySelection(userId, 'dashboard')
  }
  return dashboardMediaServer.value
}

/** 主动更新仪表板媒体服务器筛选并写入当前账号持久化记录。 */
export function updateDashboardMediaServer(userId: number, server: string): void {
  dashboardServerOwner = userId
  dashboardMediaServer.value = server
  librarySelection(userId, 'dashboard', server)
}
