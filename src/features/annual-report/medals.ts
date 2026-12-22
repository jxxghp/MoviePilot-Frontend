import type { CodeFacts, CommunityMedalRecord, MedalKey, PluginFacts } from '@/utils/communityMedals'
import { formatCount } from './format'

/**
 * 社区勋章舞台陈列优先级：核心荣誉勋章居首，对称排布时自动落于视觉正中。
 * 顺序：主创 > 启幕 > 守夜 > 编剧 > 布景 > 掌灯 > 试映。
 */
export const MEDAL_SHOWCASE_PRIORITY: readonly MedalKey[] = [
  'maintainer',
  'pioneer',
  'security',
  'code',
  'plugin',
  'helper',
  'tester',
] as const

const PRIORITY_INDEX = new Map<MedalKey, number>(MEDAL_SHOWCASE_PRIORITY.map((key, idx) => [key, idx]))

/** 按核心荣誉优先级对已持有勋章排序（不修改原数组）。 */
export function sortMedalsByShowcasePriority(medals: readonly CommunityMedalRecord[]): CommunityMedalRecord[] {
  return [...medals].sort((a, b) => {
    const pa = PRIORITY_INDEX.get(a.key) ?? 99
    const pb = PRIORITY_INDEX.get(b.key) ?? 99
    return pa - pb
  })
}

/** 对称扇形陈列中的单个槽位描述。 */
export interface SymmetricalMedalSlot {
  record: CommunityMedalRecord
  /** 相对视觉中心的偏移量：0 表示正中焦点，负数为左侧、正数为右侧。 */
  offset: number
  /** 距离中心的层数（0 为中心，1 为紧邻两侧，依此类推）。 */
  depth: number
}

/**
 * 将已持有勋章按中心焦点对称展开为 `left..., CENTER, ...right` 槽位。
 * 默认以最高优先级勋章（如 `maintainer` 主创）居中，用户点选任意侧翼勋章时切换其为居中焦点。
 */
export function arrangeSymmetricalMedals(
  medals: readonly CommunityMedalRecord[],
  focusKey?: MedalKey | null,
): {
  slots: SymmetricalMedalSlot[]
  active: CommunityMedalRecord | null
} {
  const sorted = sortMedalsByShowcasePriority(medals)
  if (sorted.length === 0) return { slots: [], active: null }

  const active = sorted.find(item => item.key === focusKey) ?? sorted[0]
  const rest = sorted.filter(item => item.key !== active.key)

  const left: SymmetricalMedalSlot[] = []
  const right: SymmetricalMedalSlot[] = []

  rest.forEach((record, idx) => {
    const depth = Math.floor(idx / 2) + 1
    if (idx % 2 === 0) {
      left.unshift({ record, offset: -depth, depth })
    } else {
      right.push({ record, offset: depth, depth })
    }
  })

  const slots: SymmetricalMedalSlot[] = [...left, { record: active, offset: 0, depth: 0 }, ...right]
  return { slots, active }
}

/** 社区共建者彩蛋卡片数据（完全基于已加载的勋章事实计算，零额外请求）。 */
export interface ContributorEasterEgg {
  /** 简短事实摘要行（插件安装量、官方仓贡献数等）。 */
  lines: string[]
  /** 针对最高优先级人工荣誉勋章的专属致谢语。 */
  thankYou: string | null
  /** 对应的最高优先级荣誉键，用于图标或测试断言。 */
  leadKey: MedalKey
}

const MANUAL_THANK_YOU_ZH: Partial<Record<MedalKey, string>> = {
  maintainer: '致谢主创持续掌舵，让 MoviePilot 稳健驶向下一程。',
  pioneer: '致谢启幕同行者，自最初的星火便与社区并肩。',
  security: '致谢守夜人默默巡航，守护每一座私人媒体库的安全边界。',
  helper: '致谢掌灯人温暖答疑，照亮无数同好从零搭起片库的路。',
  tester: '致谢试映官先行探路，把潜在缺陷拦在正式发布之前。',
}

const MANUAL_THANK_YOU_TW: Partial<Record<MedalKey, string>> = {
  maintainer: '致謝主創持續掌舵，讓 MoviePilot 穩健駛向下一程。',
  pioneer: '致謝啟幕同行者，自最初的星火便與社群並肩。',
  security: '致謝守夜人默默巡航，守護每一座私人媒體庫的安全邊界。',
  helper: '致謝掌燈人溫暖答疑，照亮無數同好從零搭起片庫的路。',
  tester: '致謝試映官先行探路，把潛在缺陷攔在正式發布之前。',
}

const MANUAL_THANK_YOU_EN: Partial<Record<MedalKey, string>> = {
  maintainer: 'Thank you for steering MoviePilot forward as a Core Crew maintainer.',
  pioneer: 'Thank you for standing with the community from the very first curtain rise.',
  security: 'Thank you for keeping watch over the security of every media library.',
  helper: 'Thank you for lighting the way and helping fellow hosts get started.',
  tester: 'Thank you for catching edge cases early in every preview screening.',
}

const MANUAL_PRIORITY: readonly MedalKey[] = ['maintainer', 'pioneer', 'security', 'helper', 'tester']

function isPluginFacts(facts: unknown): facts is PluginFacts {
  return Boolean(facts && typeof facts === 'object' && 'installs' in facts)
}

function isCodeFacts(facts: unknown): facts is CodeFacts {
  return Boolean(facts && typeof facts === 'object' && 'total' in facts)
}

/** 格式化较大的安装量数字（中文用万，英文用 K/M）。 */
function formatInstallsCompact(installs: number, locale: string): string {
  if (locale === 'en-US') {
    if (installs >= 1_000_000) return `${(installs / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
    if (installs >= 10_000) return `${(installs / 1_000).toFixed(1).replace(/\.0$/, '')}K`
    return formatCount(installs, 'en-US')
  }
  if (installs >= 10_000) {
    const unit = locale === 'zh-TW' ? ' 萬' : ' 万'
    return `${(installs / 10_000).toFixed(1).replace(/\.0$/, '')}${unit}`
  }
  return formatCount(installs, 'zh-CN')
}

/**
 * 基于已持有的社区勋章纯前端合成「幕后彩蛋 · 致谢共建者」内容。
 * 零勋章时返回 null，绝不展示推广或引导文案。
 */
export function buildContributorEasterEgg(
  medals: readonly CommunityMedalRecord[],
  locale = 'zh-CN',
): ContributorEasterEgg | null {
  const sorted = sortMedalsByShowcasePriority(medals)
  if (sorted.length === 0) return null

  const lines: string[] = []
  const pluginMedal = sorted.find(item => item.key === 'plugin')
  if (pluginMedal && isPluginFacts(pluginMedal.facts) && pluginMedal.facts.installs > 0) {
    const plugins = pluginMedal.facts.plugins ?? []
    const topPlugin = [...plugins].sort((a, b) => b.installs - a.installs)[0]
    const installsLabel = formatInstallsCompact(pluginMedal.facts.installs, locale)
    if (locale === 'en-US') {
      const topPart = topPlugin?.name ? ` · led by ${topPlugin.name}` : ''
      lines.push(`${plugins.length || 1} community plugins · ${installsLabel} total installs${topPart}`)
    } else if (locale === 'zh-TW') {
      const topPart = topPlugin?.name ? ` · 代表外掛《${topPlugin.name}》` : ''
      lines.push(`署名 ${plugins.length || 1} 款外掛 · 累計服務 ${installsLabel} 次安裝${topPart}`)
    } else {
      const topPart = topPlugin?.name ? ` · 代表插件《${topPlugin.name}》` : ''
      lines.push(`署名 ${plugins.length || 1} 款插件 · 累计服务 ${installsLabel} 次安装${topPart}`)
    }
  }

  const codeMedal = sorted.find(item => item.key === 'code')
  if (codeMedal && isCodeFacts(codeMedal.facts) && codeMedal.facts.total > 0) {
    const repoCount = codeMedal.facts.repositories?.length ?? 0
    const totalLabel = formatCount(codeMedal.facts.total, locale === 'en-US' ? 'en-US' : 'zh-CN')
    if (locale === 'en-US') {
      const repoPart = repoCount > 0 ? `across ${repoCount} official repos` : 'to official repos'
      lines.push(`${totalLabel} accepted contributions ${repoPart}`)
    } else if (locale === 'zh-TW') {
      const repoPart = repoCount > 0 ? `跨越 ${repoCount} 個官方倉 · ` : ''
      lines.push(`${repoPart}累計 ${totalLabel} 次被採納的程式碼貢獻`)
    } else {
      const repoPart = repoCount > 0 ? `跨越 ${repoCount} 个官方仓 · ` : ''
      lines.push(`${repoPart}累计 ${totalLabel} 次被采纳的代码贡献`)
    }
  }

  const manualKey = MANUAL_PRIORITY.find(key => sorted.some(item => item.key === key))
  const thankMap =
    locale === 'en-US' ? MANUAL_THANK_YOU_EN : locale === 'zh-TW' ? MANUAL_THANK_YOU_TW : MANUAL_THANK_YOU_ZH
  const thankYou = manualKey ? (thankMap[manualKey] ?? null) : null

  if (lines.length === 0 && !thankYou) {
    // 持有编剧或布景勋章但名单暂未附带明细 facts 时，仍给出克制的共建致谢。
    const fallbackThank =
      locale === 'en-US'
        ? 'Thank you for building MoviePilot together with the open-source community.'
        : locale === 'zh-TW'
          ? '感謝你與開源社群並肩共建，讓 MoviePilot 持續進化。'
          : '感谢你与开源社区并肩共建，让 MoviePilot 持续进化。'
    return { lines, thankYou: fallbackThank, leadKey: sorted[0].key }
  }

  return { lines, thankYou, leadKey: sorted[0].key }
}
