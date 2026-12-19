import { afterEach, describe, expect, test, vi } from 'vitest'
import { ensurePersistentStorage } from './storage'

function fakeStorage(already: boolean, granted: () => Promise<boolean>) {
  return {
    persisted: vi.fn(async () => already),
    persist: vi.fn(granted),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('durable storage', () => {
  test('a browser without the API is unsupported', async () => {
    vi.stubGlobal('navigator', {})
    expect(await ensurePersistentStorage()).toBe('unsupported')

    vi.stubGlobal('navigator', { storage: {} })
    expect(await ensurePersistentStorage()).toBe('unsupported')
  })

  test('an already persisted origin does not ask again', async () => {
    const storage = fakeStorage(true, async () => true)
    vi.stubGlobal('navigator', { storage })

    expect(await ensurePersistentStorage()).toBe('persisted')
    expect(storage.persist).not.toHaveBeenCalled()
  })

  test('a granted request is persisted', async () => {
    const storage = fakeStorage(false, async () => true)
    vi.stubGlobal('navigator', { storage })

    expect(await ensurePersistentStorage()).toBe('persisted')
    expect(storage.persist).toHaveBeenCalledTimes(1)
  })

  test('a refused request is best-effort', async () => {
    const storage = fakeStorage(false, async () => false)
    vi.stubGlobal('navigator', { storage })

    expect(await ensurePersistentStorage()).toBe('best-effort')
  })

  test('a storage failure is unsupported instead of a rejected screen', async () => {
    const storage = fakeStorage(false, async () => {
      throw new Error('storage disabled')
    })
    vi.stubGlobal('navigator', { storage })

    expect(await ensurePersistentStorage()).toBe('unsupported')
  })

  test('a failing persisted check is unsupported', async () => {
    const storage = {
      persisted: vi.fn(async () => {
        throw new Error('denied')
      }),
      persist: vi.fn(async () => true),
    }
    vi.stubGlobal('navigator', { storage })

    expect(await ensurePersistentStorage()).toBe('unsupported')
  })
})
