/**
 * Reopening a store whose collection crashed.
 *
 * TanStack DB treats a local storage failure — SQLite refused a write, the
 * connection closed, an invariant broke — as a crash: the collection cannot
 * serve reads or accept writes, and `reload()` rejects. The documented way back
 * is to end everything that reads from it and start it fresh:
 *
 *     await collection.cleanup({ dependents: true })
 *     await collection.preload()
 *
 * A crash cannot be recovered in place, so whoever holds a live query over the
 * collection has to build it again; `onRecovered` is that signal. The store gets
 * one automatic attempt, because a fresh start whose cause remains crashes
 * again — a second crash is reported, never retried in a loop.
 */

/** The collection operations a reopen needs: a Collection satisfies all four. */
export type Recoverable = {
  readonly status: string
  on(event: 'status:change', callback: (event: { status: string }) => void): () => void
  cleanup(options: { dependents: true }): Promise<void>
  preload(): Promise<unknown>
}

export type RecoverableStore = {
  notes: Recoverable
  workspace: Recoverable
  folders: Recoverable
  savedWorkspaces: Recoverable
}

export type RecoveryState = 'idle' | 'recovering' | 'failed'

export type StoreRecovery = {
  /** Stops watching the store. Recovery already in flight is left to finish. */
  stop: () => void
}

export function createStoreRecovery(
  store: RecoverableStore,
  hooks: {
    /** Every state the recovery enters, `idle` included once it recovered. */
    onState?: (state: RecoveryState) => void
    /** Called after a successful reopen, so the live queries are built again. */
    onRecovered?: () => void
  } = {},
): StoreRecovery {
  let attempted = false
  let running = false
  let stopped = false

  // Every collection of the store is ended and started again: the live query
  // that died with one of them is not the only reader the cleanup takes down.
  const collections = [store.notes, store.workspace, store.folders, store.savedWorkspaces]
  const crashed = () => collections.some((collection) => collection.status === 'crashed')

  async function reopen(): Promise<void> {
    if (stopped || running) return
    // One fresh start per page: the documented warning is that a cause which
    // remains crashes the new run too, and retrying it in a loop hides nothing
    // but the error.
    if (attempted) {
      hooks.onState?.('failed')
      return
    }
    attempted = true
    running = true
    hooks.onState?.('recovering')
    try {
      for (const collection of collections) await collection.cleanup({ dependents: true })
      await Promise.all(collections.map((collection) => collection.preload()))
      if (stopped) return
      hooks.onState?.('idle')
      hooks.onRecovered?.()
    } catch {
      hooks.onState?.('failed')
    } finally {
      running = false
    }
  }

  const unsubscribes = collections.map((collection) =>
    collection.on('status:change', (event) => {
      if (event.status === 'crashed') void reopen()
    }),
  )
  // A store can already be crashed when the watch starts.
  if (crashed()) void reopen()

  return {
    stop: () => {
      stopped = true
      for (const unsubscribe of unsubscribes) unsubscribe()
    },
  }
}
