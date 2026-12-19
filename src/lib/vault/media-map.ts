import {
  isHiddenVaultPath,
  isSafeVaultPath,
  mediaKindOf,
  type VaultEntry,
  type VaultMediaKind,
} from './paths'

/**
 * Which media files the last scan saw, remembered per vault so an external
 * rename can be recognized: the old path vanished and a new one appeared with
 * the same kind and file metadata. A rename keeps mtime and size on disk;
 * matching by unique kind+size is the fallback for copies that update mtime.
 */
export type VaultMediaRecord = {
  path: string
  kind: VaultMediaKind
  mtime?: number
  size?: number
}

export type VaultMediaStore = {
  read(key: string): VaultMediaRecord[]
  write(key: string, files: VaultMediaRecord[]): void
}

export const VAULT_MEDIA_KEY = 'devnote:vault-media'

export function mediaRecordsOf(entries: readonly VaultEntry[]): VaultMediaRecord[] {
  const records: VaultMediaRecord[] = []
  for (const entry of entries) {
    if (entry.kind !== 'file') continue
    if (!isSafeVaultPath(entry.path) || isHiddenVaultPath(entry.path)) continue
    const kind = mediaKindOf(entry.path)
    if (!kind) continue
    const record: VaultMediaRecord = { path: entry.path, kind }
    if (entry.mtime !== undefined) record.mtime = entry.mtime
    if (entry.size !== undefined) record.size = entry.size
    records.push(record)
  }
  return records.sort((left, right) => left.path.localeCompare(right.path))
}

/**
 * Pairs removed media paths with added ones. Exact kind+mtime+size matches run
 * first, then unique kind+size matches; anything ambiguous is left alone rather
 * than linking a note to the wrong file.
 */
export function renamedMedia(
  previous: readonly VaultMediaRecord[],
  current: readonly VaultMediaRecord[],
): Map<string, string> {
  const renames = new Map<string, string>()
  const currentPaths = new Set(current.map((record) => record.path))
  const previousPaths = new Set(previous.map((record) => record.path))
  const removed = previous
    .filter((record) => !currentPaths.has(record.path))
    .sort((left, right) => left.path.localeCompare(right.path))
  const added = current
    .filter((record) => !previousPaths.has(record.path))
    .sort((left, right) => left.path.localeCompare(right.path))
  const openOld = new Set(removed)
  const openNew = new Set(added)

  const pairBy = (keyOf: (record: VaultMediaRecord) => string | null): void => {
    const oldBuckets = new Map<string, VaultMediaRecord[]>()
    const newBuckets = new Map<string, VaultMediaRecord[]>()
    for (const record of openOld) {
      const key = keyOf(record)
      if (key === null) continue
      const bucket = oldBuckets.get(key)
      if (bucket) bucket.push(record)
      else oldBuckets.set(key, [record])
    }
    for (const record of openNew) {
      const key = keyOf(record)
      if (key === null) continue
      const bucket = newBuckets.get(key)
      if (bucket) bucket.push(record)
      else newBuckets.set(key, [record])
    }
    for (const [key, olds] of oldBuckets) {
      const news = newBuckets.get(key)
      if (!news || olds.length !== 1 || news.length !== 1) continue
      const oldRecord = olds[0]!
      const newRecord = news[0]!
      renames.set(oldRecord.path, newRecord.path)
      openOld.delete(oldRecord)
      openNew.delete(newRecord)
    }
  }

  pairBy((record) => {
    if (record.mtime === undefined && record.size === undefined) return null
    return `${record.kind}|${record.mtime ?? ''}|${record.size ?? ''}`
  })
  pairBy((record) => {
    if (record.size === undefined) return null
    return `${record.kind}|size:${record.size}`
  })

  return new Map([...renames].sort(([left], [right]) => left.localeCompare(right)))
}

function normalizeRecords(value: unknown): VaultMediaRecord[] {
  if (!Array.isArray(value)) return []
  const records: VaultMediaRecord[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const raw = entry as Record<string, unknown>
    if (typeof raw.path !== 'string' || raw.path === '') continue
    if (raw.kind !== 'image' && raw.kind !== 'pdf' && raw.kind !== 'video') continue
    const record: VaultMediaRecord = { path: raw.path, kind: raw.kind }
    if (typeof raw.mtime === 'number' && Number.isFinite(raw.mtime)) record.mtime = raw.mtime
    if (typeof raw.size === 'number' && Number.isFinite(raw.size)) record.size = raw.size
    records.push(record)
  }
  return records
}

type StoredInventory = { key: string; files: VaultMediaRecord[] }

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

/** Remembers the inventory in localStorage; a denied store keeps it in memory. */
export function localStorageVaultMediaStore(): VaultMediaStore {
  let memory: StoredInventory | null = null
  return {
    read(key: string): VaultMediaRecord[] {
      const store = storage()
      if (!store) return memory?.key === key ? memory.files : []
      try {
        const parsed = JSON.parse(store.getItem(VAULT_MEDIA_KEY) ?? 'null') as unknown
        if (typeof parsed !== 'object' || parsed === null) return []
        const record = parsed as { key?: unknown; files?: unknown }
        if (record.key !== key) return []
        return normalizeRecords(record.files)
      } catch {
        return []
      }
    },
    write(key: string, files: VaultMediaRecord[]): void {
      memory = { key, files }
      const store = storage()
      if (!store) return
      try {
        store.setItem(VAULT_MEDIA_KEY, JSON.stringify({ key, files }))
      } catch {
        // The in-memory copy still serves this session.
      }
    },
  }
}

export function memoryVaultMediaStore(): VaultMediaStore {
  let stored: StoredInventory | null = null
  return {
    read: (key) => (stored?.key === key ? stored.files : []),
    write: (key, files) => {
      stored = { key, files }
    },
  }
}
