import { createCollection, localOnlyCollectionOptions } from '@tanstack/db'
import type { JSONContent } from '@tiptap/core'
import { zipSync, strToU8 } from 'fflate'
import { afterEach, describe, expect, test } from 'vitest'
import { createFolder, deleteFolder, moveFolderTo, moveNoteToFolder, renameFolder, reorderNotes } from '../folders'
import { importNotesInto } from '../import-notes'
import type { Folder } from '../note-tree'
import { createNote, deleteNote, renameNote, restoreNote, saveDocument, setPinned } from '../notes-lifecycle'
import type { Note } from '../notes-db'
import type { Workspace } from '../workspace'
import type { SavedWorkspace } from '../saved-workspaces'
import type { VaultBackend } from './backend'
import { vaultSavedWorkspacesChanged, vaultWriteIdle } from './bridge'
import { VAULT_WORKSPACES_PATH, type VaultFile } from './paths'
import { startVaultSession, stopVaultSession, vaultState, vaultWriteError } from './session'

const paragraph = (text: string): JSONContent => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
})

function fakeFs() {
  const files = new Map<string, string>()
  const dirs = new Set<string>()
  const ops: string[] = []
  const addDir = (path: string) => {
    const segments = path.split('/')
    for (let index = 1; index <= segments.length; index += 1) {
      dirs.add(segments.slice(0, index).join('/'))
    }
  }
  const backend: VaultBackend = {
    kind: 'browser',
    name: 'Test',
    path: '',
    list: async () => [],
    readText: async (path) => files.get(path) ?? '',
    writeText: async (path, text) => {
      ops.push(`write:${path}`)
      addDir(path.slice(0, path.lastIndexOf('/')))
      files.set(path, text)
    },
    writeBytes: async (path, bytes) => {
      ops.push(`bytes:${path}`)
      addDir(path.slice(0, path.lastIndexOf('/')))
      files.set(path, `bytes:${Array.from(bytes).join(',')}`)
    },
    rename: async (from, to) => {
      ops.push(`rename:${from}->${to}`)
      for (const [path, value] of [...files]) {
        if (path === from || path.startsWith(`${from}/`)) {
          files.delete(path)
          files.set(to + path.slice(from.length), value)
        }
      }
      for (const path of [...dirs]) {
        if (path === from || path.startsWith(`${from}/`)) {
          dirs.delete(path)
          dirs.add(to + path.slice(from.length))
        }
      }
      addDir(to)
    },
    remove: async (path) => {
      ops.push(`remove:${path}`)
      files.delete(path)
      dirs.delete(path)
    },
    mkdir: async (path) => {
      ops.push(`mkdir:${path}`)
      addDir(path)
    },
    mediaUrl: async () => '',
    dispose: () => undefined,
  }
  return { backend, files, dirs, ops }
}

function makeDb() {
  const notes = createCollection(
    localOnlyCollectionOptions<Note, string>({ id: 'vault-notes', getKey: (note) => note.id }),
  )
  const folders = createCollection(
    localOnlyCollectionOptions<Folder, string>({
      id: 'vault-folders',
      getKey: (folder) => folder.id,
    }),
  )
  const workspace = createCollection(
    localOnlyCollectionOptions<Workspace, string>({
      id: 'vault-tests-workspace',
      getKey: (row) => row.id,
    }),
  )
  const db = { notes, folders, workspace }
  const note = (id: string) => notes.get(id)
  const byPath = (path: string) => notes.toArray.find((row) => row.vaultPath === path)
  return { db, notes, folders, workspace, note, byPath }
}

let counter = 0
function activate(options: { files?: VaultFile[] } = {}) {
  const fs = fakeFs()
  counter += 1
  startVaultSession(
    fs.backend,
    { kind: 'browser', name: 'Test', path: '' },
    `test:${counter}`,
    options.files ?? [],
  )
  return fs
}

afterEach(() => {
  stopVaultSession()
})

describe('vault write-through for saved workspaces', () => {
  test('rewrites the config file inside the vault hidden folder', async () => {
    const fs = activate()
    const row: SavedWorkspace = {
      id: 'saved-1',
      name: 'Writing',
      savedAt: 123,
      layout: {
        panes: [
          {
            id: 'pane-1',
            notes: ['note-1'],
            activeNoteId: 'note-1',
            placement: { kind: 'column', columnId: 'col-1' },
          },
        ],
        activePaneId: 'pane-1',
        columns: [{ id: 'col-1', width: 100 }],
        sidebar: 320,
      },
    }
    vaultSavedWorkspacesChanged([row])
    await vaultWriteIdle()

    expect(fs.ops).toContain(`write:${VAULT_WORKSPACES_PATH}`)
    const file = JSON.parse(fs.files.get(VAULT_WORKSPACES_PATH)!) as {
      version: number
      workspaces: SavedWorkspace[]
    }
    expect(file.version).toBe(1)
    expect(file.workspaces).toEqual([row])

    vaultSavedWorkspacesChanged([])
    await vaultWriteIdle()
    expect(JSON.parse(fs.files.get(VAULT_WORKSPACES_PATH)!).workspaces).toEqual([])
  })

  test('does nothing without an active vault and reports failed writes', async () => {
    const row: SavedWorkspace = {
      id: 'saved-1',
      name: 'Local',
      savedAt: 1,
      layout: { panes: [], activePaneId: null, columns: [], sidebar: 300 },
    }
    vaultSavedWorkspacesChanged([row])
    await vaultWriteIdle()

    const fs = activate()
    fs.backend.writeText = async () => {
      throw new Error('read only')
    }
    vaultSavedWorkspacesChanged([row])
    await vaultWriteIdle()
    expect(vaultWriteError()).toContain('read only')
  })
})

describe('vault write-through for notes', () => {
  test('creating a note writes a .md with the front matter contract and unique names', async () => {
    const fs = activate()
    const { db, note } = makeDb()

    const first = createNote(db, { title: 'Untitled', body: paragraph('hola') })
    const second = createNote(db, { title: 'Untitled', body: paragraph('otra') })
    await vaultWriteIdle()

    expect(note(first)?.vaultPath).toBe('untitled.md')
    expect(note(second)?.vaultPath).toBe('untitled-2.md')
    const firstFile = fs.files.get('untitled.md')!
    expect(firstFile).toContain('---\n')
    expect(firstFile).toContain(`id: "${first}"`)
    expect(firstFile).toContain('title: "Untitled"')
    expect(firstFile).toContain('pinned: false')
    expect(firstFile).toContain('hola')
    expect(fs.files.has('untitled-2.md')).toBe(true)
  })

  test('saving, renaming and pinning a note rewrite its front matter and body', async () => {
    const fs = activate()
    const { db, note } = makeDb()
    const id = createNote(db, { title: 'First', body: paragraph('uno') })
    await vaultWriteIdle()

    saveDocument(db, id, paragraph('dos'))
    renameNote(db, id, 'Renamed')
    setPinned(db, id, true)
    await vaultWriteIdle()

    const text = fs.files.get('first.md')!
    expect(text).toContain('title: "Renamed"')
    expect(text).toContain('pinned: true')
    expect(text).toContain('dos')
    expect(note(id)?.vaultPath).toBe('first.md')
  })

  test('deleting removes the file and undo writes it back in order', async () => {
    const fs = activate()
    const { db, note } = makeDb()
    const id = createNote(db, { title: 'Gone', body: paragraph('contenido') })
    await vaultWriteIdle()
    const snapshot = { ...note(id)! }

    await deleteNote(db, id)
    expect(fs.files.has('gone.md')).toBe(false)

    restoreNote(db, snapshot)
    await vaultWriteIdle()
    expect(fs.files.get('gone.md')).toContain('contenido')
    expect(note(id)).toMatchObject({ vaultPath: 'gone.md' })
  })

  test('deleting a note keeps a vault media tab open in the workspace', async () => {
    const fs = activate({
      files: [{ path: 'photo.png', name: 'photo.png', dir: '', kind: 'image' }],
    })
    const { db, workspace } = makeDb()
    const id = createNote(db, { title: 'Keep media', body: paragraph('x') })
    await vaultWriteIdle()
    workspace.insert({
      id: 'workspace',
      panes: [
        {
          id: 'pane-1',
          notes: [id, 'vault-file:photo.png'],
          activeNoteId: id,
          placement: { kind: 'column', columnId: 'col-1' },
        },
      ],
      activePaneId: 'pane-1',
      columns: [{ id: 'col-1', width: 100 }],
      sidebar: 300,
      updatedAt: 1,
    })

    await deleteNote(db, id)
    expect(workspace.get('workspace')?.panes[0]?.notes).toEqual(['vault-file:photo.png'])
    expect(fs.files.has('keep-media.md')).toBe(false)
  })

  test('moving a note to a folder renames the file and resolves name collisions', async () => {
    const fs = activate()
    const { db, note, folders } = makeDb()
    folders.insert({
      id: 'f1',
      name: 'Notes',
      parentId: null,
      order: 0,
      createdAt: 0,
      vaultPath: 'notes',
    })
    fs.dirs.add('notes')

    const root = createNote(db, { title: 'B', body: paragraph('root') })
    const inside = createNote(db, { title: 'B', body: paragraph('inside'), folderId: 'f1' }, folders)
    await vaultWriteIdle()
    expect(note(root)?.vaultPath).toBe('b.md')
    expect(note(inside)?.vaultPath).toBe('notes/b.md')

    moveNoteToFolder(db, root, 'f1')
    await vaultWriteIdle()
    expect(note(root)?.vaultPath).toBe('notes/b-2.md')
    expect(fs.files.get('notes/b-2.md')).toContain('root')
    expect(fs.files.has('b.md')).toBe(false)
    expect(fs.ops).toContain('rename:b.md->notes/b-2.md')
  })

  test('reordering inside one folder never touches the filesystem', async () => {
    const fs = activate()
    const { db, note } = makeDb()
    const first = createNote(db, { title: 'A', body: paragraph('a') })
    const second = createNote(db, { title: 'B', body: paragraph('b') })
    await vaultWriteIdle()
    const before = fs.ops.length

    reorderNotes(db, null, [second, first])
    await vaultWriteIdle()
    expect(fs.ops.length).toBe(before)
    expect(note(first)?.order).toBe(1)
  })

  test('a failed disk write is reported and cleared by the next success', async () => {
    const fs = activate()
    const { db } = makeDb()
    const id = createNote(db, { title: 'Fail', body: paragraph('1') })
    await vaultWriteIdle()
    fs.backend.writeText = async () => {
      throw new Error('disk full')
    }
    saveDocument(db, id, paragraph('2'))
    await vaultWriteIdle()
    expect(vaultWriteError()).toContain('disk full')
    fs.backend.writeText = async (path, text) => {
      fs.files.set(path, text)
    }
    saveDocument(db, id, paragraph('3'))
    await vaultWriteIdle()
    expect(vaultWriteError()).toBeNull()
  })
})

describe('vault write-through for folders', () => {
  test('creating a folder makes the directory and writes its vaultPath', async () => {
    const fs = activate()
    const { db, folders } = makeDb()
    const id = createFolder(db, null, 'Inbox')!
    await vaultWriteIdle()

    expect(folders.get(id)?.vaultPath).toBe('Inbox')
    expect(fs.ops).toContain('mkdir:Inbox')
    expect(vaultState()).toMatchObject({ status: 'active' })
  })

  test('renaming a folder renames the directory and remaps descendants', async () => {
    const fs = activate()
    const { db, folders, note } = makeDb()
    const folderId = createFolder(db, null, 'Inbox')!
    const childId = createFolder(db, folderId, 'Sub')!
    const inside = createNote(db, { title: 'Item', body: paragraph('x'), folderId: childId }, folders)
    await vaultWriteIdle()

    renameFolder(db, folderId, 'Archive')
    await vaultWriteIdle()

    expect(folders.get(folderId)).toMatchObject({ name: 'Archive', vaultPath: 'Archive' })
    expect(folders.get(childId)?.vaultPath).toBe('Archive/Sub')
    expect(note(inside)?.vaultPath).toBe('Archive/Sub/item.md')
    expect(fs.files.has('Archive/Sub/item.md')).toBe(true)
    expect(fs.ops).toContain('rename:Inbox->Archive')
  })

  test('deleting a folder moves its notes and subfolders up and removes the empty directory', async () => {
    const fs = activate()
    const { db, folders, note, byPath } = makeDb()
    const folderId = createFolder(db, null, 'Inbox')!
    const childId = createFolder(db, folderId, 'Sub')
    const direct = createNote(db, { title: 'Direct', body: paragraph('d'), folderId }, folders)
    const nested = createNote(db, { title: 'Nested', body: paragraph('n'), folderId: childId }, folders)
    await vaultWriteIdle()
    expect(note(nested)?.vaultPath).toBe('Inbox/Sub/nested.md')

    deleteFolder(db, folderId)
    await vaultWriteIdle()

    expect(note(direct)?.folderId ?? null).toBeNull()
    expect(note(nested)?.folderId ?? null).toBe(childId)
    expect(note(direct)?.vaultPath).toBe('direct.md')
    expect(note(nested)?.vaultPath).toBe('Sub/nested.md')
    expect(byPath('Sub/nested.md')?.id).toBe(nested)
    expect(folders.get(childId)?.vaultPath).toBe('Sub')
    expect(fs.files.get('direct.md')).toContain('d')
    expect(fs.files.get('Sub/nested.md')).toContain('n')
    expect(fs.ops.at(-1)).toBe('remove:Inbox')
  })

  test('moving a folder under another moves the directory and remaps its contents', async () => {
    const fs = activate()
    const { db, folders, note } = makeDb()
    const target = createFolder(db, null, 'Target')!
    const moving = createFolder(db, null, 'Moving')!
    const inside = createNote(db, { title: 'Deep', body: paragraph('x'), folderId: moving }, folders)
    await vaultWriteIdle()

    moveFolderTo(db, moving, target)
    await vaultWriteIdle()

    expect(folders.get(moving)).toMatchObject({
      parentId: target,
      vaultPath: 'Target/Moving',
    })
    expect(note(inside)?.vaultPath).toBe('Target/Moving/deep.md')
    expect(fs.files.has('Target/Moving/deep.md')).toBe(true)
    expect(fs.ops).toContain('rename:Moving->Target/Moving')
  })
})

describe('vault import', () => {
  test('an imported bundle writes .md files and keeps its folders', async () => {
    const fs = activate()
    const { db, notes, folders } = makeDb()
    const zip = zipSync({
      'imported.md': strToU8('---\ntitle: "Imported"\npinned: true\n---\n\ncuerpo'),
      'Dir/inner.md': strToU8('---\ntitle: "Inner"\n---\n\ninterno'),
    })

    const outcome = await importNotesInto(
      { notes: db.notes, folders: db.folders },
      { name: 'vault.zip', bytes: new Uint8Array(zip) },
    )
    await vaultWriteIdle()

    expect(outcome).toEqual({ status: 'imported', added: 2, skipped: 0 })
    expect(fs.files.get('imported.md')).toContain('title: "Imported"')
    expect(fs.files.get('imported.md')).toContain('cuerpo')
    expect(fs.files.get('Dir/inner.md')).toContain('interno')
    const dir = folders.toArray.find((folder) => folder.name === 'Dir')
    expect(dir?.vaultPath).toBe('Dir')
    expect(notes.toArray.find((row) => row.vaultPath === 'Dir/inner.md')).toBeDefined()
  })
})
