import type { VaultEntry } from './paths'

export type VaultBackendKind = 'browser' | 'desktop'

/** What persists between launches; the browser keeps its handle in IndexedDB. */
export type VaultConfig = {
  kind: VaultBackendKind
  name: string
  /** Absolute folder path on the desktop build; empty for a browser handle. */
  path?: string
}

/**
 * One filesystem folder as both builds can reach it. Every path argument is a
 * safe relative POSIX path inside the vault (`isSafeVaultPath`).
 */
export interface VaultBackend {
  kind: VaultBackendKind
  name: string
  path: string
  list(): Promise<VaultEntry[]>
  readText(path: string): Promise<string>
  writeText(path: string, text: string): Promise<void>
  /** Writes raw bytes (imported images) to a vault-relative path. */
  writeBytes(path: string, bytes: Uint8Array): Promise<void>
  rename(from: string, to: string): Promise<void>
  remove(path: string): Promise<void>
  mkdir(path: string): Promise<void>
  /** A URL the page may hand to `<img>`, `<video>` or an `<iframe>`. */
  mediaUrl(path: string): Promise<string>
  /** Reveals a file or folder in the operating system's file explorer. */
  reveal?(path: string): Promise<void>
  /**
   * Optional native change signal (e.g. FileSystemObserver). Calls `onChange`
   * when the folder changes; returns a disconnect function.
   */
  observe?(onChange: () => void): () => void
  dispose(): void
}

export type VaultRestore =
  | { status: 'active'; backend: VaultBackend }
  | { status: 'needs-permission'; name: string }
  | { status: 'error'; name: string; reason: string }

/** Identity of the vault in the id map: switching folder starts a fresh map. */
export function vaultKeyOf(config: Pick<VaultConfig, 'kind' | 'name' | 'path'>): string {
  return `${config.kind}:${config.path || config.name}`
}
