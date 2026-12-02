import {
  listDownloadDirectories,
  listStorageCatalogOptions,
  listStorageOptions,
  listTransferDirectories,
  saveStorageInstances,
} from '@/api/storage'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: createDataApiMock({
    get: (...args: unknown[]) => mocks.apiGet(...args),
    post: (...args: unknown[]) => mocks.apiPost(...args),
  }),
}))

describe('storage API adapters', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.apiGet.mockResolvedValue([])
    mocks.apiPost.mockReset().mockResolvedValue([])
  })

  it('queries API-ready download paths without reading the complete setting object', async () => {
    await expect(listDownloadDirectories()).resolves.toEqual([])

    expect(mocks.apiGet).toHaveBeenCalledWith('download/paths')
  })

  it('queries redacted storage options', async () => {
    await expect(listStorageOptions()).resolves.toEqual([])

    expect(mocks.apiGet).toHaveBeenCalledWith('storage/options')
  })

  it('saves only instance metadata and preserves returned ordering and identities', async () => {
    const metadata = [
      { id: 'storage-second', type: 'smb', name: '家庭' },
      { id: 'storage-first', type: 'smb', name: '工作' },
    ]
    mocks.apiPost.mockResolvedValue(metadata)
    const withCredentials = metadata.map(item => ({ ...item, config: { password: crypto.randomUUID() }, extra: true }))
    await expect(saveStorageInstances(withCredentials)).resolves.toEqual(metadata)
    expect(mocks.apiPost).toHaveBeenCalledExactlyOnceWith('storage/instances', metadata)
  })

  it('queries the backend storage type catalog', async () => {
    await expect(listStorageCatalogOptions()).resolves.toEqual([])

    expect(mocks.apiGet).toHaveBeenCalledWith('storage/catalog')
  })

  it('normalizes malformed nullable collection responses to empty lists', async () => {
    mocks.apiGet.mockResolvedValueOnce(null)

    await expect(listDownloadDirectories()).resolves.toEqual([])
  })

  it('passes structured directory filters through query parameters', async () => {
    await expect(listTransferDirectories({ directory_type: 'library', storage_type: 'remote' })).resolves.toEqual([])

    expect(mocks.apiGet).toHaveBeenCalledWith('storage/directories', {
      params: { directory_type: 'library', storage_type: 'remote' },
    })
  })
})
