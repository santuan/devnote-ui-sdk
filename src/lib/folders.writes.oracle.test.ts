/**
 * Oracle: every folder write keeps the forest a forest and the notes intact.
 *
 * A folder delete is the only destructive-looking folder action, and its promise
 * is that it loses the folder row and nothing else: notes move up, children
 * re-parent after the siblings already there, and no note ever points at a
 * folder that does not exist. Moves refuse a parent that is gone or a drop
 * inside the folder's own subtree, and every reorder leaves its group dense and
 * duplicate-free.
 */
import type { Observation, Verdict } from '@tanstack/oracles'
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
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
import { folderPath, type Folder } from './note-tree'
import type { Note } from './notes-db'

const LAW_FOREST = 'the folder writes keep the forest valid'
const LAW_NOTES = 'the folder writes keep every note and its folder link valid'
const LAW_REORDER = 'a reorder leaves its group dense and duplicate-free'

type GroupOp = { kind: 'reorderNotes'; folder: string; ids: string[] } | {
  kind: 'reorderFolders'
  parent: string
  ids: string[]
}

type Op =
  | { kind: 'create'; parent: string; name: string }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'delete'; id: string }
  | { kind: 'moveNote'; note: string; folder: string }
  | { kind: 'moveFolder'; folder: string; parent: string }
  | GroupOp
  | { kind: 'ensure'; path: string[] }

type WriteCase = {
  folderCount: number
  parentChoice: string[]
  noteCount: number
  noteFolderChoice: string[]
  ops: Op[]
}

const FOLDER_IDS = ['f0', 'f1', 'f2', 'f3'] as const
const NOTE_IDS = ['n0', 'n1', 'n2'] as const
const TARGETS = [...FOLDER_IDS, 'ghost', 'root'] as const
const NAMES = ['New', 'Renamed', '  '] as const
const PATH_SEGMENTS = ['A', 'B', '  '] as const

const idChoice = fc.constantFrom(...FOLDER_IDS, 'ghost')
const targetChoice = fc.constantFrom(...TARGETS)

const opArbitrary: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant('create' as const),
    parent: fc.constantFrom(...TARGETS),
    name: fc.constantFrom(...NAMES),
  }),
  fc.record({
    kind: fc.constant('rename' as const),
    id: idChoice,
    name: fc.constantFrom(...NAMES),
  }),
  fc.record({ kind: fc.constant('delete' as const), id: idChoice }),
  fc.record({
    kind: fc.constant('moveNote' as const),
    note: fc.constantFrom(...NOTE_IDS, 'ghost'),
    folder: fc.constantFrom(...TARGETS),
  }),
  fc.record({
    kind: fc.constant('moveFolder' as const),
    folder: idChoice,
    parent: fc.constantFrom(...TARGETS),
  }),
  fc.record({
    kind: fc.constant('reorderNotes' as const),
    folder: fc.constantFrom(...TARGETS),
    ids: fc.array(fc.constantFrom(...NOTE_IDS, 'n9'), { maxLength: 5 }),
  }),
  fc.record({
    kind: fc.constant('reorderFolders' as const),
    parent: fc.constantFrom(...TARGETS),
    ids: fc.array(fc.constantFrom(...FOLDER_IDS, 'f9'), { maxLength: 6 }),
  }),
  fc.record({
    kind: fc.constant('ensure' as const),
    path: fc.array(fc.constantFrom(...PATH_SEGMENTS), { maxLength: 4 }),
  }),
)

const writeCaseArbitrary: fc.Arbitrary<WriteCase> = fc.record({
  folderCount: fc.integer({ min: 0, max: 4 }),
  parentChoice: fc.array(fc.constantFrom(...TARGETS), {
    minLength: 4,
    maxLength: 4,
  }),
  noteCount: fc.integer({ min: 0, max: 3 }),
  noteFolderChoice: fc.array(fc.constantFrom(...TARGETS), {
    minLength: 3,
    maxLength: 3,
  }),
  ops: fc.array(opArbitrary, { minLength: 1, maxLength: 12 }),
})

const body = { type: 'doc', content: [] } as const

function folderIdOf(value: string): string | null {
  return value === 'root' ? null : value === 'ghost' ? 'ghost' : value
}

function buildInitial(c: WriteCase): { folders: Folder[]; notes: Note[] } {
  const folders: Folder[] = []
  for (let index = 0; index < c.folderCount; index += 1) {
    const wanted = c.parentChoice[index]!
    const parent =
      wanted.startsWith('f') && Number(wanted.slice(1)) < index ? wanted : null
    folders.push({
      id: `f${index}`,
      name: `F${index}`,
      parentId: parent,
      order: index,
      createdAt: index,
    })
  }
  const notes: Note[] = []
  for (let index = 0; index < c.noteCount; index += 1) {
    const wanted = c.noteFolderChoice[index]!
    const folder =
      wanted.startsWith('f') && Number(wanted.slice(1)) < c.folderCount ? wanted : null
    notes.push({
      id: `n${index}`,
      title: `n${index}`,
      body,
      pinned: false,
      updatedAt: 1000 + index,
      folderId: folder,
    })
  }
  return { folders, notes }
}

function makeStore(notes: Note[], folders: Folder[]) {
  const noteRows = notes.map((note) => ({ ...note }))
  const folderRows = folders.map((folder) => ({ ...folder }))
  const noteCollection = {
    get toArray() {
      return noteRows
    },
    get: (id: string) => noteRows.find((note) => note.id === id),
    update: (id: string, apply: (draft: Note) => void) => {
      const row = noteRows.find((note) => note.id === id)
      if (row) apply(row)
    },
  }
  const folderCollection = {
    get toArray() {
      return folderRows
    },
    get: (id: string) => folderRows.find((folder) => folder.id === id),
    insert: (folder: Folder) => {
      folderRows.push({ ...folder })
    },
    update: (id: string, apply: (draft: Folder) => void) => {
      const row = folderRows.find((folder) => folder.id === id)
      if (row) apply(row)
    },
    delete: (id: string) => {
      const at = folderRows.findIndex((folder) => folder.id === id)
      if (at >= 0) folderRows.splice(at, 1)
    },
  }
  return {
    db: { notes: noteCollection, folders: folderCollection } as unknown as FolderCollections,
    notes: () => noteRows,
    folders: () => folderRows,
  }
}

type Snapshot = {
  folders: Array<{ id: string; name: string; parentId: string | null; order: number }>
  notes: Array<{
    id: string
    title: string
    pinned: boolean
    updatedAt: number
    folderId: string | null | undefined
    order: number | undefined
  }>
}

function snapshot(
  folders: Folder[],
  notes: Note[],
  label: (id: string) => string = (id) => id,
): Snapshot {
  return {
    folders: folders.map((folder) => ({
      id: label(folder.id),
      name: folder.name,
      parentId: folder.parentId === null ? null : label(folder.parentId),
      order: folder.order,
    })),
    notes: notes.map((note) => ({
      id: note.id,
      title: note.title,
      pinned: note.pinned,
      updatedAt: note.updatedAt,
      folderId: note.folderId == null ? note.folderId : label(note.folderId),
      order: note.order,
    })),
  }
}

function targetGroup(value: string): string | null {
  return value === 'root' ? null : value
}

function initialSnapshot(c: WriteCase): Snapshot {
  const { folders, notes } = buildInitial(c)
  return snapshot(folders, notes)
}

const SIMPLE: WriteCase = {
  folderCount: 2,
  parentChoice: ['root', 'f0', 'root', 'root'],
  noteCount: 2,
  noteFolderChoice: ['f0', 'root', 'root'],
  ops: [
    { kind: 'delete', id: 'f0' },
    { kind: 'reorderNotes', folder: 'root', ids: ['n0', 'n1'] },
  ],
}

oracleProperty<WriteCase, true, WriteCase>({
  id: 'folders.writes',
  law: {
    statement:
      'For every valid starting forest of folders and notes and every sequence of creating, renaming, deleting, moving, reordering and path-ensuring folder writes, every folder parent is null or an existing folder, the folder graph stays acyclic, names stay non-empty and trimmed, every parent group keeps unique folder orders, every note is kept with its id, title, pin and updatedAt untouched and points at an existing folder or null, a reorder leaves its group with dense unique orders from zero, and ensuring a path returns a leaf whose folder path names exactly its non-blank segments.',
    authority:
      'src/lib/folders.ts owns the folder writes; AGENTS.md Folders states keeping a folder there or deleting it moves its notes up, child folders re-parent after siblings, a move never adopts a missing parent or its own subtree, and a drag rewrites orders in paint order.',
    limits:
      'The oracle judges the folder writes through the narrow collection surface the app passes. It does not judge the rendered tree, its drag hit test, persistence or import zip layout, which the component tests and e2e suite hold.',
  },
  owns: ['src/lib/folders.ts'],
  histories: {
    arbitrary: writeCaseArbitrary,
    runs: 80,
    fixedSeeds: [7, 19],
    fixed: [
      { name: 'delete and reorder notes', history: SIMPLE },
      {
        name: 'move a folder into its own subtree',
        history: {
          folderCount: 3,
          parentChoice: ['root', 'f0', 'f1', 'root'],
          noteCount: 1,
          noteFolderChoice: ['f2', 'root', 'root'],
          ops: [
            { kind: 'moveFolder', folder: 'f0', parent: 'f2' },
            { kind: 'ensure', path: ['A', '  ', 'B'] },
          ],
        },
      },
    ],
  },
  resolve: (history) => history,
  model: () => true,
  driver: (c, observe) => {
    const { folders, notes } = buildInitial(c)
    const store = makeStore(notes, folders)
    const labels = new Map<string, string>()
    for (const folder of folders) labels.set(folder.id, folder.id)
    let nextLabel = 0
    const label = (id: string): string => {
      let known = labels.get(id)
      if (known === undefined) {
        known = `new${nextLabel}`
        nextLabel += 1
        labels.set(id, known)
      }
      return known
    }
    const snap = () => snapshot(store.folders(), store.notes(), label)
    observe('step-0', snap())
    for (const [index, op] of c.ops.entries()) {
      let ensuredPath: string[] | null = null
      if (op.kind === 'create') {
        createFolder(store.db, folderIdOf(op.parent), op.name)
      } else if (op.kind === 'rename') {
        renameFolder(store.db, op.id, op.name)
      } else if (op.kind === 'delete') {
        deleteFolder(store.db, op.id)
      } else if (op.kind === 'moveNote') {
        moveNoteToFolder(store.db, op.note, folderIdOf(op.folder))
      } else if (op.kind === 'moveFolder') {
        moveFolderTo(store.db, op.folder, folderIdOf(op.parent))
      } else if (op.kind === 'reorderNotes') {
        reorderNotes(store.db, folderIdOf(op.folder), op.ids)
      } else if (op.kind === 'reorderFolders') {
        reorderFolders(store.db, folderIdOf(op.parent), op.ids)
      } else {
        const leaf = ensureFolderPath(store.db, op.path)
        ensuredPath = leaf === null ? null : folderPath(store.folders(), leaf)
      }
      observe(`step-${index + 1}`, {
        ...snap(),
        ensured:
          op.kind === 'ensure'
            ? {
                path: op.path.map((segment) => segment.trim()).filter(Boolean),
                ensuredPath,
              }
            : null,
      })
    }
  },
  check: (c, observations: ReadonlyArray<Observation>): Verdict => {
    const initial = initialSnapshot(c)
    const initialNotes = new Map(initial.notes.map((note) => [note.id, note]))
    for (let index = 0; index < c.ops.length; index += 1) {
      const op = c.ops[index]!
      const observation = observations.find(
        (entry) => entry.checkpoint === `step-${index + 1}`,
      )
      if (!observation) return violation(`step-${index + 1}`, 'the step was never observed', LAW_FOREST)
      const value = observation.value as Snapshot & {
        ensured?: { path: string[]; ensuredPath: string[] | null } | null
      }
      const folderById = new Map(value.folders.map((folder) => [folder.id, folder]))

      if (folderById.size !== value.folders.length) {
        return violation(observation.checkpoint, 'two folders share an id', LAW_FOREST, {
          actual: value.folders.map((folder) => folder.id),
        })
      }
      for (const folder of value.folders) {
        if (folder.name.length === 0 || folder.name !== folder.name.trim()) {
          return violation(observation.checkpoint, 'a folder lost its trimmed name', LAW_FOREST, {
            actual: folder,
          })
        }
        if (folder.parentId !== null && !folderById.has(folder.parentId)) {
          return violation(observation.checkpoint, 'a folder points at a missing parent', LAW_FOREST, {
            actual: folder,
          })
        }
        const seen = new Set<string>()
        let cursor: string | null = folder.id
        while (cursor !== null) {
          if (seen.has(cursor)) {
            return violation(observation.checkpoint, 'the folder graph has a cycle', LAW_FOREST, {
              actual: folder,
            })
          }
          seen.add(cursor)
          cursor = folderById.get(cursor)?.parentId ?? null
        }
      }
      const byParent = new Map<string | null, number[]>()
      for (const folder of value.folders) {
        const orders = byParent.get(folder.parentId) ?? []
        orders.push(folder.order)
        byParent.set(folder.parentId, orders)
      }
      for (const [parentId, orders] of byParent) {
        if (new Set(orders).size !== orders.length) {
          return violation(observation.checkpoint, 'two siblings share a folder order', LAW_FOREST, {
            parentId,
            actual: orders,
          })
        }
      }

      if (value.notes.length !== c.noteCount) {
        return violation(observation.checkpoint, 'a note disappeared', LAW_NOTES, {
          actual: value.notes.map((note) => note.id),
          expected: [...initialNotes.keys()],
        })
      }
      for (const note of value.notes) {
        const before = initialNotes.get(note.id)
        if (!before) {
          return violation(observation.checkpoint, 'a note was invented', LAW_NOTES, {
            actual: note.id,
          })
        }
        if (
          note.title !== before.title ||
          note.pinned !== before.pinned ||
          note.updatedAt !== before.updatedAt
        ) {
          return violation(observation.checkpoint, 'a folder write changed a note', LAW_NOTES, {
            actual: note,
            expected: before,
          })
        }
        if (note.folderId !== null && note.folderId !== undefined && !folderById.has(note.folderId)) {
          return violation(observation.checkpoint, 'a note points at a missing folder', LAW_NOTES, {
            actual: note,
          })
        }
        if (note.order !== undefined && (!Number.isInteger(note.order) || note.order < 0)) {
          return violation(observation.checkpoint, 'a note took a non-order value', LAW_NOTES, {
            actual: note,
          })
        }
      }

      if (op.kind === 'reorderNotes') {
        const group = targetGroup(op.folder)
        const orders = value.notes
          .filter((note) => (note.folderId ?? null) === group)
          .map((note) => note.order)
          .sort((left, right) => (left ?? 0) - (right ?? 0))
        if (
          orders.length !== new Set(orders).size ||
          orders.some((order, position) => order !== position)
        ) {
          return violation(observation.checkpoint, LAW_REORDER, LAW_REORDER, {
            group,
            actual: orders,
          })
        }
      }
      if (op.kind === 'reorderFolders') {
        const group = targetGroup(op.parent)
        const orders = value.folders
          .filter((folder) => folder.parentId === group)
          .map((folder) => folder.order)
          .sort((left, right) => left - right)
        if (
          orders.length !== new Set(orders).size ||
          orders.some((order, position) => order !== position)
        ) {
          return violation(observation.checkpoint, LAW_REORDER, LAW_REORDER, {
            group,
            actual: orders,
          })
        }
      }
      if (op.kind === 'ensure' && value.ensured) {
        const expected = value.ensured.path
        const actual = value.ensured.ensuredPath
        if (expected.length === 0 ? actual !== null : actual === null || actual.join('/') !== expected.join('/')) {
          return violation(observation.checkpoint, 'ensure did not resolve the path it named', LAW_FOREST, {
            actual,
            expected,
          })
        }
      }
    }
    return pass
  },
  calibrations: [
    {
      name: 'a folder adopts its own descendant',
      law: LAW_FOREST,
      difference: 'the folder graph has a cycle',
      history: { fixed: 'move a folder into its own subtree' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'step-1') return observation
          const value = observation.value as Snapshot
          return {
            ...observation,
            value: {
              ...value,
              folders: value.folders.map((folder) =>
                folder.id === 'f0' ? { ...folder, parentId: 'f2' } : folder,
              ),
            },
          }
        }),
    },
    {
      name: 'a note survives with a missing folder',
      law: LAW_NOTES,
      difference: 'a note points at a missing folder',
      history: { fixed: 'delete and reorder notes' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'step-1') return observation
          const value = observation.value as Snapshot
          return {
            ...observation,
            value: {
              ...value,
              notes: value.notes.map((note) =>
                note.id === 'n0' ? { ...note, folderId: 'gone' } : note,
              ),
            },
          }
        }),
    },
    {
      name: 'a reorder leaves two siblings sharing a number',
      law: LAW_REORDER,
      difference: LAW_REORDER,
      history: { fixed: 'delete and reorder notes' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'step-2') return observation
          const value = observation.value as Snapshot
          return {
            ...observation,
            value: {
              ...value,
              notes: value.notes.map((note) =>
                note.id === 'n1' ? { ...note, order: value.notes[0]?.order } : note,
              ),
            },
          }
        }),
    },
  ],
})
