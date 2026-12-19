/**
 * The path ↔ row-id memory of one vault. Files written by devnote carry their
 * id in the front matter; files that never had one get a deterministic id, and
 * this map keeps a renamed directory or moved note on the same row across a
 * reload. It is keyed by the vault identity so another folder never inherits
 * the previous vault's ids.
 */

export type VaultIdMap = {
  key: string
  notes: Record<string, string>
  folders: Record<string, string>
}

export type VaultIdStore = {
  read(key: string): VaultIdMap
  write(map: VaultIdMap): void
}

export const VAULT_IDS_KEY = 'devnote:vault-ids'

export function emptyVaultIdMap(key: string): VaultIdMap {
  return { key, notes: {}, folders: {} }
}

function normalizeMap(key: string, value: unknown): VaultIdMap {
  if (typeof value !== 'object' || value === null) return emptyVaultIdMap(key)
  const record = value as Partial<VaultIdMap>
  if (record.key !== key) return emptyVaultIdMap(key)
  const copy = (input: unknown): Record<string, string> => {
    const out: Record<string, string> = {}
    if (typeof input !== 'object' || input === null) return out
    for (const [path, id] of Object.entries(input as Record<string, unknown>)) {
      if (typeof id === 'string' && id !== '') out[path] = id
    }
    return out
  }
  return { key, notes: copy(record.notes), folders: copy(record.folders) }
}

/** Reads and writes the map in `localStorage`; a denied store keeps it in memory. */
export function localStorageVaultIdStore(): VaultIdStore {
  let memory: VaultIdMap | null = null
  const storage = (): Storage | null => {
    try {
      return globalThis.localStorage ?? null
    } catch {
      return null
    }
  }
  return {
    read(key: string): VaultIdMap {
      const store = storage()
      if (!store) return memory?.key === key ? memory : emptyVaultIdMap(key)
      try {
        return normalizeMap(key, JSON.parse(store.getItem(VAULT_IDS_KEY) ?? 'null'))
      } catch {
        return emptyVaultIdMap(key)
      }
    },
    write(map: VaultIdMap): void {
      memory = map
      const store = storage()
      if (!store) return
      try {
        store.setItem(VAULT_IDS_KEY, JSON.stringify(map))
      } catch {
        // A full or denied store still leaves the in-memory copy in use.
      }
    },
  }
}

/** In-memory store for tests and the no-browser fallback. */
export function memoryVaultIdStore(): VaultIdStore {
  let stored: VaultIdMap | null = null
  return {
    read: (key) => (stored?.key === key ? stored : emptyVaultIdMap(key)),
    write: (map) => {
      stored = map
    },
  }
}

/** Moves one remembered path to its new place, keeping its row id. */
export function rememberVaultPath(
  store: VaultIdStore,
  key: string,
  kind: 'notes' | 'folders',
  oldPath: string,
  newPath: string,
  id: string,
): void {
  const map = store.read(key)
  if (oldPath !== newPath) delete map[kind][oldPath]
  map[kind][newPath] = id
  store.write(map)
}

/** Drops every remembered path under a directory prefix. */
export function forgetVaultPrefix(
  store: VaultIdStore,
  key: string,
  directory: string,
): void {
  const map = store.read(key)
  const prefix = `${directory}/`
  for (const kind of ['notes', 'folders'] as const) {
    for (const path of Object.keys(map[kind])) {
      if (path === directory || path.startsWith(prefix)) delete map[kind][path]
    }
  }
  store.write(map)
}
