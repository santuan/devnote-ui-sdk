import { createSignal } from 'solid-js'
import { createStoreRecovery, type RecoverableStore, type RecoveryState } from './store-recovery'

const [state, setState] = createSignal<RecoveryState>('idle', { ownedWrite: true })
const listeners = new Set<() => void>()
let watching = false

/**
 * Watches the opened store. A crash of the notes, the workspace, the folders or
 * the saved-workspaces collection reopens all of them — a live query over one of
 * them died with it — and then asks every live query to be built again.
 *
 * The store arrives from the route that opens it, never from here: importing
 * `notes-db` from this hook layer split the persistence module into a second
 * chunk, and two copies of it hold two database singletons.
 */
export function installStoreRecovery(store: RecoverableStore): void {
  if (watching) return
  watching = true
  createStoreRecovery(store, {
    onState: (next) => setState(next),
    onRecovered: () => {
      for (const listener of [...listeners]) listener()
    },
  })
}

/** What the recovery is doing, for the one line that says so. */
export function storeRecovery(): RecoveryState {
  return state()
}

/**
 * Asks to be told when the store was reopened. The cleanup that reopens it ends
 * every live query, so whoever built one has to build it again over the same
 * collections; the rows are read from them once the reopen finished.
 */
export function onStoreRecovered(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
