import { afterEach, describe, expect, test, vi } from 'vitest'
import { VAULT_CONFIG_KEY } from './config'
import { restoreVaultSession, vaultAvailability } from './session'

const globals = globalThis as {
  go?: unknown
  showDirectoryPicker?: unknown
  localStorage?: unknown
}

const previousLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
  }
}

function useLocalStorage(storage: ReturnType<typeof memoryStorage>): void {
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
  })
}

function installDesktopBindings() {
  globals.go = {
    main: {
      App: {
        PickVaultFolder: vi.fn(async () => null),
        OpenVaultFolder: vi.fn(async () => undefined),
        VaultList: vi.fn(async () => []),
        VaultReadText: vi.fn(async () => ''),
        VaultWriteText: vi.fn(async () => undefined),
        VaultWriteBytes: vi.fn(async () => undefined),
        VaultRename: vi.fn(async () => undefined),
        VaultDelete: vi.fn(async () => undefined),
        VaultMkdir: vi.fn(async () => undefined),
        ShowVaultItem: vi.fn(async () => undefined),
      },
    },
  }
}

afterEach(() => {
  delete globals.go
  delete globals.showDirectoryPicker
  if (previousLocalStorage) Object.defineProperty(globalThis, 'localStorage', previousLocalStorage)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})

describe('vault availability', () => {
  test('a page build never offers the browser folder picker', () => {
    globals.showDirectoryPicker = vi.fn(async () => ({}))
    expect(vaultAvailability()).toBe('none')
  })

  test('the desktop Wails build offers the vault', () => {
    installDesktopBindings()
    expect(vaultAvailability()).toBe('desktop')
  })
})

describe('restoring a vault session', () => {
  test('ignores and clears a browser vault stored by an older page build', async () => {
    const storage = memoryStorage()
    useLocalStorage(storage)
    storage.setItem(VAULT_CONFIG_KEY, JSON.stringify({ kind: 'browser', name: 'Old Vault' }))

    const result = await restoreVaultSession({} as never)

    expect(result).toEqual({ status: 'inactive' })
    expect(storage.map.has(VAULT_CONFIG_KEY)).toBe(false)
  })
})
