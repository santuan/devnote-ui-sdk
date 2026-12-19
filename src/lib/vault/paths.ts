/**
 * Pure rules for paths inside a vault and for the media files a vault exposes.
 * Every backend (browser directory handle, Go bindings) reports relative POSIX
 * paths, so one module decides what is a note, what is media and what is a safe
 * path to hand back to the filesystem.
 */

export type VaultMediaKind = 'image' | 'pdf' | 'video'

export type VaultEntry = {
  /** Relative POSIX path from the vault root, with no leading slash. */
  path: string
  name: string
  kind: 'file' | 'folder'
  /** Last-modified milliseconds, when the backend knows it. */
  mtime?: number
  /** File size in bytes, when the backend knows it. */
  size?: number
}

export type VaultFile = {
  path: string
  name: string
  dir: string
  kind: VaultMediaKind
}

const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'svg',
  'bmp',
  'ico',
])
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv'])

export function mediaKindOf(path: string): VaultMediaKind | null {
  const name = baseVaultName(path)
  const dot = name.lastIndexOf('.')
  if (dot === -1) return null
  const extension = name.slice(dot + 1).toLowerCase()
  if (extension === 'pdf') return 'pdf'
  if (IMAGE_EXTENSIONS.has(extension)) return 'image'
  if (VIDEO_EXTENSIONS.has(extension)) return 'video'
  return null
}

export function isVaultNotePath(path: string): boolean {
  return baseVaultName(path).toLowerCase().endsWith('.md')
}

export function isHiddenVaultPath(path: string): boolean {
  return path.split('/').some((segment) => segment.startsWith('.'))
}

/**
 * The hidden folder the app owns inside a vault, like `.obsidian`. The scan
 * skips it, so its files never show up as notes, folders or media.
 */
export const VAULT_CONFIG_DIR = '.devnote'

/** Saved workspaces for this vault, one JSON file under the config folder. */
export const VAULT_WORKSPACES_PATH = `${VAULT_CONFIG_DIR}/workspaces.json`

/**
 * The only hidden paths a backend may read or write: the app's own config
 * files. Everything else hidden stays outside `isSafeVaultPath`.
 */
export function isVaultConfigPath(path: string): boolean {
  return path === VAULT_WORKSPACES_PATH
}

/** A vault-relative path any backend operation is allowed to touch. */
export function isAllowedVaultPath(path: string): boolean {
  return isSafeVaultPath(path) || isVaultConfigPath(path)
}

/**
 * A path the backend may be asked to read, write or delete. It never escapes
 * the root (`..`, absolute), never names a hidden entry (the scan ignores
 * those) and never carries a separator or control character inside a segment.
 */
export function isSafeVaultPath(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.includes('\\')) return false
  if (/[\u0000-\u001f\u007f]/.test(path)) return false
  return path.split('/').every((segment) => {
    if (segment === '' || segment === '.' || segment === '..') return false
    return !segment.startsWith('.')
  })
}

export function parentVaultPath(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? '' : path.slice(0, slash)
}

export function baseVaultName(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? path : path.slice(slash + 1)
}

export function joinVaultPath(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`
}

export function mediaFilesOf(entries: readonly VaultEntry[]): VaultFile[] {
  const files: VaultFile[] = []
  for (const entry of entries) {
    if (entry.kind !== 'file') continue
    const kind = mediaKindOf(entry.path)
    if (!kind) continue
    files.push({
      path: entry.path,
      name: entry.name,
      dir: parentVaultPath(entry.path),
      kind,
    })
  }
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

/** Tab ids of vault files live in the same string space as note ids. */
export const VAULT_FILE_TAB_PREFIX = 'vault-file:'

export function vaultFileTabId(path: string): string {
  return `${VAULT_FILE_TAB_PREFIX}${path}`
}

export function isVaultFileTabId(id: string): boolean {
  return id.startsWith(VAULT_FILE_TAB_PREFIX) && id.length > VAULT_FILE_TAB_PREFIX.length
}

export function vaultFileTabPath(id: string): string | null {
  if (!isVaultFileTabId(id)) return null
  return id.slice(VAULT_FILE_TAB_PREFIX.length)
}

function hashText(text: string): string {
  let left = 0x811c9dc5
  let right = 0x01000193
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    left = Math.imul(left ^ code, 0x01000193) >>> 0
    right = Math.imul(right ^ (code + index), 0x85ebca6b) >>> 0
  }
  return (
    left.toString(16).padStart(8, '0') + right.toString(16).padStart(8, '0')
  )
}

/**
 * Deterministic ids for files and directories that carry no identity of their
 * own. They survive a reload because the same path hashes to the same id.
 */
export function vaultIdFor(kind: 'note' | 'folder', path: string): string {
  return `${kind === 'note' ? 'vault-note' : 'vault-folder'}-${hashText(path)}`
}
