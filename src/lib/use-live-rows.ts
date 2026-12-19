import {
  createLiveQueryCollection,
  type InitialQueryBuilder,
  type QueryBuilder,
} from '@tanstack/db'
import { createSignal, onCleanup, type Accessor } from 'solid-js'
import { onStoreRecovered } from './notes-recovery'

// @tanstack/solid-db peers on solid-js ^1.9 and imports solid-js/store, which Solid 2 dropped.
// This keeps the live query contract on the framework-agnostic core instead.
export function useLiveRows<TRow extends object>(
  query: (q: InitialQueryBuilder) => QueryBuilder<any>,
): Accessor<TRow[]> {
  const build = () => createLiveQueryCollection({ startSync: true, query })
  const first = build()
  const [rows, setRows] = createSignal<TRow[]>(first.toArray as TRow[], { ownedWrite: true })

  // The first paint already read `toArray`, so the subscription asks for no
  // initial snapshot but for every later change: `includeInitialState: false`
  // is what marks the rows that are already there as delivered. Without it the
  // live query drops the change of a row it never sent (a delete of a note
  // loaded from disk especially), and the list keeps the stale row until the
  // next change or a reload.
  const subscribe = (collection: ReturnType<typeof build>) =>
    collection.subscribeChanges(
      () => {
        setRows(collection.toArray as TRow[])
      },
      { includeInitialState: false },
    )

  let live = { collection: first, subscription: subscribe(first) }

  // A crashed store is reopened with `cleanup({ dependents: true })` and
  // `preload()`, which ends every live query. This one is built again over the
  // same collections — they keep their identity — and the accessor takes the
  // reopened rows.
  const stopRecovery = onStoreRecovered(() => {
    live.subscription.unsubscribe()
    try {
      live.collection.cleanup()
    } catch {
      // The crash already ended it; there is nothing left to release.
    }
    const next = build()
    live = { collection: next, subscription: subscribe(next) }
    setRows(live.collection.toArray as TRow[])
  })

  onCleanup(() => {
    stopRecovery()
    live.subscription.unsubscribe()
    live.collection.cleanup()
  })

  return rows
}
