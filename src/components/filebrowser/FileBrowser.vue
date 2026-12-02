<script lang="ts" setup>
import FileList from './FileList.vue'
import PageContentTitle from '@/@core/components/PageContentTitle.vue'
import { useFileBrowserHeight } from '@/composables/useFileBrowserHeight'
import { useDisplay } from 'vuetify'
import FileToolbar from './FileToolbar.vue'
import FileNavigator from './FileNavigator.vue'
import type { FileSortKey, FileSortOrder } from './types'
import type { EndPoints, FileItem, StorageConf } from '@/api/types'
import type { DataApiClient } from '@/api'
import { useDynamicButton } from '@/composables/useDynamicButton'
import { usePWA } from '@/composables/usePWA'
import { useStorageOptions } from '@/composables/useStorageOptions'
import { useUserStore } from '@/stores'
import { buildUserPermissionContext, hasPermission } from '@/utils/permission'
import { useNativePageHeader } from '@/native/page'
import { storageReference } from '@/utils/storage'

// LocalStorage keys
// 排序列沿用原有键名（历史值 name / time 直接兼容），方向为新增键。
const SORT_KEY = 'fileBrowser.sort'
const SORT_ORDER_KEY = 'fileBrowser.sortOrder'
const SHOW_TREE_KEY = 'fileBrowser.showDirTree'
const NAV_WIDTH_KEY = 'fileBrowser.navigatorWidth'

// 输入参数
const props = defineProps({
  storages: Array as PropType<StorageConf[]>,
  tree: Boolean,
  endpoints: Object as PropType<EndPoints>,
  // Axios 实例是可调用函数，运行时 prop 类型需与其实际形态一致。
  axios: {
    type: Function as PropType<DataApiClient>,
    required: true,
  },
  axiosconfig: Object,
  item: {
    type: Object as PropType<FileItem>,
    required: true,
  },
  itemstack: {
    type: Array as PropType<FileItem[]>,
    default: () => [],
  },
  active: {
    type: Boolean,
    default: true,
  },
})

// 对外事件
const emit = defineEmits(['pathchanged'])
const route = useRoute()
const { t } = useI18n()
const { appMode } = usePWA()
const userStore = useUserStore()
const { catalog: storageCatalog, loadStorageCatalog } = useStorageOptions()
const canManage = computed(() =>
  hasPermission(buildUserPermissionContext(userStore.superUser, userStore.permissions), 'manage'),
)
const workspaceRef = ref<HTMLElement | null>(null)
const { height: workspaceHeight } = useFileBrowserHeight(workspaceRef)
const display = useDisplay()
const mobileTreeOpen = ref(false)
const toolbarRef = ref<InstanceType<typeof FileToolbar> | null>(null)

const fileIcons = {
  // 压缩包
  zip: 'mdi-folder-zip-outline',
  rar: 'mdi-folder-zip-outline',
  bak: 'mdi-folder-zip-outline',
  tar: 'mdi-folder-zip-outline',
  gz: 'mdi-folder-zip-outline',
  bz2: 'mdi-folder-zip-outline',
  // 开发
  htm: 'mdi-language-html5',
  html: 'mdi-language-html5',
  vue: 'mdi-vuejs',
  js: 'mdi-nodejs',
  ts: 'mdi-language-typescript',
  json: 'mdi-file-document-outline',
  css: 'mdi-language-css3',
  scss: 'mdi-language-css3',
  less: 'mdi-language-css3',
  php: 'mdi-language-php',
  py: 'mdi-language-python',
  java: 'mdi-language-java',
  go: 'mdi-language-go',
  c: 'mdi-language-c',
  cpp: 'mdi-language-cpp',
  h: 'mdi-language-c',
  cs: 'mdi-language-csharp',
  sql: 'mdi-database',
  sh: 'mdi-language-bash',
  bat: 'mdi-language-bash',
  ps1: 'mdi-language-powershell',
  // markdown
  md: 'mdi-language-markdown-outline',
  markdown: 'mdi-language-markdown-outline',
  // 图片
  png: 'mdi-file-png-box',
  jpg: 'mdi-file-jpg-box',
  jpeg: 'mdi-file-jpg-box',
  gif: 'mdi-file-gif-box',
  bmp: 'mdi-file-image-box',
  webp: 'mdi-file-image-box',
  ico: 'mdi-file-image-box',
  svg: 'mdi-file-image-box',
  // 视频
  mp4: 'mdi-file-video-outline',
  mkv: 'mdi-file-video-outline',
  avi: 'mdi-file-video-outline',
  wmv: 'mdi-file-video-outline',
  mov: 'mdi-file-video-outline',
  flv: 'mdi-file-video-outline',
  rmvb: 'mdi-file-video-outline',
  // 文档
  txt: 'mdi-file-document-outline',
  env: 'mdi-file-cog-outline',
  yml: 'mdi-file-cog-outline',
  yaml: 'mdi-file-cog-outline',
  conf: 'mdi-file-cog-outline',
  log: 'mdi-file-document-outline',
  csv: 'mdi-file-delimited',
  // office
  xls: 'mdi-file-excel',
  xlsx: 'mdi-file-excel',
  doc: 'mdi-file-word',
  docx: 'mdi-file-word',
  ppt: 'mdi-file-powerpoint',
  pptx: 'mdi-file-powerpoint',
  pdf: 'mdi-file-pdf',
  // 音频
  mp2: 'mdi-music',
  mp3: 'mdi-music',
  m4a: 'mdi-music',
  wma: 'mdi-music',
  aac: 'mdi-music',
  ogg: 'mdi-music',
  flac: 'mdi-music',
  wav: 'mdi-music',
  // 字体
  ttf: 'mdi-format-font',
  otf: 'mdi-format-font',
  woff: 'mdi-format-font',
  woff2: 'mdi-format-font',
  eot: 'mdi-format-font',
  // 字幕
  srt: 'mdi-subtitles-outline',
  ass: 'mdi-subtitles-outline',
  sub: 'mdi-subtitles-outline',
  // 其他
  other: 'mdi-file-outline',
}

/** 从页面入口打开路径工具栏的新建目录对话框。 */
function openNewFolderDialog() {
  toolbarRef.value?.openNewFolderDialog()
}

const showFloatingNewFolderAction = computed(() => route.path === '/filemanager' && canManage.value)

useDynamicButton({
  icon: 'mdi-folder-plus-outline',
  onClick: openNewFolderDialog,
  permission: 'manage',
  show: computed(() => appMode.value && showFloatingNewFolderAction.value),
})

// 非 App 模式下新建按钮悬浮在右下角，文件列表末尾预留其高度；App 模式按钮位于底部 Dock，高度计算已避让。
const floatingNewFolderVisible = computed(() => !appMode.value && showFloatingNewFolderAction.value)

// 加载次数
const loading = ref(0)

// 刷新
const refreshPending = ref(false)

/** 页面与原生导航复用同一刷新入口，列表仍负责实际请求和完成状态。 */
function refreshFiles() {
  refreshPending.value = true
}

useNativePageHeader({
  actions: computed(() => [
    {
      title: t('common.refresh'),
      icon: 'mdi-refresh',
      disabled: loading.value > 0,
      action: refreshFiles,
    },
  ]),
})

/** 读取持久化的排序列；未知值回退为名称。 */
function readSortKey(): FileSortKey {
  const stored = localStorage.getItem(SORT_KEY)
  return stored === 'size' || stored === 'time' ? stored : 'name'
}

/** 读取持久化的排序方向；旧版本只有“名称升序 / 时间降序”，未存方向时按列默认方向恢复。 */
function readSortOrder(key: FileSortKey): FileSortOrder {
  const stored = localStorage.getItem(SORT_ORDER_KEY)
  if (stored === 'asc' || stored === 'desc') return stored
  return key === 'name' ? 'asc' : 'desc'
}

// 排序 - 从localStorage恢复
const sortKey = ref<FileSortKey>(readSortKey())
const sortOrder = ref<FileSortOrder>(readSortOrder(sortKey.value))
// 后端只支持名称与时间两种拉取顺序；列表展示顺序由 FileList 在前端按 sortKey/sortOrder 排列。
const sort = computed(() => (sortKey.value === 'time' ? 'time' : 'name'))

// 是否显示目录树 - 从localStorage恢复
const showDirTree = ref(localStorage.getItem(SHOW_TREE_KEY) === 'true')

// 拖动分隔条相关 - 从localStorage恢复宽度
const navigatorWidth = ref(parseInt(localStorage.getItem(NAV_WIDTH_KEY) || '280'))
const isDragging = ref(false)
const dragStartX = ref(0)
const dragStartWidth = ref(0)

watch([sortKey, sortOrder], ([key, order]) => {
  localStorage.setItem(SORT_KEY, key)
  localStorage.setItem(SORT_ORDER_KEY, order)
})

watch(showDirTree, val => {
  localStorage.setItem(SHOW_TREE_KEY, String(val))
})

watch(navigatorWidth, val => {
  localStorage.setItem(NAV_WIDTH_KEY, String(val))
})

// 计算属性
const storagesArray = computed(() => {
  return props.storages?.map(item => ({
    title: item.name,
    value: storageReference(item),
    icon: storageCatalog.value.find(option => option.type === item.type)?.icon ?? 'mdi-server-network-outline',
  }))
})

void loadStorageCatalog()

/** 汇总子列表的并发加载状态，驱动刷新按钮与工作区忙碌提示。 */
function loadingChanged(isLoading: number) {
  if (isLoading) loading.value++
  else if (loading.value > 0) loading.value--
}

/** 存储切换。 */
async function storageChanged(storage: string) {
  emit('pathchanged', { storage: storage, path: '/', fileid: 'root' })
}

/** 路径变化。 */
function pathChanged(item: FileItem, ancestors?: FileItem[]) {
  if (ancestors) emit('pathchanged', item, ancestors)
  else emit('pathchanged', item)
}

/** 排序变化只调整已加载列表的展示顺序，不重新请求目录。 */
function sortChanged({ key, order }: { key: FileSortKey; order: FileSortOrder }) {
  sortKey.value = key
  sortOrder.value = order
}

/** 切换目录树。 */
function switchDirTree(state: boolean) {
  if (display.smAndDown.value) mobileTreeOpen.value = state
  else showDirTree.value = state
}

// 文件列表
/** 从移动目录面板导航后关闭面板，后续列表加载由原路径流程负责。 */
function navigateMobileTree(item: FileItem, ancestors?: FileItem[]) {
  pathChanged(item, ancestors)
  mobileTreeOpen.value = false
}
const fileListItems = ref<FileItem[]>([])

/** 文件列表数据更新。 */
function fileListUpdated(items: FileItem[]) {
  fileListItems.value = items
}

/** 阻止选择事件。 */
function preventSelect(event: Event) {
  event.preventDefault()
  return false
}

/** 补齐历史浏览器的选区样式，清理拖动时与标准属性一并恢复。 */
interface DocumentDragStyle extends CSSStyleDeclaration {
  MozUserSelect: string
  webkitUserSelect: string
}

/** 拖动期间写入 document 全局样式，停止拖动或卸载时必须成对恢复。 */
function setDocumentDragStyles(active: boolean) {
  const value = active ? 'none' : ''
  const style = document.body.style as DocumentDragStyle
  style.cursor = active ? 'col-resize' : ''
  style.userSelect = value
  style.webkitUserSelect = value
  style.MozUserSelect = value
}

/** 拖动分隔条相关方法。 */
function startDrag(event: MouseEvent) {
  event.preventDefault() // 阻止默认行为
  event.stopPropagation() // 阻止事件冒泡

  isDragging.value = true
  dragStartX.value = event.clientX
  dragStartWidth.value = navigatorWidth.value

  document.addEventListener('mousemove', handleDrag, { passive: false })
  document.addEventListener('mouseup', stopDrag, { passive: false })
  document.addEventListener('selectstart', preventSelect) // 阻止选择开始

  setDocumentDragStyles(true)
}

/** 拖动时将目录树宽度限制在可操作范围内，持久化由现有 watcher 负责。 */
function handleDrag(event: MouseEvent) {
  if (!isDragging.value) return

  event.preventDefault() // 阻止默认行为

  const deltaX = event.clientX - dragStartX.value
  const newWidth = dragStartWidth.value + deltaX

  // 设置最小和最大宽度限制
  const minWidth = 200
  const maxWidth = window.innerWidth * 0.6

  navigatorWidth.value = Math.max(minWidth, Math.min(maxWidth, newWidth))
}

/** 结束拖动后成对撤销全局监听与选区样式。 */
function stopDrag() {
  isDragging.value = false
  document.removeEventListener('mousemove', handleDrag)
  document.removeEventListener('mouseup', stopDrag)
  document.removeEventListener('selectstart', preventSelect)

  setDocumentDragStyles(false)
}

/** 缓存页面失活或卸载时，清理尚未完成的拖动。 */
function cleanupDrag() {
  if (isDragging.value) {
    stopDrag()
  }
}

onDeactivated(cleanupDrag)
onUnmounted(cleanupDrag)
</script>

<template>
  <div
    ref="workspaceRef"
    class="file-workspace"
    :style="{
      height: workspaceHeight !== undefined ? `${workspaceHeight}px` : undefined,
      '--file-list-fab-clearance': floatingNewFolderVisible ? 'var(--mp-bottom-clearance)' : '0px',
    }"
    :aria-busy="loading > 0"
  >
    <header class="file-workspace__header d-flex justify-space-between align-center mb-1" data-native-page-heading>
      <PageContentTitle :title="$t('navItems.fileManager')" class="my-0" style="margin-block: 0" />
      <div class="d-flex align-center gap-1">
        <IconBtn variant="text" :aria-label="$t('common.refresh')" :disabled="loading > 0" @click="refreshFiles">
          <VIcon icon="mdi-refresh" />
        </IconBtn>
      </div>
    </header>
    <div v-if="item" class="file-workspace__inner file-browser-view app-surface-static" data-glass-optical-surface>
      <FileToolbar
        ref="toolbarRef"
        :item="item"
        :itemstack="itemstack"
        :storages="storagesArray"
        :endpoints="endpoints"
        :axios="axios"
        :show-tree-menu="display.smAndDown.value"
        @tree="mobileTreeOpen = true"
        :show-new-folder-button="!showFloatingNewFolderAction"
        @storagechanged="storageChanged"
        @pathchanged="pathChanged"
        @foldercreated="refreshPending = true"
      />
      <div class="file-workspace__body">
        <FileNavigator
          v-if="showDirTree && display.mdAndUp.value"
          :storage="item.storage"
          :currentPath="item.path"
          :items="fileListItems"
          :endpoints="endpoints"
          :axios="axios"
          :style="{ width: `${navigatorWidth}px`, minWidth: `${navigatorWidth}px` }"
          @navigate="pathChanged"
        />
        <!-- 拖动分隔条 -->
        <div
          v-if="showDirTree && display.mdAndUp.value"
          class="divider"
          :class="{ 'divider-dragging': isDragging }"
          @mousedown="startDrag"
        >
          <div class="divider-line"></div>
          <VIcon class="divider-icon" size="small">mdi-drag-vertical</VIcon>
        </div>
        <FileList
          :item="item"
          :icons="fileIcons"
          :endpoints="endpoints"
          :axios="axios"
          :refreshpending="refreshPending"
          :sort="sort"
          :sort-key="sortKey"
          :sort-order="sortOrder"
          :showTree="display.mdAndUp.value ? showDirTree : mobileTreeOpen"
          :active="active"
          class="file-workspace__list"
          @pathchanged="pathChanged"
          @loading="loadingChanged"
          @refreshed="refreshPending = false"
          @renamed="refreshPending = true"
          @items-updated="fileListUpdated"
          @switch-tree="switchDirTree"
          @sort-change="sortChanged"
        />
      </div>
    </div>
  </div>

  <VDialog
    v-model="mobileTreeOpen"
    class="file-navigation-sheet"
    content-class="file-browser-sheet"
    max-width="600"
    scrollable
  >
    <VCard class="file-browser-sheet__surface">
      <VCardTitle class="d-flex align-center justify-space-between"
        >{{ $t('file.directoryTree') }}
        <IconBtn :aria-label="$t('common.close')" @click="mobileTreeOpen = false"><VIcon icon="mdi-close" /></IconBtn>
      </VCardTitle>
      <FileNavigator
        class="file-navigator--sheet"
        :storage="item.storage"
        :current-path="item.path"
        :items="fileListItems"
        :endpoints="endpoints"
        :axios="axios"
        @navigate="navigateMobileTree"
      />
    </VCard>
  </VDialog>
  <Teleport to="body" v-if="!appMode && showFloatingNewFolderAction">
    <div class="compact-fab-stack">
      <VFab
        icon="mdi-folder-plus-outline"
        color="primary"
        appear
        class="compact-fab compact-fab--primary"
        @click="openNewFolderDialog"
      />
    </div>
  </Teleport>
</template>

<style scoped>
.file-workspace {
  display: flex;
  flex-direction: column;
  min-block-size: 0;
  /* 外层容纳表面阴影，内容裁剪由下方圆角容器负责。 */
  overflow: visible;
}
.file-workspace__inner {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-block-size: 0;
  overflow: hidden;
  padding: 0.75rem 1.25rem 1.25rem;
}
.file-workspace__header {
  flex: 0 0 auto;
  min-inline-size: 0;
}
.file-workspace__header > :first-child {
  min-inline-size: 0;
}
.file-workspace__header > :last-child {
  flex-shrink: 0;
}
.file-workspace__body {
  display: flex;
  flex: 1;
  min-block-size: 0;
  min-inline-size: 0;
  overflow: hidden;
}
.file-workspace__list {
  flex: 1;
  min-inline-size: 0;
  min-block-size: 0;
}
@media (width < 960px) {
  .file-workspace__inner {
    padding: 0.5rem 0.75rem 0.75rem;
  }
}

.divider {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: transparent;
  cursor: col-resize;
  flex: 0 0 1rem;
  inline-size: 1rem;
  transition: background-color 0.2s ease;
  user-select: none;
}

.divider:hover {
  background-color: rgba(var(--v-theme-on-surface), 0.08);
}

.divider-dragging {
  background-color: rgba(var(--v-theme-primary), 0.12) !important;
}

.divider-line {
  background-color: rgba(var(--v-theme-outline), 0.3);
  block-size: 100%;
  inline-size: 1px;
  transition: background-color 0.2s ease;
  user-select: none;
}

.divider-dragging .divider-line {
  background-color: rgb(var(--v-theme-primary)) !important;
}

.divider:hover .divider-line {
  background-color: rgba(var(--v-theme-primary), 0.8);
}

.divider-icon {
  position: absolute;
  z-index: 1;
  padding: 2px;
  border-radius: 2px;
  background-color: rgba(var(--v-theme-surface), 0.9);
  color: rgba(var(--v-theme-on-surface-variant), 0.6);
  opacity: 0;
  pointer-events: none;
  transition: all 0.2s ease;
}

.divider-dragging .divider-icon {
  background-color: rgba(var(--v-theme-surface), 0.95);
  color: var(--mp-primary-fg);
  opacity: 1;
}

.divider:hover .divider-icon {
  color: rgba(var(--v-theme-primary), 0.9);
  opacity: 1;
}
</style>
