/**
 * Opening a vault file from inside an editor node view (which has no workspace
 * handle) asks the shell to open it in its own tab. One window event keeps the
 * node views free of the workspace module.
 */

export const OPEN_VAULT_FILE_EVENT = 'devnote:open-vault-file'

export function requestOpenVaultFile(path: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(OPEN_VAULT_FILE_EVENT, { detail: { path } }))
}

export function openVaultFilePathOf(event: Event): string | null {
  const detail = (event as CustomEvent<{ path?: unknown }>).detail
  return typeof detail?.path === 'string' && detail.path !== '' ? detail.path : null
}
