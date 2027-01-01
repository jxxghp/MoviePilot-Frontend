import { describe, expect, it } from 'vitest'
import { findActiveLyricIndex, parseLyrics } from '@/utils/lyrics'

describe('lyrics parser', () => {
  it('parses timed LRC with multi-timestamps, offset, metadata filtering, and bilingual merging', () => {
    const raw = [
      '[ti:测试曲目]',
      '[ar:测试歌手]',
      '[offset:500]',
      '[00:05.00]First line',
      '[00:05.02]第一句译文',
      '[00:12.50][00:40.00]Chorus hook',
    ].join('\n')

    const parsed = parseLyrics(raw)
    expect(parsed.plainLines).toEqual([])
    expect(parsed.cues).toEqual([
      { time: 4.5, text: 'First line', translation: '第一句译文' },
      { time: 12, text: 'Chorus hook' },
      { time: 39.5, text: 'Chorus hook' },
    ])

    expect(findActiveLyricIndex(parsed.cues, 0)).toBe(-1)
    expect(findActiveLyricIndex(parsed.cues, 4.3)).toBe(0)
    expect(findActiveLyricIndex(parsed.cues, 15)).toBe(1)
    expect(findActiveLyricIndex(parsed.cues, 42)).toBe(2)
  })

  it('falls back to plain lyrics lines when no timestamps are present', () => {
    const raw = ['[ti:无时间轴歌曲]', '第一段纯文本歌词', '', '第二段纯文本歌词'].join('\n')
    const parsed = parseLyrics(raw)
    expect(parsed.cues).toEqual([])
    expect(parsed.plainLines).toEqual(['第一段纯文本歌词', '第二段纯文本歌词'])
  })
})
