import type { Collection } from '@tanstack/db'
import { createSignal } from 'solid-js'
import type { Workspace } from '../workspace'
import type { VaultBackend, VaultBackendKind, VaultConfig, VaultRestore } from './backend'
import { vaultKeyOf } from './backend'
import { clearVaultConfig, readVaultConfig, writeVaultConfig } from './config'
import { hasDesktopVault, pickDesktopVault, restoreDesktopVault } from './desktop-vault'
import { localStorageVaultIdStore, type VaultIdStore } from './ids'
import { localStorageVaultMediaStore, type VaultMediaStore } from './media-map'
import { isSafeVaultPath, vaultFileTabId, type VaultFile } from './paths'
import { relinkWorkspaceTabs } from './relink'
import {
  syncVaultSavedWorkspaces,
  type VaultSavedWorkspaceRows,
} from './saved-workspaces'
import { syncVault, type VaultCollections, type VaultSyncResult } from './sync'
import { startVaultWatcher, VAULT_WATCH_INTERVAL_MS } from './watch'

export type VaultInfo = {
  kind: VaultBackendKind
  name: string
  path: string
}

export type VaultState =
  | { status: 'inactive' }
  | { status: 'active'; info: VaultInfo; files: VaultFile[]; failures: number }
  | { status: 'needs-permission'; info: VaultInfo }
  | { status: 'error'; info: VaultInfo; reason: string }

export type VaultInitResult =
  | { status: 'inactive' }
  | { status: 'active'; files: VaultFile[] }
  | { status: 'needs-permission' }
  | { status: 'error'; reason: string }

export type VaultAvailability = 'desktop' | 'none'

/** The slice of the workspace row the session relinks on an external rename. */
export type VaultWorkspaceRows = Pick<Collection<Workspace, string>, 'get' | 'update'>

const [state, setState] = createSignal<VaultState>({ status: 'inactive' }, { ownedWrite: true })
const [writeError, setWriteError] = createSignal<string | null>(null, { ownedWrite: true })

const WORKSPACE_ROW_ID = 'workspace'
let activeBackend: VaultBackend | null = null
let activeInfo: VaultInfo | null = null
let activeKey: string | null = null
let activeCollections: VaultCollections | null = null
let activeWorkspace: VaultWorkspaceRows | null = null
let stopWatcher: (() => void) | null = null
const idStore: VaultIdStore = localStorageVaultIdStore()
const mediaStore: VaultMediaStore = localStorageVaultMediaStore()

export { state as vaultState, writeError as vaultWriteError }

export function activeVaultBackend(): VaultBackend | null {
  return activeBackend
}

export function activeVaultKey(): string | null {
  return activeKey
}

export function activeVaultIdStore(): VaultIdStore {
  return idStore
}

export function activeVaultInfo(): VaultInfo | null {
  return activeInfo
}

export function isVaultActive(): boolean {
  return activeBackend !== null && state().status === 'active'
}

export function vaultFiles(): VaultFile[] {
  const current = state()
  return current.status === 'active' ? current.files : []
}

/** Tab ids of the active vault's media files, which workspace pruning keeps. */
export function vaultMediaTabIds(): Set<string> {
  return new Set(vaultFiles().map((file) => vaultFileTabId(file.path)))
}

/** Whether the active vault can reveal a file or folder in the system explorer. */
export function canRevealVaultItem(): boolean {
  return state().status === 'active' && typeof activeBackend?.reveal === 'function'
}

/** Asks the system file explorer to reveal a vault-relative file or folder. */
export function revealVaultItem(path: string | null | undefined): void {
  const backend = activeBackend
  if (!backend?.reveal || state().status !== 'active') return
  if (!path || !isSafeVaultPath(path)) return
  void backend.reveal(path).catch(() => undefined)
}

export function reportVaultWriteError(reason: string | null): void {
  setWriteError(reason)
}

/**
 * Which picker this build can offer. A page served from the web never reaches
 * a local folder: the vault is only offered inside the Wails desktop window.
 */
export function vaultAvailability(): VaultAvailability {
  return hasDesktopVault() ? 'desktop' : 'none'
}

/**
 * Binds an active backend to the session. Production calls it from
 * `restoreVaultSession`; tests use it to point the write-through bridge at a
 * fake backend without a real folder.
 */
export function startVaultSession(
  backend: VaultBackend,
  info: VaultInfo,
  key: string,
  files: VaultFile[] = [],
): void {
  stopVaultWatcher()
  activeBackend = backend
  activeInfo = info
  activeKey = key
  activeCollections = null
  activeWorkspace = null
  setState({ status: 'active', info, files, failures: 0 })
  setWriteError(null)
}

/** Ends the active session without touching disk or stored config. */
export function stopVaultSession(): void {
  stopVaultWatcher()
  activeBackend?.dispose()
  activeBackend = null
  activeInfo = null
  activeKey = null
  activeCollections = null
  activeWorkspace = null
  setState({ status: 'inactive' })
  setWriteError(null)
}

function stopVaultWatcher(): void {
  stopWatcher?.()
  stopWatcher = null
}

function clearActiveSessionContext(): void {
  stopVaultWatcher()
  activeCollections = null
  activeWorkspace = null
}

/**
 * Moves open media tabs from the old path to the renamed one. The workspace row
 * is read and written through the live collection, so the next paint retitles
 * the tab and keeps it open without a reload.
 */
function relinkWorkspaceMediaTabs(renamed: ReadonlyArray<{ from: string; to: string }>): void {
  if (renamed.length === 0 || !activeWorkspace) return
  const row = activeWorkspace.get(WORKSPACE_ROW_ID)
  if (!row) return
  const renames = new Map(renamed.map(({ from, to }) => [from, to]))
  const next = relinkWorkspaceTabs(row as Workspace, renames)
  if (!next) return
  activeWorkspace.update(row.id, (draft) => {
    const target = draft as unknown as Workspace
    target.panes = next.panes
    target.updatedAt = next.updatedAt
  })
}

/** Starts polling plus the backend's native observer while the vault is open. */
function startWatching(backend: VaultBackend, signature: string): void {
  stopVaultWatcher()
  const watcher = startVaultWatcher({
    backend,
    intervalMs: VAULT_WATCH_INTERVAL_MS,
    initialSignature: signature,
    onChange: async () => {
      const collections = activeCollections
      if (!collections) return
      await syncActiveVault(collections)
    },
  })
  stopWatcher = () => watcher.stop()
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function reloadPage(): void {
  if (typeof location !== 'undefined' && typeof location.reload === 'function') location.reload()
}

async function restoreConfigured(config: VaultConfig): Promise<VaultRestore> {
  return restoreDesktopVault(config)
}

/**
 * Called once when the database opens. It restores the vault named by the
 * config and scans it into the vault collections; the caller decides which
 * collections the app then uses.
 */
export async function restoreVaultSession(
  collections: VaultCollections,
  workspace?: VaultWorkspaceRows,
  savedWorkspaces?: VaultSavedWorkspaceRows,
): Promise<VaultInitResult> {
  const config = readVaultConfig()
  if (!config || config.kind !== 'desktop') {
    // A browser vault saved by an older page build is no longer offered; drop
    // the stale config so the local library stays the library.
    if (config) clearVaultConfig()
    clearActiveSessionContext()
    setState({ status: 'inactive' })
    return { status: 'inactive' }
  }
  const info: VaultInfo = { kind: config.kind, name: config.name, path: config.path ?? '' }
  const restored = await restoreConfigured(config)
  if (restored.status === 'needs-permission') {
    clearActiveSessionContext()
    setState({ status: 'needs-permission', info })
    return { status: 'needs-permission' }
  }
  if (restored.status === 'error') {
    clearActiveSessionContext()
    setState({ status: 'error', info, reason: restored.reason })
    return { status: 'error', reason: restored.reason }
  }

  activeBackend = restored.backend
  activeInfo = info
  activeKey = vaultKeyOf(config)
  activeCollections = collections
  activeWorkspace = workspace ?? null
  try {
    const result = await syncActiveVault(collections)
    if (savedWorkspaces) await syncVaultSavedWorkspaces(restored.backend, savedWorkspaces)
    startWatching(restored.backend, result.signature)
    return { status: 'active', files: result.files }
  } catch (error) {
    const reason = reasonOf(error)
    activeBackend.dispose()
    activeBackend = null
    activeInfo = null
    activeKey = null
    clearActiveSessionContext()
    setState({ status: 'error', info, reason })
    return { status: 'error', reason }
  }
}

/** Re-scans the active vault into its collections; throws when none is active. */
export async function syncActiveVault(collections?: VaultCollections): Promise<VaultSyncResult> {
  const backend = activeBackend
  const key = activeKey
  const target = collections ?? activeCollections
  if (!backend || !key) throw new Error('No vault is connected')
  if (!target) throw new Error('No vault collections are bound')
  const result = await syncVault(backend, target, { key, idStore, mediaStore })
  relinkWorkspaceMediaTabs(result.renamed)
  const info: VaultInfo = activeInfo ?? {
    kind: backend.kind,
    name: backend.name,
    path: backend.path,
  }
  const current = state()
  const previous = current.status === 'active' ? current : null
  // Media views subscribe to the vault state; an unrelated note save that
  // triggers a poll must not re-resolve their URLs and interrupt playback.
  if (
    !previous ||
    previous.failures !== result.failures.length ||
    JSON.stringify(previous.files) !== JSON.stringify(result.files)
  ) {
    setState({
      status: 'active',
      info,
      files: result.files,
      failures: result.failures.length,
    })
  }
  return result
}

/** Refresh from the filesystem: picks up external edits, additions and deletions. */
export async function refreshVault(collections?: VaultCollections): Promise<VaultSyncResult> {
  const result = await syncActiveVault(collections)
  setWriteError(null)
  return result
}

/**
 * Opens the folder picker for this build. A picked vault becomes the stored
 * config and the page reloads so the app opens over the vault collections.
 * Returns `false` when the user cancelled; throws when the picker failed.
 */
export async function connectVault(): Promise<boolean> {
  if (!hasDesktopVault()) throw new Error('The vault is only available in the desktop app')
  const backend = await pickDesktopVault()
  if (!backend) return false
  const config: VaultConfig = { kind: 'desktop', name: backend.name, path: backend.path }
  backend.dispose()
  writeVaultConfig(config)
  reloadPage()
  return true
}

/** Forgets the vault and reloads back onto the local library. Files stay on disk. */
export async function disconnectVault(): Promise<void> {
  clearVaultConfig()
  stopVaultWatcher()
  activeBackend?.dispose()
  activeBackend = null
  activeInfo = null
  activeKey = null
  activeCollections = null
  activeWorkspace = null
  setWriteError(null)
  setState({ status: 'inactive' })
  reloadPage()
}

/** Re-asks permission for the stored vault; reloads when it opens. */
export async function reconnectVault(): Promise<boolean> {
  const config = readVaultConfig()
  if (!config || config.kind !== 'desktop') return false
  const restored = await restoreDesktopVault(config)
  if (restored.status !== 'active') {
    setState({
      status: 'error',
      info: { kind: 'desktop', name: config.name, path: config.path ?? '' },
      reason: restored.status === 'error' ? restored.reason : 'Unavailable',
    })
    return false
  }
  restored.backend.dispose()
  reloadPage()
  return true
}
