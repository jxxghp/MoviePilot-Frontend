import { onScopeDispose, watch } from 'vue'
import { acquirePluginStyleLease } from '@/utils/pluginStyleGuard'

/**
 * 在当前 Vue 响应式作用域内绑定联邦插件样式租约。
 * 插件切换或宿主卸载时自动释放旧租约并禁用不再挂载的插件样式表。
 */
export function usePluginStyleLease(getPluginIds: () => ReadonlyArray<string | null | undefined>): void {
  let release: (() => void) | null = null

  const updateLease = (ids: ReadonlyArray<string | null | undefined>) => {
    const previousRelease = release
    release = acquirePluginStyleLease(ids)
    previousRelease?.()
  }

  watch(getPluginIds, updateLease, { immediate: true })

  onScopeDispose(() => {
    release?.()
    release = null
  })
}
