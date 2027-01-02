import { describe, expect, it } from 'vitest'
import { matchSearchText, parseSearchQuery, splitHighlightSegments } from '@/utils/searchMatcher'

describe('searchMatcher', () => {
  it('parses optional scope prefixes without disturbing ordinary queries', () => {
    expect(parseSearchQuery('流浪地球')).toEqual({
      raw: '流浪地球',
      trimmed: '流浪地球',
      prefix: null,
      keyword: '流浪地球',
      tokens: ['流浪地球'],
    })

    expect(parseSearchQuery('> 下载器')).toEqual({
      raw: '> 下载器',
      trimmed: '> 下载器',
      prefix: 'workspace',
      keyword: '下载器',
      tokens: ['下载器'],
    })

    expect(parseSearchQuery('＞设置 通知')).toEqual({
      raw: '＞设置 通知',
      trimmed: '＞设置 通知',
      prefix: 'workspace',
      keyword: '设置 通知',
      tokens: ['设置', '通知'],
    })

    expect(parseSearchQuery('@三体')).toMatchObject({
      prefix: 'subscribe',
      keyword: '三体',
    })

    expect(parseSearchQuery('#')).toEqual({
      raw: '#',
      trimmed: '#',
      prefix: 'sites',
      keyword: '',
      tokens: [],
    })
  })

  it('matches exact, multi-token, pinyin initials, polyphonic chars, and domain full pinyin', () => {
    expect(matchSearchText('下载器', '设置 -> 下载器')).toBeGreaterThan(0)
    expect(matchSearchText('设置 下载', '设置 -> 下载器', '配置下载器')).toBeGreaterThan(0)
    expect(matchSearchText('xzq', '下载器')).toBeGreaterThan(0)
    expect(matchSearchText('sz xz', '设置 -> 下载器')).toBeGreaterThan(0)
    expect(matchSearchText('dy', '电影订阅')).toBeGreaterThan(0)
    expect(matchSearchText('yy', '音乐订阅')).toBeGreaterThan(0)
    expect(matchSearchText('cmm', '重命名规则')).toBeGreaterThan(0)
    expect(matchSearchText('chajian', '插件市场')).toBeGreaterThan(0)
    expect(matchSearchText('dingyue', '订阅分享')).toBeGreaterThan(0)
    expect(matchSearchText('不存在的词', '设置 -> 下载器')).toBe(0)
  })

  it('ranks exact and prefix primary matches ahead of secondary description matches', () => {
    const exact = matchSearchText('订阅', '订阅', '说明')
    const prefix = matchSearchText('订阅', '订阅分享', '说明')
    const secondary = matchSearchText('订阅', '插件市场', '管理订阅相关扩展')

    expect(exact).toBeGreaterThan(prefix)
    expect(prefix).toBeGreaterThan(secondary)
    expect(secondary).toBeGreaterThan(0)
  })

  it('splits highlight segments safely with merged overlapping tokens', () => {
    expect(splitHighlightSegments('设置 -> 下载器配置', '设置 下载')).toEqual([
      { text: '设置', match: true },
      { text: ' -> ', match: false },
      { text: '下载', match: true },
      { text: '器配置', match: false },
    ])
    expect(splitHighlightSegments('Alpha Visible', 'alpha')).toEqual([
      { text: 'Alpha', match: true },
      { text: ' Visible', match: false },
    ])
    expect(splitHighlightSegments('无匹配文本', 'zzz')).toEqual([{ text: '无匹配文本', match: false }])
  })
})
