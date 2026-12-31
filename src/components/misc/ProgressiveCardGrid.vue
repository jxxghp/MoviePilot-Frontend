<script setup lang="ts" generic="T">
import { findNearestScrollTarget, invalidateScrollTargetCache, type ScrollTarget } from '@/utils/scrollTarget'
import type { ComponentPublicInstance } from 'vue'

type ItemKey = string | number

const props = withDefaults(
  defineProps<{
    /** 完整业务列表，slot 按调用方数据结构渲染，可见窗口不修改原数组。 */
    items: T[]
    /** 自动分列时允许的最小条目宽度，单位为 CSS 像素。 */
    minItemWidth?: number
    /** 未提供固定高度估值时，按条目宽度乘此比率估算高度。 */
    itemAspectRatio?: number
    /** 未测量条目的高度估值，用于虚拟占位。 */
    estimatedItemHeight?: number
    /** 需要滚动呈现的零基条目索引。 */
    scrollToIndex?: number
    /** 行列共用的 CSS 像素间距。 */
    gap?: number
    /** 显式列数优先于基于宽度的自动分列。 */
    columns?: number
    /** 首批最少条目数，实际提交时补齐整行并覆盖当前视口。 */
    initialCount?: number
    /** 后续每帧补充的条目数，至少完成一整行。 */
    batchSize?: number
    /** 可见窗口上下额外保留的行数。 */
    overscanRows?: number
    /** overlay 默认完整挂载以保证弹窗交互；仅在调用方能接受虚拟回收时显式开启。 */
    virtualizeInOverlay?: boolean
    /** 稳定业务键；缺省使用索引，列表重排需显式传入。 */
    getItemKey?(item: NoInfer<T>, index: number): ItemKey | undefined
  }>(),
  {
    minItemWidth: 144,
    itemAspectRatio: 1.5,
    estimatedItemHeight: undefined,
    scrollToIndex: undefined,
    gap: 16,
    columns: undefined,
    initialCount: 6,
    batchSize: 6,
    overscanRows: 4,
    virtualizeInOverlay: false,
    getItemKey: undefined,
  },
)

/** 当前虚拟窗口向原业务 slot 透传的条目及稳定身份。 */
interface VirtualCell {
  /** 透传给条目 slot 的业务对象。 */
  item: T
  /** 完整列表中的零基索引。 */
  index: number
  /** DOM 与测高缓存共同使用的稳定键。 */
  key: ItemKey
}

/** 滚动窗口的行范围与对应条目范围，末尾条目使用开区间。 */
interface VirtualRange {
  /** 窗口最后一个条目的后一位索引。 */
  endIndex: number
  /** 窗口最后一行，包含该行。 */
  endRow: number
  /** 窗口第一个条目索引。 */
  startIndex: number
  /** 窗口第一行。 */
  startRow: number
}

const containerRef = ref<HTMLElement | null>(null)
const trackRef = ref<HTMLElement | null>(null)

const layoutWidth = ref(0)
const viewportTop = ref(0)
const viewportBottom = ref(0)
const heightVersion = ref(0)
const frozenVisibleRange = ref<VirtualRange | null>(null)
const isOverlayGrid = ref(false)
// 焦点进入虚拟化弹窗后保留全部条目，确保键盘导航不会跨越未挂载节点。
const keyboardInteractionActive = ref(false)
const progressiveStartIndex = ref(0)
const progressiveEndIndex = ref(0)

const itemHeights = new Map<ItemKey, number>()
const observedElements = new Map<HTMLElement, ItemKey>()
const keyElements = new Map<ItemKey, HTMLElement>()
const itemRefCallbacks = new Map<ItemKey, (element: Element | ComponentPublicInstance | null) => void>()

let resizeObserver: ResizeObserver | null = null
let itemResizeObserver: ResizeObserver | null = null
let overlayLockObserver: MutationObserver | null = null
let scrollTarget: ScrollTarget | null = null
let layoutFrameId: number | null = null
let scrollFrameId: number | null = null
let progressiveFrameId: number | null = null
let mounted = false
let pendingRevealIndex: number | null = null
let lastMeasuredColumnCount = 0
let lastMeasuredColumnWidth = 0
let documentOverlayLocked = false

const scrollRevealGap = 16

const safeGap = computed(() => Math.max(0, props.gap))
const safeInitialCount = computed(() => Math.max(1, Math.floor(props.initialCount)))
const safeBatchSize = computed(() => Math.max(1, Math.floor(props.batchSize)))
const safeMinItemWidth = computed(() => Math.max(1, props.minItemWidth))
const safeOverscanRows = computed(() => Math.max(1, props.overscanRows))
const shouldRenderOverlayFully = computed(
  () => isOverlayGrid.value && (!props.virtualizeInOverlay || keyboardInteractionActive.value),
)

const columnCount = computed(() => {
  if (props.columns && props.columns > 0) {
    return Math.max(1, Math.floor(props.columns))
  }

  if (!layoutWidth.value) {
    return 1
  }

  return Math.max(1, Math.floor((layoutWidth.value + safeGap.value) / (safeMinItemWidth.value + safeGap.value)))
})

const columnWidth = computed(() => {
  const columns = columnCount.value
  const width = layoutWidth.value || safeMinItemWidth.value

  return Math.max(1, (width - safeGap.value * (columns - 1)) / columns)
})

const estimatedHeight = computed(() => {
  if (props.estimatedItemHeight && props.estimatedItemHeight > 0) {
    return props.estimatedItemHeight
  }

  return Math.max(1, columnWidth.value * props.itemAspectRatio)
})

const itemKeys = computed(() => props.items.map((item, index) => getComparableKey(item, index)))

const keyIndexMap = computed(() => {
  const map = new Map<ItemKey, number>()

  itemKeys.value.forEach((key, index) => {
    map.set(key, index)
  })

  return map
})

const rowMetrics = computed(() => {
  // 高度缓存使用普通 Map，显式跟踪版本以响应 ResizeObserver 的批量更新。
  void heightVersion.value

  const rows = Math.ceil(props.items.length / columnCount.value)
  const heights: number[] = []
  const measuredRows: boolean[] = []
  const offsets: number[] = [0]

  for (let row = 0; row < rows; row += 1) {
    const startIndex = row * columnCount.value
    const endIndex = Math.min(startIndex + columnCount.value, props.items.length)
    let rowHeight = 0
    let hasUnmeasuredItem = false

    for (let index = startIndex; index < endIndex; index += 1) {
      const height = itemHeights.get(itemKeys.value[index])
      if (height && height > 0) {
        rowHeight = Math.max(rowHeight, height)
      } else {
        hasUnmeasuredItem = true
      }
    }

    if (hasUnmeasuredItem) {
      rowHeight = Math.max(rowHeight, estimatedHeight.value)
    } else {
      rowHeight = Math.max(rowHeight, 1)
    }

    heights.push(rowHeight)
    measuredRows.push(!hasUnmeasuredItem)
    offsets.push(offsets[row] + rowHeight + (row < rows - 1 ? safeGap.value : 0))
  }

  return {
    heights,
    measuredRows,
    offsets,
    rowCount: rows,
    totalHeight: offsets[rows] ?? 0,
  }
})

const totalHeight = computed(() => rowMetrics.value.totalHeight)

const calculatedViewportRange = computed<VirtualRange>(previous => {
  if (shouldRenderOverlayFully.value) {
    const rowCount = Math.max(1, Math.ceil(props.items.length / columnCount.value))

    return {
      endIndex: props.items.length,
      endRow: rowCount - 1,
      startIndex: 0,
      startRow: 0,
    }
  }

  const { heights, offsets, rowCount } = rowMetrics.value

  if (!props.items.length || rowCount === 0) {
    return {
      endIndex: 0,
      endRow: 0,
      startIndex: 0,
      startRow: 0,
    }
  }

  const top = Math.max(0, Math.min(viewportTop.value, totalHeight.value))
  const bottom = Math.max(top, Math.min(viewportBottom.value, totalHeight.value))
  const firstVisibleRow = findFirstRowAtOrAfterOffset(offsets, heights, top)
  const lastVisibleRow = findLastRowAtOrBeforeOffset(offsets, rowCount, bottom)

  const nextRange = {
    endIndex: Math.min(props.items.length, (lastVisibleRow + 1) * columnCount.value),
    endRow: lastVisibleRow,
    startIndex: firstVisibleRow * columnCount.value,
    startRow: firstVisibleRow,
  }

  // 行内滚动不改变挂载窗口，复用范围以避免整批 slot 更新和渐进任务重排。
  if (
    previous &&
    previous.startIndex === nextRange.startIndex &&
    previous.endIndex === nextRange.endIndex &&
    previous.startRow === nextRange.startRow &&
    previous.endRow === nextRange.endRow
  ) {
    return previous
  }

  return nextRange
})

const calculatedVisibleRange = computed<VirtualRange>(() => {
  if (shouldRenderOverlayFully.value || !props.items.length) {
    return calculatedViewportRange.value
  }

  const viewportRange = calculatedViewportRange.value
  const rowCount = rowMetrics.value.rowCount
  const startRow = clamp(viewportRange.startRow - safeOverscanRows.value, 0, rowCount - 1)
  const endRow = clamp(viewportRange.endRow + safeOverscanRows.value, startRow, rowCount - 1)

  return {
    endIndex: Math.min(props.items.length, (endRow + 1) * columnCount.value),
    endRow,
    startIndex: startRow * columnCount.value,
    startRow,
  }
})

// 弹窗只冻结滚动窗口；原筛选缩短列表时必须同步约束行列，不能向 slot 传越界条目。
const visibleRange = computed<VirtualRange>(() => {
  const frozen = frozenVisibleRange.value
  if (!frozen || !props.items.length) return calculatedVisibleRange.value
  const rowCount = rowMetrics.value.rowCount
  const startRow = clamp(frozen.startRow, 0, rowCount - 1)
  const endRow = clamp(frozen.endRow, startRow, rowCount - 1)
  const endIndex = Math.min(props.items.length, (endRow + 1) * columnCount.value)
  const startIndex = startRow * columnCount.value
  if (
    startRow === frozen.startRow &&
    endRow === frozen.endRow &&
    startIndex === frozen.startIndex &&
    endIndex === frozen.endIndex
  )
    return frozen
  return { startRow, endRow, startIndex, endIndex }
})

// 视口首批内容同步提交，额外 overscan 分帧挂载；完整列表高度仍由 spacer 立即占位。
const renderedVisibleRange = computed<VirtualRange>(previous => {
  const range = visibleRange.value

  if (shouldRenderOverlayFully.value || frozenVisibleRange.value || range.endIndex <= range.startIndex) {
    return range
  }

  const viewportRange = calculatedViewportRange.value
  const initialEndIndex = Math.min(
    range.endIndex,
    Math.max(
      viewportRange.endIndex,
      Math.ceil((viewportRange.startIndex + safeInitialCount.value) / columnCount.value) * columnCount.value,
    ),
  )
  const stagedStartIndex = clamp(progressiveStartIndex.value, range.startIndex, viewportRange.startIndex)
  const stagedEndIndex = clamp(
    Math.max(progressiveEndIndex.value, initialEndIndex),
    viewportRange.endIndex,
    range.endIndex,
  )
  const startRow = Math.max(range.startRow, Math.floor(stagedStartIndex / columnCount.value))
  const endRow = Math.min(range.endRow, Math.max(range.startRow, Math.ceil(stagedEndIndex / columnCount.value) - 1))

  const nextRange = {
    ...range,
    endIndex: Math.min(range.endIndex, (endRow + 1) * columnCount.value),
    endRow,
    startIndex: startRow * columnCount.value,
    startRow,
  }

  // 跨可见行或等待 overscan 提交时，实际窗口可能不变；高度与业务内容仍独立响应更新。
  if (
    previous &&
    previous.startIndex === nextRange.startIndex &&
    previous.endIndex === nextRange.endIndex &&
    previous.startRow === nextRange.startRow &&
    previous.endRow === nextRange.endRow
  ) {
    return previous
  }

  return nextRange
})

const visibleCells = computed<VirtualCell[]>(() => {
  const cells: VirtualCell[] = []
  const range = renderedVisibleRange.value

  for (let index = range.startIndex; index < range.endIndex; index += 1) {
    cells.push({
      item: props.items[index],
      index,
      key: itemKeys.value[index],
    })
  }

  return cells
})

const topSpacerHeight = computed(() => {
  if (shouldRenderOverlayFully.value) {
    return 0
  }

  return rowMetrics.value.offsets[renderedVisibleRange.value.startRow] ?? 0
})

const visibleBlockHeight = computed(() => {
  const range = renderedVisibleRange.value

  if (!props.items.length || range.endIndex <= range.startIndex) {
    return 0
  }

  return Math.max(
    (rowMetrics.value.offsets[range.endRow] ?? 0) +
      (rowMetrics.value.heights[range.endRow] ?? 0) -
      (rowMetrics.value.offsets[range.startRow] ?? 0),
    0,
  )
})

const bottomSpacerHeight = computed(() => {
  if (shouldRenderOverlayFully.value) {
    return 0
  }

  return Math.max(totalHeight.value - topSpacerHeight.value - visibleBlockHeight.value, 0)
})

const gridStyle = computed(() => ({
  columnGap: `${safeGap.value}px`,
  gridTemplateColumns: `repeat(${columnCount.value}, minmax(0, 1fr))`,
  rowGap: `${safeGap.value}px`,
}))

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

/** 未提供键或条目尚未分配业务编号时，按当前列表位置区分卡片。 */
function getComparableKey(item: T, index: number): ItemKey {
  return props.getItemKey?.(item, index) ?? index
}

function getFallbackLayoutWidth() {
  if (typeof window === 'undefined') {
    return safeMinItemWidth.value
  }

  // keep-alive 激活首帧可能还拿不到网格宽度，先用视口宽度兜底，避免只渲染一小列。
  return Math.max(document.documentElement.clientWidth || window.innerWidth || 0, safeMinItemWidth.value)
}

function findFirstRowAtOrAfterOffset(offsets: number[], heights: number[], offset: number) {
  let low = 0
  let high = heights.length - 1
  let answer = 0

  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const rowEnd = offsets[mid] + heights[mid]

    if (rowEnd >= offset) {
      answer = mid
      high = mid - 1
    } else {
      low = mid + 1
    }
  }

  return answer
}

function findLastRowAtOrBeforeOffset(offsets: number[], rowCount: number, offset: number) {
  let low = 0
  let high = rowCount - 1
  let answer = 0

  while (low <= high) {
    const mid = Math.floor((low + high) / 2)

    if (offsets[mid] <= offset) {
      answer = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return answer
}

function isDocumentOverlayLocked() {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('v-overlay-scroll-blocked')
}

function isGridInsideOverlay() {
  return Boolean(containerRef.value?.closest('.v-overlay, .v-overlay__content'))
}

function syncOverlayGridState() {
  isOverlayGrid.value = isGridInsideOverlay()
}

function handleGridFocus() {
  if (isOverlayGrid.value && props.virtualizeInOverlay) {
    keyboardInteractionActive.value = true
  }
}

function shouldPauseVirtualSync() {
  return isDocumentOverlayLocked() && !isOverlayGrid.value
}

function freezeVisibleRange() {
  if (frozenVisibleRange.value) {
    return
  }

  // 弹窗打开期间固定当前渲染窗口，防止 body 锁滚动造成坐标跳变并卸载触发弹窗的卡片。
  cancelProgressiveRender()
  frozenVisibleRange.value = { ...renderedVisibleRange.value }
}

function releaseVisibleRange() {
  frozenVisibleRange.value = null
  syncProgressiveWindow()
  queueProgressiveRender()
}

function handleOverlayLockChange() {
  const nextOverlayLocked = isDocumentOverlayLocked()

  if (nextOverlayLocked === documentOverlayLocked) {
    return
  }

  documentOverlayLocked = nextOverlayLocked

  if (shouldPauseVirtualSync()) {
    freezeVisibleRange()
    return
  }

  invalidateScrollTargetCache()
  releaseVisibleRange()
  queueLayoutSync()
}

function getElementFromRef(element: Element | ComponentPublicInstance | null): HTMLElement | null {
  if (!element || typeof HTMLElement === 'undefined') {
    return null
  }

  if (element instanceof HTMLElement) {
    return element
  }

  if (!('$el' in element)) {
    return null
  }

  const componentElement = element.$el

  return componentElement instanceof HTMLElement ? componentElement : null
}

function getRowHeight(row: number) {
  const startIndex = row * columnCount.value
  const endIndex = Math.min(startIndex + columnCount.value, props.items.length)
  let rowHeight = 0
  let hasUnmeasuredItem = false

  for (let index = startIndex; index < endIndex; index += 1) {
    const height = itemHeights.get(itemKeys.value[index])
    if (height && height > 0) {
      rowHeight = Math.max(rowHeight, height)
    } else {
      hasUnmeasuredItem = true
    }
  }

  if (hasUnmeasuredItem) {
    return Math.max(rowHeight, estimatedHeight.value)
  }

  return Math.max(rowHeight, 1)
}

function ensureItemResizeObserver() {
  if (itemResizeObserver || typeof ResizeObserver === 'undefined') {
    return
  }

  itemResizeObserver = new ResizeObserver(entries => {
    if (shouldPauseVirtualSync()) {
      freezeVisibleRange()
      return
    }

    let shouldUpdate = false
    let scrollAdjustment = 0
    const currentViewportTop = viewportTop.value
    const currentOffsets = rowMetrics.value.offsets

    entries.forEach(entry => {
      const element = entry.target
      if (!(element instanceof HTMLElement)) {
        return
      }

      const key = observedElements.get(element)
      const index = key === undefined ? undefined : keyIndexMap.value.get(key)

      if (key === undefined || index === undefined) {
        return
      }

      const nextHeight = getResizeEntryHeight(entry)
      const previousHeight = itemHeights.get(key)

      if (!nextHeight || Math.abs((previousHeight ?? 0) - nextHeight) < 0.5) {
        return
      }

      const row = Math.floor(index / columnCount.value)
      const rowWasFullyMeasured = rowMetrics.value.measuredRows[row]
      const previousRowHeight = getRowHeight(row)
      const previousRowBottom = (currentOffsets[row] ?? 0) + previousRowHeight

      if (
        rowWasFullyMeasured &&
        previousHeight !== undefined &&
        previousHeight < previousRowHeight - 0.5 &&
        nextHeight <= previousRowHeight + 0.5
      ) {
        return
      }

      itemHeights.set(key, nextHeight)

      const nextRowHeight = getRowHeight(row)
      const delta = nextRowHeight - previousRowHeight

      if (Math.abs(delta) >= 0.5 && previousRowBottom < currentViewportTop) {
        scrollAdjustment += delta
      }

      shouldUpdate = true
    })

    if (!shouldUpdate) {
      return
    }

    heightVersion.value += 1

    if (Math.abs(scrollAdjustment) >= 0.5) {
      adjustScrollTop(scrollAdjustment)
    }

    queueViewportSync()
  })
}

function getResizeEntryHeight(entry: ResizeObserverEntry) {
  const borderSize = Array.isArray(entry.borderBoxSize) ? entry.borderBoxSize[0] : entry.borderBoxSize

  return borderSize?.blockSize || entry.contentRect.height
}

function setItemRef(element: Element | ComponentPublicInstance | null, key: ItemKey) {
  const htmlElement = getElementFromRef(element)
  const previousElement = keyElements.get(key)

  if (!htmlElement) {
    if (previousElement) {
      itemResizeObserver?.unobserve(previousElement)
      observedElements.delete(previousElement)
      keyElements.delete(key)
    }

    return
  }

  if (previousElement === htmlElement) {
    return
  }

  ensureItemResizeObserver()

  if (previousElement) {
    itemResizeObserver?.unobserve(previousElement)
    observedElements.delete(previousElement)
  }

  observedElements.set(htmlElement, key)
  keyElements.set(key, htmlElement)
  itemResizeObserver?.observe(htmlElement)
}

function getItemRef(key: ItemKey) {
  const existingCallback = itemRefCallbacks.get(key)

  if (existingCallback) {
    return existingCallback
  }

  const callback = (element: Element | ComponentPublicInstance | null) => setItemRef(element, key)
  itemRefCallbacks.set(key, callback)

  return callback
}

function findScrollTarget(): ScrollTarget {
  return findNearestScrollTarget(containerRef.value)
}

function addScrollListener(target: ScrollTarget) {
  target.addEventListener('scroll', queueViewportSync, { passive: true })
}

function removeScrollListener(target: ScrollTarget | null) {
  target?.removeEventListener('scroll', queueViewportSync)
}

function refreshScrollTarget() {
  if (!mounted) {
    return
  }

  const nextTarget = findScrollTarget()

  if (scrollTarget === nextTarget) {
    return
  }

  removeScrollListener(scrollTarget)
  scrollTarget = nextTarget
  addScrollListener(scrollTarget)
}

function handleWindowResize() {
  invalidateScrollTargetCache()
  queueLayoutSync()
}

function syncLayoutWidth() {
  const element = trackRef.value

  if (!element) {
    if (layoutWidth.value <= 0) {
      layoutWidth.value = getFallbackLayoutWidth()
    }
    return
  }

  const nextWidth = element.clientWidth
  if (nextWidth > 0) {
    layoutWidth.value = nextWidth
    return
  }

  if (layoutWidth.value <= 0) {
    layoutWidth.value = getFallbackLayoutWidth()
  }
}

function syncViewport() {
  const element = trackRef.value

  if (!element) {
    if (viewportBottom.value <= viewportTop.value) {
      viewportTop.value = 0
      viewportBottom.value = typeof window === 'undefined' ? 0 : window.innerHeight
    }
    return
  }

  const trackRect = element.getBoundingClientRect()
  const viewportRect =
    scrollTarget && scrollTarget !== window
      ? (scrollTarget as HTMLElement).getBoundingClientRect()
      : {
          bottom: window.innerHeight,
          top: 0,
        }

  const nextViewportTop = viewportRect.top - trackRect.top
  const nextViewportBottom = viewportRect.bottom - trackRect.top

  if (nextViewportBottom > nextViewportTop) {
    viewportTop.value = nextViewportTop
    viewportBottom.value = nextViewportBottom
  }
}

function queueLayoutSync() {
  if (typeof window === 'undefined' || layoutFrameId !== null) {
    return
  }

  layoutFrameId = window.requestAnimationFrame(() => {
    layoutFrameId = null

    if (shouldPauseVirtualSync()) {
      freezeVisibleRange()
      return
    }

    // 弹窗默认完整渲染；调用方显式开启虚拟化时，按视口窗口挂载条目以控制首开成本。
    syncOverlayGridState()
    releaseVisibleRange()
    syncLayoutWidth()
    refreshScrollTarget()
    syncViewport()
    flushPendingReveal()
  })
}

function queueViewportSync() {
  if (typeof window === 'undefined' || scrollFrameId !== null) {
    return
  }

  scrollFrameId = window.requestAnimationFrame(() => {
    scrollFrameId = null

    if (shouldPauseVirtualSync()) {
      freezeVisibleRange()
      return
    }

    releaseVisibleRange()
    syncViewport()
  })
}

function cancelProgressiveRender() {
  if (progressiveFrameId === null) {
    return
  }

  window.cancelAnimationFrame(progressiveFrameId)
  progressiveFrameId = null
}

function syncProgressiveWindow() {
  if (shouldRenderOverlayFully.value || frozenVisibleRange.value) {
    return
  }

  // 列表缩短后先裁剪历史渐进窗口，追加数据时仍按批次继续渲染。
  progressiveStartIndex.value = clamp(progressiveStartIndex.value, 0, props.items.length)
  progressiveEndIndex.value = clamp(progressiveEndIndex.value, 0, props.items.length)

  const range = calculatedVisibleRange.value
  const viewportRange = calculatedViewportRange.value
  const overlapsViewport =
    progressiveEndIndex.value > viewportRange.startIndex && progressiveStartIndex.value < viewportRange.endIndex

  if (!overlapsViewport) {
    progressiveStartIndex.value = viewportRange.startIndex
    progressiveEndIndex.value = viewportRange.endIndex
  } else {
    progressiveStartIndex.value = clamp(progressiveStartIndex.value, range.startIndex, viewportRange.startIndex)
    progressiveEndIndex.value = clamp(progressiveEndIndex.value, viewportRange.endIndex, range.endIndex)
  }

  const initialEndIndex = Math.min(
    range.endIndex,
    Math.max(
      viewportRange.endIndex,
      Math.ceil((viewportRange.startIndex + safeInitialCount.value) / columnCount.value) * columnCount.value,
    ),
  )
  progressiveEndIndex.value = Math.max(progressiveEndIndex.value, initialEndIndex)
}

function queueProgressiveRender() {
  if (
    typeof window === 'undefined' ||
    !mounted ||
    progressiveFrameId !== null ||
    shouldRenderOverlayFully.value ||
    frozenVisibleRange.value
  ) {
    return
  }

  const range = renderedVisibleRange.value
  const targetRange = visibleRange.value
  if (range.endIndex >= targetRange.endIndex && range.startIndex <= targetRange.startIndex) {
    return
  }

  progressiveFrameId = window.requestAnimationFrame(() => {
    progressiveFrameId = null
    const batchRows = Math.max(1, Math.floor(safeBatchSize.value / columnCount.value))
    const batchItems = batchRows * columnCount.value

    if (range.endIndex < targetRange.endIndex) {
      progressiveEndIndex.value = Math.min(targetRange.endIndex, range.endIndex + batchItems)
    } else {
      progressiveStartIndex.value = Math.max(targetRange.startIndex, range.startIndex - batchItems)
    }
    queueProgressiveRender()
  })
}

function getTrackScrollTop() {
  const element = trackRef.value

  if (!element || !scrollTarget || scrollTarget === window) {
    return (element?.getBoundingClientRect().top ?? 0) + window.scrollY
  }

  const scrollElement = scrollTarget as HTMLElement
  const trackRect = element.getBoundingClientRect()
  const scrollRect = scrollElement.getBoundingClientRect()

  return trackRect.top - scrollRect.top + scrollElement.scrollTop
}

function getScrollViewport() {
  const target = scrollTarget

  if (!target || target === window) {
    return {
      bottom: window.innerHeight,
      top: 0,
    }
  }

  const rect = (target as HTMLElement).getBoundingClientRect()

  return {
    bottom: rect.bottom,
    top: rect.top,
  }
}

function getFixedTopInset() {
  if (!scrollTarget || typeof document === 'undefined') {
    return 0
  }

  const viewport = getScrollViewport()
  const navbar = document.querySelector<HTMLElement>('.layout-navbar')

  if (!navbar) {
    return 0
  }

  const navbarStyle = window.getComputedStyle(navbar)
  if (navbarStyle.position !== 'fixed' && navbarStyle.position !== 'sticky') {
    return 0
  }

  const navbarRect = navbar.getBoundingClientRect()
  if (navbarRect.bottom <= viewport.top || navbarRect.top > viewport.top) {
    return 0
  }

  return clamp(navbarRect.bottom - viewport.top, 0, viewport.bottom - viewport.top)
}

function getMaxScrollTop() {
  const target = scrollTarget

  if (!target || target === window) {
    const scrollingElement = document.scrollingElement || document.documentElement

    return Math.max(0, scrollingElement.scrollHeight - window.innerHeight)
  }

  const element = target as HTMLElement

  return Math.max(0, element.scrollHeight - element.clientHeight)
}

function getRevealScrollTop(targetTop: number, itemHeight: number) {
  const viewport = getScrollViewport()
  const viewportHeight = Math.max(0, viewport.bottom - viewport.top)
  const topInset = getFixedTopInset() + scrollRevealGap
  const bottomInset = scrollRevealGap
  const visibleBottom = Math.max(topInset, viewportHeight - bottomInset - itemHeight)
  const targetScrollTop = getTrackScrollTop() + targetTop

  // 优先把卡片顶边放在顶栏下方，列表末尾则退化为让卡片底边留在视口内。
  const preferredScrollTop = targetScrollTop - topInset
  const minimumScrollTop = targetScrollTop - visibleBottom

  return clamp(Math.max(preferredScrollTop, minimumScrollTop), 0, getMaxScrollTop())
}

function adjustScrollTop(delta: number) {
  if (!scrollTarget || Math.abs(delta) < 0.5) {
    return
  }

  if (scrollTarget === window) {
    window.scrollBy({
      behavior: 'auto',
      top: delta,
    })
  } else {
    const scrollElement = scrollTarget as HTMLElement
    scrollElement.scrollTop += delta
  }
}

function scrollToRelativeTop(top: number, itemHeight: number) {
  if (!scrollTarget) {
    return
  }

  const targetTop = getRevealScrollTop(top, itemHeight)

  if (scrollTarget === window) {
    window.scrollTo({
      behavior: 'auto',
      top: targetTop,
    })
  } else {
    ;(scrollTarget as HTMLElement).scrollTo({
      behavior: 'auto',
      top: targetTop,
    })
  }

  queueViewportSync()
}

async function revealItem(index: number) {
  if (typeof window === 'undefined' || index < 0 || index >= props.items.length) {
    return
  }

  await nextTick()

  const row = Math.floor(index / columnCount.value)
  const top = rowMetrics.value.offsets[row] ?? 0
  const itemHeight = rowMetrics.value.heights[row] ?? estimatedHeight.value

  scrollToRelativeTop(top, itemHeight)
}

function requestRevealItem(index: number) {
  pendingRevealIndex = index

  if (!mounted) {
    return
  }

  queueLayoutSync()
}

function flushPendingReveal() {
  if (pendingRevealIndex === null || !mounted || !scrollTarget || layoutWidth.value <= 0) {
    return
  }

  const index = pendingRevealIndex
  pendingRevealIndex = null

  void revealItem(index)
}

function pruneMeasurements() {
  const keys = new Set(itemKeys.value)
  let changed = false

  Array.from(itemHeights.keys()).forEach(key => {
    if (!keys.has(key)) {
      itemHeights.delete(key)
      changed = true
    }
  })

  Array.from(keyElements.entries()).forEach(([key, element]) => {
    if (!keys.has(key)) {
      itemResizeObserver?.unobserve(element)
      observedElements.delete(element)
      keyElements.delete(key)
    }
  })

  Array.from(itemRefCallbacks.keys()).forEach(key => {
    if (!keys.has(key)) {
      itemRefCallbacks.delete(key)
    }
  })

  if (changed) {
    heightVersion.value += 1
  }
}

function preservesLeadingKeys(nextKeys: ItemKey[], previousKeys: ItemKey[] = []) {
  if (!previousKeys.length || !nextKeys.length) {
    return false
  }

  const sharedLength = Math.min(nextKeys.length, previousKeys.length)
  for (let index = 0; index < sharedLength; index += 1) {
    if (nextKeys[index] !== previousKeys[index]) {
      return false
    }
  }

  return true
}

function hasSameKeySet(nextKeys: ItemKey[], previousKeys: ItemKey[] = []) {
  if (nextKeys.length !== previousKeys.length) {
    return false
  }

  const previousKeySet = new Set(previousKeys)

  return previousKeySet.size === nextKeys.length && nextKeys.every(key => previousKeySet.has(key))
}

function syncMeasurementsForItems(nextKeys: ItemKey[], previousKeys: ItemKey[] = []) {
  if (!preservesLeadingKeys(nextKeys, previousKeys) && !hasSameKeySet(nextKeys, previousKeys) && itemHeights.size) {
    itemHeights.clear()
    heightVersion.value += 1
  }

  pruneMeasurements()
}

function invalidateMeasurementsForLayoutChange() {
  const nextColumnCount = columnCount.value
  const nextColumnWidth = columnWidth.value

  if (lastMeasuredColumnCount === nextColumnCount && Math.abs(lastMeasuredColumnWidth - nextColumnWidth) < 1) {
    return
  }

  lastMeasuredColumnCount = nextColumnCount
  lastMeasuredColumnWidth = nextColumnWidth

  if (!itemHeights.size) {
    return
  }

  itemHeights.clear()
  heightVersion.value += 1
}

onMounted(() => {
  mounted = true
  documentOverlayLocked = isDocumentOverlayLocked()
  syncOverlayGridState()
  scrollTarget = findScrollTarget()
  addScrollListener(scrollTarget)

  // 首次可测宽度先参与占位计算，避免父布局读取单列高度；最终尺寸仍由 ResizeObserver 持续校正。
  if (!shouldPauseVirtualSync() && trackRef.value?.clientWidth) syncLayoutWidth()

  resizeObserver = new ResizeObserver(queueLayoutSync)
  if (trackRef.value) {
    resizeObserver.observe(trackRef.value)
  }

  if (typeof MutationObserver !== 'undefined') {
    overlayLockObserver = new MutationObserver(handleOverlayLockChange)
    overlayLockObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    })
  }

  window.addEventListener('resize', handleWindowResize, { passive: true })

  queueLayoutSync()
  queueProgressiveRender()
})

onActivated(() => {
  mounted = true
  refreshScrollTarget()
  queueLayoutSync()
  queueProgressiveRender()
  requestAnimationFrame(queueLayoutSync)
})

onDeactivated(() => {
  mounted = false
  cancelProgressiveRender()
  removeScrollListener(scrollTarget)
  scrollTarget = null
})

onUnmounted(() => {
  mounted = false
  removeScrollListener(scrollTarget)
  scrollTarget = null

  window.removeEventListener('resize', handleWindowResize)
  resizeObserver?.disconnect()
  resizeObserver = null
  itemResizeObserver?.disconnect()
  itemResizeObserver = null
  overlayLockObserver?.disconnect()
  overlayLockObserver = null

  if (layoutFrameId !== null) {
    window.cancelAnimationFrame(layoutFrameId)
    layoutFrameId = null
  }

  if (scrollFrameId !== null) {
    window.cancelAnimationFrame(scrollFrameId)
    scrollFrameId = null
  }

  cancelProgressiveRender()
})

watch(
  itemKeys,
  (nextKeys, previousKeys) => {
    if (!preservesLeadingKeys(nextKeys, previousKeys) && !hasSameKeySet(nextKeys, previousKeys)) {
      cancelProgressiveRender()
      progressiveStartIndex.value = 0
      progressiveEndIndex.value = 0
    }
    syncMeasurementsForItems(nextKeys, previousKeys)
    syncProgressiveWindow()
    queueLayoutSync()
    queueProgressiveRender()
  },
  { immediate: true },
)

watch(
  [
    () => props.minItemWidth,
    () => props.gap,
    () => props.estimatedItemHeight,
    () => props.itemAspectRatio,
    () => props.columns,
    () => props.initialCount,
    () => props.batchSize,
  ],
  () => {
    cancelProgressiveRender()
    syncProgressiveWindow()
    queueLayoutSync()
    queueProgressiveRender()
  },
)

watch([columnCount, columnWidth], () => {
  cancelProgressiveRender()
  invalidateMeasurementsForLayoutChange()
  syncProgressiveWindow()
  queueViewportSync()
  queueProgressiveRender()
})

watch([calculatedViewportRange, calculatedVisibleRange], () => {
  cancelProgressiveRender()
  syncProgressiveWindow()
  queueProgressiveRender()
})

watch(
  [() => props.scrollToIndex, () => props.items.length, columnCount],
  ([scrollToIndex]) => {
    if (scrollToIndex === undefined || scrollToIndex < 0 || scrollToIndex >= props.items.length) {
      return
    }

    requestRevealItem(scrollToIndex)
  },
  { immediate: true },
)
</script>

<template>
  <div ref="containerRef" class="progressive-card-grid" @focusin="handleGridFocus">
    <!-- 完整高度由虚拟占位与可见网格共同承载，供上层自适应布局观察稳定的尺寸语义。 -->
    <div ref="trackRef" class="progressive-card-grid__track" data-layout-size-source>
      <div
        v-if="topSpacerHeight > 0"
        class="progressive-card-grid__spacer"
        :style="{ blockSize: `${topSpacerHeight}px` }"
        aria-hidden="true"
      />
      <div v-if="visibleCells.length > 0" class="progressive-card-grid__grid" :style="gridStyle">
        <div
          v-for="cell in visibleCells"
          :key="cell.key"
          :ref="getItemRef(cell.key)"
          class="progressive-card-grid__item"
          :data-progressive-grid-index="cell.index"
        >
          <!-- 复用网格已测量的列宽，卡片无需为响应式图片另建尺寸监听器。 -->
          <slot :item="cell.item" :index="cell.index" :column-width="layoutWidth > 0 ? columnWidth : undefined" />
        </div>
      </div>
      <div
        v-if="bottomSpacerHeight > 0"
        class="progressive-card-grid__spacer"
        :style="{ blockSize: `${bottomSpacerHeight}px` }"
        aria-hidden="true"
      />
    </div>
  </div>
</template>

<style scoped>
.progressive-card-grid {
  inline-size: 100%;
}

.progressive-card-grid__track {
  inline-size: 100%;
  min-block-size: 1px;
  overflow-anchor: none;
}

.progressive-card-grid__grid {
  display: grid;
}

.progressive-card-grid__item {
  inline-size: 100%;
  min-inline-size: 0;
}

.progressive-card-grid__item > :deep(*) {
  block-size: 100%;
  inline-size: 100%;
}
</style>
