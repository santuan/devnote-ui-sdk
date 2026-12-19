import type { VaultConfig } from './backend'

export const VAULT_CONFIG_KEY = 'devnote:vault'

type ReadableStorage = Pick<Storage, 'getItem'>
type WritableStorage = Pick<Storage, 'setItem' | 'removeItem'>

export function defaultVaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function normalizeConfig(value: unknown): VaultConfig | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  if (record.kind !== 'browser' && record.kind !== 'desktop') return null
  if (typeof record.name !== 'string' || record.name.trim() === '') return null
  if (record.kind === 'desktop') {
    if (typeof record.path !== 'string' || record.path.trim() === '') return null
    return { kind: 'desktop', name: record.name, path: record.path }
  }
  return { kind: 'browser', name: record.name }
}

export function readVaultConfig(
  storage: ReadableStorage | null = defaultVaultStorage(),
): VaultConfig | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(VAULT_CONFIG_KEY)
    if (!raw) return null
    return normalizeConfig(JSON.parse(raw))
  } catch {
    return null
  }
}

export function writeVaultConfig(
  config: VaultConfig,
  storage: WritableStorage | null = defaultVaultStorage(),
): void {
  if (!storage) return
  try {
    storage.setItem(VAULT_CONFIG_KEY, JSON.stringify(config))
  } catch {
    // A denied or full store leaves the caller without persistence; the
    // session reports the reloaded state honestly on the next start.
  }
}

export function clearVaultConfig(
  storage: WritableStorage | null = defaultVaultStorage(),
): void {
  if (!storage) return
  try {
    storage.removeItem(VAULT_CONFIG_KEY)
  } catch {
    // Nothing else to do: reading an unavailable store already reads as none.
  }
}
