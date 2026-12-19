/**
 * Oracle: the folder tree paints every row it holds exactly once, at the depth
 * its parent chain gives it, and never loops on a corrupted parent pointer.
 *
 * The sidebar's order is the user's mental model of the library: a folder before
 * its notes, every note of a subtree in the same order `Open all` opens them,
 * and a collapsed folder hiding its subtree without touching its siblings. A
 * cycle or a missing parent arrives from a hand-edited store, so it is a case
 * the tree must answer (paint at the root) instead of hanging or dropping rows.
 */
import type { Observation, Verdict } from '@tanstack/oracles'
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
import type { Note } from './notes-db'
import { buildTreeRows, notesInFolder, type Folder, type TreeRow } from './note-tree'

const LAW_TREE = 'the tree paints every row once in its parent order'
const LAW_SUBTREE = 'notesInFolder is the subtree the tree paints'
const LAW_EXPANDED = 'a collapsed folder hides its subtree'

type Case = {
  folders: Array<{ id: string; parentId: string | null; order: number }>
  notes: Array<{ id: string; folderId: string | null; order?: number; updatedAt: number }>
  expanded: string[]
}

type AllObservation = {
  rows: TreeRow[]
  inside: Record<string, string[]>
}

const MAX_ITEMS = 6
const FOLDER_IDS = Array.from({ length: MAX_ITEMS }, (_, index) => `f${index}`)
const NOTE_IDS = Array.from({ length: MAX_ITEMS }, (_, index) => `n${index}`)
const FOLDER_PARENTS = [...FOLDER_IDS, 'ghost'] as const
const NOTE_FOLDERS = [...FOLDER_IDS, 'ghost'] as const

const folderSpecArbitrary = fc.record({
  id: fc.constantFrom(...FOLDER_IDS),
  parentId: fc.oneof(fc.constant(null), fc.constantFrom(...FOLDER_PARENTS)),
  order: fc.integer({ min: 0, max: 3 }),
})

const noteSpecArbitrary = fc.record({
  id: fc.constantFrom(...NOTE_IDS),
  folderId: fc.oneof(fc.constant(null), fc.constantFrom(...NOTE_FOLDERS)),
  order: fc.option(fc.integer({ min: 0, max: 3 }), { nil: undefined }),
  updatedAt: fc.integer({ min: 0, max: 5 }),
})

const caseArbitrary: fc.Arbitrary<Case> = fc.record({
  folders: fc.uniqueArray(folderSpecArbitrary, {
    selector: (entry) => entry.id,
    maxLength: MAX_ITEMS,
  }),
  notes: fc.uniqueArray(noteSpecArbitrary, {
    selector: (entry) => entry.id,
    maxLength: MAX_ITEMS,
  }),
  expanded: fc.array(fc.constantFrom(...FOLDER_IDS), { maxLength: MAX_ITEMS }),
})

const note = (
  id: string,
  folderId: string | null,
): { id: string; folderId: string | null; order: undefined; updatedAt: number } => ({
  id,
  folderId,
  order: undefined,
  updatedAt: 0,
})

const folder = (id: string, parentId: string | null, order: number) => ({
  id,
  parentId,
  order,
})

const ACYCLIC: Case = {
  folders: [folder('f0', null, 0), folder('f1', 'f0', 0)],
  notes: [note('n0', 'f0'), note('n1', 'f1'), note('n2', null)],
  expanded: ['f0'],
}

const CYCLE: Case = {
  folders: [folder('f0', 'f1', 0), folder('f1', 'f0', 0)],
  notes: [note('n0', 'f0'), note('n1', 'f1')],
  expanded: ['f0', 'f1'],
}

const MISSING: Case = {
  folders: [folder('f0', 'ghost', 0), folder('f1', null, 1)],
  notes: [note('n0', 'f0'), note('n1', 'ghost')],
  expanded: [],
}

const EMPTY: Case = { folders: [], notes: [note('n0', null)], expanded: [] }

function reached(c: Case): string[] {
  if (c.folders.length === 0) return ['empty']
  const byId = new Map(c.folders.map((entry) => [entry.id, entry]))
  let missing = false
  let cycle = false
  for (const entry of c.folders) {
    if (entry.parentId !== null && !byId.has(entry.parentId)) missing = true
    const seen = new Set<string>()
    let cursor: string | null = entry.id
    while (cursor !== null) {
      if (seen.has(cursor)) {
        cycle = true
        break
      }
      seen.add(cursor)
      cursor = byId.get(cursor)?.parentId ?? null
    }
  }
  const states: string[] = []
  if (cycle) states.push('cycle')
  if (missing) states.push('missing-parent')
  if (!cycle && !missing) states.push('acyclic')
  return states
}

/** The rows an expanded set leaves visible, computed from the full tree alone. */
function filteredRows(rows: TreeRow[], expanded: ReadonlySet<string>): TreeRow[] {
  const visible: TreeRow[] = []
  let hiddenAt: number | null = null
  for (const row of rows) {
    if (hiddenAt !== null) {
      if (row.depth > hiddenAt) continue
      hiddenAt = null
    }
    visible.push(row)
    if (row.kind === 'folder' && !expanded.has(row.id)) hiddenAt = row.depth
  }
  return visible
}

function sameRows(left: TreeRow[], right: TreeRow[]): boolean {
  if (left.length !== right.length) return false
  return left.every((row, index) => {
    const other = right[index]!
    return row.kind === other.kind && row.id === other.id && row.depth === other.depth
  })
}

oracleProperty<Case, true, Case>({
  id: 'note-tree.tree',
  law: {
    statement:
      'For every folder graph (including missing parents and parent cycles), every set of notes and every expansion set, the fully expanded tree paints every folder and every note exactly once with non-negative depth, every folder subtree holds exactly the notes `notesInFolder` returns for it in the same order, and a collapsed folder hides the rows below it while keeping every other row.',
    authority:
      'src/lib/note-tree.ts owns the one tree (`buildTreeRows`, `notesInFolder`); AGENTS.md Folders states a folder paints before the notes beside it, a looping folder paints at the root and a note naming a missing folder paints at the root too. `src/lib/note-tree.test.ts` pins the same rules by example.',
    limits:
      'The oracle judges the pure tree model only. It does not judge the rendered sidebar or its drag hit testing, which `src/components/sidebar-tree.test.ts`, `src/lib/row-drag.test.ts` and the e2e suite hold.',
  },
  owns: ['src/lib/note-tree.ts'],
  histories: {
    arbitrary: caseArbitrary,
    runs: 120,
    fixedSeeds: [3, 17],
    states: ['empty', 'acyclic', 'cycle', 'missing-parent'],
    bases: 1,
    constructed: [
      { name: 'empty library', enters: ['empty'], build: () => EMPTY },
      { name: 'acyclic tree', enters: ['acyclic'], build: () => ACYCLIC },
      { name: 'parent cycle', enters: ['cycle'], build: () => CYCLE },
      { name: 'missing parent', enters: ['missing-parent'], build: () => MISSING },
    ],
    fixed: [
      { name: 'acyclic tree', history: ACYCLIC },
      { name: 'parent cycle', history: CYCLE },
      { name: 'missing parent', history: MISSING },
      { name: 'empty library', history: EMPTY },
    ],
  },
  resolve: (history) => history,
  model: () => true,
  reached,
  driver: (c, observe) => {
    const folders: Folder[] = c.folders.map((entry) => ({
      id: entry.id,
      name: entry.id,
      parentId: entry.parentId,
      order: entry.order,
      createdAt: 0,
    }))
    const notes: Note[] = c.notes.map((entry) => ({
      id: entry.id,
      title: entry.id,
      body: { type: 'doc', content: [] },
      pinned: false,
      updatedAt: entry.updatedAt,
      folderId: entry.folderId,
      order: entry.order,
    }))
    const allExpanded = new Set(folders.map((entry) => entry.id))
    const rows = buildTreeRows(folders, notes, allExpanded)
    const inside: Record<string, string[]> = {}
    for (const entry of folders) {
      inside[entry.id] = notesInFolder(folders, notes, entry.id).map((item) => item.id)
    }
    observe('all', { rows, inside } satisfies AllObservation)
    observe('expanded', buildTreeRows(folders, notes, new Set(c.expanded)))
  },
  check: (c, observations: ReadonlyArray<Observation>): Verdict => {
    const allObservation = observations.find((entry) => entry.checkpoint === 'all')
    if (!allObservation) return violation('all', 'the tree was never built', LAW_TREE)
    const all = allObservation.value as AllObservation
    const folderIds = all.rows.filter((row) => row.kind === 'folder').map((row) => row.id)
    const seenFolders = new Set(folderIds)
    if (
      folderIds.length !== c.folders.length ||
      seenFolders.size !== c.folders.length ||
      c.folders.some((entry) => !seenFolders.has(entry.id))
    ) {
      return violation(allObservation.checkpoint, 'dropped or repeated a folder', LAW_TREE, {
        actual: folderIds,
        expected: c.folders.map((entry) => entry.id),
      })
    }
    const noteIds = all.rows.filter((row) => row.kind === 'note').map((row) => row.id)
    const seenNotes = new Set(noteIds)
    if (
      noteIds.length !== c.notes.length ||
      seenNotes.size !== c.notes.length ||
      c.notes.some((entry) => !seenNotes.has(entry.id))
    ) {
      return violation(allObservation.checkpoint, 'dropped or repeated a note', LAW_TREE, {
        actual: noteIds,
        expected: c.notes.map((entry) => entry.id),
      })
    }

    for (let index = 0; index < all.rows.length; index += 1) {
      const row = all.rows[index]!
      if (row.depth < 0) {
        return violation(allObservation.checkpoint, 'a row painted at a negative depth', LAW_TREE, {
          actual: row,
        })
      }
      if (row.kind !== 'folder') continue
      let end = index + 1
      while (end < all.rows.length && all.rows[end]!.depth > row.depth) end += 1
      const painted = all.rows
        .slice(index + 1, end)
        .filter((candidate) => candidate.kind === 'note')
        .map((candidate) => candidate.id)
      const fromModel = all.inside[row.id] ?? []
      if (
        painted.length !== fromModel.length ||
        painted.some((id, at) => id !== fromModel[at])
      ) {
        return violation(
          allObservation.checkpoint,
          'notesInFolder disagrees with the painted subtree',
          LAW_SUBTREE,
          { id: row.id, actual: fromModel, expected: painted },
        )
      }
    }

    const expandedObservation = observations.find((entry) => entry.checkpoint === 'expanded')
    if (!expandedObservation) return violation('expanded', 'the expanded tree was never built', LAW_EXPANDED)
    const expected = filteredRows(all.rows, new Set(c.expanded))
    const actual = expandedObservation.value as TreeRow[]
    if (!sameRows(actual, expected)) {
      return violation(
        expandedObservation.checkpoint,
        'a collapsed folder still painted its subtree',
        LAW_EXPANDED,
        { actual, expected },
      )
    }

    return pass
  },
  calibrations: [
    {
      name: 'a folder disappears from the tree',
      law: LAW_TREE,
      difference: 'dropped or repeated a folder',
      history: { fixed: 'acyclic tree' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'all') return observation
          const value = observation.value as AllObservation
          return {
            ...observation,
            value: {
              ...value,
              rows: value.rows.filter((row) => !(row.kind === 'folder' && row.id === 'f1')),
            },
          }
        }),
    },
    {
      name: 'the subtree notes come back out of order',
      law: LAW_SUBTREE,
      difference: 'notesInFolder disagrees with the painted subtree',
      history: { fixed: 'acyclic tree' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'all') return observation
          const value = observation.value as AllObservation
          return {
            ...observation,
            value: {
              ...value,
              inside: { ...value.inside, f0: [...value.inside.f0!].reverse() },
            },
          }
        }),
    },
    {
      name: 'a collapsed folder leaks its child',
      law: LAW_EXPANDED,
      difference: 'a collapsed folder still painted its subtree',
      history: { fixed: 'acyclic tree' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'expanded') return observation
          const value = observation.value as TreeRow[]
          return {
            ...observation,
            value: [...value, { kind: 'note', id: 'n1', depth: 2 }],
          }
        }),
    },
  ],
})
