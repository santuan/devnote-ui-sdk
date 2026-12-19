import { createCollection, localOnlyCollectionOptions } from '@tanstack/db'
import type { JSONContent } from '@tiptap/core'
import { describe, expect, test } from 'vitest'
import {
  createFolder,
  deleteFolder,
  ensureFolderPath,
  moveFolderTo,
  moveNoteToFolder,
  renameFolder,
  reorderFolders,
  reorderNotes,
  type FolderCollections,
} from './folders'
import { buildTreeRows, folderPath, type Folder } from './note-tree'
import type { Note } from './notes-db'

const body: JSONContent = { type: 'doc', content: [] }

function makeNote(overrides: Partial<Note> & Pick<Note, 'id'>): Note {
  return { title: overrides.id, body, pinned: false, updatedAt: 1000, ...overrides }
}

function makeFolder(overrides: Partial<Folder> & Pick<Folder, 'id'>): Folder {
  return { name: overrides.id, parentId: null, order: 0, createdAt: 0, ...overrides }
}

function makeDb(notes: Note[], folders: Folder[] = []) {
  const noteRows = createCollection(
    localOnlyCollectionOptions<Note, string>({
      id: 'notes',
      getKey: (note) => note.id,
    }),
  )
  const folderRows = createCollection(
    localOnlyCollectionOptions<Folder, string>({
      id: 'folders',
      getKey: (folder) => folder.id,
    }),
  )

  for (const note of notes) noteRows.insert(note)
  for (const folder of folders) folderRows.insert(folder)

  const db: FolderCollections = { notes: noteRows, folders: folderRows }

  return {
    db,
    notes: () => noteRows.toArray,
    folders: () => folderRows.toArray,
    note: (id: string) => noteRows.get(id),
    folder: (id: string) => folderRows.get(id),
    /** The order a folder's notes paint in, the way the sidebar walks them. */
    inside: (folderId: string) =>
      buildTreeRows(folderRows.toArray, noteRows.toArray, new Set([folderId]))
        .filter((row) => row.kind === 'note' && row.depth === 1)
        .map((row) => row.id),
    /** The order the root's own notes paint in, with no folder expanded. */
    root: () =>
      buildTreeRows(folderRows.toArray, noteRows.toArray, new Set())
        .filter((row) => row.kind === 'note')
        .map((row) => row.id),
  }
}

describe('creating a folder', () => {
  test('trims the name and lands after the siblings of its parent', () => {
    const { db, folders, folder } = makeDb(
      [],
      [
        makeFolder({ id: 'work', name: 'Work', order: 3 }),
        makeFolder({ id: 'docs', name: 'Docs', parentId: 'work', order: 9 }),
      ],
    )

    const id = createFolder(db, null, '  Inbox  ')

    expect(id).toBeTypeOf('string')
    expect(folder(id!)).toMatchObject({ name: 'Inbox', parentId: null, order: 4 })
    expect(typeof folder(id!)?.createdAt).toBe('number')
    // The nested folder is not a sibling, so it does not move the new order.
    expect(folder('docs')?.order).toBe(9)
    expect(folders()).toHaveLength(3)
  })

  test('refuses an empty name, an unsafe name and a parent that is not there', () => {
    const { db, folders } = makeDb([], [makeFolder({ id: 'work', name: 'Work' })])
    const before = folders()

    expect(createFolder(db, null, '   ')).toBeUndefined()
    expect(createFolder(db, null, '.hidden')).toBeUndefined()
    expect(createFolder(db, null, 'a/b')).toBeUndefined()
    expect(createFolder(db, 'ghost', 'Inbox')).toBeUndefined()

    expect(folders()).toEqual(before)
  })
})

describe('renaming a folder', () => {
  test('writes the trimmed name and touches no note', () => {
    const { db, folder, notes, note } = makeDb(
      [makeNote({ id: 'inside', folderId: 'work' })],
      [makeFolder({ id: 'work', name: 'Work' })],
    )
    const before = notes()

    renameFolder(db, 'work', '  Projects  ')

    expect(folder('work')?.name).toBe('Projects')
    // A folder's name is metadata: the notes it holds keep their own rows.
    expect(notes()).toEqual(before)
    expect(note('inside')?.updatedAt).toBe(1000)
  })

  test('an empty or unsafe name and a folder that is gone write nothing', () => {
    const { db, folders, folder } = makeDb([], [makeFolder({ id: 'work', name: 'Work' })])
    const before = folders()

    renameFolder(db, 'work', '   ')
    renameFolder(db, 'work', '.hidden')
    renameFolder(db, 'work', 'a/b')
    renameFolder(db, 'ghost', 'Projects')

    expect(folder('work')?.name).toBe('Work')
    expect(folders()).toEqual(before)
  })
})

describe('deleting a folder', () => {
  test('moves its notes up and lands its children after the parent own', () => {
    const { db, folder, folders, note } = makeDb(
      [
        makeNote({ id: 'inside', folderId: 'work' }),
        makeNote({ id: 'elsewhere', folderId: 'keep' }),
      ],
      [
        makeFolder({ id: 'work', name: 'Work', order: 0 }),
        makeFolder({ id: 'keep', name: 'Keep', order: 1 }),
        makeFolder({ id: 'docs', name: 'Docs', parentId: 'work', order: 0 }),
        makeFolder({ id: 'plans', name: 'Plans', parentId: 'work', order: 1 }),
      ],
    )
    const before = note('inside')!

    deleteFolder(db, 'work')

    // The note survives: the folder it lived in is the only row that goes.
    expect(note('inside')).toEqual({ ...before, folderId: null })
    expect(note('elsewhere')?.folderId).toBe('keep')
    expect(folder('work')).toBeUndefined()
    // The children keep their relative order and land after the parent's own.
    expect(folder('docs')).toMatchObject({ parentId: null, order: 2 })
    expect(folder('plans')).toMatchObject({ parentId: null, order: 3 })
    expect(folders()).toHaveLength(3)
  })

  test('a folder that is gone writes nothing', () => {
    const { db, folders, notes } = makeDb(
      [makeNote({ id: 'n1' })],
      [makeFolder({ id: 'work', name: 'Work' })],
    )
    const beforeFolders = folders()
    const beforeNotes = notes()

    deleteFolder(db, 'ghost')

    expect(folders()).toEqual(beforeFolders)
    expect(notes()).toEqual(beforeNotes)
  })
})

describe('moving a note into a folder', () => {
  test('appends it after the notes already there and leaves updatedAt alone', () => {
    const { db, note, inside } = makeDb(
      [
        makeNote({ id: 'dragged', updatedAt: 900 }),
        makeNote({ id: 'fresh', folderId: 'work', updatedAt: 3 }),
        makeNote({ id: 'older', folderId: 'work', updatedAt: 2 }),
      ],
      [makeFolder({ id: 'work', name: 'Work' })],
    )

    moveNoteToFolder(db, 'dragged', 'work')

    expect(note('dragged')?.folderId).toBe('work')
    // The list is sorted by updatedAt, so a move must not bump it: nothing else
    // in the tree may reorder because a note changed folders.
    expect(note('dragged')?.updatedAt).toBe(900)
    expect(note('fresh')?.updatedAt).toBe(3)
    expect(note('older')?.updatedAt).toBe(2)
    expect(inside('work')).toEqual(['fresh', 'older', 'dragged'])
  })

  test('a null folder sends the note back to the root, at the end', () => {
    const { db, note, root } = makeDb(
      [
        makeNote({ id: 'inside', folderId: 'work', updatedAt: 5 }),
        makeNote({ id: 'loose', updatedAt: 4 }),
      ],
      [makeFolder({ id: 'work', name: 'Work' })],
    )

    moveNoteToFolder(db, 'inside', null)

    expect(note('inside')?.folderId).toBeNull()
    // `inside` is the fresher note, so only an explicit order keeps it last.
    expect(root()).toEqual(['loose', 'inside'])
  })

  test('a placed move lands the note at the gap it was dropped in', () => {
    const { db, note, inside, root } = makeDb(
      [
        makeNote({ id: 'a', folderId: 'work', order: 0, updatedAt: 9 }),
        makeNote({ id: 'b', folderId: 'work', order: 1, updatedAt: 9 }),
        makeNote({ id: 'moved', updatedAt: 900 }),
        makeNote({ id: 'stay', updatedAt: 1 }),
      ],
      [makeFolder({ id: 'work', name: 'Work' })],
    )

    moveNoteToFolder(db, 'moved', 'work', ['moved', 'a', 'b'])

    expect(note('moved')?.folderId).toBe('work')
    expect(note('moved')?.order).toBe(0)
    expect(note('moved')?.updatedAt).toBe(900)
    expect(inside('work')).toEqual(['moved', 'a', 'b'])
    expect(note('a')?.updatedAt).toBe(9)
    expect(root()).toEqual(['stay'])
  })

  test('a placed move into the root keeps the target group’s painted order', () => {
    const { db, note, root } = makeDb(
      [
        makeNote({ id: 'loose', updatedAt: 4 }),
        makeNote({ id: 'inside', folderId: 'work', updatedAt: 5 }),
      ],
      [makeFolder({ id: 'work', name: 'Work' })],
    )

    moveNoteToFolder(db, 'inside', null, ['inside', 'loose'])

    expect(note('inside')).toMatchObject({ folderId: null, order: 0 })
    expect(note('loose')?.order).toBe(1)
    expect(root()).toEqual(['inside', 'loose'])
  })

  test('an unknown note and a folder that is gone write nothing', () => {
    const { db, notes } = makeDb(
      [makeNote({ id: 'n1' })],
      [makeFolder({ id: 'work', name: 'Work' })],
    )
    const before = notes()

    moveNoteToFolder(db, 'ghost', 'work')
    moveNoteToFolder(db, 'n1', 'gone')

    expect(notes()).toEqual(before)
  })
})

describe('moving a folder', () => {
  const tree = (): Folder[] => [
    makeFolder({ id: 'a', name: 'A', order: 0 }),
    makeFolder({ id: 'b', name: 'B', order: 1 }),
    makeFolder({ id: 'x', name: 'X', parentId: 'a', order: 0 }),
    makeFolder({ id: 'y', name: 'Y', parentId: 'a', order: 1 }),
  ]

  test('appends it after the children its new parent already has', () => {
    const { db, folder } = makeDb([], tree())

    moveFolderTo(db, 'b', 'a')

    expect(folder('b')).toMatchObject({ parentId: 'a', order: 2 })
    // The children that were already there keep their own place.
    expect(folder('x')?.order).toBe(0)
    expect(folder('y')?.order).toBe(1)
  })

  test('a null parent puts it back at the root, after the folders there', () => {
    const { db, folder } = makeDb([], tree())

    moveFolderTo(db, 'y', null)

    expect(folder('y')).toMatchObject({ parentId: null, order: 2 })
  })

  test('refuses a parent that is not there and a drop inside its own subtree', () => {
    const { db, folders } = makeDb([], tree())
    const before = folders()

    moveFolderTo(db, 'a', 'ghost')
    moveFolderTo(db, 'a', 'a')
    moveFolderTo(db, 'a', 'x')

    expect(folders()).toEqual(before)
  })
})

describe('reordering', () => {
  test('notes take one order per position, and an id from another group is ignored', () => {
    const { db, note } = makeDb(
      [
        makeNote({ id: 'a', folderId: 'work' }),
        makeNote({ id: 'b', folderId: 'work' }),
        makeNote({ id: 'outside', folderId: 'keep', order: 7 }),
      ],
      [
        makeFolder({ id: 'work', name: 'Work' }),
        makeFolder({ id: 'keep', name: 'Keep', order: 1 }),
      ],
    )

    reorderNotes(db, 'work', ['b', 'a', 'outside'])

    expect(note('b')?.order).toBe(0)
    expect(note('a')?.order).toBe(1)
    // Not a child of that parent, so it neither moves nor takes a position.
    expect(note('outside')?.order).toBe(7)
    expect(note('a')?.updatedAt).toBe(1000)
  })

  test('folders take one order per position inside their parent', () => {
    const { db, folder } = makeDb(
      [],
      [
        makeFolder({ id: 'a', name: 'A', order: 0 }),
        makeFolder({ id: 'b', name: 'B', order: 1 }),
        makeFolder({ id: 'child', name: 'Child', parentId: 'a', order: 0 }),
      ],
    )

    reorderFolders(db, null, ['b', 'a', 'child'])

    expect(folder('b')?.order).toBe(0)
    expect(folder('a')?.order).toBe(1)
    // A folder of another group is not renumbered.
    expect(folder('child')?.order).toBe(0)
  })
})

describe('ensuring a folder path', () => {
  test('creates what is missing after each group and returns the leaf', () => {
    const { db, folders, folder } = makeDb(
      [],
      [
        makeFolder({ id: 'work', name: 'Work', order: 0 }),
        makeFolder({ id: 'archive', name: 'Archive', parentId: 'work', order: 4 }),
      ],
    )

    const leaf = ensureFolderPath(db, ['Work', 'Projects', '2026'])

    expect(leaf).toBeTypeOf('string')
    expect(folderPath(folders(), leaf!)).toEqual(['Work', 'Projects', '2026'])
    // Each new segment lands after the siblings its group already had, and the
    // one that kept the name is reused instead of created twice.
    const projects = folders().find((folder) => folder.name === 'Projects')
    expect(projects?.order).toBe(5)
    expect(folder(leaf!)?.order).toBe(0)
    expect(folders()).toHaveLength(4)
  })

  test('a second call with the same path reuses the folders it made', () => {
    const { db, folders } = makeDb([], [makeFolder({ id: 'work', name: 'Work' })])

    const first = ensureFolderPath(db, ['Work', 'Projects'])
    const second = ensureFolderPath(db, ['Work', 'Projects'])

    expect(second).toBe(first)
    expect(folders()).toHaveLength(2)
  })

  test('an empty path names no folder', () => {
    const { db, folders } = makeDb([], [])

    // A blank segment is not a name, so a path of nothing but blanks is empty.
    expect(ensureFolderPath(db, [])).toBeNull()
    expect(ensureFolderPath(db, ['  ', ''])).toBeNull()
    expect(folders()).toHaveLength(0)
  })
})
