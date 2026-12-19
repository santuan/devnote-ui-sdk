import type { JSONContent } from '@tiptap/core'
import { describe, expect, test } from 'vitest'
import type { Note } from './notes-db'
import { MAX_FOLDER_NAME_LENGTH } from './file-names'
import {
  buildTreeRows,
  canAdoptFolder,
  descendantFolderIds,
  folderNameError,
  folderPath,
  folderPathIds,
  nextOrder,
  noteCountsByFolder,
  notesInFolder,
  type Folder,
} from './note-tree'

const body: JSONContent = { type: 'doc', content: [] }

function makeNote(overrides: Partial<Note> & Pick<Note, 'id'>): Note {
  return { title: overrides.id, body, pinned: false, updatedAt: 1, ...overrides }
}

function makeFolder(overrides: Partial<Folder> & Pick<Folder, 'id'>): Folder {
  return { name: overrides.id, parentId: null, order: 0, createdAt: 0, ...overrides }
}

const noneExpanded = new Set<string>()

describe('buildTreeRows', () => {
  test('a library with no folders paints every note at the root, newest first', () => {
    const rows = buildTreeRows(
      [],
      [
        makeNote({ id: 'old', updatedAt: 1 }),
        makeNote({ id: 'new', updatedAt: 3 }),
        makeNote({ id: 'mid', updatedAt: 2 }),
      ],
      noneExpanded,
    )

    expect(rows).toEqual([
      { kind: 'note', id: 'new', depth: 0 },
      { kind: 'note', id: 'mid', depth: 0 },
      { kind: 'note', id: 'old', depth: 0 },
    ])
  })

  test('a folder paints before the notes beside it, and its children only while expanded', () => {
    const folders = [makeFolder({ id: 'work', name: 'Work' })]
    const notes = [makeNote({ id: 'loose', updatedAt: 2 }), makeNote({ id: 'inside', folderId: 'work' })]

    expect(buildTreeRows(folders, notes, noneExpanded)).toEqual([
      { kind: 'folder', id: 'work', depth: 0 },
      { kind: 'note', id: 'loose', depth: 0 },
    ])

    expect(buildTreeRows(folders, notes, new Set(['work']))).toEqual([
      { kind: 'folder', id: 'work', depth: 0 },
      { kind: 'note', id: 'inside', depth: 1 },
      { kind: 'note', id: 'loose', depth: 0 },
    ])
  })

  test('nesting adds a depth per level and an empty folder says so', () => {
    const folders = [
      makeFolder({ id: 'a', name: 'A' }),
      makeFolder({ id: 'b', name: 'B', parentId: 'a' }),
      makeFolder({ id: 'empty', name: 'Empty', parentId: 'b' }),
    ]

    const rows = buildTreeRows(folders, [makeNote({ id: 'deep', folderId: 'b' })], new Set(['a', 'b']))

    expect(rows).toEqual([
      { kind: 'folder', id: 'a', depth: 0 },
      { kind: 'folder', id: 'b', depth: 1 },
      { kind: 'folder', id: 'empty', depth: 2 },
      { kind: 'note', id: 'deep', depth: 2 },
    ])
  })

  test('a note pointing at a folder that is gone paints at the root', () => {
    const rows = buildTreeRows([], [makeNote({ id: 'orphan', folderId: 'deleted' })], noneExpanded)

    expect(rows).toEqual([{ kind: 'note', id: 'orphan', depth: 0 }])
  })

  test('folders that end up inside each other paint at the root instead of looping', () => {
    const folders = [
      makeFolder({ id: 'a', name: 'A', parentId: 'b' }),
      makeFolder({ id: 'b', name: 'B', parentId: 'a' }),
    ]

    const rows = buildTreeRows(folders, [], new Set(['a', 'b']))

    expect(rows.map((row) => [row.kind === 'folder' ? row.id : row.id, row.depth])).toEqual([
      ['a', 0],
      ['b', 0],
    ])
  })

  test('a manual order wins over freshness, and a never-dragged note sorts last', () => {
    const rows = buildTreeRows(
      [],
      [
        makeNote({ id: 'dragged-last', updatedAt: 99, order: 1 }),
        makeNote({ id: 'fresh', updatedAt: 50 }),
        makeNote({ id: 'dragged-first', updatedAt: 1, order: 0 }),
      ],
      noneExpanded,
    )

    expect(rows.map((row) => row.id)).toEqual(['dragged-first', 'dragged-last', 'fresh'])
  })

  test('sibling folders keep their own order', () => {
    const folders = [
      makeFolder({ id: 'second', order: 2 }),
      makeFolder({ id: 'first', order: 1 }),
    ]

    expect(buildTreeRows(folders, [], noneExpanded).map((row) => row.id)).toEqual(['first', 'second'])
  })
})

describe('notesInFolder', () => {
  test('collects the whole subtree in the order the tree paints it', () => {
    const folders = [
      makeFolder({ id: 'root', name: 'Root' }),
      makeFolder({ id: 'child', name: 'Child', parentId: 'root' }),
    ]
    const notes = [
      makeNote({ id: 'root-b', folderId: 'root', updatedAt: 1 }),
      makeNote({ id: 'root-a', folderId: 'root', updatedAt: 2 }),
      makeNote({ id: 'child', folderId: 'child' }),
      makeNote({ id: 'outside' }),
    ]

    expect(notesInFolder(folders, notes, 'root').map((note) => note.id)).toEqual([
      'child',
      'root-a',
      'root-b',
    ])
  })

  test('an unknown folder collects nothing', () => {
    expect(notesInFolder([], [makeNote({ id: 'note' })], 'missing')).toEqual([])
  })

  test('counts every folder subtree once, matching notesInFolder', () => {
    const folders = [
      makeFolder({ id: 'root', name: 'Root' }),
      makeFolder({ id: 'child', name: 'Child', parentId: 'root' }),
      makeFolder({ id: 'loop-a', name: 'Loop A', parentId: 'loop-b' }),
      makeFolder({ id: 'loop-b', name: 'Loop B', parentId: 'loop-a' }),
    ]
    const notes = [
      makeNote({ id: 'root-note', folderId: 'root' }),
      makeNote({ id: 'child-note', folderId: 'child' }),
      makeNote({ id: 'loop-note', folderId: 'loop-a' }),
      makeNote({ id: 'loose-note' }),
    ]

    const counts = noteCountsByFolder(folders, notes)

    for (const folder of folders) {
      expect(counts.get(folder.id), folder.id).toBe(
        notesInFolder(folders, notes, folder.id).length,
      )
    }
    expect(counts.get('root')).toBe(2)
    expect(counts.get('child')).toBe(1)
    expect(counts.get('loop-a')).toBe(1)
    expect(counts.get('loop-b')).toBe(0)
  })
})

describe('moving folders', () => {
  const folders = [
    makeFolder({ id: 'a' }),
    makeFolder({ id: 'b', parentId: 'a' }),
    makeFolder({ id: 'c', parentId: 'b' }),
    makeFolder({ id: 'd' }),
  ]

  test('a folder is never its own parent nor its own descendant', () => {
    expect(canAdoptFolder(folders, 'a', 'a')).toBe(false)
    expect(canAdoptFolder(folders, 'a', 'b')).toBe(false)
    expect(canAdoptFolder(folders, 'a', 'c')).toBe(false)
    expect(canAdoptFolder(folders, 'c', 'a')).toBe(true)
    expect(canAdoptFolder(folders, 'a', 'd')).toBe(true)
    expect(canAdoptFolder(folders, 'a', null)).toBe(true)
  })

  test('a parent that does not exist is not a target', () => {
    expect(canAdoptFolder(folders, 'a', 'ghost')).toBe(false)
  })

  test('descendants stop at the folder itself', () => {
    expect([...descendantFolderIds(folders, 'a')].sort()).toEqual(['b', 'c'])
    expect([...descendantFolderIds(folders, 'c')]).toEqual([])
  })
})

describe('folder paths', () => {
  const folders = [
    makeFolder({ id: 'work', name: 'Work' }),
    makeFolder({ id: 'projects', name: 'Projects', parentId: 'work' }),
    makeFolder({ id: 'other', name: 'Other' }),
  ]

  test('the path is the names from the root down', () => {
    expect(folderPath(folders, 'projects')).toEqual(['Work', 'Projects'])
    expect(folderPath(folders, null)).toEqual([])
  })

  test('the id path is the folder and every ancestor, root first', () => {
    expect(folderPathIds(folders, 'projects')).toEqual(['work', 'projects'])
    expect(folderPathIds(folders, null)).toEqual([])
    expect(folderPathIds(folders, 'ghost')).toEqual([])
  })
})

describe('ordering helpers', () => {
  test('a new sibling lands after the last one', () => {
    expect(nextOrder([])).toBe(0)
    expect(nextOrder([{ order: 0 }, { order: 4 }])).toBe(5)
  })

  test('a folder name has to survive the zip interchange', () => {
    expect(folderNameError('Work')).toBeNull()
    expect(folderNameError('Work 2026')).toBeNull()
    expect(folderNameError('')).not.toBeNull()
    expect(folderNameError('   ')).not.toBeNull()
    expect(folderNameError('.hidden')).not.toBeNull()
    expect(folderNameError('..')).not.toBeNull()
    expect(folderNameError('a/b')).not.toBeNull()
    expect(folderNameError('a\\b')).not.toBeNull()
    expect(folderNameError('bad\u0000name')).not.toBeNull()
    expect(folderNameError('console')).toBeNull()
    expect(folderNameError('COM10')).toBeNull()
    for (const reserved of ['CON', 'con.txt', 'PRN', 'AUX', 'NUL', 'COM1', 'com9', 'LPT1', 'lpt9.log']) {
      expect(folderNameError(reserved), reserved).not.toBeNull()
    }
    expect(folderNameError('a'.repeat(MAX_FOLDER_NAME_LENGTH))).toBeNull()
    expect(folderNameError('a'.repeat(MAX_FOLDER_NAME_LENGTH + 1))).not.toBeNull()
  })
})
