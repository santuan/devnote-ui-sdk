import type { VaultBackend } from './backend'
import type { VaultEntry } from './paths'

/**
 * Live vault watching: polls the backend entry list on an interval (works on
 * both the browser handle and the desktop bindings) and lets a backend with a
 * native observer (FileSystemObserver in Chrome) trigger an early check. The
 * signature includes kind, path, mtime and size, so a rename or edit changes it.
 */
export const VAULT_WATCH_INTERVAL_MS = 2000
const TRIGGER_DEBOUNCE_MS = 100

export type VaultWatcher = { stop(): void; trigger(): void }

export function vaultEntriesSignature(entries: readonly VaultEntry[]): string {
  return entries
    .map(
      (entry) =>
        `${entry.kind}:${entry.path}:${entry.mtime ?? ''}:${entry.size ?? ''}`,
    )
    .sort()
    .join('\n')
}

export function startVaultWatcher(options: {
  backend: Pick<VaultBackend, 'list'> & Partial<Pick<VaultBackend, 'observe'>>
  intervalMs?: number
  initialSignature?: string
  onChange: () => void | Promise<void>
}): VaultWatcher {
  const intervalMs = options.intervalMs ?? VAULT_WATCH_INTERVAL_MS
  let stopped = false
  let running = false
  let queued = false
  let baseline: string | null = options.initialSignature ?? null
  let triggerTimer: ReturnType<typeof setTimeout> | undefined

  async function check(): Promise<void> {
    if (stopped) return
    if (running) {
      queued = true
      return
    }
    running = true
    try {
      const entries = await options.backend.list()
      if (stopped) return
      const signature = vaultEntriesSignature(entries)
      if (baseline === null) {
        baseline = signature
        return
      }
      if (signature === baseline) return
      await options.onChange()
      if (stopped) return
      const after = await options.backend.list()
      baseline = vaultEntriesSignature(after)
    } catch {
      // A transient permission or filesystem error leaves the baseline alone;
      // the next tick retries.
    } finally {
      running = false
      if (queued && !stopped) {
        queued = false
        void check()
      }
    }
  }

  function trigger(): void {
    if (stopped) return
    if (triggerTimer !== undefined) clearTimeout(triggerTimer)
    triggerTimer = setTimeout(() => {
      triggerTimer = undefined
      void check()
    }, TRIGGER_DEBOUNCE_MS)
  }

  const poll = setInterval(() => void check(), intervalMs)
  const stopObserve = options.backend.observe?.(trigger)
  if (baseline === null) void check()

  return {
    trigger,
    stop: () => {
      if (stopped) return
      stopped = true
      clearInterval(poll)
      if (triggerTimer !== undefined) clearTimeout(triggerTimer)
      stopObserve?.()
    },
  }
}
