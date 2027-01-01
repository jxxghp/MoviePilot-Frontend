import { useUserStore } from '@/stores/user'
import { invalidateSharedData } from '@/utils/sharedDataCache'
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

  it('旧会话返回后不能覆盖后登录的普通成员或终止新会话的并发合并', async () => {
    const store = useUserStore()
    let releaseOld!: (value: unknown) => void
    let releaseNew!: (value: unknown) => void
    mocks.apiGet
      .mockReturnValueOnce(
        new Promise(resolve => {
          releaseOld = resolve
        }),
      )
      .mockReturnValueOnce(
        new Promise(resolve => {
          releaseNew = resolve
        }),
      )
    const old = store.ensureCurrentUserLoaded()
    await vi.waitFor(() => expect(mocks.apiGet).toHaveBeenCalledTimes(1))
    const firstSignal = mocks.apiGet.mock.calls[0][1].signal
    invalidateSharedData()
    store.reset()
    expect(firstSignal.aborted).toBe(true)
    const next = store.ensureCurrentUserLoaded()
    await vi.waitFor(() => expect(mocks.apiGet).toHaveBeenCalledTimes(2))
    releaseOld({ id: 11, name: 'old', is_superuser: true })
    expect(await old).toBe(false)
    expect(store.userID).toBe(-1)
    const shared = store.ensureCurrentUserLoaded()
    releaseNew({ id: 22, name: 'new', is_superuser: false, permissions: { subscribe: true } })
    await expect(Promise.all([next, shared])).resolves.toEqual([true, true])
    expect(mocks.apiGet).toHaveBeenCalledTimes(2)
    expect(store.userID).toBe(22)
    expect(store.superUser).toBe(false)
  })

  it('已登录账号不接受身份恢复的迟到结果，重置时也不回写', async () => {
    const store = useUserStore()
    for (const login of [true, false]) {
      store.reset()
      let release!: (value: unknown) => void
      mocks.apiGet.mockReturnValueOnce(
        new Promise(resolve => {
          release = resolve
        }),
      )
      const restore = store.ensureCurrentUserLoaded()
      await vi.waitFor(() => expect(mocks.apiGet).toHaveBeenCalled())
      if (login)
        store.loginUser({
          userID: 22,
          userName: 'new',
          superUser: false,
          permissions: { subscribe: true },
          avatar: '',
          level: 1,
        })
      else store.reset()
      release({ id: 11, name: 'old', is_superuser: true })
      expect(await restore).toBe(false)
      expect(store.userID).toBe(login ? 22 : -1)
      expect(store.superUser).toBe(false)
      mocks.apiGet.mockClear()
    }
  })

  it('账号恢复请求不跨 Pinia 实例合并', async () => {
    const first = useUserStore()
    const second = useUserStore(createPinia())
    let release!: (value: unknown) => void
    mocks.apiGet
      .mockReturnValueOnce(
        new Promise(resolve => {
          release = resolve
        }),
      )
      .mockResolvedValueOnce({ id: 2, name: 'b' })
    const loading = first.ensureCurrentUserLoaded()
    await vi.waitFor(() => expect(mocks.apiGet).toHaveBeenCalledTimes(1))
    const other = second.ensureCurrentUserLoaded()
    await vi.waitFor(() => expect(mocks.apiGet).toHaveBeenCalledTimes(2))
    release({ id: 1, name: 'a' })
    expect(await Promise.all([loading, other])).toEqual([true, true])
    expect([first.userID, second.userID]).toEqual([1, 2])
  })

  it('升级前恢复的账号会读取服务端迁移结果，显式撤销同样生效', async () => {
    const store = useUserStore()
    store.setUserID(7)
    store.setPermissions({ library: false })
    mocks.apiGet.mockResolvedValue({ id: 7, name: 'reader', permissions: { library: true } })
    await store.ensureCurrentUserLoaded()
    expect(store.permissions.library).toBe(true)
    const fresh = useUserStore(createPinia())
    fresh.setUserID(7)
    fresh.setPermissions({ library: true })
    mocks.apiGet.mockResolvedValue({ id: 7, name: 'reader', permissions: { library: false } })
    await fresh.ensureCurrentUserLoaded()
    expect(fresh.permissions.library).toBe(false)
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
      signal: expect.any(AbortSignal),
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
