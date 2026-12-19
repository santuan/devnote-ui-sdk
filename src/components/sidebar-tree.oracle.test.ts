/**
 * Oracle: the sidebar's "Move to" targets agree with the tree and its adoption
 * guard.
 *
 * A destination menu is a promise about where a row may go: every folder by its
 * full path in tree order, never the folder the row already sits in, never a
 * folder inside its own subtree, and `Root` only from inside one. The labels are
 * the paths the zip export and the row menus share, so a stale path would name
 * the wrong destination.
 */
import type { Observation, Verdict } from '@tanstack/oracles'
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
import type { Folder } from '../lib/note-tree'
import { buildTreeRows, canAdoptFolder, folderPath } from '../lib/note-tree'
import type { Note } from '../lib/notes-db'
import { folderMoveTargets, noteMoveTargets, rowKey, type MoveTarget } from './sidebar-tree'

const LAW_TARGETS = 'the Move to targets agree with the tree and adoption guard'
const LAW_ROOT = 'Root is offered only when the row is inside a folder'
const LAW_PATHS = 'every target label is the folder path'

type SidebarCase = {
  folderCount: number
  parentChoices: number[]
  names: string[]
  noteCount: number
  noteFolders: number[]
  focusFolder: number
  focusNote: number
}

const PARENTS = [-1, 0, 1, 2, 3]
const NAMES = ['A', 'B', 'C', 'D']
const FOLDERS = [-1, 0, 1, 2, 3]
const NOTES = [-1, 0, 1, 2]

const sidebarCaseArbitrary: fc.Arbitrary<SidebarCase> = fc.record({
  folderCount: fc.integer({ min: 0, max: 4 }),
  parentChoices: fc.array(fc.constantFrom(...PARENTS), { minLength: 4, maxLength: 4 }),
  names: fc.array(fc.constantFrom(...NAMES), { minLength: 4, maxLength: 4 }),
  noteCount: fc.integer({ min: 0, max: 3 }),
  noteFolders: fc.array(fc.constantFrom(...FOLDERS), { minLength: 3, maxLength: 3 }),
  focusFolder: fc.constantFrom(...FOLDERS),
  focusNote: fc.constantFrom(...NOTES),
})

const body = { type: 'doc', content: [] } as const

function build(c: SidebarCase): { folders: Folder[]; notes: Note[] } {
  const folders: Folder[] = []
  for (let index = 0; index < c.folderCount; index += 1) {
    const chosen = c.parentChoices[index]!
    folders.push({
      id: `f${index}`,
      name: c.names[index]!,
      parentId: chosen >= 0 && chosen < index ? `f${chosen}` : null,
      order: index,
      createdAt: index,
    })
  }
  const notes: Note[] = []
  for (let index = 0; index < c.noteCount; index += 1) {
    const chosen = c.noteFolders[index]!
    notes.push({
      id: `n${index}`,
      title: `n${index}`,
      body,
      pinned: false,
      updatedAt: index,
      folderId: chosen >= 0 && chosen < c.folderCount ? `f${chosen}` : null,
    })
  }
  return { folders, notes }
}

function expectedFolderOrder(folders: readonly Folder[]): string[] {
  const expanded = new Set(folders.map((folder) => folder.id))
  return buildTreeRows(folders, [], expanded)
    .filter((row) => row.kind === 'folder')
    .map((row) => row.id)
}

const FLAT: SidebarCase = {
  folderCount: 2,
  parentChoices: [-1, -1, 0, 0],
  names: ['A', 'B', 'C', 'D'],
  noteCount: 2,
  noteFolders: [0, -1, -1],
  focusFolder: 0,
  focusNote: 0,
}

const DUPLICATE_NAMES: SidebarCase = {
  folderCount: 4,
  parentChoices: [-1, 0, 0, -1],
  names: ['A', 'B', 'B', 'A'],
  noteCount: 1,
  noteFolders: [1, 0, 0],
  focusFolder: 1,
  focusNote: 0,
}

function sameTargets(left: MoveTarget[], right: MoveTarget[]): boolean {
  return (
    left.length === right.length &&
    left.every(
      (target, index) =>
        target.value === right[index]!.value &&
        target.folderId === right[index]!.folderId &&
        target.label === right[index]!.label,
    )
  )
}

oracleProperty<SidebarCase, true, SidebarCase>({
  id: 'sidebar-tree.targets',
  law: {
    statement:
      'For every valid folder forest (including duplicate sibling names), every focus folder or note and every pair of row identities: the note’s Move to targets list every folder except the note’s own in tree order with its full path label and offer Root exactly when the note is inside a folder; the folder’s Move to targets list exactly the folders canAdoptFolder allows except its current parent in tree order with their paths and offer Root exactly when nested; and row keys are equal exactly when kind and id are equal, ignoring depth.',
    authority:
      'src/components/sidebar-tree.tsx owns `noteMoveTargets`, `folderMoveTargets` and `rowKey`; AGENTS.md Folders states `Move to` lists full paths, omits the current parent, never offers a folder its own subtree, and expands the destination. Fix d5da1eb keyed rows by id so a write keeps a row and its open menu.',
    limits:
      'The oracle judges the pure targets and keys. It does not judge the rendered menu or its focus behavior, which `src/components/sidebar-tree.test.ts` and the e2e folder suite hold.',
  },
  owns: ['src/components/sidebar-tree.tsx'],
  histories: {
    arbitrary: sidebarCaseArbitrary,
    runs: 120,
    fixedSeeds: [5, 29],
    fixed: [
      { name: 'flat forest', history: FLAT },
      { name: 'duplicate sibling names', history: DUPLICATE_NAMES },
    ],
  },
  resolve: (history) => history,
  model: () => true,
  driver: (c, observe) => {
    const { folders, notes } = build(c)
    const focusFolderId = c.focusFolder >= 0 ? `f${c.focusFolder}` : 'ghost'
    const note = c.focusNote >= 0 ? notes[c.focusNote] : undefined
    const paths: Record<string, string> = {}
    for (const folder of folders) paths[folder.id] = folderPath(folders, folder.id).join(' / ')
    observe('targets', {
      note: noteMoveTargets(folders, note ?? { folderId: null }),
      folder: folderMoveTargets(folders, focusFolderId),
      paths,
      keys: [
        rowKey({ kind: 'note', id: 'n0', depth: 0 }),
        rowKey({ kind: 'note', id: 'n0', depth: 2 }),
        rowKey({ kind: 'folder', id: 'n0', depth: 0 }),
        rowKey({ kind: 'note', id: 'n1', depth: 0 }),
      ],
    })
  },
  check: (c, observations: ReadonlyArray<Observation>): Verdict => {
    const observation = observations.find((entry) => entry.checkpoint === 'targets')
    if (!observation) return violation('targets', 'the targets were never built', LAW_TARGETS)
    const value = observation.value as {
      note: MoveTarget[]
      folder: MoveTarget[]
      paths: Record<string, string>
      keys: string[]
    }
    const { folders, notes } = build(c)
    const byId = new Map(folders.map((folder) => [folder.id, folder]))
    const order = expectedFolderOrder(folders)

    const note = c.focusNote >= 0 ? notes[c.focusNote] : undefined
    const noteCurrent = note?.folderId ?? null
    if (noteCurrent !== null && value.note.some((target) => target.folderId === noteCurrent)) {
      return violation(observation.checkpoint, 'a note is offered its own folder', LAW_TARGETS)
    }
    const expectedNoteIds = order.filter((id) => id !== noteCurrent)
    const noteBody = value.note.filter((target) => target.folderId !== null)
    if (
      noteBody.length !== expectedNoteIds.length ||
      noteBody.some((target, index) => target.folderId !== expectedNoteIds[index])
    ) {
      return violation(observation.checkpoint, 'the note targets are not the tree order', LAW_TARGETS, {
        actual: noteBody.map((target) => target.folderId),
        expected: expectedNoteIds,
      })
    }
    const hasRootNote = value.note[0]?.folderId === null
    if (hasRootNote !== (noteCurrent !== null)) {
      return violation(observation.checkpoint, LAW_ROOT, LAW_ROOT, {
        actual: hasRootNote,
        expected: noteCurrent !== null,
      })
    }
    if (hasRootNote && !sameTargets([value.note[0]!], [{ value: 'move:root', folderId: null, label: 'Root' }])) {
      return violation(observation.checkpoint, 'the note Root target is not named Root', LAW_ROOT)
    }

    const focusFolderId = c.focusFolder >= 0 ? `f${c.focusFolder}` : 'ghost'
    const folderCurrent = byId.get(focusFolderId)?.parentId ?? null
    const expectedFolderIds = order.filter(
      (id) => id !== folderCurrent && canAdoptFolder(folders, focusFolderId, id),
    )
    const folderBody = value.folder.filter((target) => target.folderId !== null)
    if (
      folderBody.length !== expectedFolderIds.length ||
      folderBody.some((target, index) => target.folderId !== expectedFolderIds[index])
    ) {
      return violation(observation.checkpoint, 'the folder targets disagree with the adoption guard', LAW_TARGETS, {
        actual: folderBody.map((target) => target.folderId),
        expected: expectedFolderIds,
      })
    }
    const hasRootFolder = value.folder[0]?.folderId === null
    if (hasRootFolder !== (folderCurrent !== null)) {
      return violation(observation.checkpoint, LAW_ROOT, LAW_ROOT, {
        actual: hasRootFolder,
        expected: folderCurrent !== null,
      })
    }
    for (const target of [...value.note, ...value.folder]) {
      if (target.folderId === null) continue
      if (target.label !== value.paths[target.folderId]) {
        return violation(observation.checkpoint, LAW_PATHS, LAW_PATHS, {
          folderId: target.folderId,
          actual: target.label,
          expected: value.paths[target.folderId],
        })
      }
    }

    const keys = value.keys
    if (
      keys[0] !== keys[1] ||
      keys[0] === keys[2] ||
      keys[0] === keys[3] ||
      keys[2] === keys[3]
    ) {
      return violation(observation.checkpoint, 'row keys do not key by kind and id alone', LAW_TARGETS, {
        actual: keys,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: 'the current folder is offered back',
      law: LAW_TARGETS,
      difference: 'a note is offered its own folder',
      history: { fixed: 'flat forest' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'targets') return observation
          const value = observation.value as { note: MoveTarget[]; folder: MoveTarget[]; paths: Record<string, string>; keys: string[] }
          return {
            ...observation,
            value: {
              ...value,
              note: [
                ...value.note,
                { value: 'move:f0', folderId: 'f0', label: value.paths.f0 ?? 'A' },
              ],
            },
          }
        }),
    },
    {
      name: 'a target loses its path',
      law: LAW_PATHS,
      difference: LAW_PATHS,
      history: { fixed: 'duplicate sibling names' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'targets') return observation
          const value = observation.value as { note: MoveTarget[]; folder: MoveTarget[]; paths: Record<string, string>; keys: string[] }
          return {
            ...observation,
            value: {
              ...value,
              folder: value.folder.map((target) =>
                target.folderId === 'f2' ? { ...target, label: 'wrong' } : target,
              ),
            },
          }
        }),
    },
    {
      name: 'Root is offered at the root',
      law: LAW_ROOT,
      difference: LAW_ROOT,
      history: { fixed: 'flat forest' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'targets') return observation
          const value = observation.value as { note: MoveTarget[]; folder: MoveTarget[]; paths: Record<string, string>; keys: string[] }
          return {
            ...observation,
            value: {
              ...value,
              folder: [{ value: 'move:root', folderId: null, label: 'Root' }, ...value.folder],
            },
          }
        }),
    },
  ],
})
