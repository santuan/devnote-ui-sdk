import { afterEach, describe, expect, test, vi } from 'vitest'
import type { VaultBackend } from './backend'
import { canRevealVaultItem, revealVaultItem, startVaultSession, stopVaultSession } from './session'

function fakeBackend(reveal?: (path: string) => Promise<void>): VaultBackend {
  return {
    kind: 'desktop',
    name: 'Test',
    path: 'C:\\Vaults\\Test',
    list: async () => [],
    readText: async () => '',
    writeText: async () => undefined,
    writeBytes: async () => undefined,
    rename: async () => undefined,
    remove: async () => undefined,
    mkdir: async () => undefined,
    mediaUrl: async () => '',
    ...(reveal ? { reveal } : {}),
    dispose: () => undefined,
  }
}

afterEach(() => {
  stopVaultSession()
})

describe('vault item reveal', () => {
  test('is unavailable without a reveal-capable backend', () => {
    expect(canRevealVaultItem()).toBe(false)
    startVaultSession(fakeBackend(), { kind: 'desktop', name: 'Test', path: 'C:\\Vaults\\Test' }, 'test:reveal')
    expect(canRevealVaultItem()).toBe(false)
    revealVaultItem('note.md')
  })

  test('reveals safe vault paths through the active backend only', () => {
    const reveal = vi.fn(async () => undefined)
    startVaultSession(
      fakeBackend(reveal),
      { kind: 'desktop', name: 'Test', path: 'C:\\Vaults\\Test' },
      'test:reveal',
    )
    expect(canRevealVaultItem()).toBe(true)
    revealVaultItem('notes/child.md')
    revealVaultItem('assets')
    revealVaultItem('../escape.md')
    revealVaultItem('/abs')
    revealVaultItem(undefined)
    expect(reveal.mock.calls).toEqual([['notes/child.md'], ['assets']])
  })
})
