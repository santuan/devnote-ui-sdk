import type { Collection } from '@tanstack/db'
import {
  assignSavedWorkspace,
  normalizeSavedWorkspace,
  type SavedWorkspace,
} from '../saved-workspaces'
import type { VaultBackend } from './backend'
import { VAULT_WORKSPACES_PATH } from './paths'

/**
 * Saved workspaces belong to the vault whose note ids and media paths they
 * reference, so an active vault keeps them in one JSON file under its hidden
 * config folder instead of the app's local database.
 */
export const SAVED_WORKSPACES_FILE_VERSION = 1

export type VaultSavedWorkspaceRows = Pick<
  Collection<SavedWorkspace, string>,
  'toArray' | 'get' | 'insert' | 'update' | 'delete'
>

type SavedWorkspacesFile = {
  version: number
  workspaces: SavedWorkspace[]
}

/** One stable JSON document for the whole list. */
export function serializeSavedWorkspaces(workspaces: readonly SavedWorkspace[]): string {
  const ordered = [...workspaces].sort(
    (left, right) =>
      right.savedAt - left.savedAt ||
      left.name.localeCompare(right.name) ||
      left.id.localeCompare(right.id),
  )
  const file: SavedWorkspacesFile = {
    version: SAVED_WORKSPACES_FILE_VERSION,
    workspaces: ordered,
  }
  return `${JSON.stringify(file, null, 2)}\n`
}

/**
 * Ceilings for an untrusted workspaces document: an oversized text is treated
 * as corrupt (reads as empty, like any bad file) and only the first rows are
 * normalized, so a hostile file cannot make connect allocate without bound.
 */
export type SavedWorkspacesLimits = {
  maxTextLength: number
  maxRows: number
}

export const SAVED_WORKSPACES_LIMITS: SavedWorkspacesLimits = {
  maxTextLength: 1 << 20,
  maxRows: 500,
}

/**
 * Reads the file back. A corrupt document, another version or an invalid row
 * never reaches the workspace list: bad rows are dropped and every valid one is
 * repaired by the same normalizer that opens the local saved-workspaces table.
 */
export function parseSavedWorkspaces(
  text: string,
  now = Date.now(),
  limits: SavedWorkspacesLimits = SAVED_WORKSPACES_LIMITS,
): SavedWorkspace[] {
  if (text.length > limits.maxTextLength) return []
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return []
  }
  if (!isRecord(value) || value.version !== SAVED_WORKSPACES_FILE_VERSION) return []
  if (!Array.isArray(value.workspaces)) return []
  const seen = new Set<string>()
  const rows: SavedWorkspace[] = []
  for (const raw of value.workspaces.slice(0, limits.maxRows)) {
    const row = normalizeSavedWorkspace(raw, now)
    if (!row || seen.has(row.id)) continue
    seen.add(row.id)
    rows.push(row)
  }
  return rows
}

/** Reads the vault's saved workspaces; a missing file is an empty list. */
export async function readVaultSavedWorkspaces(
  backend: Pick<VaultBackend, 'readText'>,
  now = Date.now(),
): Promise<SavedWorkspace[]> {
  let text: string
  try {
    text = await backend.readText(VAULT_WORKSPACES_PATH)
  } catch {
    return []
  }
  return parseSavedWorkspaces(text, now)
}

/** Replaces the collection rows with the file's contents, touching only diffs. */
export function applyVaultSavedWorkspaces(
  collection: VaultSavedWorkspaceRows,
  rows: readonly SavedWorkspace[],
): void {
  const desired = new Map(rows.map((row) => [row.id, row]))
  for (const existing of collection.toArray) {
    if (!desired.has(existing.id)) collection.delete(existing.id)
  }
  for (const row of rows) {
    const existing = collection.get(row.id)
    if (!existing) {
      collection.insert(row)
      continue
    }
    if (JSON.stringify(existing) !== JSON.stringify(row)) {
      collection.update(row.id, (draft) => {
        assignSavedWorkspace(draft as SavedWorkspace, row)
      })
    }
  }
}

/** Loads the active vault's saved workspaces into its collection. */
export async function syncVaultSavedWorkspaces(
  backend: Pick<VaultBackend, 'readText'>,
  collection: VaultSavedWorkspaceRows,
  now = Date.now(),
): Promise<SavedWorkspace[]> {
  const rows = await readVaultSavedWorkspaces(backend, now)
  applyVaultSavedWorkspaces(collection, rows)
  return rows
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
