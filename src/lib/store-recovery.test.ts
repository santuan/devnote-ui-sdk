import { describe, expect, test } from 'vitest'
import {
  createStoreRecovery,
  type Recoverable,
  type RecoverableStore,
  type RecoveryState,
} from './store-recovery'

type Call = string

/** Lets every pending continuation run: the reopen is one promise chain. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** A collection that crashes on demand and records what recovery asked of it. */
function makeCollection(name: string, options: { refuseToPreload?: boolean } = {}) {
  const calls: Call[] = []
  let status = 'ready'
  let notify: ((event: { status: string }) => void) | undefined

  const collection: Recoverable = {
    get status() {
      return status
    },
    on(_event, callback) {
      notify = callback
      return () => {
        notify = undefined
      }
    },
    async cleanup(settings) {
      calls.push(`${name}:cleanup:${settings.dependents}`)
      status = 'cleaned-up'
    },
    async preload() {
      calls.push(`${name}:preload`)
      if (options.refuseToPreload) throw new Error('the store is still failing')
      status = 'ready'
    },
  }

  return {
    collection,
    calls,
    crash: () => {
      status = 'crashed'
      notify?.({ status })
    },
    announce: (next: string) => {
      status = next
      notify?.({ status: next })
    },
  }
}

function makeStore(options: { refuseToPreload?: boolean } = {}) {
  const notes = makeCollection('notes', options)
  const workspace = makeCollection('workspace', options)
  const folders = makeCollection('folders', options)
  const savedWorkspaces = makeCollection('savedWorkspaces', options)
  const store: RecoverableStore = {
    notes: notes.collection,
    workspace: workspace.collection,
    folders: folders.collection,
    savedWorkspaces: savedWorkspaces.collection,
  }
  return { store, notes, workspace, folders, savedWorkspaces }
}

describe('reopening a crashed store', () => {
  test('ends every reader and starts every collection again, before asking for the live queries', async () => {
    const { store, notes, workspace, folders, savedWorkspaces } = makeStore()
    const state: RecoveryState[] = []
    const recovered: Call[] = []

    createStoreRecovery(store, {
      onState: (next) => state.push(next),
      onRecovered: () => recovered.push('live-queries'),
    })

    notes.crash()
    await settle()

    // Cleanup with dependents comes first: the live queries it ends are the
    // ones the hook then builds again.
    expect(notes.calls).toEqual(['notes:cleanup:true', 'notes:preload'])
    expect(workspace.calls).toEqual(['workspace:cleanup:true', 'workspace:preload'])
    expect(folders.calls).toEqual(['folders:cleanup:true', 'folders:preload'])
    expect(savedWorkspaces.calls).toEqual([
      'savedWorkspaces:cleanup:true',
      'savedWorkspaces:preload',
    ])
    expect(recovered).toEqual(['live-queries'])
    expect(state).toEqual(['recovering', 'idle'])
  })

  test('a crash of the folders collection reopens the store as well', async () => {
    const { store, folders } = makeStore()

    createStoreRecovery(store)
    folders.crash()
    await settle()

    expect(folders.calls).toEqual(['folders:cleanup:true', 'folders:preload'])
  })

  test('a crash of the saved-workspaces collection reopens the store as well', async () => {
    const { store, savedWorkspaces, workspace } = makeStore()

    createStoreRecovery(store)
    savedWorkspaces.crash()
    await settle()

    expect(savedWorkspaces.calls).toEqual([
      'savedWorkspaces:cleanup:true',
      'savedWorkspaces:preload',
    ])
    expect(workspace.calls).toEqual(['workspace:cleanup:true', 'workspace:preload'])
  })

  test('a store that is already crashed is reopened when the watch starts', async () => {
    const { store, notes } = makeStore()
    notes.crash()
    notes.calls.length = 0

    createStoreRecovery(store)
    await settle()

    expect(notes.calls).toEqual(['notes:cleanup:true', 'notes:preload'])
  })

  test('a store that crashes again is reported, never reopened in a loop', async () => {
    const { store, notes } = makeStore()
    const state: RecoveryState[] = []
    const recovered: Call[] = []

    createStoreRecovery(store, {
      onState: (next) => state.push(next),
      onRecovered: () => recovered.push('live-queries'),
    })

    notes.crash()
    await settle()
    notes.crash()
    await settle()

    expect(notes.calls).toEqual(['notes:cleanup:true', 'notes:preload'])
    expect(recovered).toEqual(['live-queries'])
    expect(state).toEqual(['recovering', 'idle', 'failed'])
  })

  test('a reopen that fails reports it and keeps the live queries as they are', async () => {
    const { store, notes } = makeStore({ refuseToPreload: true })
    const state: RecoveryState[] = []
    const recovered: Call[] = []

    createStoreRecovery(store, {
      onState: (next) => state.push(next),
      onRecovered: () => recovered.push('live-queries'),
    })

    notes.crash()
    await settle()

    expect(state).toEqual(['recovering', 'failed'])
    expect(recovered).toEqual([])
  })

  test('a status change that is not a crash asks for nothing', async () => {
    const { store, notes, workspace } = makeStore()

    createStoreRecovery(store)
    notes.announce('ready')
    notes.announce('loading')
    await settle()

    expect(notes.calls).toEqual([])
    expect(workspace.calls).toEqual([])
  })

  test('stopping the watch leaves a reopen in flight alone', async () => {
    const { store, notes } = makeStore()
    const state: RecoveryState[] = []
    const recovered: Call[] = []

    const recovery = createStoreRecovery(store, {
      onState: (next) => state.push(next),
      onRecovered: () => recovered.push('live-queries'),
    })
    recovery.stop()
    notes.crash()
    await settle()

    expect(notes.calls).toEqual([])
    expect(recovered).toEqual([])
    expect(state).toEqual([])
  })
})
