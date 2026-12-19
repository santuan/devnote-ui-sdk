import { encodeBase64 } from '../base64'
import type { VaultBackend, VaultConfig, VaultRestore } from './backend'
import { isAllowedVaultPath, isSafeVaultPath, type VaultEntry } from './paths'

/**
 * The desktop vault reads and writes through Go bindings in the Wails window.
 * File bytes reach the page from the asset server (`/vault-file?path=…`), which
 * serves them over the app origin with range support so video can stream.
 */

type DesktopBindings = {
  PickVaultFolder: () => Promise<string | null>
  OpenVaultFolder: (path: string) => Promise<void>
  VaultList: () => Promise<VaultEntry[]>
  VaultReadText: (path: string) => Promise<string>
  VaultWriteText: (path: string, content: string) => Promise<void>
  VaultWriteBytes: (path: string, data: string) => Promise<void>
  VaultRename: (from: string, to: string) => Promise<void>
  VaultDelete: (path: string) => Promise<void>
  VaultMkdir: (path: string) => Promise<void>
  ShowVaultItem: (path: string) => Promise<void>
}

const REQUIRED_METHODS: readonly (keyof DesktopBindings)[] = [
  'PickVaultFolder',
  'OpenVaultFolder',
  'VaultList',
  'VaultReadText',
  'VaultWriteText',
  'VaultWriteBytes',
  'VaultRename',
  'VaultDelete',
  'VaultMkdir',
  'ShowVaultItem',
]

function desktopBindings(): DesktopBindings | null {
  const go = (globalThis as {
    go?: { main?: { App?: Partial<DesktopBindings> } }
  }).go
  const app = go?.main?.App
  if (!app) return null
  for (const method of REQUIRED_METHODS) {
    if (typeof app[method] !== 'function') return null
  }
  return app as DesktopBindings
}

/** Whether the page runs inside the Wails window with the vault bindings. */
export function hasDesktopVault(): boolean {
  return desktopBindings() !== null
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function basename(path: string): string {
  const parts = path.split(/[\\/]/).filter((part) => part !== '')
  return parts.at(-1) ?? path
}

/** The URL the asset server answers for one vault file. */
export function desktopVaultUrl(path: string): string {
  if (!isSafeVaultPath(path)) throw new Error(`Invalid vault path: ${path}`)
  return `/vault-file?path=${encodeURIComponent(path)}`
}

function safePath(path: string): string {
  if (!isAllowedVaultPath(path)) throw new Error(`Invalid vault path: ${path}`)
  return path
}

function createDesktopBackend(bindings: DesktopBindings, name: string, path: string): VaultBackend {
  return {
    kind: 'desktop',
    name,
    path,
    list: () => bindings.VaultList(),
    readText: async (filePath) => bindings.VaultReadText(safePath(filePath)),
    writeText: async (filePath, text) => bindings.VaultWriteText(safePath(filePath), text),
    writeBytes: async (filePath, bytes) =>
      bindings.VaultWriteBytes(safePath(filePath), encodeBase64(bytes)),
    rename: async (from, to) => bindings.VaultRename(safePath(from), safePath(to)),
    remove: async (filePath) => bindings.VaultDelete(safePath(filePath)),
    mkdir: async (dirPath) => bindings.VaultMkdir(safePath(dirPath)),
    mediaUrl: async (filePath) => desktopVaultUrl(safePath(filePath)),
    reveal: async (filePath) => bindings.ShowVaultItem(safePath(filePath)),
    dispose: () => undefined,
  }
}

/** Opens the native folder dialog; `null` means the user cancelled. */
export async function pickDesktopVault(): Promise<VaultBackend | null> {
  const bindings = desktopBindings()
  if (!bindings) return null
  const path = await bindings.PickVaultFolder()
  if (!path) return null
  return createDesktopBackend(bindings, basename(path), path)
}

/** Reopens the folder chosen on a previous launch. */
export async function restoreDesktopVault(config: VaultConfig): Promise<VaultRestore> {
  const bindings = desktopBindings()
  if (!bindings) {
    return { status: 'error', name: config.name, reason: 'Desktop vault bindings are unavailable' }
  }
  if (!config.path) {
    return { status: 'error', name: config.name, reason: 'The saved vault has no folder path' }
  }
  try {
    await bindings.OpenVaultFolder(config.path)
    return {
      status: 'active',
      backend: createDesktopBackend(bindings, config.name, config.path),
    }
  } catch (error) {
    return { status: 'error', name: config.name, reason: reasonOf(error) }
  }
}

export { safePath as safeDesktopVaultPath }
