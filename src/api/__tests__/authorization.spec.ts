import { CHANNEL_SCOPES, LEGACY_CHANNEL_SCOPES, normalizeChannelScopes } from '@/api/authorization'
import { describe, expect, it } from 'vitest'

describe('normalizeChannelScopes', () => {
  it('旧版 Lite 未声明媒体库查询时过滤该能力', () => {
    expect(normalizeChannelScopes(['search', 'library'], LEGACY_CHANNEL_SCOPES)).toEqual(['search'])
  })

  it('过滤当前版本不支持的渠道能力', () => {
    const published = ['search', 'unavailable', 'library'] as typeof CHANNEL_SCOPES
    expect(normalizeChannelScopes(published, published)).toEqual(['search', 'library'])
  })

  it('keeps current scopes unchanged', () => {
    expect(normalizeChannelScopes(['search', 'subscribe', 'download'], CHANNEL_SCOPES)).toEqual([
      'search',
      'subscribe',
      'download',
    ])
  })

  it('keeps the library lookup scope published by the backend', () => {
    expect(normalizeChannelScopes(['search', 'library'], CHANNEL_SCOPES)).toEqual(['search', 'library'])
  })
})
