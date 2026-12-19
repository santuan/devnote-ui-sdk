import { createCollection, localOnlyCollectionOptions } from '@tanstack/db'
import { describe, expect, test } from 'vitest'
import {
  WORKSPACE_ID,
  deleteNote,
  renameNote,
  restoreNote,
  saveDocument,
  saveWorkspace,
  type NotesCollections,
} from './notes-lifecycle'
import { createWorkspace, moveTabToNewColumn, openNote, type Workspace } from './workspace'
import { emptyDocument, documentToMarkdown, markdownToDocument } from './editor-document'
import type { Note } from './notes-db'

function makeNote(id: string, title = id): Note {
  return { id, title, body: emptyDocument(), pinned: false, updatedAt: 1000 }
}

function makeDb(notes: Note[], workspace: Workspace) {
  const notesCollection = createCollection(
    localOnlyCollectionOptions<Note, string>({
      id: 'notes',
      getKey: (note) => note.id,
    }),
  )
  const workspaceCollection = createCollection(
    localOnlyCollectionOptions<Workspace, string>({
      id: 'workspace-row',
      getKey: (row) => row.id,
    }),
  )

  notesCollection.insert(notes[0]!)
  for (const note of notes.slice(1)) notesCollection.insert(note)
  workspaceCollection.insert(workspace)

  const db: NotesCollections = {
    notes: notesCollection,
    workspace: workspaceCollection,
  }

  return {
    db,
    noteIds: () => notesCollection.toArray.map((note) => note.id).sort(),
    workspace: () => workspaceCollection.get(WORKSPACE_ID),
  }
}

/** One pane, two tabs: opening a note never splits, it adds a tab. */
function twoOpen(): Workspace {
  return openNote(openNote(createWorkspace(1000), 'n1', 1001), 'n2', 1002)
}

/** The same two notes, one per column. */
function twoPanes(): Workspace {
  const workspace = twoOpen()
  const pane = workspace.panes[0]!
  return moveTabToNewColumn(workspace, pane.id, 'n2', 1003)
}

describe('deleting a note', () => {
  test('drops its tab and keeps the other tab open', () => {
    const { db, noteIds, workspace } = makeDb([makeNote('n1'), makeNote('n2')], twoOpen())

    deleteNote(db, 'n1')

    expect(noteIds()).toEqual(['n2'])
    expect(workspace()?.panes.map((pane) => pane.notes)).toEqual([['n2']])
    expect(workspace()?.panes[0]?.activeNoteId).toBe('n2')
  })

  test('keeps the pane count and hands the pane to the tab that is left', () => {
    const { db, workspace } = makeDb([makeNote('n1'), makeNote('n2')], twoOpen())
    const before = workspace()!

    deleteNote(db, 'n2')

    expect(workspace()?.panes).toHaveLength(before.panes.length)
    expect(workspace()?.activePaneId).toBe(before.activePaneId)
    expect(workspace()?.panes.map((pane) => pane.notes)).toEqual([['n1']])
    expect(workspace()?.panes[0]?.activeNoteId).toBe('n1')
  })

  test('deleting a note that is not open leaves the workspace alone', () => {
    const workspace = openNote(createWorkspace(1000), 'n1', 1001)
    const { db, workspace: read } = makeDb([makeNote('n1'), makeNote('n2')], workspace)
    const before = read()

    deleteNote(db, 'n2')

    expect(read()).toEqual(before)
  })

  test('deleting a note that does not exist is a no-op for notes too', () => {
    const { db, noteIds, workspace } = makeDb([makeNote('n1')], openNote(createWorkspace(1000), 'n1', 1001))
    const before = workspace()

    // Nothing was written, so there is nothing to report either.
    expect(deleteNote(db, 'missing')).toBeUndefined()

    expect(noteIds()).toEqual(['n1'])
    expect(workspace()).toEqual(before)
  })

  test('reports the delete once both writes land', async () => {
    const { db } = makeDb([makeNote('n1'), makeNote('n2')], twoOpen())

    await expect(deleteNote(db, 'n1')).resolves.toBeUndefined()
  })

  test('a refused delete rejects, so the caller can say why the row is back', async () => {
    const refused = new Error('the store refused the delete')
    const db = {
      notes: {
        toArray: [makeNote('n1')],
        get: () => makeNote('n1'),
        delete: () => ({ when: () => Promise.reject(refused) }),
      },
      workspace: {
        get: () => null,
        insert: () => ({ when: () => Promise.resolve() }),
        update: () => ({ when: () => Promise.resolve() }),
      },
    } as unknown as NotesCollections

    await expect(deleteNote(db, 'n1')).rejects.toThrow('the store refused the delete')
  })

  test('a refused workspace prune is reported too', async () => {
    const refused = new Error('the store refused the prune')
    const db = {
      notes: {
        toArray: [makeNote('n1')],
        get: () => makeNote('n1'),
        delete: () => ({ when: () => Promise.resolve() }),
      },
      workspace: {
        get: () => openNote(createWorkspace(1000), 'n1', 1001),
        insert: () => ({ when: () => Promise.resolve() }),
        update: () => ({ when: () => Promise.reject(refused) }),
      },
    } as unknown as NotesCollections

    await expect(deleteNote(db, 'n1')).rejects.toThrow('the store refused the prune')
  })

  test('deleting every note leaves empty panes, not a collapsed workspace', () => {
    const { db, noteIds, workspace } = makeDb([makeNote('n1'), makeNote('n2')], twoPanes())

    deleteNote(db, 'n1')
    deleteNote(db, 'n2')

    expect(noteIds()).toEqual([])
    expect(workspace()?.panes).toHaveLength(2)
    expect(workspace()?.panes.map((pane) => pane.notes)).toEqual([[], []])
    expect(workspace()?.panes.map((pane) => pane.activeNoteId)).toEqual([null, null])
  })
})

describe('restoring a deleted note', () => {
  test('puts the note back with every field it had before the delete', () => {
    const original: Note = {
      ...makeNote('n1', 'Plan'),
      pinned: true,
      folderId: 'f1',
      order: 3,
    }
    const { db, noteIds } = makeDb(
      [original, makeNote('n2')],
      openNote(createWorkspace(1000), 'n1', 1001),
    )

    deleteNote(db, 'n1')
    expect(noteIds()).toEqual(['n2'])

    restoreNote(db, structuredClone(original))

    expect(noteIds()).toEqual(['n1', 'n2'])
    const restored = db.notes.get('n1')!
    expect(restored.title).toBe('Plan')
    expect(restored.pinned).toBe(true)
    expect(restored.folderId).toBe('f1')
    expect(restored.order).toBe(3)
    expect(restored.body).toEqual(original.body)
  })

  test('leaves a note that is already present alone, so a repeated undo never duplicates', () => {
    const { db, noteIds } = makeDb([makeNote('n1', 'Plan')], createWorkspace(1000))

    restoreNote(db, makeNote('n1', 'Other'))

    expect(noteIds()).toEqual(['n1'])
    expect(db.notes.get('n1')?.title).toBe('Plan')
  })
})

describe('saving a document', () => {
  test('writes the body and bumps updatedAt', () => {
    const { db } = makeDb([makeNote('n1')], openNote(createWorkspace(1000), 'n1', 1001))

    saveDocument(db, 'n1', markdownToDocument('hola **mundo**'))

    const note = db.notes.get('n1')!
    expect(documentToMarkdown(note.body)).toBe('hola **mundo**')
    expect(note.updatedAt).toBeGreaterThan(1000)
  })

  test('drops an edit that lands after its note was deleted', () => {
    const { db, noteIds } = makeDb([makeNote('n1')], openNote(createWorkspace(1000), 'n1', 1001))
    deleteNote(db, 'n1')

    expect(() => saveDocument(db, 'n1', markdownToDocument('fantasma'))).not.toThrow()
    expect(noteIds()).toEqual([])
  })
})

describe('renaming a note', () => {
  test('writes the trimmed title and leaves the order of the list alone', () => {
    const { db } = makeDb([makeNote('n1')], openNote(createWorkspace(1000), 'n1', 1001))

    renameNote(db, 'n1', '  Plan  ')

    // The list is sorted by updatedAt, so a rename must not bump it: the row
    // would jump out from under the pointer that just committed the name.
    expect(db.notes.get('n1')?.title).toBe('Plan')
    expect(db.notes.get('n1')?.updatedAt).toBe(1000)
  })

  test('an empty name keeps the title the note already had', () => {
    const { db } = makeDb([makeNote('n1', 'Plan')], openNote(createWorkspace(1000), 'n1', 1001))

    renameNote(db, 'n1', '   ')

    expect(db.notes.get('n1')?.title).toBe('Plan')
  })

  test('a note that is gone is not brought back', () => {
    const { db, noteIds } = makeDb([makeNote('n1')], openNote(createWorkspace(1000), 'n1', 1001))
    deleteNote(db, 'n1')

    expect(() => renameNote(db, 'n1', 'Ghost')).not.toThrow()
    expect(noteIds()).toEqual([])
  })
})

describe('saving the workspace', () => {
  test('updates the singleton row instead of inserting a second one', () => {
    const workspace = openNote(createWorkspace(1000), 'n1', 1001)
    const { db, workspace: read } = makeDb([makeNote('n1')], workspace)

    saveWorkspace(db, openNote(read()!, 'n2', 1002))

    expect(read()?.panes.map((pane) => pane.notes)).toEqual([['n1', 'n2']])
  })

  test('drops fields the model no longer owns from the persisted shape', () => {
    const workspace = {
      ...openNote(createWorkspace(1000), 'n1', 1001),
      legacyField: true,
    } as Workspace
    const { db, workspace: read } = makeDb([makeNote('n1')], workspace)
    const clean = openNote(createWorkspace(1000), 'n2', 1002)

    saveWorkspace(db, clean)

    // TanStack's update diff carries the removed key as undefined; JSON, which
    // the persistence adapter writes, drops it.
    expect(JSON.stringify(read())).not.toContain('legacyField')
  })
})
