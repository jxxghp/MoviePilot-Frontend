/** 单条带时间轴的同步歌词（同时间戳多行自动拆分为主行与译文副行）。 */
export interface LyricCue {
  /** 歌词起播时间（秒）。 */
  time: number
  /** 主歌词文本。 */
  text: string
  /** 同时间戳附带的双语译文或次行文本。 */
  translation?: string
}

/** 歌词解析结果：优先输出带时间轴的同步歌词，否则回退为纯文本歌词行。 */
export interface ParsedLyrics {
  cues: LyricCue[]
  plainLines: string[]
}

const TIMESTAMP_TAG_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g
const OFFSET_TAG_RE = /^\[\s*offset\s*:\s*([+-]?\d+)\s*\]$/i
const METADATA_TAG_RE = /^\[\s*(?:ti|ar|al|au|by|re|ve|length|id|hash|sign|qq|total)\s*:.*\]$/i

/**
 * 解析 LRC 或纯文本歌词，对齐 App 端对多时间戳、同时间戳双语歌词、offset 偏移及无时间轴纯歌词的兼容能力。
 */
export function parseLyrics(raw: string): ParsedLyrics {
  if (!raw || !raw.trim()) return { cues: [], plainLines: [] }

  const rows = raw.replace(/^\uFEFF/, '').split(/\r?\n/)
  let offsetSeconds = 0
  const timedEntries: Array<{ time: number; text: string; order: number }> = []
  const fallbackPlain: string[] = []

  rows.forEach((rawRow, order) => {
    const trimmed = rawRow.trim()
    if (!trimmed) return

    const offsetMatch = OFFSET_TAG_RE.exec(trimmed)
    if (offsetMatch) {
      offsetSeconds = Number(offsetMatch[1]) / 1000
      return
    }

    if (METADATA_TAG_RE.test(trimmed)) return

    const timestamps: number[] = []
    let match: RegExpExecArray | null
    TIMESTAMP_TAG_RE.lastIndex = 0
    while ((match = TIMESTAMP_TAG_RE.exec(trimmed)) !== null) {
      const minutes = Number(match[1])
      const seconds = Number(match[2])
      const fraction = match[3] ? Number(match[3].padEnd(3, '0')) / 1000 : 0
      timestamps.push(minutes * 60 + seconds + fraction)
    }

    const text = trimmed.replace(TIMESTAMP_TAG_RE, '').trim()
    if (!text) return

    if (timestamps.length > 0) {
      for (const baseTime of timestamps) {
        timedEntries.push({ time: baseTime, text, order })
      }
    } else {
      fallbackPlain.push(text)
    }
  })

  if (timedEntries.length === 0) {
    return { cues: [], plainLines: fallbackPlain }
  }

  // LRC 规范中正 offset 表示歌词提前显示，等价于时间戳减去偏移量。
  const adjusted = timedEntries
    .map(entry => ({
      ...entry,
      time: Math.max(0, entry.time - offsetSeconds),
    }))
    .sort((a, b) => a.time - b.time || a.order - b.order)

  // 合并时间戳近似相同（<= 50ms）的双语歌词为同一句主/副行，避免高亮焦点在双语间跳动。
  const cues: LyricCue[] = []
  for (const entry of adjusted) {
    const prev = cues.at(-1)
    if (prev && Math.abs(prev.time - entry.time) <= 0.05) {
      if (prev.text !== entry.text && !prev.translation) {
        prev.translation = entry.text
      } else if (prev.text !== entry.text && prev.translation && !prev.translation.includes(entry.text)) {
        prev.translation = `${prev.translation} · ${entry.text}`
      }
      continue
    }
    cues.push({ time: entry.time, text: entry.text })
  }

  return { cues, plainLines: [] }
}

/** 按当前播放秒数查找已激活的同步歌词索引（提前 250ms 高亮以贴合人耳节奏）。 */
export function findActiveLyricIndex(cues: readonly LyricCue[], currentTime: number): number {
  if (!cues.length) return -1
  let active = -1
  const threshold = currentTime + 0.25
  for (let i = 0; i < cues.length; i += 1) {
    if (cues[i].time <= threshold) active = i
    else break
  }
  return active
}
