/** 移动端（< 600px）紧凑三列与桌面端宽裕网格共用的海报卡片基准尺寸与间距。 */
export const POSTER_CARD_MOBILE_MIN_WIDTH = 104
export const POSTER_CARD_MOBILE_GAP = 8
export const POSTER_CARD_DESKTOP_MIN_WIDTH = 144
export const POSTER_CARD_DESKTOP_GAP = 16

/**
 * 与 ProgressiveCardGrid 使用一致的分列公式，确保横滑与瀑布网格在同一宽度下算出相同列数。
 */
export function calculatePosterCardColumns(availableWidth: number, minItemWidth: number, gap: number): number {
  const safeGap = Math.max(0, gap)
  const safeMinWidth = Math.max(1, minItemWidth)

  if (!Number.isFinite(availableWidth) || availableWidth <= 0) {
    return 1
  }

  return Math.max(1, Math.floor((availableWidth + safeGap) / (safeMinWidth + safeGap)))
}

/**
 * 按容器可用宽度、最小卡宽与列间距计算单张海报卡片的像素宽度，供横滑轨道与卡片网格对齐。
 */
export function calculatePosterCardWidth(availableWidth: number, minItemWidth: number, gap: number): number {
  const safeGap = Math.max(0, gap)
  const safeMinWidth = Math.max(1, minItemWidth)

  if (!Number.isFinite(availableWidth) || availableWidth <= 0) {
    return safeMinWidth
  }

  const columns = calculatePosterCardColumns(availableWidth, safeMinWidth, safeGap)

  return Math.max(1, (availableWidth - safeGap * (columns - 1)) / columns)
}
