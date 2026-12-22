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
    expect(store.getData).toBe(cachedRef)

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
    expect(cachedRef.TMDB_IMAGE_DOMAIN).toBe('image.tmdb.org')
    expect(cachedRef.GLOBAL_IMAGE_CACHE).toBe(true)

    store.setData({ TMDB_IMAGE_DOMAIN: 'tmdb.example.com' })
    expect(store.globalSettings).toBe(cachedRef)
    expect(cachedRef.TMDB_IMAGE_DOMAIN).toBe('tmdb.example.com')
    expect(cachedRef.GLOBAL_IMAGE_CACHE).toBeUndefined()
    expect(cachedRef.USER_SETTING).toBeUndefined()

    store.reset()
    expect(store.globalSettings).toBe(cachedRef)
    expect(Object.keys(cachedRef)).toHaveLength(0)
    expect(store.isInitialized).toBe(false)

    await store.initialize()
    expect(store.globalSettings).toBe(cachedRef)
    expect(cachedRef.TMDB_IMAGE_DOMAIN).toBe('image.tmdb.org')
    expect(cachedRef.GLOBAL_IMAGE_CACHE).toBe(true)
  })

  it('loads login settings once on demand and resets the loaded marker', async () => {
    const store = useGlobalSettingsStore()
    mocks.apiGet.mockResolvedValue({ MUSIC_ENABLE: false })

    await store.ensureUserSettingsLoaded()
    await store.ensureUserSettingsLoaded()
    expect(mocks.apiGet).toHaveBeenCalledTimes(1)
    expect(store.get('MUSIC_ENABLE')).toBe(false)

    store.reset()
    await store.ensureUserSettingsLoaded()
    expect(mocks.apiGet).toHaveBeenCalledTimes(2)
    expect(mocks.apiGet).toHaveBeenLastCalledWith('system/global/user', {
      feedback: 'silent',
      skipNavigationCancellation: true,
    })
  })
})
