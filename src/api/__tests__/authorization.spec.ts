import { CHANNEL_SCOPES, LEGACY_CHANNEL_SCOPES, normalizeChannelScopes } from '@/api/authorization'
import { describe, expect, it } from 'vitest'

describe('normalizeChannelScopes', () => {
  it('adds agent chat when schedule is granted', () => {
    expect(normalizeChannelScopes(['search', 'schedule'])).toEqual(['search', 'schedule', 'agent_chat'])
  })

  it('drops scopes the backend does not publish', () => {
    expect(normalizeChannelScopes(['search', 'schedule'], LEGACY_CHANNEL_SCOPES)).toEqual(['search', 'schedule'])
    expect(normalizeChannelScopes(['search', 'agent_chat'], LEGACY_CHANNEL_SCOPES)).toEqual(['search'])
  })

  it('keeps current scopes unchanged without schedule', () => {
    expect(normalizeChannelScopes(['search', 'subscribe', 'download'], CHANNEL_SCOPES)).toEqual([
      'search',
      'subscribe',
      'download',
    ])
  })
})
