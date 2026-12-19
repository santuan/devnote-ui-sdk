import { describe, expect, test } from 'vitest'
import { clearVaultConfig, readVaultConfig, writeVaultConfig } from './config'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
  }
}

describe('vault config persistence', () => {
  test('round-trips a browser vault and a desktop vault', () => {
    const storage = memoryStorage()
    writeVaultConfig({ kind: 'browser', name: 'My Vault' }, storage)
    expect(readVaultConfig(storage)).toEqual({ kind: 'browser', name: 'My Vault' })

    writeVaultConfig({ kind: 'desktop', name: 'Notes', path: 'C:\\Vaults\\Notes' }, storage)
    expect(readVaultConfig(storage)).toEqual({
      kind: 'desktop',
      name: 'Notes',
      path: 'C:\\Vaults\\Notes',
    })
  })

  test('reads malformed, unknown or incomplete values as no vault', () => {
    const storage = memoryStorage()
    storage.setItem('devnote:vault', 'not json')
    expect(readVaultConfig(storage)).toBeNull()
    storage.setItem('devnote:vault', JSON.stringify({ kind: 'cloud', name: 'x' }))
    expect(readVaultConfig(storage)).toBeNull()
    storage.setItem('devnote:vault', JSON.stringify({ kind: 'browser', name: '' }))
    expect(readVaultConfig(storage)).toBeNull()
    storage.setItem('devnote:vault', JSON.stringify({ kind: 'desktop', name: 'Notes' }))
    expect(readVaultConfig(storage)).toBeNull()
    expect(readVaultConfig(null)).toBeNull()
  })

  test('clear removes the stored config', () => {
    const storage = memoryStorage()
    writeVaultConfig({ kind: 'browser', name: 'V' }, storage)
    clearVaultConfig(storage)
    expect(readVaultConfig(storage)).toBeNull()
  })

  test('a throwing store is treated as no vault', () => {
    const storage = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
      removeItem: () => {
        throw new Error('denied')
      },
    }
    expect(readVaultConfig(storage)).toBeNull()
    expect(() => writeVaultConfig({ kind: 'browser', name: 'V' }, storage)).not.toThrow()
    expect(() => clearVaultConfig(storage)).not.toThrow()
  })
})
