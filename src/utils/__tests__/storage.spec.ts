import {
  createStorageId,
  findStorage,
  firstStorageInstances,
  resolveStorageReference,
  splitStorageUri,
  storageReference,
} from '@/utils/storage'
import { describe, expect, it, vi } from 'vitest'

describe('storage instance references', () => {
  const storages = [
    { id: 'storage-first', type: 'smb', name: '同名' },
    { id: 'storage-second', type: 'smb', name: '同名' },
    { type: 'legacy-plugin', name: '旧插件' },
  ]

  it('preserves only the configured first instance of each type for legacy consumers', () => {
    expect(firstStorageInstances(storages)).toEqual([storages[0], storages[2]])
    expect(firstStorageInstances([...storages].reverse())).toEqual([storages[2], storages[1]])
    expect(storages).toHaveLength(3)
  })

  it('prefers exact identities, resolves a type to the first configured item, and preserves unknown references', () => {
    expect(storageReference(storages[0])).toBe('storage-first')
    expect(storageReference(storages[2])).toBe('legacy-plugin')
    expect(findStorage(storages, 'storage-second')).toBe(storages[1])
    expect(resolveStorageReference(storages, 'smb')).toBe('storage-first')
    expect(resolveStorageReference([...storages].reverse(), 'smb')).toBe('storage-second')
    expect(resolveStorageReference(storages, 'storage-deleted')).toBe('storage-deleted')
    expect(findStorage(storages, 'STORAGE-FIRST')).toBeUndefined()
  })

  it.each([
    ['storage-second:/same/path', 'storage-second', '/same/path'],
    ['plugin.foo:relative:path', 'plugin.foo', 'relative:path'],
    ['smb:/', 'smb', '/'],
    ['u115:', 'u115', ''],
    ['C:/movies', 'local', 'C:/movies'],
    ['Z:\\movies', 'local', 'Z:\\movies'],
    ['c:relative', 'local', 'c:relative'],
    ['/same/path', 'local', '/same/path'],
    ['../raw:path', 'local', '../raw:path'],
  ])('preserves raw URI %s', (uri, storage, path) => {
    expect(splitStorageUri(uri)).toEqual({ storage, path })
  })

  it('creates independent safe identities and retains non-secure HTTP support', () => {
    const generated = Array.from({ length: 30 }, createStorageId)
    expect(new Set(generated).size).toBe(generated.length)
    vi.stubGlobal('crypto', undefined)
    const fallback = Array.from({ length: 30 }, createStorageId)
    expect(new Set(fallback).size).toBe(fallback.length)
    for (const id of [...generated, ...fallback]) expect(id).toMatch(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/)
  })
})
