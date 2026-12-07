/**
 * 联邦插件样式隔离守卫：
 * 1. 将动态注入的插件样式表统一置前到宿主样式锚点之前，避免同权重全局规则覆盖宿主圆角与主题；
 * 2. 拦截插件误打包的独立 vuetify*.css，避免重复注入 Vuetify 工具类（如 .rounded-* !important）破坏宿主样式；
 * 3. 按当前挂载的插件引用计数启停对应样式表，离开插件页面后立即禁用，杜绝跨页样式残留。
 */

interface RegisteredPluginStyleOrigin {
  ownerKey: string
  prefix: string
}

const HOST_STYLE_ANCHOR_COMMENT = 'mp-host-styles-start'
const PLUGIN_FILE_PATH_PATTERN = /\/plugin\/file\/([^/]+)\//i
const BUNDLED_VUETIFY_CSS_PATTERN = /^vuetify(?:[-._][a-z0-9_-]+)?\.css$/i

const registeredOrigins: RegisteredPluginStyleOrigin[] = []
const remoteIdToOwnerKey = new Map<string, string>()
const trackedLinks = new Map<HTMLLinkElement, string>()
const activeLeaseCounts = new Map<string, number>()

let headObserver: MutationObserver | null = null
let hostStyleAnchor: Comment | null = null
let guardInstalled = false

/** 规范化插件标识，统一匹配远端注册 ID、源插件 ID 与静态资源目录名。 */
export function normalizePluginStyleKey(id: string | null | undefined): string {
  return typeof id === 'string' ? id.trim().toLowerCase() : ''
}

/** 识别插件误打包的独立 Vuetify 样式文件（宿主已全局共享 Vuetify 样式）。 */
export function isBundledVuetifyStylesheet(href: string): boolean {
  if (!href) return false
  try {
    const pathname = new URL(href, typeof document !== 'undefined' ? document.baseURI : 'http://localhost/').pathname
    const basename = pathname.split('/').pop() || ''
    return BUNDLED_VUETIFY_CSS_PATTERN.test(basename)
  } catch {
    const clean = href.split(/[?#]/)[0] || ''
    const basename = clean.split('/').pop() || ''
    return BUNDLED_VUETIFY_CSS_PATTERN.test(basename)
  }
}

/** 从样式表地址解析所属插件键；非插件样式表返回 null。 */
export function resolvePluginStyleOwner(href: string): string | null {
  if (!href) return null
  const baseUri = typeof document !== 'undefined' ? document.baseURI : 'http://localhost/'
  let resolvedUrl: URL
  try {
    resolvedUrl = new URL(href, baseUri)
  } catch {
    return null
  }
  const normalizedHref = `${resolvedUrl.origin}${resolvedUrl.pathname}`

  // 优先按已注册 remote 的最长路径前缀匹配，确保自定义入口地址与多实例插件准确归属。
  let bestMatch: RegisteredPluginStyleOrigin | null = null
  for (const origin of registeredOrigins) {
    if (normalizedHref.startsWith(origin.prefix)) {
      if (!bestMatch || origin.prefix.length > bestMatch.prefix.length) {
        bestMatch = origin
      }
    }
  }
  if (bestMatch) return bestMatch.ownerKey

  const fallbackMatch = resolvedUrl.pathname.match(PLUGIN_FILE_PATH_PATTERN)
  if (fallbackMatch?.[1]) {
    return normalizePluginStyleKey(decodeURIComponent(fallbackMatch[1]))
  }
  return null
}

/** 确保在宿主首个样式节点之前存在稳定锚点，供插件样式表统一前置插入。 */
function ensureHostStyleAnchor(): Comment | null {
  if (typeof document === 'undefined' || !document.head) return null
  if (hostStyleAnchor && hostStyleAnchor.parentNode === document.head) {
    return hostStyleAnchor
  }

  const head = document.head
  for (const child of Array.from(head.childNodes)) {
    if (child.nodeType === Node.COMMENT_NODE && child.textContent === HOST_STYLE_ANCHOR_COMMENT) {
      hostStyleAnchor = child as Comment
      return hostStyleAnchor
    }
  }

  const anchor = document.createComment(HOST_STYLE_ANCHOR_COMMENT)
  const firstHostStyle = Array.from(head.children).find(el => {
    if (el instanceof HTMLLinkElement) {
      return (
        el.rel === 'stylesheet' &&
        !el.dataset.mpPluginStyle &&
        !resolvePluginStyleOwner(el.getAttribute('href') || el.href)
      )
    }
    return el.tagName === 'STYLE'
  })

  if (firstHostStyle) {
    head.insertBefore(anchor, firstHostStyle)
  } else {
    head.insertBefore(anchor, head.firstChild)
  }
  hostStyleAnchor = anchor
  return anchor
}

/** 判断节点是否为外部样式表 link。 */
function isStylesheetLink(node: Node): node is HTMLLinkElement {
  if (!(node instanceof HTMLLinkElement)) return false
  const rel = (node.getAttribute('rel') || node.rel || '').toLowerCase()
  return rel.split(/\s+/).includes('stylesheet')
}

/** 判断目标节点当前是否已位于宿主样式锚点之前。 */
function isBeforeAnchor(node: Node, anchor: Node): boolean {
  return Boolean(node.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING)
}

/** 按当前引用计数与拦截标记同步单个插件样式表的启停状态。 */
function applyPluginLinkState(link: HTMLLinkElement, ownerKey: string): void {
  if (link.dataset.mpPluginBlockedVuetify === 'true') {
    link.disabled = true
    link.media = 'not all'
    return
  }

  const active = (activeLeaseCounts.get(ownerKey) ?? 0) > 0
  const originalMedia = link.dataset.mpPluginOriginalMedia ?? ''
  link.disabled = !active
  link.media = active ? originalMedia : 'not all'
}

/** 同步所有已跟踪插件样式表的启停状态，并清理已从 DOM 移除的节点。 */
function syncPluginStylesheetStates(): void {
  for (const [link, ownerKey] of trackedLinks.entries()) {
    if (!link.isConnected) {
      trackedLinks.delete(link)
      continue
    }
    applyPluginLinkState(link, ownerKey)
  }
}

/** 接管一个由联邦插件注入的样式表 link：前置排序、拦截重复 Vuetify CSS 并纳入生命周期管理。 */
function adoptPluginStylesheetLink(link: HTMLLinkElement): void {
  const href = link.getAttribute('href') || link.href
  const ownerKey = resolvePluginStyleOwner(href)
  if (!ownerKey) return

  if (!link.dataset.mpPluginStyle) {
    link.dataset.mpPluginStyle = ownerKey
    link.dataset.mpPluginOriginalMedia = link.getAttribute('media') || ''
  }

  if (isBundledVuetifyStylesheet(href)) {
    link.dataset.mpPluginBlockedVuetify = 'true'
  }

  trackedLinks.set(link, ownerKey)

  const anchor = ensureHostStyleAnchor()
  if (anchor && link.parentNode === document.head && !isBeforeAnchor(link, anchor)) {
    document.head.insertBefore(link, anchor)
  }

  applyPluginLinkState(link, ownerKey)
}

/** 扫描 head 中已有的样式表，接管任何已经挂载的插件样式。 */
function scanExistingHeadLinks(): void {
  if (typeof document === 'undefined' || !document.head) return
  for (const child of Array.from(document.head.children)) {
    if (isStylesheetLink(child)) {
      adoptPluginStylesheetLink(child)
    }
  }
}

/** 安装联邦插件样式守卫（幂等，应在主应用加载远程插件前调用）。 */
export function installPluginStyleGuard(): void {
  if (guardInstalled || typeof document === 'undefined' || !document.head) return
  guardInstalled = true
  ensureHostStyleAnchor()
  scanExistingHeadLinks()

  if (typeof MutationObserver === 'undefined') return
  headObserver = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      for (const node of Array.from(mutation.addedNodes)) {
        if (isStylesheetLink(node)) {
          adoptPluginStylesheetLink(node)
        }
      }
    }
  })
  headObserver.observe(document.head, { childList: true })
}

/** 登记远程插件入口 URL，使守卫能精准识别该插件注入的所有 CSS 资产。 */
export function registerPluginStyleOrigin(pluginId: string, entryUrl: string): void {
  const normalizedPluginId = normalizePluginStyleKey(pluginId)
  if (!normalizedPluginId || !entryUrl) return

  installPluginStyleGuard()

  const baseUri = typeof document !== 'undefined' ? document.baseURI : 'http://localhost/'
  try {
    const parsed = new URL(entryUrl, baseUri)
    const dirPrefix = `${parsed.origin}${parsed.pathname.slice(0, parsed.pathname.lastIndexOf('/') + 1)}`
    const prefixes = [dirPrefix]

    const pluginFileMatch = parsed.pathname.match(PLUGIN_FILE_PATH_PATTERN)
    // 多实例插件共享源插件静态目录，归属键优先使用目录名，确保源插件与各实例共用同一份引用计数。
    const ownerKey = pluginFileMatch?.[1]
      ? normalizePluginStyleKey(decodeURIComponent(pluginFileMatch[1]))
      : normalizedPluginId
    remoteIdToOwnerKey.set(normalizedPluginId, ownerKey)

    if (pluginFileMatch) {
      const rootEnd = (pluginFileMatch.index ?? 0) + pluginFileMatch[0].length
      prefixes.push(`${parsed.origin}${parsed.pathname.slice(0, rootEnd)}`)
    }

    for (const prefix of prefixes) {
      if (!registeredOrigins.some(item => item.ownerKey === ownerKey && item.prefix === prefix)) {
        registeredOrigins.push({ ownerKey, prefix })
      }
    }
  } catch {
    return
  }

  scanExistingHeadLinks()
}

/**
 * 为当前挂载的插件宿主申请样式租约；返回幂等释放函数。
 * 当某插件所有租约释放完毕后，其样式表立即禁用，避免污染宿主其它页面。
 */
export function acquirePluginStyleLease(ids: ReadonlyArray<string | null | undefined>): () => void {
  installPluginStyleGuard()
  const keySet = new Set<string>()
  for (const rawId of ids) {
    const normalized = normalizePluginStyleKey(rawId)
    if (!normalized) continue
    keySet.add(normalized)
    const mappedOwner = remoteIdToOwnerKey.get(normalized)
    if (mappedOwner) keySet.add(mappedOwner)
  }
  const keys = [...keySet]
  if (!keys.length) return () => undefined

  for (const key of keys) {
    activeLeaseCounts.set(key, (activeLeaseCounts.get(key) ?? 0) + 1)
  }
  syncPluginStylesheetStates()

  let released = false
  return () => {
    if (released) return
    released = true
    for (const key of keys) {
      const next = (activeLeaseCounts.get(key) ?? 0) - 1
      if (next <= 0) {
        activeLeaseCounts.delete(key)
      } else {
        activeLeaseCounts.set(key, next)
      }
    }
    syncPluginStylesheetStates()
  }
}

/** 仅用于单元测试重置守卫内部状态。 */
export function resetPluginStyleGuardForTests(): void {
  headObserver?.disconnect()
  headObserver = null
  hostStyleAnchor?.remove()
  hostStyleAnchor = null
  guardInstalled = false
  registeredOrigins.length = 0
  remoteIdToOwnerKey.clear()
  trackedLinks.clear()
  activeLeaseCounts.clear()
}
