import { CHANNEL_SCOPES, LEGACY_CHANNEL_SCOPES, normalizeChannelScopes } from '@/api/authorization'
import { describe, expect, it } from 'vitest'

describe('normalizeChannelScopes', () => {
  it('keeps schedule independent from agent chat', () => {
    expect(normalizeChannelScopes(['search', 'schedule'])).toEqual(['search', 'schedule'])
  })

  it('drops scopes the backend does not publish', () => {
    expect(normalizeChannelScopes(['search', 'schedule'], LEGACY_CHANNEL_SCOPES)).toEqual(['search', 'schedule'])
    expect(normalizeChannelScopes(['search', 'agent_chat'], LEGACY_CHANNEL_SCOPES)).toEqual(['search'])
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
