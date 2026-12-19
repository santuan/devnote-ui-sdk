/**
 * Oracle: numeric geometry cannot poison or crash the workspace model.
 *
 * Pointer, splitter and viewport numbers cross the DOM boundary, where a
 * synthetic event, a cancelled measurement or a hand-edited row can deliver NaN
 * or an infinity. A splitter must ignore that input instead of indexing a
 * missing column, and a floating placement must never store a coordinate that
 * would put the panel nowhere. Every finite split still keeps whole percentages
 * that add up to 100 and respect the minimum.
 */
import type { Observation, Verdict } from '@tanstack/oracles'
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
import { createWorkspace, splitColumns, setSplitter, movePane, MIN_COLUMN, type Columns } from './workspace'

const LAW_NO_THROW = 'a geometry operation never throws'
const LAW_FINITE = 'a floating placement is finite'
const LAW_SPLIT = 'the split columns add up to 100'

type NumberCode = 'nan' | 'pos-inf' | 'neg-inf' | 'zero' | 'one' | 'one-half' | 'neg-three' | 'ten'

const CODES: readonly NumberCode[] = [
  'nan',
  'pos-inf',
  'neg-inf',
  'zero',
  'one',
  'one-half',
  'neg-three',
  'ten',
]

const decode: Record<NumberCode, number> = {
  nan: Number.NaN,
  'pos-inf': Number.POSITIVE_INFINITY,
  'neg-inf': Number.NEGATIVE_INFINITY,
  zero: 0,
  one: 1,
  'one-half': 0.5,
  'neg-three': -3,
  ten: 10,
}

type GeometryCase = {
  columnCount: 2 | 3
  handle: NumberCode
  at: NumberCode
  x: NumberCode
  y: NumberCode
}

const geometryCaseArbitrary: fc.Arbitrary<GeometryCase> = fc.record({
  columnCount: fc.constantFrom(2 as const, 3 as const),
  handle: fc.constantFrom(...CODES),
  at: fc.constantFrom(...CODES),
  x: fc.constantFrom(...CODES),
  y: fc.constantFrom(...CODES),
})

function baseColumns(count: 2 | 3): Columns {
  return count === 2
    ? [
        { id: 'c0', width: 50 },
        { id: 'c1', width: 50 },
      ]
    : [
        { id: 'c0', width: 40 },
        { id: 'c1', width: 30 },
        { id: 'c2', width: 30 },
      ]
}

function isFiniteCode(code: NumberCode): boolean {
  return Number.isFinite(decode[code])
}

function sameColumns(left: Columns, right: Columns): boolean {
  return (
    left.length === right.length &&
    left.every(
      (column, index) =>
        column.id === right[index]!.id && column.width === right[index]!.width,
    )
  )
}

function stableColumns(columns: Columns): Columns {
  return columns.map((column, index) => ({ id: `c${index}`, width: column.width }))
}

function columnsProblem(columns: Columns): string | null {
  if (columns.length === 0) return 'the split columns add up to less than 100'
  const total = columns.reduce((sum, column) => sum + column.width, 0)
  if (total !== 100) return 'the split columns do not add up to 100'
  if (columns.some((column) => !Number.isInteger(column.width) || column.width < MIN_COLUMN)) {
    return 'a split column broke the minimum'
  }
  return null
}

type Thrown = { threw: string }

function thrown(error: unknown): Thrown {
  return { threw: error instanceof Error ? error.message : String(error) }
}

function isThrown(value: unknown): value is Thrown {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { threw?: unknown }).threw === 'string'
  )
}

type Outcome = {
  split: Columns | Thrown
  setSplit: Columns | Thrown
  move: { placement: unknown; columns: Columns; panes: number } | Thrown
}

const SPLIT_CASE: GeometryCase = {
  columnCount: 3,
  handle: 'one',
  at: 'one',
  x: 'ten',
  y: 'ten',
}

const NAN_HANDLE: GeometryCase = {
  columnCount: 3,
  handle: 'nan',
  at: 'one',
  x: 'ten',
  y: 'ten',
}

oracleProperty<GeometryCase, true, GeometryCase>({
  id: 'workspace.geometry',
  law: {
    statement:
      'For every two- or three-column list and every handle, split position and floating coordinate drawn from finite numbers, NaN and both infinities: splitColumns and setSplitter never throw, a non-finite handle or split position leaves the columns untouched, a finite split keeps whole percentages of at least the minimum that add up to 100 and changes only its two neighbours, movePane never throws, a non-finite floating coordinate leaves the docked workspace untouched, and a finite floating move stores finite coordinates with a finite size and keeps a valid docked column.',
    authority:
      'src/lib/workspace.ts owns splitColumns, setSplitter and movePane; `src/lib/workspace.test.ts` and `src/lib/workspace.oracle.test.ts` promise the column arithmetic and placement rules. Decision of this session: a synthetic pointer or cancelled measurement can deliver a non-finite number, and no model operation may fold it into persisted state.',
    limits:
      'The oracle judges the pure model with numbers supplied directly. It does not judge DOM measurement, pointer events or rendering, which the pane geometry and e2e suites hold.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: geometryCaseArbitrary,
    runs: 150,
    fixedSeeds: [2, 11],
    fixed: [
      { name: 'a valid split', history: SPLIT_CASE },
      { name: 'a NaN handle', history: NAN_HANDLE },
    ],
  },
  resolve: (history) => history,
  model: () => true,
  driver: (c, observe) => {
    const columns = baseColumns(c.columnCount)
    const handle = decode[c.handle]
    const at = decode[c.at]
    const x = decode[c.x]
    const y = decode[c.y]

    let split: Columns | Thrown
    try {
      split = splitColumns(columns, handle, at)
    } catch (error) {
      split = thrown(error)
    }

    let setSplit: Columns | Thrown
    try {
      setSplit = stableColumns(setSplitter(createWorkspace(1), handle, at, 5).columns)
    } catch (error) {
      setSplit = thrown(error)
    }

    let move: Outcome['move']
    try {
      const workspace = createWorkspace(1)
      const paneId = workspace.panes[0]!.id
      const next = movePane(workspace, paneId, { kind: 'floating', x, y }, 7)
      const placement = next.panes.find((pane) => pane.id === paneId)?.placement ?? null
      move = {
        placement:
          placement?.kind === 'column' ? { kind: 'column' } : placement,
        columns: stableColumns(next.columns),
        panes: next.panes.length,
      }
    } catch (error) {
      move = thrown(error)
    }

    observe('result', { split, setSplit, move } satisfies Outcome)
  },
  check: (c, observations: ReadonlyArray<Observation>): Verdict => {
    const observation = observations.find((entry) => entry.checkpoint === 'result')
    if (!observation) return violation('result', 'the geometry was never called', LAW_NO_THROW)
    const outcome = observation.value as Outcome
    if (isThrown(outcome.split)) {
      return violation(observation.checkpoint, 'splitColumns threw', LAW_NO_THROW, outcome.split)
    }
    if (isThrown(outcome.setSplit)) {
      return violation(observation.checkpoint, 'setSplitter threw', LAW_NO_THROW, outcome.setSplit)
    }
    if (isThrown(outcome.move)) {
      return violation(observation.checkpoint, 'movePane threw', LAW_NO_THROW, outcome.move)
    }

    const columns = baseColumns(c.columnCount)
    const handle = decode[c.handle]
    const at = decode[c.at]
    if (!Number.isFinite(handle) || !Number.isFinite(at)) {
      if (!sameColumns(outcome.split, columns)) {
        return violation(
          observation.checkpoint,
          'a non-finite split changed the columns',
          LAW_SPLIT,
          { actual: outcome.split, expected: columns },
        )
      }
    } else {
      const problem = columnsProblem(outcome.split)
      if (problem) {
        return violation(observation.checkpoint, problem, LAW_SPLIT, { actual: outcome.split })
      }
      if (outcome.split.length !== columns.length) {
        return violation(observation.checkpoint, 'the split changed the column count', LAW_SPLIT, {
          actual: outcome.split,
          expected: columns,
        })
      }
      if (outcome.split.some((column, index) => column.id !== columns[index]!.id)) {
        return violation(observation.checkpoint, 'the split renamed a column', LAW_SPLIT, {
          actual: outcome.split,
          expected: columns,
        })
      }
    }

    const setProblem = columnsProblem(outcome.setSplit)
    if (setProblem) {
      return violation(observation.checkpoint, setProblem, LAW_SPLIT, {
        actual: outcome.setSplit,
      })
    }
    if (!sameColumns(outcome.setSplit, [{ id: 'c0', width: 100 }])) {
      return violation(observation.checkpoint, 'a one-column split changed its width', LAW_SPLIT, {
        actual: outcome.setSplit,
      })
    }

    const x = decode[c.x]
    const y = decode[c.y]
    const placement = outcome.move.placement as
      | { kind: string; x?: number; y?: number; width?: number; height?: number; z?: number }
      | null
    if (!placement) {
      return violation(observation.checkpoint, 'the moved pane disappeared', LAW_FINITE, {
        actual: outcome.move,
      })
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      if (placement.kind !== 'column') {
        return violation(
          observation.checkpoint,
          'a non-finite floating move changed the pane placement',
          LAW_FINITE,
          { actual: placement },
        )
      }
    } else {
      if (placement.kind !== 'floating') {
        return violation(observation.checkpoint, 'a finite move did not float', LAW_FINITE, {
          actual: placement,
        })
      }
      if (
        !Number.isFinite(placement.x) ||
        !Number.isFinite(placement.y) ||
        !Number.isFinite(placement.width) ||
        !Number.isFinite(placement.height) ||
        !Number.isFinite(placement.z)
      ) {
        return violation(
          observation.checkpoint,
          'a floating placement is not finite',
          LAW_FINITE,
          { actual: placement },
        )
      }
      if (outcome.move.panes !== 2) {
        return violation(
          observation.checkpoint,
          'floating the last pane lost its docked column',
          LAW_FINITE,
          { actual: outcome.move.panes },
        )
      }
    }
    const moveProblem = columnsProblem(outcome.move.columns)
    if (moveProblem) {
      return violation(observation.checkpoint, moveProblem, LAW_SPLIT, {
        actual: outcome.move.columns,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: 'a split loses a percentage point',
      law: LAW_SPLIT,
      difference: 'the split columns do not add up to 100',
      history: { fixed: 'a valid split' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'result') return observation
          const value = observation.value as Outcome
          const split = value.split as Columns
          return {
            ...observation,
            value: {
              ...value,
              split: split.map((column, index) =>
                index === 0 ? { ...column, width: column.width + 1 } : column,
              ),
            },
          }
        }),
    },
    {
      name: 'a non-finite handle moves a splitter',
      law: LAW_SPLIT,
      difference: 'a non-finite split changed the columns',
      history: { fixed: 'a NaN handle' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'result') return observation
          const value = observation.value as Outcome
          const split = value.split as Columns
          return {
            ...observation,
            value: {
              ...value,
              split: split.map((column, index) =>
                index === 0 ? { ...column, width: column.width - 10 } : column,
              ),
            },
          }
        }),
    },
    {
      name: 'a floating move stores NaN',
      law: LAW_FINITE,
      difference: 'a floating placement is not finite',
      history: { fixed: 'a valid split' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'result') return observation
          const value = observation.value as Outcome
          if (isThrown(value.move)) return observation
          const placement = value.move.placement as Record<string, unknown>
          return {
            ...observation,
            value: {
              ...value,
              move: { ...value.move, placement: { ...placement, x: Number.NaN } },
            },
          }
        }),
    },
  ],
})
