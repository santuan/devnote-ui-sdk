/**
 * Oracle: `useLiveRows` promises that what the UI reads is the collection, at
 * every moment. The accessor it returns is the only channel the list, the tabs
 * and the panes have to a row, so a change that the live query keeps to itself
 * is a row the user sees and the database no longer has (or a row the user
 * cannot see and the database does).
 *
 * The law covers the three writes the app makes: a note written (an insert, or
 * an update when the key is already there), a note rewritten with another
 * title, and a note deleted. A delete of a row that existed before the
 * subscription is the case that failed in production: TanStack DB drops the
 * change of a key a subscription never delivered, and the list kept the row
 * until a reload.
 *
 * The oracle judges the accessor only. It does not judge persistence, the
 * SQLite adapter, the store, or how the components render; the e2e suite in
 * `e2e/library.spec.ts` holds the reload against the real database.
 */
import { createCollection, localOnlyCollectionOptions, type Collection } from '@tanstack/db'
import { oracleProperty, pass, violation, type Observation, type Verdict } from '@tanstack/oracles'
import fc from 'fast-check'
import { createRoot, flush } from 'solid-js'
import { useLiveRows } from './use-live-rows'

const LAW_MIRROR = 'the accessor shows every row the collection holds'

type Row = { id: string; title: string }

/** One write the app makes: a row written with a title, or a row deleted. */
type Op = { id: string; title: string | null }

type History = { preloaded: Row[]; ops: Op[] }

type Expected = ReadonlyArray<ReadonlyArray<readonly [string, string]>>

const IDS = ['n0', 'n1', 'n2', 'n3'] as const
const TITLES = ['alpha', 'beta', 'gamma'] as const

/** The list in the order the accessor can hold it: by key, so a sort is never a change. */
function snapshot(rows: ReadonlyArray<Row>): ReadonlyArray<readonly [string, string]> {
  return [...rows]
    .map((row) => [row.id, row.title] as const)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
}

let collections = 0

/**
 * The rows go into a collection with the same shape the app persists. Writes
 * reuse the collection's own paths: an absent key is an insert, a present one
 * an update, and a delete of a key nobody holds is not a write at all.
 */
function write(collection: Collection<Row, string>, op: Op): void {
  if (op.title === null) {
    if (collection.has(op.id)) collection.delete(op.id)
    return
  }
  if (collection.has(op.id)) {
    collection.update(op.id, (draft) => {
      draft.title = op.title!
    })
    return
  }
  collection.insert({ id: op.id, title: op.title })
}

/** Applies the plan to a model, one state per checkpoint the driver records. */
function statesOf(history: History): Expected {
  const rows = new Map<string, string>()
  for (const row of history.preloaded) rows.set(row.id, row.title)
  const states: Array<ReadonlyArray<readonly [string, string]>> = [snapshot([...rows].map(([id, title]) => ({ id, title })))]
  for (const op of history.ops) {
    if (op.title === null) rows.delete(op.id)
    else rows.set(op.id, op.title)
    states.push(snapshot([...rows].map(([id, title]) => ({ id, title }))))
  }
  return states
}

/** The states a history visits, in the order it visits them, never repeated twice. */
function visited(history: History): string[] {
  const rows = new Map<string, string>()
  for (const row of history.preloaded) rows.set(row.id, row.title)
  const before = new Set(rows.keys())
  const seen: string[] = []
  const note = (state: string) => {
    if (!seen.includes(state)) seen.push(state)
  }
  for (const op of history.ops) {
    if (op.title === null) {
      if (rows.delete(op.id) && before.has(op.id)) note('preloaded-deleted')
      continue
    }
    if (!rows.has(op.id)) note('inserted-after-mount')
    else if (rows.get(op.id) !== op.title) note('updated-value')
    rows.set(op.id, op.title)
  }
  return seen
}

const rowArbitrary = fc.record({
  id: fc.constantFrom(...IDS),
  title: fc.constantFrom(...TITLES),
})

const historyArbitrary: fc.Arbitrary<History> = fc.record({
  // A row here is one the collection already holds when the app subscribes:
  // a note read back from the database, not one this session wrote.
  preloaded: fc.array(rowArbitrary, { maxLength: 4 }),
  ops: fc.array(
    fc.record({
      id: fc.constantFrom(...IDS),
      title: fc.oneof(fc.constant(null), fc.constantFrom(...TITLES)),
    }),
    { maxLength: 8 },
  ),
})

const PRELOADED_DELETE: History = {
  preloaded: [{ id: 'n0', title: 'alpha' }],
  ops: [{ id: 'n0', title: null }],
}

const PRELOADED_RENAME: History = {
  preloaded: [{ id: 'n0', title: 'alpha' }],
  ops: [{ id: 'n0', title: 'beta' }],
}

const WRITTEN_AFTER_MOUNT: History = {
  preloaded: [],
  ops: [{ id: 'n0', title: 'alpha' }],
}

oracleProperty<History, Expected, History>({
  id: 'live-rows.mirror',
  law: {
    statement:
      'For every set of rows the collection already holds and every sequence of writes to it (a row written, a row rewritten, a row deleted), after each write the accessor returns exactly the rows the collection holds, with their current titles: no row missing, no deleted row kept, no old value left behind.',
    authority:
      'The list, the pane tabs and the editors read the notes only through `src/lib/use-live-rows.ts`; a change it misses is information the user sees as gone (or as still there). Decision by santuan (santuario), 2026-12-13: a delete confirmed in the modal must leave the list at once.',
    limits:
      'The oracle judges the accessor only: the memory collection stands in for the persisted one, and the publication is given one microtask to arrive. Persistence, the SQLite adapter and the rendered list are held by e2e/library.spec.ts.',
  },
  owns: ['src/lib/use-live-rows.ts'],
  histories: {
    arbitrary: historyArbitrary,
    runs: 60,
    fixedSeeds: [2, 7],
    states: ['preloaded-deleted', 'inserted-after-mount', 'updated-value'],
    bases: 1,
    constructed: [
      {
        name: 'delete of a row read back from the database',
        enters: ['preloaded-deleted'],
        build: () => PRELOADED_DELETE,
      },
      {
        name: 'write of a row the session did not hold',
        enters: ['inserted-after-mount'],
        build: () => WRITTEN_AFTER_MOUNT,
      },
      {
        name: 'rewrite of a row read back from the database',
        enters: ['updated-value'],
        build: () => PRELOADED_RENAME,
      },
    ],
    fixed: [
      { name: 'a preloaded note is deleted', history: PRELOADED_DELETE },
      { name: 'a preloaded note is renamed', history: PRELOADED_RENAME },
      { name: 'a note is written after the subscription', history: WRITTEN_AFTER_MOUNT },
      {
        name: 'a note is written, renamed and deleted',
        history: {
          preloaded: [],
          ops: [
            { id: 'n1', title: 'alpha' },
            { id: 'n1', title: 'beta' },
            { id: 'n1', title: null },
          ],
        },
      },
      {
        name: 'a delete of a row nobody holds changes nothing',
        history: { preloaded: [{ id: 'n0', title: 'alpha' }], ops: [{ id: 'n2', title: null }] },
      },
    ],
  },
  resolve: (history) => history,
  model: (history, trace) => statesOf(history).slice(0, trace.length),
  reached: (history) => visited(history),
  driver: async (history, observe) => {
    const collection = createCollection(
      localOnlyCollectionOptions<Row, string>({
        id: `oracle-live-rows-${collections++}`,
        getKey: (row) => row.id,
      }),
    )
    for (const row of history.preloaded) write(collection, { id: row.id, title: row.title })

    let stop: (() => void) | undefined
    const rows = createRoot((dispose) => {
      stop = dispose
      return useLiveRows<Row>((q) => q.from({ row: collection }))
    })

    try {
      observe('after-0', snapshot(rows()))
      for (const [index, op] of history.ops.entries()) {
        write(collection, op)
        // A published change reaches the signal in the same turn; one microtask
        // covers a publication that is scheduled rather than emitted inline.
        await Promise.resolve()
        flush()
        observe(`after-${index + 1}`, snapshot(rows()))
      }
    } finally {
      stop?.()
    }
  },
  check: (_history, observations: ReadonlyArray<Observation>, expected: Expected): Verdict => {
    for (const [index, observation] of observations.entries()) {
      const owed = expected[index]
      if (owed === undefined) continue
      const seen = new Map(observation.value as ReadonlyArray<readonly [string, string]>)
      const owedMap = new Map(owed)

      for (const [id, title] of owed) {
        if (!seen.has(id))
          return violation(observation.checkpoint, 'the list lost a row the collection still holds', LAW_MIRROR, {
            actual: observation.value,
            expected: owed,
          })
        if (seen.get(id) !== title)
          return violation(observation.checkpoint, 'the list shows an old value', LAW_MIRROR, {
            actual: observation.value,
            expected: owed,
          })
      }
      for (const id of seen.keys())
        if (!owedMap.has(id))
          return violation(
            observation.checkpoint,
            'the list still shows a row the collection dropped',
            LAW_MIRROR,
            { actual: observation.value, expected: owed },
          )
    }
    return pass
  },
  calibrations: [
    {
      name: 'a dropped row still in the list',
      law: LAW_MIRROR,
      difference: 'the list still shows a row the collection dropped',
      history: { fixed: 'a preloaded note is deleted' },
      corrupt: (trace) => [trace[0]!, trace[0]!],
    },
    {
      name: 'a written row that never arrives',
      law: LAW_MIRROR,
      difference: 'the list lost a row the collection still holds',
      history: { fixed: 'a note is written after the subscription' },
      corrupt: (trace) => [trace[0]!, trace[0]!],
    },
    {
      name: 'a rename nobody heard',
      law: LAW_MIRROR,
      difference: 'the list shows an old value',
      history: { fixed: 'a preloaded note is renamed' },
      corrupt: (trace) => [trace[0]!, trace[0]!],
    },
  ],
})
