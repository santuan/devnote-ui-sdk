import { createCollection, localOnlyCollectionOptions } from '@tanstack/db'
import { describe, expect, test } from 'vitest'
import {
  createSavedWorkspace,
  type SavedWorkspace,
} from '../saved-workspaces'
import { createWorkspace, openNote } from '../workspace'
import {
  SAVED_WORKSPACES_FILE_VERSION,
  applyVaultSavedWorkspaces,
  parseSavedWorkspaces,
  readVaultSavedWorkspaces,
  serializeSavedWorkspaces,
  syncVaultSavedWorkspaces,
  type VaultSavedWorkspaceRows,
} from './saved-workspaces'
import { VAULT_WORKSPACES_PATH } from './paths'

function saved(id: string, name: string, savedAt: number): SavedWorkspace {
  const workspace = openNote(createWorkspace(savedAt), `note-${id}`, savedAt)
  return createSavedWorkspace({ id, name, workspace, now: savedAt })
}

function makeRows(): VaultSavedWorkspaceRows {
  return createCollection(
    localOnlyCollectionOptions<SavedWorkspace, string>({
      id: 'vault-saved-workspaces-test',
      getKey: (row) => row.id,
    }),
  )
}

describe('vault saved-workspaces file', () => {
  test('serializes one versioned document newest first and round-trips it', () => {
    const older = saved('older', 'Older', 100)
    const newer = saved('newer', 'Newer', 200)
    const text = serializeSavedWorkspaces([older, newer])
    const file = JSON.parse(text) as { version: number; workspaces: SavedWorkspace[] }

    expect(file.version).toBe(SAVED_WORKSPACES_FILE_VERSION)
    expect(file.workspaces.map((row) => row.id)).toEqual(['newer', 'older'])
    expect(parseSavedWorkspaces(text)).toEqual([newer, older])
  })

  test('drops corrupt documents, other versions, bad rows and duplicate ids', () => {
    expect(parseSavedWorkspaces('not json')).toEqual([])
    expect(parseSavedWorkspaces('{"version":2,"workspaces":[]}')).toEqual([])
    expect(parseSavedWorkspaces('{"version":1,"workspaces":{}}')).toEqual([])
    const text = JSON.stringify({
      version: 1,
      workspaces: [
        { id: 'good', name: ' Good ', savedAt: 50, layout: { panes: [], sidebar: 10 } },
        { id: 'good', name: 'Duplicate', savedAt: 60, layout: {} },
        { id: '', name: 'No id', savedAt: 70, layout: {} },
        { name: 'Missing id', savedAt: 70, layout: {} },
      ],
    })
    const rows = parseSavedWorkspaces(text, 999)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'good', name: 'Good', savedAt: 50 })
    expect(rows[0]?.layout.panes.length).toBeGreaterThan(0)
  })

  test('oversized documents and long workspace lists are capped', () => {
    const text = serializeSavedWorkspaces([saved('one', 'One', 100)])
    expect(parseSavedWorkspaces(text, 999, { maxTextLength: 10, maxRows: 10 })).toEqual([])
    expect(parseSavedWorkspaces(text, 999, { maxTextLength: 100000, maxRows: 10 })).toHaveLength(1)

    const three = serializeSavedWorkspaces([
      saved('one', 'One', 100),
      saved('two', 'Two', 200),
      saved('three', 'Three', 300),
    ])
    expect(parseSavedWorkspaces(three, 999, { maxTextLength: 100000, maxRows: 2 }).map((row) => row.id)).toEqual([
      'three',
      'two',
    ])
  })

  test('a missing or unreadable file reads as an empty list', async () => {
    const missing = {
      readText: async (path: string) => {
        expect(path).toBe(VAULT_WORKSPACES_PATH)
        throw new Error('missing')
      },
    }
    expect(await readVaultSavedWorkspaces(missing)).toEqual([])
    const present = { readText: async () => serializeSavedWorkspaces([saved('a', 'A', 10)]) }
    expect((await readVaultSavedWorkspaces(present)).map((row) => row.id)).toEqual(['a'])
  })

  test('syncing replaces stale rows, inserts new ones and updates changed rows', async () => {
    const collection = makeRows()
    const first = saved('first', 'First', 100)
    const second = saved('second', 'Second', 200)
    collection.insert(first)
    collection.insert(second)

    const renamed = { ...second, name: 'Renamed' }
    const third = saved('third', 'Third', 300)
    const backend = {
      readText: async (path: string) => {
        expect(path).toBe(VAULT_WORKSPACES_PATH)
        return serializeSavedWorkspaces([renamed, third])
      },
    }

    const rows = await syncVaultSavedWorkspaces(backend, collection)
    expect(rows.map((row) => row.id).sort()).toEqual(['second', 'third'])
    expect(collection.toArray.map((row) => row.id).sort()).toEqual(['second', 'third'])
    expect(collection.get('second')?.name).toBe('Renamed')
    expect(collection.get('first')).toBeUndefined()

    applyVaultSavedWorkspaces(collection, [renamed, third])
    expect(collection.toArray).toHaveLength(2)
  })
})
