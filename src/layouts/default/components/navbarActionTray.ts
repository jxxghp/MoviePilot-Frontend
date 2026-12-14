import type { ComputedRef, InjectionKey } from 'vue'

/** 顶栏右侧小屏折叠操作栏的宿主上下文，用于协调勋章入口挂载、红点状态与自动收起。 */
export interface NavbarActionTrayContext {
  /** 可折叠操作图标的容器元素；存在时社区勋章入口会挂载到该容器内随操作栏一起折叠。 */
  itemsContainer: ComputedRef<HTMLElement | null>
  /** 同步社区勋章入口在顶栏中的可见状态与未读红点状态。 */
  setCommunityMedalState: (state: { visible: boolean; unseen: boolean }) => void
  /** 在小屏执行完操作后主动收起横向展开的操作栏。 */
  collapseTray: () => void
}

/** 顶栏右侧操作栏上下文的依赖注入键。 */
export const NAVBAR_ACTION_TRAY_KEY: InjectionKey<NavbarActionTrayContext> = Symbol('navbar-action-tray')
