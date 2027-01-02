/** 搜索快捷作用域前缀类型：> 功能与插件，@ 订阅，# 站点资源。 */
export type SearchScopePrefix = 'workspace' | 'subscribe' | 'sites'

/** 解析后的全局搜索查询结构。 */
export interface ParsedSearchQuery {
  /** 原始输入值。 */
  raw: string
  /** 去除首尾空白后的文本。 */
  trimmed: string
  /** 识别到的可选快捷前缀。 */
  prefix: SearchScopePrefix | null
  /** 去除快捷前缀后的有效检索关键词。 */
  keyword: string
  /** 按空白切分的小写词元列表。 */
  tokens: string[]
}

/** 用于模板安全高亮的文本分段。 */
export interface HighlightSegment {
  text: string
  match: boolean
}

const PINYIN_LETTERS = 'abcdefghjklmnopqrstwxyz'
const PINYIN_BOUNDARIES = '阿芭擦搭蛾发噶哈击喀垃妈拿哦啪期然撒塌挖昔压匝'
const zhCollator = typeof Intl !== 'undefined' ? new Intl.Collator('zh-CN') : null
const charInitialCache = new Map<string, string[]>()

/** 常见多音字在 MoviePilot 场景中的候选首字母，补足单一排序表遗漏。 */
const POLYPHONIC_INITIALS: Record<string, string[]> = {
  乐: ['y', 'l'],
  重: ['c', 'z'],
  行: ['x', 'h'],
  长: ['c', 'z'],
  藏: ['c', 'z'],
  查: ['c', 'z'],
  调: ['t', 'd'],
  传: ['c', 'z'],
  解: ['j', 'x'],
  数: ['s'],
}

/** 常见中文功能与影音词汇全拼映射，支持零依赖输入全拼快速命中菜单、设置与插件。 */
const DOMAIN_PINYIN_TERMS: ReadonlyArray<readonly [string, string]> = [
  ['订阅', 'dingyue'],
  ['插件', 'chajian'],
  ['下载', 'xiazai'],
  ['设置', 'shezhi'],
  ['设定', 'sheding'],
  ['站点', 'zhandian'],
  ['媒体库', 'meitiku'],
  ['媒体', 'meiti'],
  ['音乐', 'yinyue'],
  ['电影', 'dianying'],
  ['剧集', 'juji'],
  ['电视', 'dianshi'],
  ['影视', 'yingshi'],
  ['动漫', 'dongman'],
  ['通知', 'tongzhi'],
  ['消息', 'xiaoxi'],
  ['规则', 'guize'],
  ['目录', 'mulu'],
  ['搜索', 'sousuo'],
  ['整理', 'zhengli'],
  ['历史', 'lishi'],
  ['系统', 'xitong'],
  ['存储', 'cunchu'],
  ['用户', 'yonghu'],
  ['刮削', 'guaxue'],
  ['网络', 'wangluo'],
  ['服务', 'fuwu'],
  ['日志', 'rizhi'],
  ['工作流', 'gongzuoliu'],
  ['推荐', 'tuijian'],
  ['探索', 'tansuo'],
  ['日历', 'rili'],
  ['分享', 'fenxiang'],
  ['权限', 'quanxian'],
  ['助手', 'zhushou'],
  ['智能', 'zhineng'],
  ['基础', 'jichu'],
  ['高级', 'gaoji'],
  ['安全', 'anquan'],
  ['维护', 'weihu'],
  ['外观', 'waiguan'],
  ['主题', 'zhuti'],
  ['缓存', 'huancun'],
  ['任务', 'renwu'],
  ['文件', 'wenjian'],
  ['刷流', 'shualiu'],
  ['字幕', 'zimu'],
  ['合集', 'heji'],
  ['人物', 'renwu'],
  ['本地', 'bendi'],
  ['播放', 'bofang'],
  ['重命名', 'chongmingming'],
  ['识别', 'shibie'],
  ['代理', 'daili'],
  ['认证', 'renzheng'],
  ['仪表板', 'yibiaoban'],
  ['首页', 'shouye'],
]

const CJK_CHAR_RE = /^[\u4e00-\u9fa5]$/u
const ALNUM_CHAR_RE = /^[a-z0-9]$/iu
const ASCII_TOKEN_RE = /^[a-z0-9]+$/u

/** 提取单个字符的拼音首字母集合（含常见多音字）。 */
function getCharInitials(ch: string): string[] {
  const cached = charInitialCache.get(ch)
  if (cached) return cached

  let initials: string[] = []
  if (ALNUM_CHAR_RE.test(ch)) {
    initials = [ch.toLowerCase()]
  } else if (CJK_CHAR_RE.test(ch)) {
    const polyphonic = POLYPHONIC_INITIALS[ch]
    if (polyphonic) {
      initials = polyphonic
    } else if (zhCollator && zhCollator.compare(ch, PINYIN_BOUNDARIES[0]) >= 0) {
      for (let i = PINYIN_BOUNDARIES.length - 1; i >= 0; i--) {
        if (zhCollator.compare(ch, PINYIN_BOUNDARIES[i]) >= 0) {
          initials = [PINYIN_LETTERS[i]]
          break
        }
      }
    }
  }

  charInitialCache.set(ch, initials)
  return initials
}

/** 将中文文本展开为所有可能的首字母串（限制多音字组合上限避免指数膨胀）。 */
function buildInitialVariants(text: string): string[] {
  let variants = ['']
  for (const ch of text) {
    const initials = getCharInitials(ch)
    if (initials.length === 0) continue
    const next: string[] = []
    for (const prefix of variants) {
      for (const initial of initials) {
        next.push(prefix + initial)
        if (next.length >= 16) break
      }
      if (next.length >= 16) break
    }
    variants = next
  }
  return variants
}

/** 将文本中的常见中文词替换为全拼，便于全拼检索。 */
function buildDomainPinyinText(text: string): string {
  let result = text.toLowerCase()
  for (const [term, pinyin] of DOMAIN_PINYIN_TERMS) {
    if (result.includes(term)) {
      result = result.replaceAll(term, ` ${pinyin} `)
    }
  }
  return result.replace(/\s+/gu, '')
}

/** 解析全局搜索词，提取可选前缀（>、@、#）与规范化词元。 */
export function parseSearchQuery(raw: string | null | undefined): ParsedSearchQuery {
  const source = raw ?? ''
  const trimmed = source.trim()
  let prefix: SearchScopePrefix | null = null
  let keyword = trimmed

  if (trimmed.startsWith('>') || trimmed.startsWith('＞')) {
    prefix = 'workspace'
    keyword = trimmed.slice(1).trim()
  } else if (trimmed.startsWith('@')) {
    prefix = 'subscribe'
    keyword = trimmed.slice(1).trim()
  } else if (trimmed.startsWith('#')) {
    prefix = 'sites'
    keyword = trimmed.slice(1).trim()
  }

  const tokens = keyword ? keyword.toLowerCase().split(/\s+/u).filter(Boolean) : []

  return {
    raw: source,
    trimmed,
    prefix,
    keyword,
    tokens,
  }
}

/** 判断单个词元是否匹配目标字段（支持原文子串、拼音首字母和常见全拼）。 */
function matchTokenAgainstField(token: string, field: string): number {
  const lowerField = field.toLowerCase()
  if (lowerField === token) return 100
  if (lowerField.startsWith(token)) return 85
  if (lowerField.includes(token)) return 70

  if (ASCII_TOKEN_RE.test(token)) {
    const initials = buildInitialVariants(field)
    if (initials.some(item => item === token)) return 52
    if (initials.some(item => item.startsWith(token))) return 46
    if (initials.some(item => item.includes(token))) return 38

    const domainPinyin = buildDomainPinyinText(field)
    if (domainPinyin.startsWith(token)) return 44
    if (domainPinyin.includes(token)) return 36
  }

  return 0
}

/**
 * 综合评估关键词与多字段的匹配相关度；返回 0 表示未命中。
 * 首个非空字段视为标题主字段，命中权重高于描述等次字段。
 */
export function matchSearchText(query: string, ...fields: Array<string | null | undefined>): number {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return 0

  const validFields = fields.map(field => field?.trim() ?? '').filter((field): field is string => field.length > 0)
  if (validFields.length === 0) return 0

  const primaryField = validFields[0]
  const primaryLower = primaryField.toLowerCase()

  if (primaryLower === normalized) return 100
  if (primaryLower.startsWith(normalized)) return 88
  if (primaryLower.includes(normalized)) return 74

  for (let i = 1; i < validFields.length; i++) {
    if (validFields[i].toLowerCase().includes(normalized)) return 56
  }

  const tokens = normalized.split(/\s+/u).filter(Boolean)
  if (tokens.length > 1) {
    let totalScore = 0
    for (const token of tokens) {
      let bestTokenScore = 0
      validFields.forEach((field, index) => {
        const score = matchTokenAgainstField(token, field)
        const weighted = index === 0 ? score : Math.round(score * 0.85)
        if (weighted > bestTokenScore) bestTokenScore = weighted
      })
      if (bestTokenScore === 0) return 0
      totalScore += bestTokenScore
    }
    return Math.min(68, Math.round(totalScore / tokens.length))
  }

  let bestSingleScore = 0
  validFields.forEach((field, index) => {
    const score = matchTokenAgainstField(normalized, field)
    const weighted = index === 0 ? score : Math.round(score * 0.82)
    if (weighted > bestSingleScore) bestSingleScore = weighted
  })
  return bestSingleScore
}

/** 按关键词词元安全拆分高亮片段，不依赖 HTML 拼接。 */
export function splitHighlightSegments(text: string, query: string): HighlightSegment[] {
  if (!text) return []
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/u)
    .filter(token => token.length > 0)

  if (tokens.length === 0) return [{ text, match: false }]

  const lowerText = text.toLowerCase()
  const ranges: Array<[number, number]> = []

  for (const token of tokens) {
    let startIndex = 0
    while (startIndex < lowerText.length) {
      const foundIndex = lowerText.indexOf(token, startIndex)
      if (foundIndex === -1) break
      ranges.push([foundIndex, foundIndex + token.length])
      startIndex = foundIndex + token.length
    }
  }

  if (ranges.length === 0) return [{ text, match: false }]

  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  const merged: Array<[number, number]> = []
  for (const range of ranges) {
    const last = merged.at(-1)
    if (!last || range[0] > last[1]) {
      merged.push([...range])
    } else if (range[1] > last[1]) {
      last[1] = range[1]
    }
  }

  const segments: HighlightSegment[] = []
  let cursor = 0
  for (const [start, end] of merged) {
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), match: false })
    }
    segments.push({ text: text.slice(start, end), match: true })
    cursor = end
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), match: false })
  }
  return segments
}
