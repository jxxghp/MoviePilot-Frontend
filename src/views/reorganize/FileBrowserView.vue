<script lang="ts" setup>
import api from '@/api'
import { listDownloadDirectories, listStorageOptions } from '@/api/storage'
import type { DownloadDirectory, FileItem, StorageOption } from '@/api/types'
import FileBrowser from '@/components/filebrowser/FileBrowser.vue'
import { resolveStorageReference, storageReference } from '@/utils/storage'

const endpoints = {
  list: {
    url: '/storage/list?sort={sort}',
    method: 'post',
  },
  mkdir: {
    url: '/storage/mkdir?name={name}',
    method: 'post',
  },
  delete: {
    url: '/storage/delete',
    method: 'post',
  },
  download: {
    url: '/storage/download',
    method: 'post',
  },
  image: {
    url: '/storage/image',
    method: 'post',
  },
  rename: {
    url: '/storage/rename?new_name={newname}',
    method: 'post',
  },
}

// 所有存储
const storages = ref<StorageOption[]>([])
const storageReferences = computed(() => storages.value.map(storageReference))

// 当前文件项
const operItem = ref<FileItem | undefined>(undefined)

// fileid的堆栈
const itemstack = ref<FileItem[]>([])

/** 将下载目录归并到共同入口，兼容 Windows 路径分隔符。 */
function findCommonPath(paths: string[]): string {
  let commonPath
  if (!paths || paths.length === 0) {
    commonPath = '/'
  } else if (paths.length === 1) {
    commonPath = paths[0]
    commonPath = commonPath.replace(/\\/g, '/')
  } else {
    const normalizedPaths = paths.map(path => path.replace(/\\/g, '/'))
    const splitPaths = normalizedPaths.map(path => path.split('/'))
    const commonParts: string[] = []
    for (let i = 0; i < splitPaths[0].length; i++) {
      const part = splitPaths[0][i]
      if (splitPaths.every(pathParts => pathParts[i] === part)) {
        commonParts.push(part)
      } else {
        break
      }
    }
    commonPath = commonParts.join('/')
  }

  if (!commonPath.endsWith('/')) {
    commonPath += '/'
  }

  if (commonPath.includes(':')) {
    commonPath = commonPath.replace('\\', '/')
  }

  return commonPath
}

const STORAGE_KEY = 'fileBrowserView.activeStorage'

/** 文件浏览器初始存储与路径入口。 */
interface BrowserInitialParams {
  storage: string
  path: string
  name: string
}

/** 从可用存储和下载目录中选择初始入口，未配置有效目录时回退到存储根路径。 */
function determineBrowserInitialParams(downloadDirectories: DownloadDirectory[]): BrowserInitialParams {
  const isAvailable = (storage: string) => storageReferences.value.includes(storage)
  const buckets = downloadDirectories.reduce<Map<string, string[]>>((dict, item) => {
    const storage = resolveStorageReference(storages.value, item.storage || 'local')
    // filter out directories whose storage is not available
    if (!isAvailable(storage)) {
      return dict
    }
    if (item.download_path == undefined) {
      return dict
    }
    if (!dict.has(storage)) {
      dict.set(storage, [item.download_path])
    } else {
      dict.get(storage)!.push(item.download_path)
    }
    return dict
  }, new Map())

  const cachedStorage = resolveStorageReference(storages.value, localStorage.getItem(STORAGE_KEY) || '')
  // if no download directories are configured, fall back to cached storage or first available storage
  if (buckets.size === 0) {
    return {
      storage: isAvailable(cachedStorage) ? cachedStorage : storageReferences.value[0] || 'local',
      path: '/',
      name: '/',
    }
  }
  let selectedEntry: [string, string[]]
  if (cachedStorage && buckets.has(cachedStorage)) {
    selectedEntry = [cachedStorage, buckets.get(cachedStorage)!]
  } else {
    // if no storage selected previously, use the most populous one
    selectedEntry = Array.from(buckets.entries()).reduce((prev, curr) => {
      return curr[1].length > prev[1].length ? curr : prev
    })
  }

  const path = findCommonPath(selectedEntry[1])
  return {
    storage: selectedEntry[0],
    path,
    name: path.split('/').filter(Boolean).pop() ?? '',
  }
}

/** 加载可用存储和初始下载目录，并建立导航路径栈。 */
async function loadDownloadDirectories() {
  try {
    // fetch available storages
    storages.value = await listStorageOptions()
    const directories = await listDownloadDirectories()
    const { storage, path, name } = determineBrowserInitialParams(directories)
    // operItem初始化
    operItem.value = {
      type: 'dir',
      storage,
      name: name,
      path: path,
    }
    // itemstack初始化
    itemstack.value = [
      {
        storage: storage,
        type: 'dir',
        name: '/',
        path: '/',
        fileid: 'root',
      },
    ]
    // 将初始数据拆分到堆栈中
    const paths = path.split('/').filter(Boolean)
    const prefix = path.startsWith('/') ? '/' : ''
    paths.map((name, index) => {
      const path = prefix + paths.slice(0, index + 1).join('/') + '/'
      itemstack.value.push({
        storage,
        type: 'dir',
        name,
        path,
      })
    })
  } catch (error) {
    console.log(error)
  }
}

/** 对齐目录尾部分隔符，以保留同一目录已有的云盘身份。 */
function directoryPath(path: string) {
  let end = path.length
  while (end > 1 && path[end - 1] === '/') end -= 1
  return path.slice(0, end) || '/'
}

/** 切换当前路径并同步存储偏好及面包屑路径栈。 */
function pathChanged(item: FileItem, treeAncestors: FileItem[] = []) {
  // save storage to localStorage
  if (item.storage !== operItem.value?.storage) {
    localStorage.setItem(STORAGE_KEY, item.storage)
  }

  // 路径栈表示当前路径的祖先，不是点击历史；树可以直接跳过任意中间层。
  const knownItems = new Map(
    [...itemstack.value, ...treeAncestors]
      .filter(ancestor => ancestor.storage === item.storage)
      .map(ancestor => [directoryPath(ancestor.path), ancestor]),
  )
  const root = knownItems.get('/') ?? { storage: item.storage, type: 'dir', name: '/', path: '/', fileid: 'root' }
  const ancestors: FileItem[] = [
    item.path === '/' ? { ...item, type: 'dir', name: '/', fileid: item.fileid || 'root' } : root,
  ]
  const segments = item.path.split('/').filter(Boolean)
  const prefix = item.path.startsWith('/') ? '/' : ''
  segments.forEach((name, index) => {
    const path = prefix + segments.slice(0, index + 1).join('/') + '/'
    ancestors.push(
      index === segments.length - 1
        ? item
        : (knownItems.get(directoryPath(path)) ?? {
            storage: item.storage,
            type: 'dir',
            name,
            path,
          }),
    )
  })
  operItem.value = item
  itemstack.value = ancestors
}

// 加载初始目录
onMounted(loadDownloadDirectories)
</script>

<template>
  <div class="file-browser-page">
    <FileBrowser
      v-if="operItem"
      :storages="storages"
      :tree="false"
      :itemstack="itemstack"
      :endpoints="endpoints"
      :axios="api"
      :item="operItem"
      @pathchanged="pathChanged"
    />
  </div>
</template>

<style lang="scss" scoped>
.file-browser-page {
  position: relative;
  // 主卡片的圆角阴影需延伸到页面留白，列表滚动由卡片内部约束。
  overflow: visible;
  block-size: 100%;
}
</style>
