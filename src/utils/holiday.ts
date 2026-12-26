/** 支持的节日彩蛋标识。 */
export type HolidayId =
  | 'new-year'
  | 'spring-festival'
  | 'lantern-festival'
  | 'dragon-boat'
  | 'qixi'
  | 'mid-autumn'
  | 'programmer-day'
  | 'halloween'
  | 'christmas'

/** 品牌 Logo 右上角叠加的轻量节日挂件类型。 */
export type HolidayLogoAccessory =
  'santa-hat' | 'firecracker' | 'lantern' | 'zongzi' | 'heart' | 'full-moon' | 'code' | 'pumpkin' | 'sparkle'

/** 节日动效播放方式。 */
export type HolidayEffectKind = 'snow' | 'fireworks' | 'confetti' | 'none'

/** 单个节日的展示与动画配置。 */
export interface HolidayDefinition {
  /** 节日唯一标识。 */
  id: HolidayId
  /** 默认使用的动效类型。 */
  effect: HolidayEffectKind
  /** 叠加在 Logo 上的矢量挂件。 */
  logoAccessory: HolidayLogoAccessory | null
  /** 烟花/礼花使用的主配色。 */
  colors: readonly string[]
  /** 可选的文本/Emoji 粒子（优先通过 shapeFromText 绘制，不支持时自动降级）。 */
  glyphs?: readonly string[]
  /** 圣诞等节日的常驻柔和飘雪氛围。 */
  ambientSnow?: boolean
}

/** 命中节日后的运行时上下文。 */
export interface HolidayMatch {
  /** 命中的节日配置。 */
  holiday: HolidayDefinition
  /** 归属年份，用于控制自动爆发动画“每年仅播一次”。 */
  year: number
  /** 是否来自 URL ?holiday= 预览参数；预览模式下忽略已播记录。 */
  isPreview: boolean
  /** 持久化“已自动播放”记录的 localStorage 键名。 */
  storageKey: string
}

/** 农历月日解析结果。 */
export interface LunarDateParts {
  /** 农历月份（1-12）。 */
  month: number
  /** 农历日期（1-30）。 */
  day: number
  /** 是否为闰月。 */
  isLeap: boolean
}

export const HOLIDAY_URL_PARAM = 'holiday'
export const HOLIDAY_PLAYED_STORAGE_PREFIX = 'moviepilot-holiday-played'

const CHINESE_MONTH_MAP: Readonly<Record<string, number>> = {
  正: 1,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
  冬: 11,
  十一: 11,
  腊: 12,
  十二: 12,
}

export const HOLIDAY_DEFINITIONS: Readonly<Record<HolidayId, HolidayDefinition>> = {
  'new-year': {
    id: 'new-year',
    effect: 'fireworks',
    logoAccessory: 'sparkle',
    colors: ['#FFD54F', '#7C4DFF', '#40C4FF', '#FFFFFF', '#FF4081'],
  },
  'spring-festival': {
    id: 'spring-festival',
    effect: 'fireworks',
    logoAccessory: 'firecracker',
    colors: ['#E53935', '#FF5252', '#FFD54F', '#FFB300', '#FFF8E1'],
    glyphs: ['🧧', '✨'],
  },
  'lantern-festival': {
    id: 'lantern-festival',
    effect: 'fireworks',
    logoAccessory: 'lantern',
    colors: ['#FF7043', '#FFD54F', '#FFCA28', '#FFE082', '#EF5350'],
    glyphs: ['🏮', '✨'],
  },
  'dragon-boat': {
    id: 'dragon-boat',
    effect: 'confetti',
    logoAccessory: 'zongzi',
    colors: ['#26A69A', '#66BB6A', '#FFD54F', '#43A047'],
    glyphs: ['粽', '🌿'],
  },
  'qixi': {
    id: 'qixi',
    effect: 'confetti',
    logoAccessory: 'heart',
    colors: ['#F48FB1', '#CE93D8', '#FFD54F', '#F06292'],
    glyphs: ['✨', '💗'],
  },
  'mid-autumn': {
    id: 'mid-autumn',
    effect: 'confetti',
    logoAccessory: 'full-moon',
    colors: ['#FFD54F', '#FFB74D', '#FFF59D', '#81D4FA'],
    glyphs: ['🌙', '✨'],
  },
  'programmer-day': {
    id: 'programmer-day',
    effect: 'confetti',
    logoAccessory: 'code',
    colors: ['#7C4DFF', '#00E5FF', '#69F0AE', '#FFFFFF'],
    glyphs: ['</>', '0', '1'],
  },
  'halloween': {
    id: 'halloween',
    effect: 'confetti',
    logoAccessory: 'pumpkin',
    colors: ['#FF6D00', '#FFAB00', '#7C4DFF', '#FFB74D'],
    glyphs: ['🎃', '✨'],
  },
  'christmas': {
    id: 'christmas',
    effect: 'snow',
    logoAccessory: 'santa-hat',
    colors: ['#FFFFFF', '#E3F2FD', '#E53935', '#2E7D32', '#FFD54F'],
    ambientSnow: true,
  },
}

const VALID_HOLIDAY_IDS = new Set<string>(Object.keys(HOLIDAY_DEFINITIONS))

let chineseCalendarFormatter: Intl.DateTimeFormat | null | undefined

/**
 * 复用同一个 Intl 农历格式化实例，避免在每次日期计算时重复创建。
 * 宿主环境不支持 chinese 日历时返回 null，仅回退公历节日判断。
 */
function getChineseCalendarFormatter(): Intl.DateTimeFormat | null {
  if (chineseCalendarFormatter !== undefined) return chineseCalendarFormatter

  try {
    chineseCalendarFormatter = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
      month: 'numeric',
      day: 'numeric',
    })
  } catch {
    chineseCalendarFormatter = null
  }

  return chineseCalendarFormatter
}

/** 将 Intl 农历 month 字符串兼容解析为 1-12，兼容数字、中文月名及闰月前缀。 */
function parseLunarMonth(raw: string): { month: number; isLeap: boolean } | null {
  const cleaned = raw.replace(/月$/u, '').trim()
  const isLeap = cleaned.startsWith('闰') || /^leap/i.test(cleaned)
  const stripped = cleaned.replace(/^闰/u, '').replace(/bis$/i, '').trim()

  const numeric = Number.parseInt(stripped, 10)
  if (Number.isInteger(numeric) && numeric >= 1 && numeric <= 12) {
    return { month: numeric, isLeap }
  }

  const mapped = CHINESE_MONTH_MAP[stripped]
  if (mapped) return { month: mapped, isLeap }

  return null
}

/** 读取指定公历日期对应的农历月日（零依赖原生 Intl 实现）。 */
export function getLunarMonthDay(date: Date): LunarDateParts | null {
  const formatter = getChineseCalendarFormatter()
  if (!formatter) return null

  try {
    const parts = formatter.formatToParts(date)
    const monthPart = parts.find(part => part.type === 'month')?.value
    const dayPart = parts.find(part => part.type === 'day')?.value
    if (!monthPart || !dayPart) return null

    const parsedMonth = parseLunarMonth(monthPart)
    const day = Number.parseInt(dayPart, 10)
    if (!parsedMonth || !Number.isInteger(day) || day < 1 || day > 30) return null

    return {
      month: parsedMonth.month,
      day,
      isLeap: parsedMonth.isLeap,
    }
  } catch {
    return null
  }
}

/** 从 URL 查询参数中读取 ?holiday= 预览指令。 */
export function readHolidayOverrideFromUrl(search?: string): string | null {
  const rawSearch = search ?? (typeof window !== 'undefined' ? window.location.search : '')
  if (!rawSearch) return null

  try {
    const params = new URLSearchParams(rawSearch)
    const value = params.get(HOLIDAY_URL_PARAM)?.trim().toLowerCase()
    return value || null
  } catch {
    return null
  }
}

/** 生成指定节日与年份对应的“已播放”存储键。 */
export function createHolidayPlayedStorageKey(id: HolidayId, year: number): string {
  return `${HOLIDAY_PLAYED_STORAGE_PREFIX}:${year}:${id}`
}

/** 构造节日匹配结果。 */
function buildMatch(id: HolidayId, year: number, isPreview: boolean): HolidayMatch {
  return {
    holiday: HOLIDAY_DEFINITIONS[id],
    year,
    isPreview,
    storageKey: createHolidayPlayedStorageKey(id, year),
  }
}

/**
 * 判断给定日期是否命中预设公历或农历节日。
 * 传入 `override` 时优先服从预览参数：`'none'` / `'off'` 强制关闭，合法节日 ID 强制开启预览。
 */
export function detectActiveHoliday(date: Date = new Date(), override?: string | null): HolidayMatch | null {
  const year = date.getFullYear()
  const normalizedOverride = override?.trim().toLowerCase()

  if (normalizedOverride === 'none' || normalizedOverride === 'off') {
    return null
  }
  if (normalizedOverride && VALID_HOLIDAY_IDS.has(normalizedOverride)) {
    return buildMatch(normalizedOverride as HolidayId, year, true)
  }

  const solarMonth = date.getMonth() + 1
  const solarDay = date.getDate()

  // 圣诞节（12 月 24 日至 26 日）
  if (solarMonth === 12 && solarDay >= 24 && solarDay <= 26) {
    return buildMatch('christmas', year, false)
  }
  // 元旦（1 月 1 日至 3 日）
  if (solarMonth === 1 && solarDay >= 1 && solarDay <= 3) {
    return buildMatch('new-year', year, false)
  }
  // 程序员节（10 月 24 日）
  if (solarMonth === 10 && solarDay === 24) {
    return buildMatch('programmer-day', year, false)
  }
  // 万圣节（10 月 31 日）
  if (solarMonth === 10 && solarDay === 31) {
    return buildMatch('halloween', year, false)
  }

  const lunar = getLunarMonthDay(date)
  if (!lunar) return null

  // 除夕：明天为农历正月初一，统一归入下一农历年的春节记录。
  const tomorrow = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)
  const tomorrowLunar = getLunarMonthDay(tomorrow)
  if (tomorrowLunar && !tomorrowLunar.isLeap && tomorrowLunar.month === 1 && tomorrowLunar.day === 1) {
    return buildMatch('spring-festival', tomorrow.getFullYear(), false)
  }

  if (lunar.isLeap) return null

  // 春节（正月初一至初七）
  if (lunar.month === 1 && lunar.day >= 1 && lunar.day <= 7) {
    return buildMatch('spring-festival', year, false)
  }
  // 元宵节（正月十五）
  if (lunar.month === 1 && lunar.day === 15) {
    return buildMatch('lantern-festival', year, false)
  }
  // 端午节（五月初五）
  if (lunar.month === 5 && lunar.day === 5) {
    return buildMatch('dragon-boat', year, false)
  }
  // 七夕（七月初七）
  if (lunar.month === 7 && lunar.day === 7) {
    return buildMatch('qixi', year, false)
  }
  // 中秋节（八月十五）
  if (lunar.month === 8 && lunar.day === 15) {
    return buildMatch('mid-autumn', year, false)
  }

  return null
}

/** 判断当前路由是否为独立全屏舞台，需屏蔽全局节日粒子叠层。 */
export function isHolidayLayerExcludedRoute(path: string): boolean {
  const normalized = path.split('?')[0].split('#')[0]
  return normalized === '/annual-report' || normalized.startsWith('/annual-report/')
}

/** 读取指定节日自动动画是否已播放过。 */
export function hasHolidayEffectPlayed(storageKey: string): boolean {
  if (typeof localStorage === 'undefined') return false

  try {
    return localStorage.getItem(storageKey) === '1'
  } catch {
    return false
  }
}

/** 标记指定节日自动动画已在当年播放过。 */
export function markHolidayEffectPlayed(storageKey: string): void {
  if (typeof localStorage === 'undefined') return

  try {
    localStorage.setItem(storageKey, '1')
  } catch {
    // 隐私模式或存储配额已满时静默忽略，不影响正常浏览。
  }
}

let consoleBannerPrinted = false

/** 在浏览器控制台输出一次克制的 MoviePilot 彩蛋问候。 */
export function printConsoleEasterEgg(version?: string): void {
  if (consoleBannerPrinted || typeof window === 'undefined' || typeof console === 'undefined') return
  consoleBannerPrinted = true

  const badgeText = version ? ` v${version} ` : ''
  console.info(
    `%c MoviePilot %c${badgeText}%c ↑↑↓↓←→←→BA 试试小彩蛋`,
    'background:#8D51F9;color:#fff;font-weight:600;padding:2px 6px;border-radius:4px 0 0 4px;',
    'background:#2e263d;color:#e7e3fc;padding:2px 4px;border-radius:0 4px 4px 0;',
    'color:#8D51F9;padding-left:6px;font-weight:500;',
  )
}
