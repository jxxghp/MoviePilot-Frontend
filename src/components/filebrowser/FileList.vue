<script lang="ts" setup>
import type { NativeStandaloneMenuBinding } from '@/native/standalone'
import { vNativeCardMenu, nativeCardAction, type NativeCardMenuBinding } from '@/native/card'
import dayjs from 'dayjs'
import type { AxiosRequestConfig } from 'axios'
import type { PropType } from 'vue'
import { useConfirm } from '@/composables/useConfirm'
import { useToast } from 'vue-toastification'
import { formatBytes } from '@core/utils/formatters'
import type { Context, EndPoints, FileItem, ManualScrapeOptions } from '@/api/types'
import api, { getApiBusinessErrorMessage } from '@/api'
import type { DataApiClient } from '@/api'
import { useDisplay } from 'vuetify'
import { useResizeObserver } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useBackground } from '@/composables/useBackground'
import FileDetails from './FileDetails.vue'
import type { FileAction, FileSortKey, FileSortOrder } from './types'
import { vTailEllipsis } from './tailEllipsis'
import { useKeepAliveRefresh, type KeepAliveRefreshContext } from '@/composables/useKeepAliveRefresh'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useRangeSelection } from '@/composables/useRangeSelection'
import { canUseNativeMediaPlayback, isLocalPlayableMediaFile, playLocalMediaFile } from '@/utils/mediaPlayback'

// 原生滚动条宽度随系统变化，表头与可滚动列表使用同一内容宽度。
const tableRef = ref<HTMLElement | null>(null)
const scrollbarWidth = ref(0)
/** 测量列表的原生滚动条占位，使表头与列表项的右边缘对齐。 */
function measureScrollbar() {
  const list = tableRef.value?.querySelector<HTMLElement>('.file-list-container')
  scrollbarWidth.value = list ? list.offsetWidth - list.clientWidth : 0
}
useResizeObserver(tableRef, measureScrollbar)
onUpdated(measureScrollbar)

const FileRenameDialog = defineAsyncComponent(() => import('../dialog/FileRenameDialog.vue'))
const MediaInfoDialog = defineAsyncComponent(() => import('../dialog/MediaInfoDialog.vue'))
const ProgressDialog = defineAsyncComponent(() => import('../dialog/ProgressDialog.vue'))
const ReorganizeDialog = defineAsyncComponent(() => import('../dialog/ReorganizeDialog.vue'))
const ScrapeDialog = defineAsyncComponent(() => import('../dialog/ScrapeDialog.vue'))

// 国际化
const { t } = useI18n()
const { useProgressSSE } = useBackground()

// 显示器宽度
const display = useDisplay()

// 输入参数
const inProps = defineProps({
  icons: Object,
  endpoints: Object as PropType<EndPoints>,
  // Axios 实例是可调用函数，运行时 prop 类型需与其实际形态一致。
  axios: {
    type: Function as PropType<DataApiClient>,
    required: true,
  },
  refreshpending: Boolean,
  item: {
    type: Object as PropType<FileItem>,
    required: true,
  },
  sort: String,
  // 列表展示排序，由父组件持久化；排序只作用于已加载的当前目录，不重新请求。
  sortKey: {
    type: String as PropType<FileSortKey>,
    default: 'name',
  },
  sortOrder: {
    type: String as PropType<FileSortOrder>,
    default: 'asc',
  },
  showTree: Boolean,
  active: {
    type: Boolean,
    default: true,
  },
})

// 对外事件
const emit = defineEmits([
  'loading',
  'pathchanged',
  'refreshed',
  'filedeleted',
  'renamed',
  'items-updated',
  'switch-tree',
  'sort-change',
])

// 确认框
const createConfirm = useConfirm()

// 提示框
const $toast = useToast()

// 是否选择模式
const selectMode = ref(false)

// 是否正在加载
const loading = ref(true)

// 重命名loading
const renameLoading = ref(false)

// 识别进度文本
const progressText = ref(t('common.pleaseWait'))

// 识别进度
const progressValue = ref(0)

// 内容列表
const items = ref<FileItem[]>([])
const DIRECTORY_PAGE_SIZE = 200
const directoryPage = ref(0)
const hasMoreFiles = ref(false)
const loadingMoreFiles = ref(false)

// 过滤条件
const filter = ref('')

// 是否忽略大小写
const ignoreCase = ref(true)

// 完整目录直接本地筛选。分页目录单独保存匹配页，避免覆盖目录树和清空搜索后的续载位置。
const remoteFilter = computed(() => !!filter.value && (!directoryPage.value || hasMoreFiles.value))
const matches = ref<FileItem[]>([])
const matchPage = ref(0)
const hasMoreMatches = ref(false)
const canLoadMore = computed(() => (remoteFilter.value ? hasMoreMatches.value : hasMoreFiles.value))
const searchFailed = ref(false)
let filterTimer: ReturnType<typeof setTimeout> | undefined
let listController: AbortController | undefined

/** 服务端按完整名称匹配，只有 * 和 ? 是输入框支持的通配符。 */
function directoryKeyword(value: string) {
  const escaped = value.replaceAll('[', '[[]')
  return /[*?]/.test(value) ? escaped : '*' + escaped + '*'
}

// 新名称
const newName = ref('')

// 处理目录内所有文件
const renameAll = ref(false)

// 详情面板只保存文件身份，目录数据不因预览而替换。
const inspectedItem = ref<FileItem>()
const inspectorLoading = ref(false)
let inspectorRequestSeed = 0
const detailItem = computed(() => (isFile.value ? items.value[0] || inProps.item : inspectedItem.value))

// 当前操作项
const currentItem = ref<FileItem>()

// 选中的项目
const selected = ref<FileItem[]>([])

/** 生成文件项稳定键，用于去重和状态同步。 */
function getFileItemKey(item?: FileItem) {
  return [item?.storage ?? inProps.item.storage ?? '', item?.type ?? '', item?.path ?? ''].join('|')
}

/** 按存储、类型和路径去重文件项。 */
function dedupeFileItems(fileItems: FileItem[]) {
  const uniqueItems = new Map<string, FileItem>()
  fileItems.forEach(item => {
    uniqueItems.set(getFileItemKey(item), item)
  })

  return Array.from(uniqueItems.values())
}

/** 列表刷新后将选中项同步为最新文件对象。 */
function syncSelectedItems(nextItems: FileItem[] = items.value) {
  if (!selected.value.length) return

  const currentItemMap = new Map(nextItems.map(item => [getFileItemKey(item), item]))
  selected.value = dedupeFileItems(selected.value)
    .map(item => currentItemMap.get(getFileItemKey(item)))
    .filter((item): item is FileItem => !!item)
}

const selectedKeys = computed(() => new Set(selected.value.map(item => getFileItemKey(item))))

/** 判断文件项当前是否已选中。 */
function isSelected(item: FileItem) {
  return selectedKeys.value.has(getFileItemKey(item))
}

/** 更新单个文件项的选中状态。 */
function setItemSelected(item: FileItem, checked: boolean) {
  const itemKey = getFileItemKey(item)

  if (checked) {
    if (!selectedKeys.value.has(itemKey)) {
      selected.value = [...selected.value, item]
    }
    return
  }

  selected.value = selected.value.filter(selectedItem => getFileItemKey(selectedItem) !== itemKey)
}

// 选择模式下按住 Shift 连选，范围按筛选和排序后的显示顺序计算
const rangeSelection = useRangeSelection<FileItem>({
  items: () => displayItems.value,
  getKey: getFileItemKey,
  isSelected,
  setSelected: (fileItems, checked) => fileItems.forEach(fileItem => setItemSelected(fileItem, checked)),
})

// 识别结果
const nameTestResult = ref<Context>()

let renameDialogController: ReturnType<typeof openSharedDialog> | null = null
let progressDialogController: ReturnType<typeof openSharedDialog> | null = null

/** 打开共享进度弹窗并记录控制器，方便 SSE 更新文本和进度值。 */
function openProgressDialog(text = progressText.value, value = progressValue.value) {
  progressDialogController?.close()
  progressDialogController = openSharedDialog(ProgressDialog, { text, value }, {}, { closeOn: false })
}

/** 关闭当前共享进度弹窗。 */
function closeProgressDialog() {
  progressDialogController?.close()
  progressDialogController = null
}

/** 文件行操作菜单项；value 经 fileMenuAction 映射为实际操作，props 提供图标、颜色与点击处理。 */
interface FileDropdownItem {
  title: string
  value: number
  show: boolean
  props: {
    prependIcon: string
    color?: string
    click: (item: FileItem) => unknown
  }
}

const dropdownItems = ref<FileDropdownItem[]>([])

// 进度是否激活
const progressActive = ref(false)

/** 将 glob 模式转换为正则表达式。 */
function globToRegex(pattern: string, flags: string = ''): RegExp {
  const regexStr = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${regexStr}$`, flags)
}

// 通用过滤
const filteredItems = computed(() => {
  // 旧版服务端忽略 case_sensitive，区分大小写时还需在匹配页内复核。
  if (remoteFilter.value && ignoreCase.value) return matches.value
  const source = remoteFilter.value ? matches.value : items.value
  const filterValue = filter.value
  if (!filterValue) {
    return source
  }

  // 通配符模式
  if (filterValue.includes('*') || filterValue.includes('?')) {
    const flags = ignoreCase.value ? 'i' : ''
    const regex = globToRegex(filterValue, flags)
    return source.filter(item => regex.test(item.name ?? ''))
  }

  // 子字符串模式
  if (ignoreCase.value) {
    const lowerCaseFilter = filterValue.toLowerCase()
    return source.filter(item => (item.name ?? '').toLowerCase().includes(lowerCaseFilter))
  } else {
    return source.filter(item => (item.name ?? '').includes(filterValue))
  }
})

// 名称按自然顺序比较，`S01E2` 排在 `S01E10` 之前。
const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** 按当前列与方向比较；主键相同时始终按名称升序，保证顺序稳定。 */
function compareItems(a: FileItem, b: FileItem) {
  let primary: number
  if (inProps.sortKey === 'size') primary = (a.size ?? -1) - (b.size ?? -1)
  else if (inProps.sortKey === 'time') primary = (a.modify_time ?? 0) - (b.modify_time ?? 0)
  else primary = nameCollator.compare(a.name ?? '', b.name ?? '')
  if (inProps.sortOrder === 'desc') primary = -primary
  return primary || nameCollator.compare(a.name ?? '', b.name ?? '')
}

// 目录过滤，目录始终排在文件之前
const dirs = computed(() => filteredItems.value.filter(item => item.type === 'dir').sort(compareItems))

// 文件过滤
const files = computed(() => filteredItems.value.filter(item => item.type === 'file').sort(compareItems))

// 可排序的列及其首次点击时的默认方向：名称升序，大小与时间降序。
const sortColumns = computed<{ key: FileSortKey; title: string; defaultOrder: FileSortOrder }[]>(() => [
  { key: 'name', title: t('file.fileName'), defaultOrder: 'asc' },
  { key: 'size', title: t('file.size'), defaultOrder: 'desc' },
  { key: 'time', title: t('file.modifyTime'), defaultOrder: 'desc' },
])

/** 点击当前排序列切换方向，点击其他列按该列默认方向排序。 */
function changeSort(key: FileSortKey) {
  const column = sortColumns.value.find(item => item.key === key)
  const order: FileSortOrder =
    inProps.sortKey === key ? (inProps.sortOrder === 'asc' ? 'desc' : 'asc') : (column?.defaultOrder ?? 'asc')
  emit('sort-change', { key, order })
}

/** 列头的无障碍排序状态。 */
function getAriaSort(key: FileSortKey) {
  if (inProps.sortKey !== key) return 'none'
  return inProps.sortOrder === 'asc' ? 'ascending' : 'descending'
}

const activeSortTitle = computed(
  () => sortColumns.value.find(item => item.key === inProps.sortKey)?.title ?? t('file.fileName'),
)

// 虚拟列表数据，保持引用稳定，避免模板内联展开数组导致虚拟列表重算。
const displayItems = computed(() => [...dirs.value, ...files.value])
// 是否文件
const isFile = computed(() => inProps.item.type == 'file')

// 需要整理的文件项
const transferItems = ref<FileItem[]>([])

// 当前图片地址
const currentImgLink = ref('')

let imageRequestSeed = 0
// request seed 决定响应提交和内部 loading 归属；外部 loading 按非静默调用配对，重叠时也分别完成事件收口。
let listLoadingRequestSeed = 0
let listRequestSeed = 0

/** 释放当前图片预览使用的临时对象地址。 */
function revokeCurrentImgLink() {
  if (!currentImgLink.value) return

  URL.revokeObjectURL(currentImgLink.value)
  currentImgLink.value = ''
}

/** 调整选择模式。 */
function changeSelectMode() {
  if (selectMode.value) exitSelectMode()
  else selectMode.value = true
}

/** 退出多选模式。 */
function exitSelectMode() {
  selectMode.value = false
  selected.value = []
  rangeSelection.reset()
}

/** 调API加载文件夹内的内容。 */
async function list_files(context: KeepAliveRefreshContext = {}, append = false, filterChanged = false) {
  clearTimeout(filterTimer)
  const requestSeed = ++listRequestSeed
  listController?.abort()
  listController = new AbortController()
  const searching = remoteFilter.value
  const rows = searching ? matches : items
  const pageNumber = searching ? matchPage : directoryPage
  const more = searching ? hasMoreMatches : hasMoreFiles
  const silentRefresh = Boolean(context.silent && rows.value.length > 0)
  const page = append ? pageNumber.value + 1 : 1
  searchFailed.value = false
  // 主动刷新或文件变更会使原目录快照失效，清空搜索时需重新读取。
  if (searching && !append && !filterChanged) directoryPage.value = 0
  if (append) loadingMoreFiles.value = true

  if (!silentRefresh) {
    listLoadingRequestSeed = requestSeed
    loading.value = true
    emit('loading', true)
  }

  try {
    // 参数
    const url = inProps.endpoints?.list.url.replace(/{sort}/g, inProps.sort || 'name')

    const config: AxiosRequestConfig<FileItem> = {
      url,
      method: inProps.endpoints?.list.method || 'get',
      data: inProps.item,
      signal: listController.signal,
      params: {
        page,
        count: DIRECTORY_PAGE_SIZE,
        ...(searching ? { keyword: directoryKeyword(filter.value), case_sensitive: !ignoreCase.value } : {}),
      },
    }

    // 加载数据
    const data = (await inProps.axios.request<FileItem[], FileItem[]>(config)) ?? []
    if (requestSeed !== listRequestSeed) return

    rows.value = append ? dedupeFileItems([...rows.value, ...data]) : data
    pageNumber.value = page
    more.value = !isFile.value && data.length === DIRECTORY_PAGE_SIZE
    if (!searching) syncSelectedItems(items.value)
    else if (selected.value.length) {
      // 搜索只替换命中的选中项，保留跨关键词选择。
      const current = new Map(rows.value.map(item => [getFileItemKey(item), item]))
      selected.value = selected.value.map(item => current.get(getFileItemKey(item)) ?? item)
    }
    if (inspectedItem.value) {
      const updated = rows.value.find(item => getFileItemKey(item) === getFileItemKey(inspectedItem.value))
      inspectedItem.value = updated ? { ...inspectedItem.value, ...updated } : undefined
    }

    // 通知父组件文件列表更新
    if (!searching) {
      emit('items-updated', items.value)
      // 刷新后目录可能从完整列表变为分页列表，已输入的筛选条件也要覆盖新增条目。
      if (remoteFilter.value) await list_files({}, false, true)
    }
  } catch (error) {
    if (requestSeed !== listRequestSeed) return
    searchFailed.value = searching && !append
    console.error(error)
  } finally {
    if (!silentRefresh) {
      emit('loading', false)
      if (requestSeed === listLoadingRequestSeed) loading.value = false
    }
    if (requestSeed === listRequestSeed) loadingMoreFiles.value = false
  }
}

/** 用户主动续载当前目录，保持现有虚拟滚动与选择状态。 */
function loadMoreFiles() {
  if (canLoadMore.value && !loadingMoreFiles.value && !loading.value) void list_files({ silent: true }, true)
}

/** 请求删除文件项，由单项或批量操作分别决定反馈和刷新策略。 */
async function requestDeleteItem(item: FileItem) {
  const config: AxiosRequestConfig<FileItem> = {
    url: inProps.endpoints?.delete.url,
    method: inProps.endpoints?.delete.method || 'post',
    data: item,
    feedback: 'silent',
  }
  return inProps.axios.request<null>(config)
}

/** 删除项目。 */
async function deleteItem(item: FileItem, confirm: boolean = true) {
  if (confirm) {
    const confirmed = await createConfirm({
      title: t('common.confirm'),
      content: t('file.confirmFileDelete', {
        type: item.type === 'dir' ? t('file.directory') : t('file.file'),
        name: item.name,
      }),
    })
    if (!confirmed) return
  }

  // 加载中
  emit('loading', true)

  try {
    await requestDeleteItem(item)

    emit('filedeleted')
    await list_files()
    return true
  } catch (error) {
    console.error(error)
    $toast.error(error instanceof Error ? error.message : t('common.error'))
    return false
  } finally {
    emit('loading', false)
  }
}

/** 批量删除。 */
async function batchDelete() {
  if (!selected.value.length) return

  const confirmed = await createConfirm({
    title: t('common.confirm'),
    content: t('file.confirmBatchDelete', { count: selected.value.length }),
  })

  if (!confirmed) return

  // 显示进度条
  progressValue.value = 0
  openProgressDialog(progressText.value, progressValue.value)
  emit('loading', true)

  try {
    const selectedItems = dedupeFileItems(selected.value)
    const failedItems: FileItem[] = []

    // 删除选中的项目
    for (const [index, item] of selectedItems.entries()) {
      progressText.value = t('file.deleting', { name: item.name })
      progressValue.value = Math.round(((index + 1) / selectedItems.length) * 100)
      progressDialogController?.updateProps({ text: progressText.value, value: progressValue.value })
      try {
        await requestDeleteItem(item)
      } catch (error) {
        console.error(error)
        failedItems.push(item)
      }
    }

    if (failedItems.length) {
      selected.value = failedItems
      $toast.error(`${t('common.error')}: ${failedItems.map(item => item.name).join(', ')}`)
    } else {
      exitSelectMode()
    }
  } finally {
    // 关闭进度条
    closeProgressDialog()

    // 重新加载
    try {
      await list_files({ silent: true })
    } finally {
      emit('loading', false)
    }
  }
}

/** 切换路径。 */
function changePath(item: FileItem) {
  emit('pathchanged', normalizeItem(item))
}

/** 点击列表项。 */
function listItemClick(item: FileItem, event?: MouseEvent | KeyboardEvent) {
  if (selectMode.value) {
    rangeSelection.select(item, !isSelected(item), !!event?.shiftKey)
    return false
  }
  if (item.type === 'dir') changePath(item)
  else inspectItem(item)
}

/** 新窗口中下载文件。 */
async function download(item: FileItem) {
  const url = inProps.endpoints?.download.url
  // 下载文件
  const config: AxiosRequestConfig<FileItem> = {
    url,
    method: inProps.endpoints?.download.method || 'post',
    data: item,
    responseType: 'blob',
  }
  // 加载数据
  const result: Blob = await inProps.axios.request<Blob, Blob>(config)
  if (result) {
    const downloadUrl = URL.createObjectURL(result)
    window.open(downloadUrl, '_blank')
    setTimeout(() => {
      URL.revokeObjectURL(downloadUrl)
    }, 60000)
  }
}

/** 获取图片地址。 */
async function getImgLink(item: FileItem) {
  const requestSeed = ++imageRequestSeed
  const url = inProps.endpoints?.image.url
  // 下载文件
  const config: AxiosRequestConfig<FileItem> = {
    url,
    method: inProps.endpoints?.image.method || 'post',
    data: item,
    responseType: 'blob',
  }
  // 加载二进制数据
  const result: Blob = await inProps.axios.request<Blob, Blob>(config)
  if (result && requestSeed === imageRequestSeed) {
    // 创建图片地址
    revokeCurrentImgLink()
    currentImgLink.value = URL.createObjectURL(result)
  }
}

/** 路径使用后端返回值；兼容仅返回名称的存储，不修改列表对象。 */
function normalizeItem(item: FileItem): FileItem {
  return {
    ...item,
    path:
      item.path && (item.path !== inProps.item.path || inProps.item.type === 'file')
        ? item.path
        : (inProps.item.path || '/') + item.name + (item.type === 'dir' ? '/' : ''),
  }
}

/** 预览保留目录列表与滚动位置，详情请求以身份和代次隔离迟到响应。 */
async function inspectItem(item: FileItem) {
  const normalized = normalizeItem(item)
  const seed = ++inspectorRequestSeed
  inspectedItem.value = normalized
  inspectorLoading.value = true
  try {
    const data = await inProps.axios.request<FileItem[]>({
      url: inProps.endpoints?.list.url.replace(/{sort}/g, inProps.sort || 'name'),
      method: inProps.endpoints?.list.method || 'post',
      data: normalized,
    })
    if (seed === inspectorRequestSeed && data?.[0]) inspectedItem.value = { ...normalized, ...data[0] }
  } catch (error) {
    console.error(error)
  } finally {
    if (seed === inspectorRequestSeed) inspectorLoading.value = false
  }
}

/** 关闭预览后取消响应提交并释放临时图片，目录浏览状态保持不变。 */
function closeInspector() {
  inspectorRequestSeed += 1
  inspectorLoading.value = false
  inspectedItem.value = undefined
  imageRequestSeed += 1
  revokeCurrentImgLink()
}

/** 移动端操作入口复用详情面板；目录直接展示自身信息，避免将子项作为目录详情。 */
function openActions(item: FileItem) {
  if (item.type === 'file') void inspectItem(item)
  else {
    closeInspector()
    inspectedItem.value = normalizeItem(item)
  }
}

/** 单项入口共用原业务方法，移动详情先关闭，确认与失败反馈继续由原流程负责。 */
function runAction(action: FileAction, item: FileItem) {
  const target = normalizeItem(item)
  if (action === 'play') {
    closeInspector()
    void playMediaFile(target)
    return
  }
  if (display.smAndDown.value) closeInspector()
  if (action === 'recognize') void recognize(target.path || '')
  else if (action === 'scrape') showScrape(target)
  else if (action === 'rename') showRenmae(target)
  else if (action === 'reorganize') showTransfer(target)
  else if (action === 'download') void download(target)
  else void deleteItem(target)
}

/** 先关闭当前文件详情，再让已协商的 iOS 播放器打开这一个文件。 */
async function playMediaFile(item: FileItem) {
  try {
    await playLocalMediaFile(item, item.name)
  } catch (error) {
    console.error(error)
    $toast.error(getApiBusinessErrorMessage(error) || t('file.playbackFailed'))
  }
}

/** 将原菜单业务枚举转换为详情面板共用的动作，不以菜单位置识别操作。 */
function fileMenuAction(value: number): FileAction {
  if (value === 0) return 'play'
  if (value === 1) return 'recognize'
  if (value === 2) return 'scrape'
  if (value === 3) return 'rename'
  if (value === 4) return 'reorganize'
  return 'delete'
}

/** 普通菜单只在 App 已协商播放器且当前项可读时显示播放命令。 */
function isFileMenuItemVisible(menu: FileDropdownItem, item: FileItem) {
  return menu.value !== 0 || (canUseNativeMediaPlayback() && isLocalPlayableMediaFile(item))
}

/** 按当前文件过滤菜单，避免列表模板在循环节点上混用条件指令。 */
function getVisibleFileMenuItems(item: FileItem) {
  return dropdownItems.value.filter(menu => isFileMenuItemVisible(menu, item))
}

/** 文件与目录共用原操作；移动三点原本是详情入口，保持该功能独立存在。 */
function nativeFileMenu(item: FileItem): NativeCardMenuBinding {
  return {
    key: item.path ? JSON.stringify([item.storage ?? inProps.item.storage, item.type, item.path]) : undefined,
    title: item.name,
    available: () => inProps.active && !selectMode.value,
    items: () => [
      ...dropdownItems.value.map(menu =>
        nativeCardAction(menu.value, {
          title: menu.title,
          icon: menu.props.prependIcon,
          color: menu.props.color,
          visible: isFileMenuItemVisible(menu, item),
          invoke: () => runAction(fileMenuAction(menu.value), item),
        }),
      ),
      nativeCardAction('download', {
        title: t('file.download'),
        icon: 'mdi-download',
        visible: item.type === 'file',
        invoke: () => runAction('download', item),
      }),
    ],
  }
}

/** 全选仅针对当前筛选结果；隐藏的已选项保留，取消全选不误清除其它选择。 */
function toggleSelectAll() {
  const allSelected = displayItems.value.length > 0 && displayItems.value.every(isSelected)
  displayItems.value.forEach(item => setItemSelected(item, !allSelected))
}

/** 列表时间列优先保持固定宽度，移动端仅展示本地日期。 */
function formatDate(timestamp?: number) {
  return timestamp ? dayjs(timestamp * 1000).format('YYYY-MM-DD') : '—'
}

/** 显示重命名弹窗。 */
function showRenmae(item: FileItem) {
  currentItem.value = normalizeItem(item)
  newName.value = item.name
  renameAll.value = false
  openRenameDialog()
}

/** 打开共享重命名弹窗，并双向同步当前文件名和递归选项。 */
function openRenameDialog() {
  renameDialogController = openSharedDialog(
    FileRenameDialog,
    {
      item: currentItem.value,
      loading: renameLoading.value,
      name: newName.value,
      recursive: renameAll.value,
    },
    {
      'auto-name': get_recommend_name,
      rename,
      'update:name': (value: string) => {
        newName.value = value
        renameDialogController?.updateProps({ name: value })
      },
      'update:recursive': (value: boolean) => {
        renameAll.value = value
        renameDialogController?.updateProps({ recursive: value })
      },
    },
    { closeOn: ['close'] },
  )
}

/** 调用API获取新名称。 */
async function get_recommend_name() {
  renameLoading.value = true
  renameDialogController?.updateProps({ loading: true })
  try {
    const result = await api.get<{ name: string }>('transfer/name', {
      params: {
        path: currentItem.value?.path,
        filetype: currentItem.value?.type ?? 'file',
      },
    })
    newName.value = result.name
  } catch (error) {
    console.error(error)
  }
  renameLoading.value = false
  renameDialogController?.updateProps({ loading: false, name: newName.value })
}

/** 仅在后端确认成功后关闭编辑弹窗并通知刷新；失败时保留输入以便重试。 */
async function rename() {
  emit('loading', true)
  const recursive = renameAll.value

  // 显示进度条
  progressValue.value = 0
  if (recursive) {
    progressText.value = t('file.renamingAll', { path: currentItem.value?.path })
  } else {
    progressText.value = t('file.renaming', { name: currentItem.value?.name })
  }
  openProgressDialog(progressText.value, progressValue.value)
  if (recursive) {
    startLoadingProgress()
  }

  try {
    let url = inProps.endpoints?.rename.url.replace(/{newname}/g, encodeURIComponent(newName.value))
    if (recursive) url += '&recursive=true'

    const config: AxiosRequestConfig<FileItem> = {
      url,
      method: inProps.endpoints?.rename.method || 'post',
      data: currentItem.value,
      feedback: 'silent',
    }
    await inProps.axios.request<null>(config)

    newName.value = ''
    renameAll.value = false
    renameDialogController?.close()
    renameDialogController = null
    emit('renamed')
  } catch (error) {
    console.error(error)
    $toast.error(error instanceof Error ? error.message : t('common.error'))
  } finally {
    if (recursive) stopLoadingProgress()
    closeProgressDialog()
    emit('loading', false)
  }
}

/** 显示整理对话框。 */
function showTransfer(item: FileItem) {
  transferItems.value = [item]
  openTransferDialog()
}

/** 显示批量整理对话框。 */
function showBatchTransfer() {
  transferItems.value = dedupeFileItems(selected.value)
  openTransferDialog()
}

/** 整理完成。 */
function transferDone() {
  exitSelectMode()
  list_files()
}

/** 打开共享文件整理弹窗，整理完成后刷新当前目录。 */
function openTransferDialog() {
  openSharedDialog(
    ReorganizeDialog,
    {
      items: transferItems.value,
      target_storage: inProps.item.storage,
    },
    {
      done: transferDone,
      close: transferDone,
    },
    { closeOn: ['close', 'done'] },
  )
}

/** 将文件修改时间（timestape）转换为本地时间。 */
function formatTime(timestape: number) {
  return dayjs(timestape * 1000).format('YYYY-MM-DD HH:mm')
}

/** 切换文件树显示。 */
function switchFileTree(state: boolean) {
  emit('switch-tree', state)
}

// 输入发生变化立即废弃旧请求，防止在防抖期间提交上一关键词或目录的分页。
let changingDirectory = false
watch(
  [filter, ignoreCase],
  ([value], [previous]) => {
    if (!value && !previous) return
    clearTimeout(filterTimer)
    if (directoryPage.value && !hasMoreFiles.value) return

    listLoadingRequestSeed = ++listRequestSeed
    listController?.abort()
    closeInspector()
    matches.value = []
    matchPage.value = 0
    hasMoreMatches.value = false
    loadingMoreFiles.value = false
    searchFailed.value = false
    loading.value = remoteFilter.value
    if (changingDirectory) return
    if (remoteFilter.value) {
      filterTimer = setTimeout(() => void list_files({}, false, true), 250)
    } else if (!directoryPage.value) {
      void list_files()
    }
  },
  { flush: 'sync' },
)

// 监听refreshPending变化
watch(
  () => inProps.refreshpending,
  async () => {
    if (inProps.refreshpending) {
      await list_files()
      emit('refreshed')
    }
  },
)

// 监听item变化
watch(
  () => inProps.item,
  async () => {
    // 切换目录使旧详情请求失效，防止将旧文件显示在新目录。
    closeInspector()
    // 清空列表
    changingDirectory = true
    filter.value = ''
    changingDirectory = false
    directoryPage.value = 0
    hasMoreFiles.value = false
    items.value = []
    selected.value = []
    // 关闭弹窗
    nameTestResult.value = undefined
    // 重置菜单
    dropdownItems.value = [
      {
        title: t('file.play'),
        value: 0,
        show: true,
        props: {
          prependIcon: 'mdi-play',
          click: playMediaFile,
        },
      },
      {
        title: t('file.recognize'),
        value: 1,
        show: true,
        props: {
          prependIcon: 'mdi-text-recognition',
          click: (_item: FileItem) => {
            recognize(_item.path || '')
          },
        },
      },
      {
        title: t('file.scrape'),
        value: 2,
        show: true,
        props: {
          prependIcon: 'mdi-image-text',
          click: (_item: FileItem) => {
            showScrape(_item)
          },
        },
      },
      {
        title: t('file.rename'),
        value: 3,
        show: true,
        props: {
          prependIcon: 'mdi-rename',
          click: showRenmae,
        },
      },
      {
        title: t('file.reorganize'),
        value: 4,
        show: true,
        props: {
          prependIcon: 'mdi-folder-arrow-right',
          click: showTransfer,
        },
      },
      {
        title: t('common.delete'),
        value: 5,
        show: true,
        props: {
          prependIcon: 'mdi-delete-outline',
          color: 'error',
          click: deleteItem,
        },
      },
    ]
    await list_files()
  },
  { immediate: true },
)

/** 调用API识别。 */
async function recognize(path: string) {
  try {
    // 显示进度条
    progressText.value = t('file.recognizing', { path })
    progressValue.value = 0
    openProgressDialog(progressText.value, progressValue.value)
    nameTestResult.value = await api.get('media/recognize_file', {
      params: {
        path,
      },
    })
    // 关闭进度条
    closeProgressDialog()
    if (!nameTestResult.value) $toast.error(t('file.recognizeFailed', { path }))
    if (nameTestResult.value?.meta_info?.name || nameTestResult.value?.meta_info?.title) {
      openSharedDialog(MediaInfoDialog, { context: nameTestResult.value }, {}, { closeOn: ['close'] })
    }
  } catch (error) {
    closeProgressDialog()
    console.error(error)
  }
}

/** 调用 API 按请求级媒体条件刮削单个文件项。 */
async function scrape(item: FileItem, options: ManualScrapeOptions, silent = false) {
  try {
    progressText.value = t('file.scraping', { path: item.path })
    progressDialogController?.updateProps({ text: progressText.value })

    await api.post<null>(`media/scrape/${inProps.item.storage}`, item, {
      params: options,
      feedback: 'silent',
    })

    if (!silent) $toast.success(t('file.scrapeCompleted', { path: item.path }))
  } catch (error) {
    console.error(error)
    if (!silent) $toast.error(error instanceof Error ? error.message : t('common.error'))
    throw error
  }
}

/** 按同一媒体条件依次刮削选中的文件项。 */
async function scrapeItems(itemsToScrape: FileItem[], options: ManualScrapeOptions) {
  const normalizedItems = dedupeFileItems(itemsToScrape)
  if (!normalizedItems.length) return

  progressText.value = t('file.scraping', { path: normalizedItems[0].path })
  progressValue.value = 0
  openProgressDialog(progressText.value, progressValue.value)
  const failedItems: FileItem[] = []
  try {
    for (const [index, item] of normalizedItems.entries()) {
      try {
        await scrape(item, options, true)
        $toast.success(t('file.scrapeCompleted', { path: item.path }))
      } catch {
        failedItems.push(item)
      }
      progressValue.value = Math.round(((index + 1) / normalizedItems.length) * 100)
      progressDialogController?.updateProps({ value: progressValue.value })
    }
    if (failedItems.length) {
      $toast.error(`${t('common.error')}: ${failedItems.map(item => item.name).join(', ')}`)
    }
  } finally {
    closeProgressDialog()
    if (selectMode.value) exitSelectMode()
    list_files({ silent: true })
  }
}

/** 打开单项手动刮削弹窗。 */
function showScrape(item: FileItem) {
  openScrapeDialog([item])
}

/** 打开批量手动刮削弹窗。 */
function showBatchScrape() {
  openScrapeDialog(dedupeFileItems(selected.value))
}

/** 打开手动刮削弹窗，并将确认结果交给文件列表执行。 */
function openScrapeDialog(itemsToScrape: FileItem[]) {
  if (!itemsToScrape.length) return
  openSharedDialog(
    ScrapeDialog,
    { items: itemsToScrape },
    {
      scrape: (options: ManualScrapeOptions) => scrapeItems(itemsToScrape, options),
    },
    { closeOn: ['close', 'scrape'] },
  )
}

/** 进度SSE消息处理函数。 */
function handleProgressMessage(event: MessageEvent) {
  const progress = JSON.parse(event.data)
  if (progress) {
    progressText.value = progress.text_i18n || progress.text
    progressValue.value = progress.value
    progressDialogController?.updateProps({ text: progressText.value, value: progressValue.value })
  }
}

// 使用进度SSE连接
const progressSSE = useProgressSSE(
  `${import.meta.env.VITE_API_BASE_URL}system/progress/batchrename`,
  handleProgressMessage,
  'file-batch-rename-progress',
  progressActive,
)

/** 使用SSE监听加载进度。 */
function startLoadingProgress() {
  progressText.value = t('common.pleaseWait')
  progressActive.value = true
  progressSSE.start()
}

/** 停止监听加载进度。 */
function stopLoadingProgress() {
  progressActive.value = false
  progressSSE.stop()
}

watch(
  () => detailItem.value,
  async item => {
    imageRequestSeed += 1
    revokeCurrentImgLink()
    if (item?.type === 'file' && /\.(png|jpe?g|gif|bmp|webp)$/i.test(item.path || '')) await getImgLink(item)
  },
  { immediate: true },
)

useKeepAliveRefresh(list_files, {
  active: computed(() => inProps.active),
})

onUnmounted(() => {
  inspectorRequestSeed += 1
  imageRequestSeed += 1
  listLoadingRequestSeed = ++listRequestSeed
  clearTimeout(filterTimer)
  listController?.abort()
  revokeCurrentImgLink()
  stopLoadingProgress()
  closeProgressDialog()
  renameDialogController?.close()
})
/** 窄屏排序菜单保留原列顺序、选中列方向和原排序事件。 */
const nativeSortMenu = computed<NativeStandaloneMenuBinding>(() => ({
  key: 'file-sort',
  title: t('file.sort'),
  items: action =>
    sortColumns.value.map(column =>
      action(column.key, {
        title: column.title,
        selected: inProps.sortKey === column.key,
        icon:
          inProps.sortKey === column.key
            ? inProps.sortOrder === 'asc'
              ? 'mdi-arrow-up'
              : 'mdi-arrow-down'
            : undefined,
        invoke: () => changeSort(column.key),
      }),
    ),
}))
</script>

<template>
  <div class="file-list">
    <div class="file-list__toolbar">
      <VBtn
        variant="outlined"
        color="on-surface"
        class="file-list__tree"
        :aria-label="t('file.directoryTree')"
        :aria-pressed="showTree"
        @click="switchFileTree(!showTree)"
      >
        <VIcon icon="mdi-file-tree-outline" /><span>{{ t('file.directoryTree') }}</span>
      </VBtn>
      <div v-if="!isFile" class="file-list__filter file-list__search search-input-wrapper">
        <VIcon icon="mdi-magnify" size="18" class="search-input-icon" />
        <input
          class="search-native-input"
          v-model="filter"
          :placeholder="t('file.currentDirectoryFilter')"
          :aria-label="t('file.currentDirectoryFilter')"
          type="search"
        />
      </div>
      <div v-else class="file-list__filter" />
      <IconBtn
        v-if="!isFile"
        variant="outlined"
        :aria-label="t('file.ignoreCase')"
        :aria-pressed="ignoreCase"
        @click="ignoreCase = !ignoreCase"
        ><VIcon icon="mdi-format-letter-case" :color="ignoreCase ? 'primary' : undefined"
      /></IconBtn>
      <VBtn
        v-if="!isFile"
        variant="outlined"
        color="on-surface"
        :aria-pressed="selectMode"
        :aria-label="t('file.select')"
        @click="changeSelectMode"
        ><VIcon :icon="selectMode ? 'mdi-selection-remove' : 'mdi-select'" /><span class="file-list__select-label">{{
          t(selectMode ? 'file.finishSelection' : 'file.select')
        }}</span></VBtn
      >
    </div>
    <div v-if="selectMode" class="file-list__selection">
      <VBtn variant="text" @click="toggleSelectAll">{{ t('file.selectAll') }}</VBtn>
      <span class="num">{{ t('file.selectedItems', { count: selected.length }) }}</span>
      <div class="file-list__batch">
        <IconBtn :disabled="!selected.length" :aria-label="t('file.scrape')" @click="showBatchScrape"
          ><VIcon icon="mdi-image-text"
        /></IconBtn>
        <IconBtn :disabled="!selected.length" :aria-label="t('file.reorganize')" @click="showBatchTransfer"
          ><VIcon icon="mdi-folder-arrow-right"
        /></IconBtn>
        <IconBtn :disabled="!selected.length" :aria-label="t('common.delete')" @click="batchDelete"
          ><VIcon icon="mdi-delete-outline" color="error"
        /></IconBtn>
      </div>
    </div>
    <div
      class="file-list__content"
      :class="{ 'file-list__content--detail': detailItem && display.mdAndUp.value, 'file-list__content--file': isFile }"
    >
      <div
        v-if="!isFile"
        ref="tableRef"
        class="file-list__table"
        :style="{ '--file-scrollbar-width': `${scrollbarWidth}px` }"
      >
        <!-- 列头即排序入口；窄屏只有一列，改为排序菜单。 -->
        <div class="file-list__columns" role="row">
          <template v-if="display.smAndDown.value">
            <span role="columnheader" :aria-sort="getAriaSort(inProps.sortKey)">
              <VMenu location="bottom start" :native-menu="nativeSortMenu">
                <template #activator="{ props: menuProps }">
                  <button v-bind="menuProps" type="button" class="file-list__sort file-list__sort--active">
                    {{ activeSortTitle }}
                    <VIcon :icon="inProps.sortOrder === 'asc' ? 'mdi-arrow-up' : 'mdi-arrow-down'" size="14" />
                  </button>
                </template>
                <VList density="compact">
                  <VListItem
                    v-for="column in sortColumns"
                    :key="column.key"
                    :title="column.title"
                    :active="inProps.sortKey === column.key"
                    @click="changeSort(column.key)"
                  >
                    <template v-if="inProps.sortKey === column.key" #append>
                      <VIcon :icon="inProps.sortOrder === 'asc' ? 'mdi-arrow-up' : 'mdi-arrow-down'" size="16" />
                    </template>
                  </VListItem>
                </VList>
              </VMenu>
            </span>
          </template>
          <template v-else>
            <span
              v-for="column in sortColumns"
              :key="column.key"
              role="columnheader"
              :aria-sort="getAriaSort(column.key)"
            >
              <button
                type="button"
                class="file-list__sort"
                :class="{ 'file-list__sort--active': inProps.sortKey === column.key }"
                @click="changeSort(column.key)"
              >
                {{ column.title }}
                <VIcon
                  class="file-list__sort-icon"
                  :icon="
                    inProps.sortKey === column.key && inProps.sortOrder === 'asc' ? 'mdi-arrow-up' : 'mdi-arrow-down'
                  "
                  size="14"
                />
              </button>
            </span>
          </template>
          <span />
        </div>
        <LoadingBanner v-if="loading" />
        <div v-else-if="searchFailed" class="file-list__empty">
          <VBtn variant="text" @click="list_files()">{{ t('common.retry') }}</VBtn>
        </div>
        <VVirtualScroll
          v-else-if="displayItems.length"
          :items="displayItems"
          :item-height="display.mdAndUp.value ? 58 : 64"
          class="file-list-container"
          role="list"
          :aria-label="t('navItems.fileManager')"
        >
          <template #default="{ item }">
            <VListItem
              v-native-card-menu="nativeFileMenu(item)"
              class="file-row"
              :class="{
                'file-row--active': isSelected(item) || getFileItemKey(inspectedItem) === getFileItemKey(item),
              }"
              role="listitem"
              tabindex="0"
              @click="listItemClick(item, $event)"
              @mousedown.shift.prevent
            >
              <div class="file-row__name">
                <VCheckbox
                  v-if="selectMode"
                  :model-value="isSelected(item)"
                  :aria-label="item.name"
                  hide-details
                  density="compact"
                  @update:model-value="rangeSelection.selectFromCheckbox(item, !!$event)"
                  @click.stop="rangeSelection.onCheckboxClick"
                  @input="rangeSelection.onCheckboxInput(item, $event)"
                  @keydown.enter.stop
                  @keydown.space.stop
                />
                <VIcon
                  v-else
                  :icon="
                    item.type === 'dir'
                      ? 'mdi-folder'
                      : icons?.[item.extension?.toLowerCase() || ''] || 'mdi-file-outline'
                  "
                  :color="item.type === 'dir' ? 'primary' : undefined"
                  size="24"
                />
                <!-- 移动端把大小与时间收进文件名下方，文件名可占满整行宽度。 -->
                <div class="file-row__label">
                  <span v-tail-ellipsis="item.name" class="file-row__filename" :title="item.name" />
                  <small v-if="display.smAndDown.value" class="file-row__meta">{{
                    [
                      typeof item.size === 'number' &&
                      Number.isFinite(item.size) &&
                      item.size >= 0 &&
                      item.type !== 'dir'
                        ? formatBytes(item.size)
                        : '',
                      formatDate(item.modify_time),
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  }}</small>
                </div>
              </div>
              <span class="file-row__size num">{{
                typeof item.size === 'number' && Number.isFinite(item.size) && item.size >= 0
                  ? formatBytes(item.size)
                  : ''
              }}</span>
              <span class="file-row__time num" :title="item.modify_time ? formatTime(item.modify_time) : undefined">{{
                display.mdAndUp.value && item.modify_time ? formatTime(item.modify_time) : formatDate(item.modify_time)
              }}</span>
              <template #append>
                <IconBtn
                  v-if="display.smAndDown.value && !selectMode"
                  :aria-label="t('file.actionsFor', { name: item.name })"
                  @click.stop="openActions(item)"
                  ><VIcon icon="mdi-dots-horizontal"
                /></IconBtn>
                <VMenu v-else-if="!selectMode">
                  <template #activator="{ props }"
                    ><IconBtn
                      v-bind="props"
                      data-native-card-menu-trigger
                      :aria-label="t('file.actionsFor', { name: item.name })"
                      @click.stop
                      ><VIcon icon="mdi-dots-horizontal" /></IconBtn
                  ></template>
                  <VList
                    ><VListItem
                      v-for="menu in getVisibleFileMenuItems(item)"
                      :key="menu.value"
                      :title="menu.title"
                      :prepend-icon="menu.props.prependIcon"
                      :base-color="menu.props.color"
                      @click="runAction(fileMenuAction(menu.value), item)" />
                    <VListItem
                      v-if="item.type === 'file'"
                      :title="t('file.download')"
                      prepend-icon="mdi-download"
                      @click="runAction('download', item)"
                  /></VList>
                </VMenu>
              </template>
            </VListItem>
          </template>
        </VVirtualScroll>
        <div v-else class="file-list__empty">
          <VIcon icon="mdi-folder-open-outline" size="40" />
          <p>{{ t(filter ? 'file.noFiles' : 'file.emptyDirectory') }}</p>
        </div>
        <div v-if="canLoadMore && !loading" class="d-flex align-center justify-space-between pa-2 gap-2">
          <span class="text-caption num"
            >{{ t('common.loadedCount', { count: remoteFilter ? matches.length : items.length }) }} ·
            {{ t('file.partialListing') }}</span
          >
          <VBtn variant="text" :loading="loadingMoreFiles" @click="loadMoreFiles">{{ t('common.loadMore') }}</VBtn>
        </div>
      </div>
      <FileDetails
        v-if="detailItem && (display.mdAndUp.value || isFile)"
        class="file-list__inspector"
        :item="detailItem"
        :image-url="currentImgLink"
        :loading="inspectorLoading"
        @action="runAction"
        @close="
          isFile
            ? emit('pathchanged', {
                ...inProps.item,
                type: 'dir',
                path: (inProps.item.path || '').replace(/[^/]+$/, ''),
                name: '',
              })
            : closeInspector()
        "
      />
    </div>
    <VDialog
      :model-value="Boolean(detailItem && display.smAndDown.value && !isFile)"
      class="file-preview-sheet"
      content-class="file-browser-sheet"
      max-width="600"
      scrollable
      @update:model-value="!$event && closeInspector()"
    >
      <VCard class="file-browser-sheet__surface"
        ><FileDetails
          v-if="detailItem"
          :item="detailItem"
          :image-url="currentImgLink"
          :loading="inspectorLoading"
          @action="runAction"
          @close="closeInspector"
      /></VCard>
    </VDialog>
  </div>
</template>
<style scoped lang="scss">
.file-list {
  container-type: inline-size;
  container-name: file-list;
  display: flex;
  flex-direction: column;
  min-block-size: 0;
  min-inline-size: 0;
  block-size: 100%;
}
.file-list__toolbar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.5rem;
  padding-block-end: 0.625rem;
}
.file-list__toolbar :deep(.v-btn) {
  min-block-size: 2rem;
  block-size: 2rem;
  border-color: var(--app-grouped-list-separator-color);
  border-radius: var(--app-control-radius);
  letter-spacing: 0;
}
.file-list__tree {
  gap: 0.5rem;
}
.file-list__filter {
  flex: 1;
  min-inline-size: 0;
}
.file-list__search {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  block-size: 2rem;
  padding-inline: 0.75rem;
  border-radius: var(--app-search-input-radius);
  background: var(--app-search-input-background);
  color: var(--mp-muted-fg);
}
.file-list__search input {
  flex: 1;
  min-inline-size: 0;
  inline-size: 100%;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--mp-fg);
  font-size: var(--mp-text-subbody);
}
.file-list__search input::placeholder {
  color: var(--mp-muted-fg);
}
.file-list__search:focus-within {
  box-shadow: inset 0 0 0 1px rgb(var(--v-theme-primary)) !important;
}
.file-list__selection {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.5rem;
  border-block-end: 1px solid var(--app-grouped-list-separator-color);
  padding-block: 0.25rem;
}
.file-list__batch {
  margin-inline-start: auto;
  display: flex;
}
.file-list__content {
  display: flex;
  flex: 1;
  min-block-size: 0;
  min-inline-size: 0;
  overflow: hidden;
}
.file-list__table {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-inline-size: 0;
  min-block-size: 0;
}
.file-list__columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 6rem 10rem 2.75rem;
  // Safari 的 flex-basis 不会建立确定的网格块高度，需显式约束行尺寸。
  block-size: 2rem;
  min-block-size: 2rem;
  grid-template-rows: minmax(0, 1fr);
  align-items: center;
  align-content: center;
  flex: 0 0 2rem;
  margin-inline-end: var(--file-scrollbar-width, 0px);
  padding-inline: 1rem 0.5rem;
  gap: 1rem;
  font-size: var(--mp-text-caption);
  // 表头不铺底色，只用分隔线与弱化文字区分；玻璃主题下整条底色会显得过曝。
  border-block-end: 1px solid var(--mp-list-row-divider);
}
.file-list__sort {
  display: inline-flex;
  max-inline-size: 100%;
  align-items: center;
  padding: 0;
  border: 0;
  background: none;
  color: var(--mp-muted-fg);
  cursor: pointer;
  font: inherit;
  font-weight: 500;
  gap: 0.2rem;
  letter-spacing: 0.02em;
}
.file-list__sort:hover,
.file-list__sort:focus-visible,
.file-list__sort--active {
  color: var(--mp-fg);
}
// 非当前列的箭头只在悬停时提示可排序。
.file-list__sort-icon {
  opacity: 0;
  transition: opacity 120ms ease;
}
.file-list__sort--active .file-list__sort-icon,
.file-list__sort:hover .file-list__sort-icon,
.file-list__sort:focus-visible .file-list__sort-icon {
  opacity: 1;
}
.file-list__sort:not(.file-list__sort--active):hover .file-list__sort-icon {
  opacity: 0.45;
}
.file-list-container {
  flex: 1;
  min-block-size: 0;
  overflow: auto;
  padding-block-end: var(--file-list-fab-clearance, 0px);
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  border-radius: 0;
}
.file-row {
  min-block-size: 3.625rem;
  padding-inline: 1rem 0.5rem;
  border-block-end: 1px solid var(--mp-list-row-divider);
  border-radius: 0;
  display: grid;
  align-items: center;
  cursor: pointer;
}
.file-row :deep(.v-list-item__content) {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 6rem 10rem;
  align-items: center;
  gap: 1rem;
}
.file-row :deep(.v-list-item__append) {
  flex: 0 0 auto;
  inline-size: 2.75rem;
  margin-inline-start: 1rem;
  justify-content: center;
}
.file-row :deep(.v-list-item__append .v-btn) {
  flex: 0 0 auto;
  min-inline-size: 2.75rem;
  inline-size: 2.75rem;
  block-size: 2.75rem;
  padding: 0;
}
// 触屏点按不能遗留 Vuetify 的 hover 遮罩；选中与键盘焦点由行本身明确绘制。
.file-row :deep(.v-list-item__overlay) {
  opacity: 0 !important;
}
.file-row:focus-visible {
  border-radius: 0.75rem;
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}
.file-row--active {
  border-block-end-color: transparent;
  border-radius: 0.75rem;
  background: var(--app-grouped-list-active-background);
}
@media (hover: hover) and (pointer: fine) {
  .file-row:hover:not(.file-row--active) {
    border-radius: 0.75rem;
    background: var(--mp-list-row-hover);
  }
}
.file-row__name {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-inline-size: 0;
}
.file-row__label {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
}
.file-row__filename {
  font-size: var(--mp-text-body);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
// 溢出时由 vTailEllipsis 拆成主体与尾部：主体省略，尾部（扩展名）固定可见。
.file-row__filename.is-split {
  display: flex;
  min-inline-size: 0;
}
.file-row__filename.is-split :deep(.tail-ellipsis__head) {
  overflow: hidden;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.file-row__filename.is-split :deep(.tail-ellipsis__tail) {
  flex: 0 0 auto;
  white-space: pre;
}
.file-row__name :deep(.v-input) {
  flex: 0 0 auto;
}
.file-row__size,
.file-row__time {
  font-size: var(--mp-text-body);
  color: var(--mp-muted-fg);
}
.file-list__inspector {
  flex: 0 0 32%;
  min-inline-size: 16rem;
  border-inline-start: 1px solid var(--mp-list-row-divider);
}
.file-list__content--file .file-list__inspector {
  flex: 1;
  max-inline-size: 48rem;
  margin-inline: auto;
  border-inline-start: 0;
}
.file-list__empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--mp-muted-fg);
}
@container file-list (width < 900px) {
  .file-list__content--detail .file-row :deep(.v-list-item__content) {
    grid-template-columns: minmax(0, 1fr) 5rem;
  }
  .file-list__content--detail .file-list__columns {
    grid-template-columns: minmax(0, 1fr) 5rem 2.75rem;
  }
  .file-list__content--detail .file-row__time,
  .file-list__content--detail .file-list__columns > span:nth-child(3) {
    display: none;
  }
}
@media (width < 960px) {
  .file-list__toolbar {
    flex-wrap: nowrap;
    gap: 0.375rem;
    padding-block-end: 0.5rem;
  }
  .file-list__filter {
    flex: 1;
  }
  .file-list__toolbar :deep(.v-btn) {
    min-inline-size: 2rem;
    inline-size: 2rem;
    padding-inline: 0;
  }
  .file-list__tree,
  .file-list__select-label {
    display: none;
  }
  // 窄屏只保留文件名列，大小与时间由 .file-row__meta 在文件名下方展示。
  .file-list__columns {
    grid-template-columns: minmax(0, 1fr) 2.75rem;
    padding-inline: 0.5rem;
    gap: 0.375rem;
    font-size: var(--mp-text-caption);
  }
  .file-list__columns > span:nth-child(2),
  .file-list__columns > span:nth-child(3),
  .file-row__size,
  .file-row__time {
    display: none;
  }
  .file-row {
    min-block-size: 4rem;
    padding-inline: 0.5rem;
  }
  .file-row :deep(.v-list-item__content) {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.375rem;
  }
  .file-row :deep(.v-list-item__append) {
    margin-inline-start: 0.375rem;
  }
  .file-row__name {
    gap: 0.625rem;
  }
  .file-row__filename {
    white-space: normal;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    font-size: var(--mp-text-subbody);
    line-height: 1.4;
  }
  // 窄屏两行：主体两行省略，尾部贴在第二行末尾。
  .file-row__filename.is-split {
    align-items: flex-end;
  }
  .file-row__filename.is-split :deep(.tail-ellipsis__head) {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow-wrap: anywhere;
    white-space: normal;
  }
  .file-row__name :deep(.v-icon) {
    font-size: var(--mp-icon-md);
  }
  .file-row__meta {
    margin-block-start: 0.125rem;
    color: var(--mp-muted-fg);
    font-size: var(--mp-text-micro);
    font-variant-numeric: tabular-nums;
    line-height: 1.3;
  }
}
</style>
<style lang="scss">
.file-browser-sheet.v-overlay__content {
  align-self: flex-end;
  margin: 0 !important;
  inline-size: 100% !important;
  max-block-size: calc(100dvh - env(safe-area-inset-top, 0px) - 1rem) !important;
}
.file-browser-sheet__surface {
  overflow: hidden;
  min-block-size: 0;
  max-block-size: inherit;
  border-end-start-radius: var(--app-vuetify-rounded-0) !important;
  border-end-end-radius: var(--app-vuetify-rounded-0) !important;
  padding-block-end: env(safe-area-inset-bottom, 0px);
}
.file-browser-sheet .file-details {
  max-block-size: calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 1rem);
}
</style>
