/**
 * Oracle: reordering a folder group writes one dense order for every sibling,
 * even when the caller's id list went stale.
 *
 * A stale list is what a live list hands over when another write lands between
 * the paint and the drop: it can name a sibling from another group, repeat an id
 * or miss a child. The group still needs a total order, because two siblings
 * sharing a number paint by their timestamp tie-break and the next drag reads a
 * different list than the user saw.
 */
import type { Observation, Verdict } from '@tanstack/oracles'
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
import {
  reorderFolders,
  reorderNotes,
  type FolderCollections,
} from './folders'
import type { Folder } from './note-tree'
import type { Note } from './notes-db'

const LAW_DENSE = 'the reordered group is dense in the requested order'
const LAW_OUTSIDE = 'a child outside the group is not renumbered'

type Entry = { id: string; order: number }

type ReorderCase = {
  kind: 'notes' | 'folders'
  children: Entry[]
  outside: Entry[]
  request: string[]
}

const groupIds = ['c0', 'c1', 'c2', 'c3'] as const
const outsideIds = ['x0', 'x1', 'x2'] as const
const allIds = [...groupIds, ...outsideIds] as const

const entryArbitrary = (ids: readonly string[]): fc.Arbitrary<Entry> =>
  fc.record({
    id: fc.constantFrom(...ids),
    order: fc.integer({ min: 0, max: 3 }),
  })

const reorderCaseArbitrary: fc.Arbitrary<ReorderCase> = fc.record({
  kind: fc.constantFrom('notes' as const, 'folders' as const),
  children: fc.uniqueArray(entryArbitrary(groupIds), {
    selector: (entry) => entry.id,
    maxLength: groupIds.length,
  }),
  outside: fc.uniqueArray(entryArbitrary(outsideIds), {
    selector: (entry) => entry.id,
    maxLength: outsideIds.length,
  }),
  request: fc.array(fc.constantFrom(...allIds), { maxLength: 6 }),
})

function paintOrder(entries: readonly Entry[]): Entry[] {
  return [...entries].sort(
    (left, right) => left.order - right.order || left.id.localeCompare(right.id),
  )
}

function expectedOrders(c: ReorderCase): Record<string, number> {
  const group = paintOrder(c.children)
  const known = new Set(group.map((entry) => entry.id))
  const seen = new Set<string>()
  const ordered: string[] = []
  for (const id of c.request) {
    if (!known.has(id) || seen.has(id)) continue
    seen.add(id)
    ordered.push(id)
  }
  for (const entry of group) {
    if (seen.has(entry.id)) continue
    seen.add(entry.id)
    ordered.push(entry.id)
  }
  const expected: Record<string, number> = {}
  ordered.forEach((id, order) => {
    expected[id] = order
  })
  return expected
}

const body = { type: 'doc', content: [] } as const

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
      if (!row) throw new Error(`missing note ${id}`)
      apply(row)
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
      if (!row) throw new Error(`missing folder ${id}`)
      apply(row)
    },
    delete: (id: string) => {
      const at = folderRows.findIndex((folder) => folder.id === id)
      if (at >= 0) folderRows.splice(at, 1)
    },
  }

  return {
    db: { notes: noteCollection, folders: folderCollection } as unknown as FolderCollections,
    note: (id: string) => noteRows.find((note) => note.id === id),
    folder: (id: string) => folderRows.find((folder) => folder.id === id),
  }
}

oracleProperty<ReorderCase, true, ReorderCase>({
  id: 'folders.reorder',
  law: {
    statement:
      'For every folder group, every child in it, every child outside it and every possibly stale or repeated list of requested ids, reordering writes the requested children in their requested order with one dense order from zero, ignores ids from another group and their positions, and appends every child the stale list forgot in its painted order; a child outside the group is never renumbered.',
    authority:
      'src/lib/folders.ts `reorderNotes` and `reorderFolders`: the given ids are that group’s order, an id that is not a child is ignored and so is its position, so the group keeps a dense order even when the caller’s list went stale. AGENTS.md Folders requires a first drag to materialize orders in paint order.',
    limits:
      'The oracle judges the order writes through the narrow collection surface the app passes. It does not judge persistence or the row drag hit test, which `src/lib/folders.test.ts`, `src/lib/row-drag.test.ts` and the e2e suite hold.',
  },
  owns: ['src/lib/folders.ts'],
  histories: {
    arbitrary: reorderCaseArbitrary,
    runs: 120,
    fixedSeeds: [5, 23],
    fixed: [
      {
        name: 'a stale list forgets a child',
        history: {
          kind: 'notes',
          children: [
            { id: 'c0', order: 0 },
            { id: 'c1', order: 1 },
            { id: 'c2', order: 2 },
          ],
          outside: [],
          request: ['c2', 'c0'],
        },
      },
      {
        name: 'a stale list repeats and names another group',
        history: {
          kind: 'folders',
          children: [
            { id: 'c0', order: 0 },
            { id: 'c1', order: 1 },
          ],
          outside: [{ id: 'x0', order: 3 }],
          request: ['c1', 'x0', 'c1', 'c0'],
        },
      },
    ],
  },
  resolve: (history) => history,
  model: () => true,
  driver: (c, observe) => {
    const children: Entry[] = c.children
    const outside: Entry[] = c.outside
    if (c.kind === 'notes') {
      const store = makeStore(
        [
          ...children.map((entry) => ({
            id: entry.id,
            title: entry.id,
            body,
            pinned: false,
            updatedAt: 0,
            folderId: 'g',
            order: entry.order,
          })),
          ...outside.map((entry) => ({
            id: entry.id,
            title: entry.id,
            body,
            pinned: false,
            updatedAt: 0,
            folderId: null,
            order: entry.order,
          })),
        ],
        [{ id: 'g', name: 'g', parentId: null, order: 0, createdAt: 0 }],
      )
      reorderNotes(store.db, 'g', c.request)
      observe(
        'state',
        {
          group: Object.fromEntries(children.map((entry) => [entry.id, store.note(entry.id)?.order])),
          outside: Object.fromEntries(outside.map((entry) => [entry.id, store.note(entry.id)?.order])),
        },
      )
      return
    }

    const store = makeStore(
      [],
      [
        { id: 'p', name: 'p', parentId: null, order: 9, createdAt: 0 },
        ...children.map((entry) => ({
          id: entry.id,
          name: entry.id,
          parentId: 'p',
          order: entry.order,
          createdAt: 0,
        })),
        ...outside.map((entry) => ({
          id: entry.id,
          name: entry.id,
          parentId: null,
          order: entry.order,
          createdAt: 0,
        })),
      ],
    )
    reorderFolders(store.db, 'p', c.request)
    observe('state', {
      group: Object.fromEntries(children.map((entry) => [entry.id, store.folder(entry.id)?.order])),
      outside: Object.fromEntries(outside.map((entry) => [entry.id, store.folder(entry.id)?.order])),
    })
  },
  check: (c, observations: ReadonlyArray<Observation>): Verdict => {
    const observation = observations.find((entry) => entry.checkpoint === 'state')
    if (!observation) return violation('state', 'the reorder was never observed', LAW_DENSE)
    const actual = observation.value as {
      group: Record<string, number | undefined>
      outside: Record<string, number | undefined>
    }
    const expected = expectedOrders(c)
    for (const [id, order] of Object.entries(expected)) {
      if (actual.group[id] !== order) {
        return violation(observation.checkpoint, LAW_DENSE, LAW_DENSE, {
          id,
          actual: actual.group[id],
          expected: order,
        })
      }
    }
    for (const entry of c.outside) {
      if (actual.outside[entry.id] !== entry.order) {
        return violation(observation.checkpoint, LAW_OUTSIDE, LAW_OUTSIDE, {
          id: entry.id,
          actual: actual.outside[entry.id],
          expected: entry.order,
        })
      }
    }
    const orders = Object.values(actual.group)
    if (new Set(orders).size !== orders.length || orders.some((value) => !Number.isInteger(value))) {
      return violation(observation.checkpoint, LAW_DENSE, LAW_DENSE, { actual: actual.group })
    }
    return pass
  },
  calibrations: [
    {
      name: 'a forgotten child takes the same order as a listed one',
      law: LAW_DENSE,
      difference: LAW_DENSE,
      history: { fixed: 'a stale list forgets a child' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'state') return observation
          const value = observation.value as {
            group: Record<string, number | undefined>
            outside: Record<string, number | undefined>
          }
          return {
            ...observation,
            value: { ...value, group: { ...value.group, c1: value.group.c0 } },
          }
        }),
    },
    {
      name: 'another group is renumbered',
      law: LAW_OUTSIDE,
      difference: LAW_OUTSIDE,
      history: { fixed: 'a stale list repeats and names another group' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'state') return observation
          const value = observation.value as {
            group: Record<string, number | undefined>
            outside: Record<string, number | undefined>
          }
          return {
            ...observation,
            value: { ...value, outside: { ...value.outside, x0: 0 } },
          }
        }),
    },
  ],
})
