import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGlobalSettingsStore } from '@/stores/global'

const mocks = vi.hoisted(() => ({
  fetchGlobalSettings: vi.fn(),
  apiGet: vi.fn(),
}))

vi.mock('@/utils/globalSetting', () => ({
  fetchGlobalSettings: (...args: unknown[]) => mocks.fetchGlobalSettings(...args),
}))

vi.mock('@/api', () => ({
  default: {
    get: (...args: unknown[]) => mocks.apiGet(...args),
  },
}))

describe('useGlobalSettingsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.fetchGlobalSettings.mockReset()
    mocks.apiGet.mockReset()
  })

  it('preserves the reactive globalSettings reference across initialize, loadUserSettings, setData, and reset', async () => {
    const store = useGlobalSettingsStore()
    const cachedRef = store.globalSettings

    mocks.fetchGlobalSettings.mockResolvedValue({
      TMDB_IMAGE_DOMAIN: 'image.tmdb.org',
      GLOBAL_IMAGE_CACHE: true,
    })

    await store.initialize()
    expect(store.globalSettings).toBe(cachedRef)
    expect(cachedRef.TMDB_IMAGE_DOMAIN).toBe('image.tmdb.org')
    expect(cachedRef.GLOBAL_IMAGE_CACHE).toBe(true)

    mocks.apiGet.mockResolvedValue({ USER_SETTING: 'enabled' })
    await store.loadUserSettings()
    expect(store.globalSettings).toBe(cachedRef)
    expect(cachedRef.USER_SETTING).toBe('enabled')

    store.setData({ TMDB_IMAGE_DOMAIN: 'tmdb.example.com' })
    expect(store.globalSettings).toBe(cachedRef)
    expect(cachedRef.TMDB_IMAGE_DOMAIN).toBe('tmdb.example.com')
    expect(cachedRef.GLOBAL_IMAGE_CACHE).toBeUndefined()

    store.reset()
    expect(store.globalSettings).toBe(cachedRef)
    expect(Object.keys(cachedRef)).toHaveLength(0)
  })
})
