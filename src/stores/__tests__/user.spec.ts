import { useUserStore } from '@/stores/user'
import { DEFAULT_PERMISSIONS } from '@/utils/permission'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: (...args: unknown[]) => mocks.apiGet(...args),
  },
}))

describe('user store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.apiGet.mockReset()
  })

  it('starts with an anonymous user and matching getters', () => {
    const store = useUserStore()

    expect(store.$state).toEqual({
      avatar: '',
      level: 1,
      permissions: DEFAULT_PERMISSIONS,
      superUser: false,
      userID: -1,
      userName: '',
    })
    expect(store.getSuperUser).toBe(false)
    expect(store.getUserID).toBe(-1)
    expect(store.getUserName).toBe('')
    expect(store.getAvatar).toBe('')
    expect(store.getLevel).toBe(1)
    expect(store.getPermissions).toEqual(DEFAULT_PERMISSIONS)
  })

  it('stores a login response and fills omitted permission categories', () => {
    const store = useUserStore()

    store.loginUser({
      avatar: '/avatar.png',
      level: 2,
      permissions: {
        discovery: false,
        features: { 'discovery.recommend': false },
      },
      superUser: false,
      userID: 7,
      userName: 'viewer',
    })

    expect(store.$state).toEqual({
      avatar: '/avatar.png',
      level: 2,
      permissions: {
        ...DEFAULT_PERMISSIONS,
        discovery: false,
        features: { 'discovery.recommend': false },
      },
      superUser: false,
      userID: 7,
      userName: 'viewer',
    })
  })

  it('creates isolated default permissions for each store instance', () => {
    const firstStore = useUserStore()

    setActivePinia(createPinia())
    expect(useUserStore().permissions.features).not.toBe(firstStore.permissions.features)
  })

  it('resets every account field without sharing permission mutations', () => {
    const firstStore = useUserStore()
    firstStore.setPermissions({ admin: true })
    firstStore.permissions.features!['discovery.recommend'] = false
    firstStore.reset()

    expect(firstStore.$state).toEqual({
      avatar: '',
      level: 1,
      permissions: DEFAULT_PERMISSIONS,
      superUser: false,
      userID: -1,
      userName: '',
    })

    setActivePinia(createPinia())
    expect(useUserStore().permissions.features).toEqual({})
  })

  it('从服务端恢复已知账号时只采纳明确授权的分类', async () => {
    const store = useUserStore()
    mocks.apiGet.mockResolvedValue({ id: 15, name: 'library', permissions: { subscribe: true } })
    expect(await store.ensureCurrentUserLoaded()).toBe(true)
    expect(store.permissions).toMatchObject({ discovery: false, search: false, subscribe: true, manage: false })
  })

  it('hydrates missing local user snapshot from user/current once and skips when already loaded', async () => {
    const store = useUserStore()
    mocks.apiGet.mockResolvedValue({
      avatar: '/admin.png',
      id: 1,
      is_superuser: true,
      name: 'admin',
      permissions: { discovery: true, manage: true },
    })

    const [first, second] = await Promise.all([store.ensureCurrentUserLoaded(), store.ensureCurrentUserLoaded()])
    expect(first).toBe(true)
    expect(second).toBe(true)
    expect(mocks.apiGet).toHaveBeenCalledTimes(1)
    expect(mocks.apiGet).toHaveBeenCalledWith('user/current', {
      feedback: 'silent',
      skipNavigationCancellation: true,
    })
    expect(store.superUser).toBe(true)
    expect(store.userID).toBe(1)
    expect(store.userName).toBe('admin')

    await store.ensureCurrentUserLoaded()
    expect(mocks.apiGet).toHaveBeenCalledTimes(1)
  })
})
