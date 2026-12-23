import { provide, toValue, type MaybeRefOrGetter } from 'vue'
import { useToast } from 'vue-toastification'
import { version as hostVersion } from '../../package.json'
import { usePluginSDKScope } from './usePluginSDKScope'
import { usePluginDataServices } from './usePluginDataServices'
import { usePluginNativeActions } from './usePluginNativeActions'
import { usePluginShellServices } from './usePluginShellServices'
import { useConfirm } from '@/composables/useConfirm'
import { usePluginNativeSubscribe } from '@/composables/usePluginNativeSubscribe'
import { usePluginSubscriptionManager } from '@/composables/usePluginSubscriptionManager'
import { usePluginStyleLease } from '@/composables/usePluginStyleLease'
import { openSharedDialog } from '@/composables/useSharedDialog'
import {
  createPluginHostSDK,
  PLUGIN_HOST_KEYS,
  PLUGIN_HOST_SDK_KEY,
  type InteractivePluginHostSDK,
  type PluginAPI,
  type PluginHostSurface,
} from '@/sdk/plugin'

/** 宿主提供响应式身份与已绑定当前实例的 API，SDK 不读取全局插件 API。 */
export interface PluginHostSDKOptions {
  pluginId: MaybeRefOrGetter<string | null | undefined>
  sourcePluginId?: MaybeRefOrGetter<string | null | undefined>
  surface: PluginHostSurface
  api: MaybeRefOrGetter<PluginAPI>
}

/** 为各联邦宿主提供同一套 SDK，同时维持旧注入键的函数身份和行为。 */
export function providePluginHostSDK(options: PluginHostSDKOptions): InteractivePluginHostSDK {
  usePluginStyleLease(() => [toValue(options.pluginId), toValue(options.sourcePluginId)])
  const scope = usePluginSDKScope(options.pluginId)
  const dataServices = usePluginDataServices(scope)
  const shellServices = usePluginShellServices(scope, options.surface === 'app')
  const common = {
    ...dataServices,
    ...shellServices,
    hostVersion,
    context: () => ({
      pluginId: toValue(options.pluginId) || '',
      sourcePluginId: toValue(options.sourcePluginId) || undefined,
      surface: options.surface,
    }),
    api: () => toValue(options.api),
  }
  const sdk = createPluginHostSDK({
    ...common,
    ...usePluginNativeActions(scope),
    ui: { toast: useToast(), dialog: openSharedDialog, confirm: useConfirm() },
    subscriptions: {
      create: usePluginNativeSubscribe(() => scope.capture('subscribe')),
      createMusic: usePluginNativeSubscribe(() => scope.capture('subscribe', 'subscribe.music'), true),
      manage: usePluginSubscriptionManager(scope),
    },
  })
  provide(PLUGIN_HOST_SDK_KEY, sdk)
  if (sdk.ui) {
    provide(PLUGIN_HOST_KEYS.toast, sdk.ui.toast)
    provide(PLUGIN_HOST_KEYS.dialog, sdk.ui.dialog)
    provide(PLUGIN_HOST_KEYS.confirm, sdk.ui.confirm)
  }
  if (sdk.subscriptions) {
    provide(PLUGIN_HOST_KEYS.nativeSubscribe, sdk.subscriptions.create)
    provide(PLUGIN_HOST_KEYS.subscriptionManager, sdk.subscriptions.manage)
  }
  return sdk
}
