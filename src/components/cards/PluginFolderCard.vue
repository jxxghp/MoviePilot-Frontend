<script lang="ts" setup>
import { vNativeCardMenu, nativeCardAction, type NativeCardMenuBinding } from '@/native/card'
import { useToast } from 'vue-toastification'
import { useConfirm } from '@/composables/useConfirm'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useGlobalSettingsStore } from '@/stores'
import { getDisplayImageUrl } from '@/utils/imageUtils'

const PluginFolderRenameDialog = defineAsyncComponent(() => import('@/components/dialog/PluginFolderRenameDialog.vue'))
const PluginFolderSettingsDialog = defineAsyncComponent(
  () => import('@/components/dialog/PluginFolderSettingsDialog.vue'),
)

// 文件夹配置接口
interface FolderConfig {
  plugins?: string[]
  order?: number
  background?: string
  icon?: string
  color?: string
  gradient?: string
  showIcon?: boolean
}

// 输入参数
const props = defineProps({
  folderName: {
    type: String,
    required: true,
  },
  pluginCount: Number,
  folderConfig: {
    type: Object as PropType<FolderConfig>,
    default: () => ({}),
  },
  width: String,
  height: String,
  sortable: {
    type: Boolean,
    default: false,
  },
})
const globalSettingsStore = useGlobalSettingsStore()

// 定义触发的自定义事件
const emit = defineEmits<{
  open: [folderName: string]
  delete: [folderName: string]
  rename: [oldName: string, newName: string, onComplete: (success: boolean) => void]
  'update-config': [folderName: string, config: FolderConfig, onComplete: (success: boolean) => void]
}>()

// 多语言
const { t } = useI18n()

// 响应式显示
const display = useDisplay()

// 提示框
const $toast = useToast()

// 确认框
const createConfirm = useConfirm()

// 菜单显示状态
const menuVisible = ref(false)
let renameDialogController: ReturnType<typeof openSharedDialog> | null = null
let settingsDialogController: ReturnType<typeof openSharedDialog> | null = null

// 默认颜色
const defaultColor = '#2196F3'
// 默认图标
const defaultIcon = 'mdi-folder'
// 默认渐变
const defaultGradient =
  'linear-gradient(rgba(0, 0, 0, 0.6) 0%, rgba(0, 0, 0, 0.5) 100%), linear-gradient(135deg, rgba(33, 150, 243, 0.7) 0%, rgba(33, 150, 243, 0.8) 100%)'

// 计算背景图片
const backgroundImage = computed(() => {
  return getDisplayImageUrl(props.folderConfig.background || '', globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE)
})

// 计算背景渐变
const backgroundGradient = computed(() => {
  const config = props.folderConfig || {}
  return config.gradient || defaultGradient
})

// 计算图标
const folderIcon = computed(() => {
  const config = props.folderConfig || {}
  return config.icon || defaultIcon
})

// 计算图标颜色
const iconColor = computed(() => {
  const config = props.folderConfig || {}
  return config.color || defaultColor
})

// 计算是否显示图标
const shouldShowIcon = computed(() => {
  const config = props.folderConfig || {}
  return config.showIcon !== undefined ? config.showIcon : true
})

// 打开文件夹
function openFolder() {
  emit('open', props.folderName)
}

function handleCardClick() {
  if (props.sortable) {
    return
  }

  openFolder()
}

/** 打开文件夹重命名共享弹窗。 */
function showRenameDialog() {
  renameDialogController?.close()
  renameDialogController = openSharedDialog(
    PluginFolderRenameDialog,
    { folderName: props.folderName },
    { rename: confirmRename },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

// 确认重命名
async function confirmRename(newFolderName: string) {
  if (!newFolderName.trim()) {
    $toast.error(t('folder.folderNameCannotBeEmpty'))
    return
  }

  if (newFolderName === props.folderName) {
    renameDialogController?.close()
    renameDialogController = null
    return
  }

  try {
    renameDialogController?.updateProps({ saving: true })
    const saved = await new Promise<boolean>(resolve => {
      emit('rename', props.folderName, newFolderName, resolve)
    })
    if (!saved) return
    renameDialogController?.close()
    renameDialogController = null
  } catch (error) {
    console.error(error)
  } finally {
    renameDialogController?.updateProps({ saving: false })
  }
}

// 删除文件夹
async function deleteFolder() {
  const isConfirmed = await createConfirm({
    title: t('common.confirm'),
    content: t('folder.confirmDeleteFolder', { folderName: props.folderName }),
  })

  if (!isConfirmed) return

  try {
    emit('delete', props.folderName)
  } catch (error) {
    console.error(error)
  }
}

// 显示设置对话框
function showSettingDialog() {
  settingsDialogController?.close()
  settingsDialogController = openSharedDialog(
    PluginFolderSettingsDialog,
    { folderConfig: props.folderConfig },
    { save: saveSettings },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

// 保存设置
async function saveSettings(config: FolderConfig) {
  try {
    settingsDialogController?.updateProps({ saving: true })
    const saved = await new Promise<boolean>(resolve => {
      emit('update-config', props.folderName, config, resolve)
    })
    if (!saved) return
    settingsDialogController?.close()
    settingsDialogController = null
  } catch (error) {
    console.error(error)
  } finally {
    settingsDialogController?.updateProps({ saving: false })
  }
}

onUnmounted(() => {
  renameDialogController?.close()
  settingsDialogController?.close()
})

// 弹出菜单
const dropdownItems = ref([
  {
    title: t('folder.settingAppearance'),
    value: 0,
    show: true,
    props: {
      prependIcon: 'mdi-palette',
      click: showSettingDialog,
    },
  },
  {
    title: t('folder.rename'),
    value: 1,
    show: true,
    props: {
      prependIcon: 'mdi-pencil',
      click: showRenameDialog,
    },
  },
  {
    title: t('folder.deleteFolder'),
    value: 2,
    show: true,
    props: {
      prependIcon: 'mdi-delete',
      color: 'error',
      click: deleteFolder,
    },
  },
])
/** 文件夹排序时不接管；正常模式直接复用原外观、重命名和删除菜单。 */
const nativeCardMenu = computed<NativeCardMenuBinding>(() => ({
  key: props.folderName,
  title: props.folderName,
  available: () => !props.sortable,
  items: () =>
    dropdownItems.value.map(item =>
      nativeCardAction(item.value, {
        title: item.title,
        icon: item.props.prependIcon,
        color: item.props.color,
        visible: Boolean(item.show),
        invoke: item.props.click,
      }),
    ),
}))
</script>

<template>
  <div class="h-full">
    <!-- 文件夹卡片 -->
    <VHover>
      <template #default="hover">
        <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
        <div v-bind="hover.props" class="plugin-folder-card-hover-area h-full">
          <VCard
            v-native-card-menu="nativeCardMenu"
            :ripple="false"
            :width="props.width"
            :height="props.height"
            min-height="8.5rem"
            @click="handleCardClick"
            class="plugin-folder-card app-hover-lift-card h-full"
            :class="{
              'plugin-folder-card--mobile': display.mobile,
              'plugin-folder-card--hover': hover.isHovering && !props.sortable,
              'plugin-folder-card--sortable': props.sortable,
            }"
          >
            <template v-if="backgroundImage" #image>
              <VImg :src="backgroundImage" cover position="top"> </VImg>
            </template>

            <!-- 背景遮罩（当有背景图片时） -->
            <div v-if="backgroundImage" class="plugin-folder-card__overlay" />

            <!-- 背景渐变层 -->
            <div v-else class="plugin-folder-card__bg" :style="{ background: backgroundGradient }" />

            <!-- 卡片内容 -->
            <div class="plugin-folder-card__content">
              <!-- 主体内容 -->
              <div class="plugin-folder-card__body" :class="{ 'plugin-folder-card__body--no-icon': !shouldShowIcon }">
                <!-- 文件夹图标 -->
                <div v-if="shouldShowIcon" class="plugin-folder-card__icon-container">
                  <VIcon
                    :icon="folderIcon"
                    :size="display.mobile ? 56 : 72"
                    :color="iconColor"
                    :class="{ 'cursor-move': props.sortable && display.mdAndUp.value }"
                  />
                </div>

                <!-- 文件夹信息 -->
                <div
                  class="plugin-folder-card__info"
                  :class="{
                    'cursor-move': props.sortable && display.mdAndUp.value,
                    'plugin-folder-card__info--no-icon': !shouldShowIcon,
                  }"
                >
                  <!-- 文件夹名称 -->
                  <h3 class="plugin-folder-card__name">
                    {{ props.folderName }}
                  </h3>
                  <!-- 插件数量 -->
                  <p class="plugin-folder-card__count">{{ t('folder.pluginCount', { count: props.pluginCount }) }}</p>
                </div>
              </div>

              <!-- 更多菜单按钮 - 右下角 -->
              <div v-if="!props.sortable" class="absolute top-0 right-0">
                <VMenu v-model="menuVisible" location="top end" :close-on-content-click="true">
                  <template #activator="{ props: menuProps }">
                    <IconBtn v-bind="menuProps" data-native-card-menu-trigger @click.stop>
                      <VIcon size="small" icon="mdi-dots-vertical" class="text-white" />
                    </IconBtn>
                  </template>
                  <VList>
                    <VListItem
                      v-for="(item, i) in dropdownItems"
                      v-show="item.show"
                      :key="i"
                      :base-color="item.props.color"
                      @click="item.props.click"
                    >
                      <template #prepend>
                        <VIcon :icon="item.props.prependIcon" size="16" />
                      </template>
                      <VListItemTitle class="text-body-2">{{ item.title }}</VListItemTitle>
                    </VListItem>
                  </VList>
                </VMenu>
              </div>
            </div>
          </VCard>
        </div>
      </template>
    </VHover>
  </div>
</template>

<style lang="scss" scoped>
.plugin-folder-card-hover-area {
  inline-size: 100%;
}

.plugin-folder-card {
  position: relative;
  overflow: hidden;
  cursor: pointer;

  &--sortable {
    cursor: move;
  }

  &--hover {
    transform: translate3d(0, -0.25rem, 0);
  }

  &__bg {
    position: absolute;
    z-index: 0;
    inset: 0;
    outline: none;
  }

  &__overlay {
    position: absolute;
    z-index: 1;
    background: rgba(0, 0, 0, 60%);
    inset: 0;
  }

  &__content {
    position: relative;
    z-index: 2;
    display: flex;
    flex-direction: column;
    padding: 1rem;
    block-size: 100%;
    padding-block-end: 0.75rem;

    .plugin-folder-card--mobile & {
      padding: 0.75rem;
      padding-block-end: 0.625rem;
    }
  }

  &__body {
    display: flex;
    flex: 1;
    flex-direction: row;
    align-items: center;
    justify-content: flex-start;
    gap: 1rem;
    padding-block: 0;
    padding-inline: 0.5rem;

    .plugin-folder-card--mobile & {
      gap: 0.75rem;
      padding-block: 0;
      padding-inline: 0.25rem;
    }

    &--no-icon {
      align-items: flex-start;
      justify-content: flex-start;
      padding: 1rem;
      gap: 0;

      .plugin-folder-card--mobile & {
        padding: 0.75rem;
        gap: 0;
      }
    }
  }

  &__icon-container {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
  }

  &__info {
    flex: 1;
    min-block-size: 0;
    text-align: start;

    &--no-icon {
      flex: none;
      text-align: start;
    }
  }

  &__name {
    display: -webkit-box;
    overflow: hidden;
    margin: 0;
    -webkit-box-orient: vertical;
    color: white;
    font-size: var(--mp-text-heading);
    font-weight: 600;
    -webkit-line-clamp: 1;
    line-clamp: 1;
    line-height: 1.3;
    max-inline-size: none;
    text-overflow: ellipsis;
    text-shadow: 0 2px 4px rgba(0, 0, 0, 50%);

    .plugin-folder-card--mobile & {
      font-size: var(--mp-text-title);
    }

    .plugin-folder-card__info--no-icon & {
      font-size: var(--mp-text-page-title);
      font-weight: 700;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      margin-block-end: 0.25rem;

      .plugin-folder-card--mobile & {
        font-size: var(--mp-text-page-title);
      }
    }
  }

  &__count {
    color: white;
    font-size: var(--mp-text-body);
    margin-block: 2px 0;
    margin-inline: 0;
    opacity: 0.9;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 50%);

    .plugin-folder-card--mobile & {
      font-size: var(--mp-text-subbody);
    }

    .plugin-folder-card__info--no-icon & {
      font-size: var(--mp-text-body);
      margin-block-start: 0;

      .plugin-folder-card--mobile & {
        font-size: var(--mp-text-body);
      }
    }
  }
}

// 设置对话框样式
.icon-grid {
  display: grid;
  gap: 0.5rem;
  grid-template-columns: repeat(auto-fill, minmax(60px, 1fr));
  max-block-size: 12.5rem;
  overflow-y: auto;
}

.color-grid {
  display: grid;
  gap: 0.5rem;
  grid-template-columns: repeat(auto-fill, minmax(60px, 1fr));
}

.gradient-grid {
  display: grid;
  gap: 0.5rem;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  max-block-size: 12.5rem;
  overflow-y: auto;
}

.color-btn {
  border-radius: 0.5rem !important;
  block-size: 3.75rem !important;
  min-inline-size: 3.75rem !important;
}

.gradient-btn {
  border-radius: 0.5rem !important;
  block-size: 3.75rem !important;
  min-inline-size: 7.5rem !important;
}
</style>
