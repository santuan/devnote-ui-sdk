/**
 * Oracle: the workspace model in `src/lib/workspace.ts` owns which notes are
 * open, in which tab of which pane, and which pane is active. It promises
 * things that no UI can fix afterwards:
 *
 * - A note is open in at most one tab of the whole workspace. Two editors on
 *   one note is a silent last-write-wins, and this is the only layer that can
 *   prevent it.
 * - A pane shows one of its own tabs, and none exactly while its strip is
 *   empty, so a pane can never title itself with a note it does not hold.
 * - The workspace always has at least one pane, an active pane that exists, and
 *   never a pane nobody asked for: opening a note never opens a column, so the
 *   panes are the columns it started with plus the ones a moved tab opened.
 * - Repairing persisted state is idempotent: normalizing an already valid
 *   workspace changes nothing, so a boot does not rewrite the row.
 *
 * Observations record pane places, tab strips and active tabs, never pane ids
 * or times of their own: the model mints a random id per pane, so a recorded id
 * would make a replay differ from the run it replays.
 */
import type { Observation, Verdict } from '@tanstack/oracles'
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
import {
  MAX_COLUMNS,
  MAX_SIDEBAR,
  MIN_COLUMN,
  MIN_FLOAT,
  MINIMIZED_FLOAT_HEIGHT,
  MIN_SIDEBAR,
  activatePane,
  activateTab,
  boundaryPosition,
  clampFloating,
  closeAllPanes,
  closePane,
  closeTab,
  collapseFloating,
  createWorkspace,
  DEFAULT_FLOAT,
  dockPane,
  floatingBox,
  minimizeFloating,
  movePane,
  moveTabToFloating,
  moveTabToNewColumn,
  moveTabToPane,
  normalizeWorkspace,
  openNote,
  openNoteIn,
  openNoteInNewPane,
  newColumnWidth,
  pruneMissingNotes,
  resizeFloating,
  resizeFloatingBox,
  restoreFloating,
  setSplitter,
  type Columns,
  type FloatingPlacement,
  type Placement,
  type ResizeEdge,
  type Workspace,
} from './workspace'

const LAW_INVARIANTS = 'the workspace keeps its invariants'
const LAW_REPAIR = 'repairing persisted state is idempotent'
const LAW_PRUNE = 'pruning only drops notes that no longer exist'

const NOTES = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'] as const

/** A pane as the laws read it: the strip, and the tab on screen. */
type PaneView = { tabs: string[]; active: string | null }

type StateView = {
  panes: PaneView[]
  active: number
  columns: number[]
  sidebar: number
  floats: ({ width: number; height: number } | null)[]
  updatedAt: number
}

function view(workspace: Workspace): StateView {
  const active = workspace.panes.findIndex((pane) => pane.id === workspace.activePaneId)
  return {
    panes: workspace.panes.map((pane) => ({
      tabs: [...pane.notes],
      active: pane.activeNoteId,
    })),
    active: active === -1 ? 0 : active,
    columns: workspace.columns.map((column) => column.width),
    sidebar: workspace.sidebar,
    floats: workspace.panes.map((pane) =>
      pane.placement.kind === 'floating'
        ? { width: pane.placement.width, height: pane.placement.height }
        : null,
    ),
    updatedAt: workspace.updatedAt,
  }
}

function openNotes(state: Pick<StateView, 'panes'>): string[] {
  return state.panes.flatMap((pane) => pane.tabs)
}

/** The panes that hold `note`; more than one breaks the sharpest invariant. */
function ownersOf(state: Pick<StateView, 'panes'>, note: string): number[] {
  return state.panes.flatMap((pane, index) => (pane.tabs.includes(note) ? [index] : []))
}

function countNote(state: Pick<StateView, 'panes'>, note: string): number {
  return openNotes(state).filter((open) => open === note).length
}

/** The same notes in the same strips, whichever tab each pane shows. */
function sameTabs(
  left: Pick<StateView, 'panes'>,
  right: Pick<StateView, 'panes'>,
): boolean {
  return (
    JSON.stringify(left.panes.map((pane) => pane.tabs)) ===
    JSON.stringify(right.panes.map((pane) => pane.tabs))
  )
}

/** The same strips, each showing the same tab. */
function sameStrips(
  left: Pick<StateView, 'panes'>,
  right: Pick<StateView, 'panes'>,
): boolean {
  return JSON.stringify(left.panes) === JSON.stringify(right.panes)
}

function sameLayout(left: StateView, right: StateView): boolean {
  return left.active === right.active && sameStrips(left, right)
}

/** A production call that threw: the law judges the error, never a driver gap. */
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

function invariantViolation(observation: Observation, maxPanes: number): Verdict | undefined {
  const state = observation.value as StateView

  if (state.panes.length === 0)
    return violation(observation.checkpoint, 'workspace lost every pane', LAW_INVARIANTS)
  if (state.columns.length === 0)
    return violation(
      observation.checkpoint,
      'the notes area lost its docked column',
      LAW_INVARIANTS,
      { actual: 0, expected: 'at least one docked column' },
    )
  if (state.active < 0 || state.active >= state.panes.length)
    return violation(observation.checkpoint, 'the active pane does not exist', LAW_INVARIANTS)

  for (const pane of state.panes) {
    if (pane.active === null) {
      if (pane.tabs.length !== 0)
        return violation(
          observation.checkpoint,
          'a pane with tabs has no active tab',
          LAW_INVARIANTS,
          { actual: pane.tabs, expected: 'one active tab' },
        )
      continue
    }
    if (!pane.tabs.includes(pane.active))
      return violation(
        observation.checkpoint,
        'the active note is not one of its pane tabs',
        LAW_INVARIANTS,
        { actual: pane.active, expected: pane.tabs },
      )
  }

  const open = openNotes(state)
  if (new Set(open).size !== open.length)
    return violation(
      observation.checkpoint,
      'a note is open in more than one tab',
      LAW_INVARIANTS,
      { actual: state.panes, expected: 'each open note once' },
    )
  if (state.panes.length > maxPanes)
    return violation(observation.checkpoint, 'more panes than the bound', LAW_INVARIANTS, {
      actual: state.panes.length,
      expected: `at most ${maxPanes}`,
    })

  if (state.columns.length > MAX_COLUMNS)
    return violation(observation.checkpoint, 'more columns than the bound', LAW_INVARIANTS, {
      actual: state.columns.length,
      expected: `at most ${MAX_COLUMNS}`,
    })
  const columns = state.columns.reduce((sum, width) => sum + width, 0)
  if (state.columns.length > 0 && columns !== 100)
    return violation(observation.checkpoint, 'the columns do not add up to 100', LAW_INVARIANTS, {
      actual: state.columns,
    })
  if (state.columns.some((width) => !Number.isInteger(width) || width < MIN_COLUMN))
    return violation(observation.checkpoint, 'a column broke the minimum', LAW_INVARIANTS, {
      actual: state.columns,
    })
  if (
    !Number.isInteger(state.sidebar) ||
    state.sidebar < MIN_SIDEBAR ||
    state.sidebar > MAX_SIDEBAR
  )
    return violation(observation.checkpoint, 'the sidebar broke its band', LAW_INVARIANTS, {
      actual: state.sidebar,
      expected: `${MIN_SIDEBAR}..${MAX_SIDEBAR}`,
    })
  for (const size of state.floats) {
    if (size === null) continue
    if (
      !Number.isInteger(size.width) ||
      !Number.isInteger(size.height) ||
      size.width < MIN_FLOAT.width ||
      size.height < MIN_FLOAT.height
    )
      return violation(observation.checkpoint, 'a floating pane broke the minimum size', LAW_INVARIANTS, {
        actual: size,
      })
  }
  if (!Number.isInteger(state.updatedAt))
    return violation(observation.checkpoint, 'the workspace lost its timestamp', LAW_INVARIANTS, {
      actual: state.updatedAt,
    })
  return undefined
}

// ---------------------------------------------------------------------------
// 1. Every operation keeps the invariants and its own postcondition
// ---------------------------------------------------------------------------

type Op =
  | { kind: 'open'; note: string }
  | { kind: 'activateTab'; pane: number; tab: number }
  | { kind: 'closeTab'; pane: number; tab: number }
  | { kind: 'closePane'; pane: number }
  | { kind: 'activatePane'; pane: number }
  | { kind: 'moveTab'; from: number; tab: number; to: number }
  | { kind: 'prune'; keep: string[] }
  | { kind: 'closeAll' }
  | { kind: 'normalize' }

type History = { ops: Op[] }

const PANE_INDEX = fc.integer({ min: 0, max: 3 })
const TAB_INDEX = fc.integer({ min: 0, max: NOTES.length })

const opArbitrary: fc.Arbitrary<Op> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('open' as const), note: fc.constantFrom(...NOTES) }) },
  fc.record({ kind: fc.constant('activateTab' as const), pane: PANE_INDEX, tab: TAB_INDEX }),
  fc.record({ kind: fc.constant('closeTab' as const), pane: PANE_INDEX, tab: TAB_INDEX }),
  fc.record({ kind: fc.constant('closePane' as const), pane: PANE_INDEX }),
  fc.record({ kind: fc.constant('activatePane' as const), pane: PANE_INDEX }),
  fc.record({
    kind: fc.constant('moveTab' as const),
    from: PANE_INDEX,
    tab: TAB_INDEX,
    to: PANE_INDEX,
  }),
  fc.record({
    kind: fc.constant('prune' as const),
    keep: fc.uniqueArray(fc.constantFrom(...NOTES), { maxLength: NOTES.length }),
  }),
  fc.record({ kind: fc.constant('normalize' as const) }),
  fc.record({ kind: fc.constant('closeAll' as const) }),
)

/**
 * The seed has two columns, each holding one pane, and no operation here opens
 * another: opening a note only adds a tab.
 */
const MAX_OPERATION_PANES = 2

function seedWorkspace(): Workspace {
  const first = openNote(createWorkspace(1000), 'n1', 1001)
  const twoTabs = openNote(first, 'n2', 1002)
  return moveTabToNewColumn(twoTabs, twoTabs.panes[0]!.id, 'n2', 1003)
}

function apply(workspace: Workspace, op: Op, now: number): Workspace {
  const paneId = (index: number) => workspace.panes[index]?.id ?? 'missing'
  const tabOf = (index: number, tab: number) => workspace.panes[index]?.notes[tab] ?? 'missing'
  switch (op.kind) {
    case 'open':
      return openNote(workspace, op.note, now)
    case 'activateTab':
      return activateTab(workspace, paneId(op.pane), tabOf(op.pane, op.tab), now)
    case 'closeTab':
      return closeTab(workspace, paneId(op.pane), tabOf(op.pane, op.tab), now)
    case 'closePane':
      return closePane(workspace, paneId(op.pane), now)
    case 'activatePane':
      return activatePane(workspace, paneId(op.pane), now)
    case 'moveTab':
      return moveTabToPane(workspace, paneId(op.from), tabOf(op.from, op.tab), paneId(op.to), now)
    case 'prune':
      return pruneMissingNotes(workspace, new Set(op.keep), now)
    case 'closeAll':
      return closeAllPanes(workspace, now)
    case 'normalize':
      return normalizeWorkspace(JSON.parse(JSON.stringify(workspace)), now)
  }
}

/** The tab that takes over when `note` leaves a strip: next, else previous, else none. */
function neighbour(remaining: string[], at: number): string | null {
  return remaining[at] ?? remaining[at - 1] ?? null
}

function postconditionViolation(
  op: Op,
  previous: StateView,
  next: StateView,
): Verdict | undefined {
  switch (op.kind) {
    case 'open': {
      const owners = ownersOf(next, op.note)
      if (owners.length !== 1)
        return violation('after open', `note ${op.note} is not open exactly once`, LAW_INVARIANTS, {
          actual: next.panes,
          expected: 'one tab holding the opened note',
        })
      const owner = owners[0]!
      if (next.panes[owner]!.active !== op.note)
        return violation('after open', 'the opened note is not the tab on screen', LAW_INVARIANTS)
      if (next.active !== owner)
        return violation(
          'after open',
          'the pane holding the opened note is not the active pane',
          LAW_INVARIANTS,
        )
      if (countNote(previous, op.note) === 0 && owner !== previous.active)
        return violation(
          'after open',
          'a new note did not join the pane that was active before it opened',
          LAW_INVARIANTS,
          { actual: owner, expected: previous.active },
        )
      if (next.panes.length !== previous.panes.length)
        return violation('after open', 'opening a note created or lost a pane', LAW_INVARIANTS)
      const before = openNotes(previous).length
      const after = openNotes(next).length
      if (after !== before && after !== before + 1)
        return violation(
          'after open',
          'opening a note changed the open note count by more than one tab',
          LAW_INVARIANTS,
          { actual: after, expected: `either ${before} or ${before + 1}` },
        )
      return undefined
    }
    case 'activateTab': {
      const pane = previous.panes[op.pane]
      const note = pane?.tabs[op.tab]
      if (!pane || note === undefined) {
        if (!sameLayout(next, previous))
          return violation(
            'after activateTab',
            'activating an unknown tab changed the layout',
            LAW_INVARIANTS,
          )
        return undefined
      }
      if (!sameTabs(next, previous))
        return violation('after activateTab', 'activating a tab changed a strip', LAW_INVARIANTS)
      if (next.panes[op.pane]!.active !== note)
        return violation('after activateTab', 'the tab was not brought to the front', LAW_INVARIANTS)
      if (next.active !== op.pane)
        return violation(
          'after activateTab',
          'the pane holding the activated tab is not the active one',
          LAW_INVARIANTS,
        )
      return undefined
    }
    case 'closeTab': {
      const pane = previous.panes[op.pane]
      const note = pane?.tabs[op.tab]
      if (!pane || note === undefined) {
        if (!sameLayout(next, previous))
          return violation('after closeTab', 'closing an unknown tab changed the layout', LAW_INVARIANTS)
        return undefined
      }
      const remaining = pane.tabs.filter((id) => id !== note)
      if (remaining.length === 0) {
        if (previous.panes.length === 1) {
          if (
            next.panes.length !== 1 ||
            next.panes[0]!.tabs.length !== 0 ||
            next.panes[0]!.active !== null ||
            next.active !== 0
          )
            return violation(
              'after closeTab',
              'closing the only pane left a different empty pane',
              LAW_INVARIANTS,
            )
          return undefined
        }
        const expected = previous.panes.filter((_, index) => index !== op.pane)
        if (JSON.stringify(next.panes) !== JSON.stringify(expected))
          return violation(
            'after closeTab',
            'closing the last tab of a pane did not close that pane',
            LAW_INVARIANTS,
            { actual: next.panes, expected },
          )
        const expectedActive =
          previous.active === op.pane
            ? 0
            : previous.active > op.pane
              ? previous.active - 1
              : previous.active
        if (next.active !== expectedActive)
          return violation(
            'after closeTab',
            'closing the last tab of a pane did not pick the surviving active pane',
            LAW_INVARIANTS,
            { actual: next.active, expected: expectedActive },
          )
        return undefined
      }
      if (next.panes.length !== previous.panes.length)
        return violation('after closeTab', 'closing a tab removed its pane', LAW_INVARIANTS)
      if (next.active !== previous.active)
        return violation('after closeTab', 'closing a tab changed the active pane', LAW_INVARIANTS)
      const expectedActive =
        pane.active === note ? neighbour(remaining, op.tab) : pane.active
      for (let index = 0; index < previous.panes.length; index += 1) {
        const wanted =
          index === op.pane ? { tabs: remaining, active: expectedActive } : previous.panes[index]!
        if (JSON.stringify(next.panes[index]) !== JSON.stringify(wanted))
          return violation('after closeTab', 'closing a tab left a different strip', LAW_INVARIANTS, {
            actual: next.panes[index],
            expected: wanted,
          })
      }
      return undefined
    }
    case 'closePane': {
      if (op.pane >= previous.panes.length) {
        if (!sameLayout(next, previous))
          return violation('after closePane', 'closing an unknown pane changed the layout', LAW_INVARIANTS)
        return undefined
      }
      if (previous.panes.length === 1) {
        if (
          next.panes.length !== 1 ||
          next.panes[0]!.tabs.length !== 0 ||
          next.panes[0]!.active !== null ||
          next.active !== 0
        )
          return violation(
            'after closePane',
            'closing the last pane did not leave one empty pane',
            LAW_INVARIANTS,
          )
        return undefined
      }
      const expected = previous.panes.filter((_, index) => index !== op.pane)
      if (JSON.stringify(next.panes) !== JSON.stringify(expected))
        return violation('after closePane', 'the closed pane left a different layout', LAW_INVARIANTS)
      const expectedActive =
        previous.active === op.pane
          ? 0
          : previous.active > op.pane
            ? previous.active - 1
            : previous.active
      if (next.active !== expectedActive)
        return violation(
          'after closePane',
          'the pane that followed the closed one is not the active one',
          LAW_INVARIANTS,
          { actual: next.active, expected: expectedActive },
        )
      return undefined
    }
    case 'activatePane': {
      if (op.pane >= previous.panes.length) {
        if (!sameLayout(next, previous))
          return violation(
            'after activatePane',
            'activating an unknown pane changed the layout',
            LAW_INVARIANTS,
          )
        return undefined
      }
      if (next.active !== op.pane)
        return violation('after activatePane', 'the pane was not activated', LAW_INVARIANTS)
      return undefined
    }
    case 'moveTab': {
      const source = previous.panes[op.from]
      const note = source?.tabs[op.tab]
      if (
        !source ||
        note === undefined ||
        op.from === op.to ||
        op.to >= previous.panes.length
      ) {
        if (!sameLayout(next, previous))
          return violation(
            'after moveTab',
            'a move that cannot happen changed the layout',
            LAW_INVARIANTS,
          )
        return undefined
      }
      const target = previous.panes[op.to]!
      const remaining = source.tabs.filter((id) => id !== note)
      const sourceActive = source.active === note ? neighbour(remaining, op.tab) : source.active
      // A move appends even into a full strip: it never closes another note.
      const movedIn = [...target.tabs, note]

      const expected: PaneView[] = []
      for (let index = 0; index < previous.panes.length; index += 1) {
        if (index === op.from) {
          if (remaining.length > 0) expected.push({ tabs: remaining, active: sourceActive })
          continue
        }
        if (index === op.to) {
          expected.push({ tabs: movedIn, active: note })
          continue
        }
        expected.push(previous.panes[index]!)
      }

      if (JSON.stringify(next.panes) !== JSON.stringify(expected))
        return violation('after moveTab', 'the tab did not move the way a move says', LAW_INVARIANTS, {
          actual: next.panes,
          expected,
        })
      const landed = expected.findIndex((pane) => pane.active === note)
      if (next.active !== landed)
        return violation(
          'after moveTab',
          'the pane that took the tab is not the active one',
          LAW_INVARIANTS,
          { actual: next.active, expected: landed },
        )
      return undefined
    }
    case 'prune': {
      const keep = new Set(op.keep)
      if (openNotes(next).some((note) => !keep.has(note)))
        return violation('after prune', 'a pane still holds a note that is gone', LAW_INVARIANTS)
      return undefined
    }
    case 'closeAll': {
      if (
        next.panes.length !== 1 ||
        next.panes[0]!.tabs.length !== 0 ||
        next.panes[0]!.active !== null ||
        next.active !== 0
      )
        return violation(
          'after closeAll',
          'closing every pane did not leave one empty pane',
          LAW_INVARIANTS,
        )
      return undefined
    }
    case 'normalize': {
      if (JSON.stringify(next) !== JSON.stringify(previous))
        return violation('after normalize', 'normalizing valid state changed it', LAW_INVARIANTS)
      return undefined
    }
  }
}

oracleProperty<History, true, Op[]>({
  id: 'workspace.operations',
  law: {
    statement:
      'For every sequence of open, activate-tab, close-tab, close-pane, activate-pane, move-tab, prune, close-all and normalize operations, the workspace keeps at least one pane and at least one docked column, never more than one pane per column, an active pane that exists, each pane showing one of its own tabs, and every note in at most one tab of the whole workspace, and each operation does exactly what its name promises; closing the last tab of a pane closes that pane and its column, unless it was the only pane, which leaves one fresh empty pane.',
    authority:
      'Decision by santuan (GitHub santuan), 2026-12-08: a note opens in at most one pane, because two editors on one note lose text silently. Decision of 2026-12-10: a pane holds its notes as tabs over two columns, and opening a note never splits. Decision of 2026-12-16 (user request): "Si cierro y no quedan pestañas se cierra el pane" — closing the last tab closes its pane, with the one-pane workspace resetting to a fresh empty docked pane. src/lib/workspace.ts holds the model; src/lib/workspace.test.ts pins the same rules by example.',
    limits:
      'The oracle judges the pure model only. It does not judge the SQLite row, the editor components, or how many tabs a view chooses to render.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: fc.record({
      ops: fc.array(opArbitrary, { minLength: 1, maxLength: 12 }),
    }),
    runs: 200,
    fixedSeeds: [7, 23],
    states: ['one-pane', 'strip-past-four', 'valid-normalize'],
    bases: 1,
    constructed: [
      {
        name: 'close-one-of-two-panes',
        enters: ['one-pane'],
        build: (generated) => ({ ops: [{ kind: 'closePane', pane: 0 }, ...generated.ops.slice(0, 8)] }),
      },
      {
        name: 'grow-past-four-tabs',
        enters: ['strip-past-four'],
        build: (generated) => ({
          ops: [
            { kind: 'open', note: 'n3' },
            { kind: 'open', note: 'n4' },
            { kind: 'open', note: 'n5' },
            { kind: 'open', note: 'n6' },
            ...generated.ops.slice(0, 8),
          ],
        }),
      },
      {
        name: 'normalize-a-valid-workspace',
        enters: ['valid-normalize'],
        build: (generated) => ({ ops: [{ kind: 'normalize' }, ...generated.ops.slice(0, 8)] }),
      },
    ],
    fixed: [
      { name: 'one-note', history: { ops: [{ kind: 'open', note: 'n3' }] } },
      {
        name: 'fill-then-close-a-tab',
        history: {
          ops: [
            { kind: 'open', note: 'n3' },
            { kind: 'open', note: 'n4' },
            { kind: 'open', note: 'n5' },
            { kind: 'open', note: 'n6' },
            { kind: 'closeTab', pane: 1, tab: 1 },
            { kind: 'prune', keep: ['n1', 'n2'] },
            { kind: 'normalize' },
          ],
        },
      },
    ],
  },
  resolve: (history) => history.ops,
  model: () => true,
  reached: (ops, trace) => {
    const states = new Set<string>()
    let before: StateView | null = null
    for (let index = 0; index < trace.length; index += 1) {
      const value = trace[index]!.value
      if (isThrown(value)) continue
      const after = value as StateView
      if (after.panes.length === 1) states.add('one-pane')
      if (after.panes.some((pane) => pane.tabs.length > 4)) states.add('strip-past-four')
      if (before !== null) {
        const op = ops[index - 1]!
        if (op.kind === 'normalize') states.add('valid-normalize')
      }
      before = after
    }
    return states
  },
  driver: (ops, observe) => {
    let workspace = seedWorkspace()
    observe('initial', view(workspace))
    ops.forEach((op, index) => {
      try {
        workspace = apply(workspace, op, 2000 + index)
        observe(`step ${index + 1}`, view(workspace))
      } catch (error) {
        observe(`step ${index + 1}`, thrown(error))
      }
    })
  },
  check: (ops, observations) => {
    for (let index = 0; index < observations.length; index += 1) {
      const observation = observations[index]!
      if (isThrown(observation.value))
        return violation(
          observation.checkpoint,
          `production threw: ${observation.value.threw}`,
          LAW_INVARIANTS,
        )
      const broken = invariantViolation(observation, MAX_OPERATION_PANES)
      if (broken) return broken
      if (index === 0) continue
      const after = postconditionViolation(
        ops[index - 1]!,
        observations[index - 1]!.value as StateView,
        observation.value as StateView,
      )
      if (after) return after
    }
    return pass
  },
  calibrations: [
    {
      name: 'the opened note is dropped',
      law: LAW_INVARIANTS,
      difference: 'not open exactly once',
      history: { fixed: 'one-note' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const state = observation.value as StateView
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              panes: state.panes.map((pane) => {
                if (!pane.tabs.includes('n3')) return pane
                const tabs = pane.tabs.filter((note) => note !== 'n3')
                return { tabs, active: tabs[0] ?? null }
              }),
            },
          }
        }),
    },
    {
      name: 'a note is opened twice',
      law: LAW_INVARIANTS,
      difference: 'more than one tab',
      history: { fixed: 'one-note' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const state = observation.value as StateView
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              panes: state.panes.map((pane) =>
                pane.tabs.includes('n3')
                  ? { tabs: [...pane.tabs, 'n3'], active: 'n3' }
                  : pane,
              ),
            },
          }
        }),
    },
  ],
})

// ---------------------------------------------------------------------------
// 2. Repairing persisted state is idempotent
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** The raw pane entries of a persisted row, or null when it is not a workspace. */
function rawPanes(raw: unknown): unknown[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.panes)) return null
  return raw.panes
}

/** The note ids a raw pane holds, in either the current or the legacy shape. */
function paneNoteIds(pane: unknown): string[] {
  if (!isRecord(pane)) return []
  if (Array.isArray(pane.notes)) {
    return pane.notes.filter(
      (noteId): noteId is string => typeof noteId === 'string' && noteId !== '',
    )
  }
  return typeof pane.noteId === 'string' && pane.noteId !== '' ? [pane.noteId] : []
}

/** A floating pane saved without a usable size: the repair gives it the default. */
function rawFloatingMissingSize(raw: unknown): boolean {
  const panes = rawPanes(raw)
  if (!panes) return false
  return panes.some((pane) => {
    if (!isRecord(pane) || !isRecord(pane.placement)) return false
    if (pane.placement.kind !== 'floating') return false
    const width = pane.placement.width
    const height = pane.placement.height
    return (
      typeof width !== 'number' ||
      !Number.isFinite(width) ||
      typeof height !== 'number' ||
      !Number.isFinite(height)
    )
  })
}

/**
 * Normalization drops a pane whose id repeats, skips entries that are not
 * panes and starts over when none survives, so it never ends with more panes
 * than the row held. A row saved with no docked column gets its empty docked
 * pane back, so that one row may end with a single pane more.
 */
function persistedPaneBound(raw: unknown): number {
  const panes = rawPanes(raw)
  if (!panes) return 1
  if (panes.length === 0) return 1
  return panes.length + (hasSavedDock(panes) ? 0 : 1)
}

/** Whether the row holds a pane that was saved docked, or with no place at all. */
function hasSavedDock(panes: readonly unknown[]): boolean {
  return panes.some(
    (pane) =>
      !(
        isRecord(pane) &&
        isRecord(pane.placement) &&
        pane.placement.kind === 'floating'
      ),
  )
}

oracleProperty<unknown, true, unknown>({
  id: 'workspace.repair',
  law: {
    statement:
      'For every persisted value, normalizing it produces a workspace that satisfies the invariants, with a note in at most one tab, every pane showing one of its own tabs, no more panes than the row held, a row saved with no docked column getting one empty docked pane back, a row with more panes than columns keeping every note as extra tabs, columns that stay whole percentages adding up to 100 with the minimum share each, a sidebar inside its usable band, a floating row saved without a size opening at the default size, and normalizing that result again changes nothing, timestamp included.',
    authority:
      'Decision by santuan (GitHub santuan), 2026-12-08. The SQLite row is written on every boot while normalization changes it, so a stable normalization is what keeps a boot from writing. Decision of 2026-12-10: a legacy noteId opens as a single tab, tabs dedupe across the workspace and a dangling activeNoteId falls back to the first tab.',
    limits:
      'The oracle judges the in-memory repair. It does not judge what the persistence adapter wrote on disk, nor the exact proportions of a column refit: it checks the count, the sum of 100 and the minimum share. The sidebar is checked against its band.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: fc.jsonValue(),
    runs: 200,
    fixedSeeds: [11],
    states: ['duplicate-note', 'legacy-note', 'duplicate-pane', 'garbage', 'broken-layout', 'legacy-floating', 'more-panes-than-columns'],
    bases: 1,
    constructed: [
      {
        name: 'duplicate-note',
        enters: ['duplicate-note'],
        build: () => ({
          panes: [
            { id: 'p1', notes: ['n1', 'n2'] },
            { id: 'p2', notes: ['n1'] },
          ],
          activePaneId: 'p2',
          updatedAt: 1234,
        }),
      },
      {
        name: 'legacy-note-id',
        enters: ['legacy-note'],
        build: () => ({
          panes: [
            { id: 'p1', noteId: 'n1' },
            { id: 'p2', noteId: 'n2' },
          ],
          activePaneId: 'p1',
          updatedAt: 1234,
        }),
      },
      {
        name: 'duplicate-pane-id',
        enters: ['duplicate-pane'],
        build: () => ({
          panes: [
            { id: 'p1', notes: ['n1'] },
            { id: 'p1', notes: ['n2'] },
          ],
          activePaneId: 'p1',
          updatedAt: 1234,
        }),
      },
      {
        name: 'not-a-workspace',
        enters: ['garbage'],
        build: () => ({ hello: 'world' }),
      },
      {
        name: 'legacy-floating-without-size',
        enters: ['legacy-floating'],
        build: () => ({
          panes: [
            {
              id: 'p1',
              notes: ['n1'],
              activeNoteId: 'n1',
              placement: { kind: 'floating', x: 10, y: 10, z: 1 },
            },
          ],
          columns: [],
          activePaneId: 'p1',
          sidebar: 320,
          updatedAt: 1,
        }),
      },
      {
        name: 'legacy-floating-without-geometry',
        enters: ['legacy-floating'],
        build: () => ({
          panes: [
            {
              id: 'p1',
              notes: ['n1'],
              activeNoteId: 'n1',
              placement: { kind: 'floating' },
            },
          ],
          columns: [],
          activePaneId: 'p1',
          sidebar: 320,
          updatedAt: 1,
        }),
      },
      {
        name: 'more-panes-than-columns',
        enters: ['more-panes-than-columns'],
        build: () => ({
          panes: [
            {
              id: 'p1',
              notes: ['n1'],
              activeNoteId: 'n1',
              placement: { kind: 'column', columnId: 'c1' },
            },
            { id: 'p2', notes: ['n2'], activeNoteId: 'n2' },
          ],
          columns: [{ id: 'c1', width: 100 }],
          activePaneId: 'p2',
          sidebar: 320,
          updatedAt: 1,
        }),
      },
      {
        name: 'broken-columns-and-sidebar',
        enters: ['broken-layout'],
        build: () => ({
          panes: [
            {
              id: 'p1',
              notes: ['n1'],
              activeNoteId: 'n1',
              placement: { kind: 'column', columnId: 'c1' },
            },
            {
              id: 'p2',
              notes: ['n2'],
              activeNoteId: 'n2',
              placement: { kind: 'column', columnId: 'c2' },
            },
          ],
          columns: [
            { id: 'c1', width: 10 },
            { id: 'c2', width: 10 },
          ],
          activePaneId: 'p1',
          sidebar: 5000,
          updatedAt: 1,
        }),
      },
    ],
    fixed: [
      {
        name: 'duplicate-tabs',
        history: {
          panes: [
            { id: 'p1', notes: ['n1', 'n2'] },
            { id: 'p2', notes: ['n1'] },
          ],
          activePaneId: 'p2',
          updatedAt: 1234,
        },
      },
      {
        name: 'legacy-note-id',
        history: {
          panes: [
            { id: 'p1', noteId: 'n1' },
            { id: 'p2', noteId: 'n2', activeNoteId: 'n2' },
          ],
          activePaneId: 'p1',
          columns: [50, 50],
          updatedAt: 1234,
        },
      },
      {
        name: 'three-columns',
        history: {
          panes: [{ id: 'p1', notes: ['n1'] }],
          columns: [30, 40, 30],
          updatedAt: 1234,
        },
      },
    ],
  },
  model: () => true,
  reached: (raw) => {
    const states = new Set<string>()
    const panes = rawPanes(raw)
    if (!panes) {
      states.add('garbage')
      return states
    }
    const ids = panes
      .map((pane) => (isRecord(pane) && typeof pane.id === 'string' ? pane.id : null))
      .filter((id): id is string => id !== null)
    if (new Set(ids).size !== ids.length) states.add('duplicate-pane')
    const seen = new Set<string>()
    let duplicated = false
    for (const pane of panes) {
      if (isRecord(pane) && typeof pane.noteId === 'string' && pane.noteId !== '') {
        states.add('legacy-note')
      }
      for (const noteId of paneNoteIds(pane)) {
        if (seen.has(noteId)) duplicated = true
        seen.add(noteId)
      }
    }
    if (duplicated) states.add('duplicate-note')
    const widths =
      isRecord(raw) && Array.isArray(raw.columns)
        ? raw.columns.map((column) =>
            isRecord(column) && typeof column.width === 'number' ? column.width : Number.NaN,
          )
        : []
    const brokenColumns =
      widths.length === 0 ||
      widths.some((width) => !Number.isFinite(width) || width < MIN_COLUMN) ||
      widths.reduce((sum, width) => sum + width, 0) !== 100
    const sidebar =
      isRecord(raw) && typeof raw.sidebar === 'number' ? raw.sidebar : null
    if (
      brokenColumns ||
      sidebar === null ||
      sidebar < MIN_SIDEBAR ||
      sidebar > MAX_SIDEBAR
    ) {
      states.add('broken-layout')
    }
    if (rawFloatingMissingSize(raw)) states.add('legacy-floating')
    const columnCount =
      isRecord(raw) && Array.isArray(raw.columns) && raw.columns.length > 0
        ? Math.min(raw.columns.length, MAX_COLUMNS)
        : 2
    if (panes.length > columnCount) states.add('more-panes-than-columns')
    return states
  },
  driver: (raw, observe) => {
    let first: Workspace | null = null
    try {
      first = normalizeWorkspace(JSON.parse(JSON.stringify(raw)), 5000)
      observe('normalized', view(first))
    } catch (error) {
      observe('normalized', thrown(error))
    }
    if (first === null) {
      observe('normalized again', thrown('skipped after the first error'))
      return
    }
    try {
      observe('normalized again', view(normalizeWorkspace(JSON.parse(JSON.stringify(first)), 9000)))
    } catch (error) {
      observe('normalized again', thrown(error))
    }
  },
  check: (raw, observations) => {
    const bound = persistedPaneBound(raw)
    for (const observation of observations) {
      if (isThrown(observation.value))
        return violation(
          observation.checkpoint,
          `production threw: ${observation.value.threw}`,
          LAW_REPAIR,
        )
      const broken = invariantViolation(observation, bound)
      if (broken) return broken
    }
    const first = observations[0]!.value as StateView
    const second = observations[1]!.value as StateView
    if (rawFloatingMissingSize(raw)) {
      const sizes = first.floats.filter(
        (size): size is { width: number; height: number } => size !== null,
      )
      if (
        !sizes.some(
          (size) =>
            size.width === DEFAULT_FLOAT.width && size.height === DEFAULT_FLOAT.height,
        )
      )
        return violation(
          'normalized',
          'the legacy floating pane did not get the default size',
          LAW_REPAIR,
          { actual: sizes },
        )
    }
    if (JSON.stringify(first) !== JSON.stringify(second))
      return violation(
        'normalized again',
        'normalizing an already normalized workspace changed it',
        LAW_REPAIR,
        { actual: second, expected: first },
      )
    return pass
  },
  calibrations: [
    {
      name: 'normalization bumps the timestamp',
      law: LAW_REPAIR,
      difference: 'changed it',
      history: { fixed: 'duplicate-tabs' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const state = observation.value as StateView
          return { checkpoint: observation.checkpoint, value: { ...state, updatedAt: state.updatedAt + 1 } }
        }),
    },
  ],
})

// ---------------------------------------------------------------------------
// 3. Pruning only drops notes that no longer exist
// ---------------------------------------------------------------------------

type PruneHistory = { ops: Op[]; keep: string[] }
type PrunePlan = { workspace: Workspace; keep: string[] }

oracleProperty<PruneHistory, true, PrunePlan>({
  id: 'workspace.prune',
  law: {
    statement:
      'For every workspace and every set of existing notes, pruning clears exactly the tabs whose note no longer exists, leaves every other tab in its order and in its pane, keeps the number of panes and the active pane, and repairs the tab on screen of every pane whose own active tab was dropped.',
    authority:
      'Decision by santuan (GitHub santuan), 2026-12-08: deleting a note empties its pane instead of closing it, so the layout the user built survives the deletion. Decision of 2026-12-10: pruning drops the tabs of deleted notes, keeps the pane, and repairs its activeNoteId. src/lib/workspace.ts holds the model; src/lib/workspace.test.ts pins the same rules by example.',
    limits:
      'The oracle assumes the caller passes the real set of existing note ids; it does not judge where that set comes from.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: fc.record({
      ops: fc.array(opArbitrary, { minLength: 1, maxLength: 8 }),
      keep: fc.uniqueArray(fc.constantFrom(...NOTES), { maxLength: NOTES.length }),
    }),
    runs: 200,
    fixedSeeds: [5],
    states: ['deleted-active-tab', 'deleted-middle-tab', 'nothing-deleted'],
    bases: 1,
    constructed: [
      {
        name: 'delete-the-active-tab',
        enters: ['deleted-active-tab'],
        build: () => ({ ops: [{ kind: 'open', note: 'n3' }], keep: ['n1', 'n2'] }),
      },
      {
        name: 'delete-a-middle-tab',
        enters: ['deleted-middle-tab'],
        build: () => ({
          ops: [
            { kind: 'open', note: 'n3' },
            { kind: 'open', note: 'n4' },
          ],
          keep: ['n1', 'n2', 'n4'],
        }),
      },
      {
        name: 'delete-nothing',
        enters: ['nothing-deleted'],
        build: () => ({ ops: [{ kind: 'open', note: 'n3' }], keep: ['n1', 'n2', 'n3'] }),
      },
    ],
    fixed: [
      {
        name: 'keep-n1',
        history: {
          ops: [
            { kind: 'open', note: 'n1' },
            { kind: 'open', note: 'n2' },
          ],
          keep: ['n1'],
        },
      },
      {
        name: 'keep-a-middle-tab',
        history: {
          ops: [
            { kind: 'open', note: 'n3' },
            { kind: 'open', note: 'n4' },
            { kind: 'activateTab', pane: 1, tab: 1 },
          ],
          keep: ['n1', 'n2', 'n4'],
        },
      },
    ],
  },
  resolve: (history) => ({
    workspace: history.ops.reduce(
      (workspace, op, index) => apply(workspace, op, 3000 + index),
      seedWorkspace(),
    ),
    keep: history.keep,
  }),
  model: (plan) => plan,
  reached: (plan) => {
    const states = new Set<string>()
    const keep = new Set(plan.keep)
    const open = plan.workspace.panes.flatMap((pane) => pane.notes)
    if (open.every((note) => keep.has(note))) states.add('nothing-deleted')
    for (const pane of plan.workspace.panes) {
      if (pane.activeNoteId !== null && !keep.has(pane.activeNoteId)) {
        states.add('deleted-active-tab')
      }
      const last = pane.notes.length - 1
      for (let index = 1; index < last; index += 1) {
        if (
          !keep.has(pane.notes[index]!) &&
          keep.has(pane.notes[0]!) &&
          keep.has(pane.notes[last]!)
        ) {
          states.add('deleted-middle-tab')
        }
      }
    }
    return states
  },
  driver: (plan, observe) => {
    observe('before', view(plan.workspace))
    try {
      observe('after', view(pruneMissingNotes(plan.workspace, new Set(plan.keep), 7000)))
    } catch (error) {
      observe('after', thrown(error))
    }
  },
  check: (plan, observations) => {
    for (const observation of observations) {
      if (isThrown(observation.value))
        return violation(observation.checkpoint, `production threw: ${observation.value.threw}`, LAW_PRUNE)
    }
    const before = observations[0]!.value as StateView
    const after = observations[1]!.value as StateView
    const keep = new Set(plan.keep)

    if (after.active !== before.active)
      return violation('after', 'pruning changed the active pane', LAW_PRUNE)
    if (after.panes.length !== before.panes.length)
      return violation('after', 'pruning changed the number of panes', LAW_PRUNE)
    if (openNotes(after).some((note) => !keep.has(note)))
      return violation('after', 'a pane still holds a note that is gone', LAW_PRUNE)

    for (let index = 0; index < before.panes.length; index += 1) {
      const was = before.panes[index]!
      const survives = was.tabs.filter((note) => keep.has(note))
      const now = after.panes[index]!
      if (JSON.stringify(now.tabs) !== JSON.stringify(survives))
        return violation(
          'after',
          'pruning dropped a note that still exists or reordered the strip',
          LAW_PRUNE,
          { actual: now.tabs, expected: survives },
        )
      const wanted =
        was.active !== null && keep.has(was.active) ? was.active : survives[0] ?? null
      if (now.active !== wanted)
        return violation('after', 'pruning left a pane showing the wrong tab', LAW_PRUNE, {
          actual: now.active,
          expected: wanted,
        })
    }
    return pass
  },
  calibrations: [
    {
      name: 'a surviving note is dropped',
      law: LAW_PRUNE,
      difference: 'dropped a note that still exists',
      history: { fixed: 'keep-n1' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const state = observation.value as StateView
          return {
            checkpoint: observation.checkpoint,
            value: { ...state, panes: state.panes.map(() => ({ tabs: [], active: null })) },
          }
        }),
    },
  ],
})

// ---------------------------------------------------------------------------
// 4. A pane lives in exactly one place
// ---------------------------------------------------------------------------

const LAW_PLACEMENT = 'a pane lives in exactly one place'

type PlacementOp =
  | { kind: 'open'; note: string }
  | {
      kind: 'move'
      index: number
      target: { kind: 'column'; column: number } | { kind: 'floating'; x: number; y: number }
    }
  | { kind: 'moveTabToNewColumn'; index: number; tab: number }
  | { kind: 'detachTab'; index: number; tab: number; x: number; y: number }
  | { kind: 'split'; handle: number; at: number }
  | { kind: 'close'; index: number }
  | { kind: 'normalize' }

type PlacementHistory = { ops: PlacementOp[] }

type PlacementPane = { tabs: string[]; active: string | null; place: string }

type PlacementView = {
  panes: PlacementPane[]
  active: number
  columns: number[]
}

/**
 * A column place is labelled by its position, never by its random id: a driver
 * records relations, so a replay must produce the same trace.
 */
function placeLabel(placement: Placement, columns: Columns = []): string {
  if (placement.kind === 'column') {
    const index = columns.findIndex((column) => column.id === placement.columnId)
    return `col:${index}`
  }
  return `float:${placement.x},${placement.y},${placement.z}`
}

function columnIndex(place: string): number {
  const match = /^col:(\d+)$/.exec(place)
  return match ? Number(match[1]) : -1
}

function placementView(workspace: Workspace): PlacementView {
  return {
    panes: workspace.panes.map((pane) => ({
      tabs: [...pane.notes],
      active: pane.activeNoteId,
      place: placeLabel(pane.placement, workspace.columns),
    })),
    active: Math.max(
      0,
      workspace.panes.findIndex((pane) => pane.id === workspace.activePaneId),
    ),
    columns: workspace.columns.map((column) => column.width),
  }
}

function floatingZ(place: string): number {
  const parsed = /^float:(-?[\d.]+),(-?[\d.]+),(-?\d+)$/.exec(place)
  return parsed ? Number(parsed[3]) : 0
}

/** A floating place whose stacking order is a real level. */
function isFloatingPlace(place: string): boolean {
  return /^float:-?[\d.]+,-?[\d.]+,[1-9]\d*$/.test(place)
}

function placementViolation(
  observation: Observation,
  maxPanes: number,
): Verdict | undefined {
  const state = observation.value as PlacementView
  const places = state.panes.map((pane) => pane.place)

  if (state.panes.length === 0)
    return violation(observation.checkpoint, 'workspace lost every pane', LAW_PLACEMENT)
  if (state.columns.length === 0)
    return violation(
      observation.checkpoint,
      'the notes area lost its docked column',
      LAW_PLACEMENT,
      { actual: 0, expected: 'at least one docked column' },
    )
  if (state.active < 0 || state.active >= state.panes.length)
    return violation(observation.checkpoint, 'the active pane does not exist', LAW_PLACEMENT)

  for (const pane of state.panes) {
    if (pane.active === null) {
      if (pane.tabs.length !== 0)
        return violation(observation.checkpoint, 'a pane with tabs has no active tab', LAW_PLACEMENT, {
          actual: pane.tabs,
          expected: 'one active tab',
        })
      continue
    }
    if (!pane.tabs.includes(pane.active))
      return violation(
        observation.checkpoint,
        'the active note is not one of its pane tabs',
        LAW_PLACEMENT,
        { actual: pane.active, expected: pane.tabs },
      )
  }

  const notes = state.panes.flatMap((pane) => pane.tabs)
  if (new Set(notes).size !== notes.length)
    return violation(observation.checkpoint, 'a note is open in more than one tab', LAW_PLACEMENT)

  if (state.panes.length > maxPanes)
    return violation(observation.checkpoint, 'more panes than the bound', LAW_PLACEMENT, {
      actual: state.panes.length,
      expected: `at most ${maxPanes}`,
    })

  const unknown = places.find((place) => {
    if (isFloatingPlace(place)) return false
    const index = columnIndex(place)
    return index < 0 || index >= state.columns.length
  })
  if (unknown !== undefined)
    return violation(observation.checkpoint, 'a pane lives in no known place', LAW_PLACEMENT, {
      actual: unknown,
    })

  if (state.columns.length > MAX_COLUMNS)
    return violation(observation.checkpoint, 'more columns than the bound', LAW_PLACEMENT, {
      actual: state.columns.length,
      expected: `at most ${MAX_COLUMNS}`,
    })
  const occupied = places.filter((place) => columnIndex(place) >= 0)
  if (new Set(occupied).size !== occupied.length)
    return violation(observation.checkpoint, 'two panes share one column', LAW_PLACEMENT)
  for (let index = 0; index < state.columns.length; index += 1) {
    if (occupied.filter((place) => place === `col:${index}`).length !== 1)
      return violation(
        observation.checkpoint,
        'a column does not hold exactly one pane',
        LAW_PLACEMENT,
        { actual: index, expected: 'one pane' },
      )
  }

  const z = places.map(floatingZ).filter((value) => value > 0)
  if (new Set(z).size !== z.length)
    return violation(
      observation.checkpoint,
      'two floating panes share one stacking order',
      LAW_PLACEMENT,
    )

  const total = state.columns.reduce((sum, width) => sum + width, 0)
  if (state.columns.length > 0 && total !== 100)
    return violation(observation.checkpoint, 'the columns do not add up to 100', LAW_PLACEMENT, {
      actual: state.columns,
    })
  if (state.columns.some((width) => !Number.isInteger(width) || width < MIN_COLUMN))
    return violation(observation.checkpoint, 'a column broke the minimum', LAW_PLACEMENT, {
      actual: state.columns,
    })

  return undefined
}

const placeTarget: fc.Arbitrary<
  { kind: 'column'; column: number } | { kind: 'floating'; x: number; y: number }
> = fc.oneof(
  fc.record({ kind: fc.constant('column' as const), column: fc.integer({ min: 0, max: 3 }) }),
  fc.record({
    kind: fc.constant('floating' as const),
    x: fc.integer({ min: -200, max: 2000 }),
    y: fc.integer({ min: -200, max: 1400 }),
  }),
)

const placeOp: fc.Arbitrary<PlacementOp> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constant('open' as const), note: fc.constantFrom(...NOTES) }),
  },
  fc.record({
    kind: fc.constant('move' as const),
    index: fc.integer({ min: 0, max: 4 }),
    target: placeTarget,
  }),
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('moveTabToNewColumn' as const),
      index: fc.integer({ min: 0, max: 4 }),
      // A real tab is at 0..1 in these strips; 2 also asks for a missing one.
      tab: fc.integer({ min: 0, max: 2 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('detachTab' as const),
      index: fc.integer({ min: 0, max: 4 }),
      tab: fc.integer({ min: 0, max: 2 }),
      x: fc.integer({ min: -200, max: 1200 }),
      y: fc.integer({ min: -200, max: 800 }),
    }),
  },
  fc.record({
    kind: fc.constant('split' as const),
    handle: fc.integer({ min: 0, max: 3 }),
    at: fc.integer({ min: -40, max: 140 }),
  }),
  fc.record({ kind: fc.constant('close' as const), index: fc.integer({ min: 0, max: 4 }) }),
  fc.record({ kind: fc.constant('normalize' as const) }),
)

function applyPlacementOp(workspace: Workspace, op: PlacementOp, now: number): Workspace {
  switch (op.kind) {
    case 'open':
      return openNote(workspace, op.note, now)
    case 'move': {
      const pane = workspace.panes[op.index]
      if (!pane) return workspace
      const target =
        op.target.kind === 'column'
          ? {
              kind: 'column' as const,
              columnId: workspace.columns[op.target.column]?.id ?? 'missing',
            }
          : { kind: 'floating' as const, x: op.target.x, y: op.target.y }
      return movePane(workspace, pane.id, target, now)
    }
    case 'moveTabToNewColumn':
      return moveTabToNewColumn(
        workspace,
        workspace.panes[op.index]?.id ?? 'missing',
        workspace.panes[op.index]?.notes[op.tab] ?? 'missing',
        now,
      )
    case 'detachTab':
      return moveTabToFloating(
        workspace,
        workspace.panes[op.index]?.id ?? 'missing',
        workspace.panes[op.index]?.notes[op.tab] ?? 'missing',
        { x: op.x, y: op.y },
        now,
      )
    case 'split':
      return setSplitter(workspace, op.handle, op.at, now)
    case 'close':
      return closePane(workspace, workspace.panes[op.index]?.id ?? 'missing', now)
    case 'normalize':
      return normalizeWorkspace(JSON.parse(JSON.stringify(workspace)), now)
  }
}

/**
 * One pane starts the workspace; each tab sent to a column or detached opens
 * one more, and so does floating a pane that was the last docked column, since
 * an empty docked pane takes the column's place.
 */
function paneBoundAt(
  ops: readonly PlacementOp[],
  observations: readonly { value: unknown }[],
  index: number,
): number {
  let opened = 1
  for (let step = 0; step < index; step += 1) {
    const op = ops[step]!
    if (op.kind === 'moveTabToNewColumn' || op.kind === 'detachTab') {
      opened += 1
      continue
    }
    if (op.kind !== 'move' || op.target.kind !== 'floating') continue
    // Floating a pane respawns the docked column only when it was the last one:
    // every earlier observation already passed the thrown check, so this state
    // is a placement view.
    const before = observations[step]!.value as PlacementView
    const source = before.panes[op.index]
    if (before.columns.length === 1 && source !== undefined && source.place.startsWith('col:')) {
      opened += 1
    }
  }
  return opened
}

function moveViolation(
  op: PlacementOp,
  previous: PlacementView,
  next: PlacementView,
): Verdict | undefined {
  if (op.kind !== 'move') return undefined

  const unchanged = () =>
    JSON.stringify(next) === JSON.stringify(previous)
      ? undefined
      : violation('after move', 'a move that cannot happen changed the layout', LAW_PLACEMENT)

  if (op.index >= previous.panes.length) return unchanged()

  const before = previous.panes[op.index]!
  const moved = next.panes[op.index]!

  if (op.target.kind === 'column') {
    const index = op.target.column
    if (index < 0 || index >= previous.columns.length) return unchanged()
    const place = `col:${index}`
    if (before.place === place) return unchanged()

    if (moved.place !== place)
      return violation('after move', 'the pane did not land in the column it was sent to', LAW_PLACEMENT, {
        actual: moved.place,
        expected: place,
      })

    const occupant = previous.panes.findIndex(
      (pane, position) => position !== op.index && pane.place === place,
    )
    if (occupant !== -1) {
      const traded = next.panes[occupant]!
      if (traded.place !== before.place)
        return violation(
          'after move',
          'the pane already in the column did not trade places',
          LAW_PLACEMENT,
          { actual: traded.place, expected: before.place },
        )
      if (JSON.stringify(traded.tabs) !== JSON.stringify(previous.panes[occupant]!.tabs))
        return violation('after move', 'the traded pane lost a tab', LAW_PLACEMENT)
    }
  } else {
    const prefix = `float:${op.target.x},${op.target.y},`
    if (!moved.place.startsWith(prefix))
      return violation('after move', 'the pane did not land where it was dropped', LAW_PLACEMENT, {
        actual: moved.place,
        expected: prefix,
      })

    const top = previous.panes.reduce(
      (highest, pane, index) =>
        index === op.index ? highest : Math.max(highest, floatingZ(pane.place)),
      0,
    )
    if (floatingZ(moved.place) !== top + 1)
      return violation('after move', 'the floating pane did not come to the front', LAW_PLACEMENT)
  }

  if (JSON.stringify(moved.tabs) !== JSON.stringify(before.tabs))
    return violation('after move', 'the moved pane lost a tab', LAW_PLACEMENT)

  if (next.active !== op.index)
    return violation('after move', 'the moved pane is not the active one', LAW_PLACEMENT)

  return undefined
}

/**
 * A tab sent to the right edge opens a column: the source keeps its other tabs
 * (or leaves when it had none) and a pane holding just the sent tab is appended.
 */
function newColumnViolation(
  op: PlacementOp,
  previous: PlacementView,
  next: PlacementView,
): Verdict | undefined {
  if (op.kind !== 'moveTabToNewColumn') return undefined

  const unchanged = () =>
    JSON.stringify(next) === JSON.stringify(previous)
      ? undefined
      : violation(
          'after new column',
          'a tab move that cannot happen changed the layout',
          LAW_PLACEMENT,
        )

  const source = previous.panes[op.index]
  const note = source?.tabs[op.tab]
  if (!source || note === undefined) return unchanged()
  if (previous.columns.length >= MAX_COLUMNS) return unchanged()

  const remaining = source.tabs.filter((id) => id !== note)
  const sourceActive = source.active === note ? neighbour(remaining, op.tab) : source.active

  const survivors: PlacementPane[] = []
  for (let index = 0; index < previous.panes.length; index += 1) {
    const pane = previous.panes[index]!
    if (index === op.index) {
      // A docked source keeps its column even when it has no tabs left (the
      // split is two panes); a floating source goes with its last tab.
      const docked = columnIndex(pane.place) >= 0
      if (remaining.length > 0 || docked) {
        survivors.push({ ...pane, tabs: remaining, active: sourceActive })
      }
      continue
    }
    survivors.push(pane)
  }

  if (next.panes.length !== survivors.length + 1)
    return violation(
      'after new column',
      'the move left a different number of panes',
      LAW_PLACEMENT,
      { actual: next.panes.length, expected: survivors.length + 1 },
    )

  for (let index = 0; index < survivors.length; index += 1) {
    const wanted = survivors[index]!
    const got = next.panes[index]!
    if (JSON.stringify(got) !== JSON.stringify(wanted))
      return violation('after new column', 'a surviving pane changed', LAW_PLACEMENT, {
        actual: got,
        expected: wanted,
      })
  }

  const created = next.panes[next.panes.length - 1]!
  if (JSON.stringify(created.tabs) !== JSON.stringify([note]) || created.active !== note)
    return violation(
      'after new column',
      'the tab did not open the column it was sent to',
      LAW_PLACEMENT,
      { actual: created, expected: { tabs: [note], active: note } },
    )
  if (created.place !== `col:${next.columns.length - 1}`)
    return violation('after new column', 'the new pane lives in no column', LAW_PLACEMENT, {
      actual: created.place,
      expected: `col:${next.columns.length - 1}`,
    })

  if (next.active !== next.panes.length - 1)
    return violation(
      'after new column',
      'the pane that took the tab is not the active one',
      LAW_PLACEMENT,
      { actual: next.active, expected: next.panes.length - 1 },
    )

  return undefined
}

/**
 * A tab dropped on another panel's body leaves its pane as a floating panel at
 * the pointer; a pane that loses its last tab goes away.
 */
function detachViolation(
  op: PlacementOp,
  previous: PlacementView,
  next: PlacementView,
): Verdict | undefined {
  if (op.kind !== 'detachTab') return undefined

  const unchanged = () =>
    JSON.stringify(next) === JSON.stringify(previous)
      ? undefined
      : violation('after detach', 'a detach that cannot happen changed the layout', LAW_PLACEMENT)

  const source = previous.panes[op.index]
  const note = source?.tabs[op.tab]
  if (!source || note === undefined) return unchanged()

  const remaining = source.tabs.filter((id) => id !== note)
  const sourceActive = source.active === note ? neighbour(remaining, op.tab) : source.active
  const dropped = remaining.length === 0 ? columnIndex(source.place) : -1
  // Emptying the last docked column leaves an empty docked pane where the
  // column was, so the notes area never runs out of a place to drop a panel.
  const respawned = dropped >= 0 && previous.columns.length === 1

  const panes: PlacementPane[] = []
  previous.panes.forEach((pane, index) => {
    const moved = columnIndex(pane.place)
    const place = dropped >= 0 && moved > dropped ? `col:${moved - 1}` : pane.place
    if (index === op.index) {
      if (remaining.length > 0) panes.push({ ...pane, tabs: remaining, active: sourceActive, place })
      return
    }
    panes.push({ ...pane, place })
  })

  if (next.panes.length !== panes.length + (respawned ? 2 : 1))
    return violation('after detach', 'the detach left a different number of panes', LAW_PLACEMENT, {
      actual: next.panes.length,
      expected: panes.length + (respawned ? 2 : 1),
    })

  for (let index = 0; index < panes.length; index += 1) {
    const wanted = panes[index]!
    const got = next.panes[index]!
    if (JSON.stringify(got) !== JSON.stringify(wanted))
      return violation('after detach', 'a surviving pane changed', LAW_PLACEMENT, {
        actual: got,
        expected: wanted,
      })
  }

  // The new panel keeps its place at the end of the survivors; the docked pane
  // that replaces the emptied last column follows it.
  const created = next.panes[panes.length]!
  if (JSON.stringify(created.tabs) !== JSON.stringify([note]) || created.active !== note)
    return violation('after detach', 'the detached tab is not alone in its panel', LAW_PLACEMENT, {
      actual: created,
      expected: { tabs: [note], active: note },
    })

  if (respawned) {
    const docked = next.panes[panes.length + 1]!
    if (
      columnIndex(docked.place) !== 0 ||
      docked.tabs.length !== 0 ||
      docked.active !== null
    )
      return violation(
        'after detach',
        'the emptied docked column did not come back empty',
        LAW_PLACEMENT,
        { actual: docked, expected: { place: 'col:0', tabs: [], active: null } },
      )
    if (JSON.stringify(next.columns) !== JSON.stringify([100]))
      return violation('after detach', 'the docked pane did not fill the area', LAW_PLACEMENT, {
        actual: next.columns,
        expected: [100],
      })
  }

  const prefix = `float:${op.x},${op.y},`
  if (!created.place.startsWith(prefix))
    return violation('after detach', 'the panel did not float where the tab was dropped', LAW_PLACEMENT, {
      actual: created.place,
      expected: prefix,
    })
  const top = previous.panes.reduce(
    (highest, pane, index) =>
      index === op.index ? highest : Math.max(highest, floatingZ(pane.place)),
    0,
  )
  // The model stacks the new panel above every pane, including the source that
  // may close with this tab, so its level is above what remains rather than
  // exactly `top + 1`.
  if (floatingZ(created.place) <= top)
    return violation('after detach', 'the detached panel did not come to the front', LAW_PLACEMENT)

  // The detached panel is active whatever follows it; the pane that replaces an
  // emptied last column keeps its place after the panel.
  if (next.active !== panes.length)
    return violation(
      'after detach',
      'the detached panel is not the active one',
      LAW_PLACEMENT,
      { actual: next.active, expected: panes.length },
    )

  return undefined
}

oracleProperty<PlacementHistory, true, PlacementOp[]>({
  id: 'workspace.placement',
  law: {
    statement:
      'For every sequence of opens, pane moves, tabs sent to a new column, detaches, splits, closes and normalizations, the workspace keeps at least one pane and at least one docked column, every column holds exactly one pane and every pane lives in exactly one column or floating place, no two panes share a column or a stacking order, every pane shows one of its own tabs and a note sits in at most one tab of the workspace, the columns stay whole percentages that add up to 100 and respect the minimum, panes appear only where a moved or detached tab opened one, and an operation does exactly what it says: the pane lands where it was sent, a pane already in that column trades places, a tab sent to the right edge opens one column holding just that tab, and a detached tab leaves its pane as a floating panel at the drop point.',
    authority:
      'Decision by santuan (GitHub santuan), 2026-12-10: a column holds one panel and a drop on a taken column trades places, so a user never has to close a panel to make room. Decision of 2026-12-10: the notes area is a dynamic list of columns, and a tab dropped on the right edge opens a new one. Decision of 2026-12-11: only tabs move; a docked panel never drags, and a tab dropped on another panel’s body detaches into a floating panel. src/lib/workspace.ts holds the model; src/lib/workspace.test.ts pins the same rules by example.',
    limits:
      'The oracle judges the pure model only. Floating coordinates are viewport pixels but the model does not bound them; clampFloating and the view own the edges.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: fc.record({
      ops: fc.array(placeOp, { minLength: 1, maxLength: 12 }),
    }),
    runs: 200,
    fixedSeeds: [13, 41],
    states: ['at-max-columns', 'occupied-column-trade', 'detached-tab'],
    bases: 1,
    constructed: [
      {
        name: 'fill-the-columns',
        enters: ['at-max-columns'],
        build: (generated) => ({
          ops: [
            { kind: 'open', note: 'n1' },
            { kind: 'moveTabToNewColumn', index: 0, tab: 0 },
            { kind: 'moveTabToNewColumn', index: 1, tab: 0 },
            { kind: 'moveTabToNewColumn', index: 2, tab: 0 },
            { kind: 'moveTabToNewColumn', index: 3, tab: 0 },
            { kind: 'moveTabToNewColumn', index: 4, tab: 0 },
            ...generated.ops.slice(0, 6),
          ],
        }),
      },
      {
        name: 'trade-an-occupied-column',
        enters: ['occupied-column-trade'],
        build: (generated) => ({
          ops: [
            { kind: 'open', note: 'n1' },
            { kind: 'moveTabToNewColumn', index: 0, tab: 0 },
            { kind: 'move', index: 0, target: { kind: 'column', column: 1 } },
            ...generated.ops.slice(0, 8),
          ],
        }),
      },
      {
        name: 'detach-a-tab',
        enters: ['detached-tab'],
        build: (generated) => ({
          ops: [
            { kind: 'open', note: 'n1' },
            { kind: 'detachTab', index: 0, tab: 0, x: 80, y: 40 },
            ...generated.ops.slice(0, 8),
          ],
        }),
      },
    ],
    fixed: [
      {
        name: 'fill-then-swap',
        history: {
          ops: [
            { kind: 'open', note: 'n1' },
            { kind: 'open', note: 'n2' },
            { kind: 'moveTabToNewColumn', index: 0, tab: 1 },
            { kind: 'move', index: 1, target: { kind: 'column', column: 0 } },
            { kind: 'split', handle: 0, at: 30 },
            { kind: 'move', index: 0, target: { kind: 'floating', x: 640, y: 360 } },
            { kind: 'normalize' },
          ],
        },
      },
      {
        name: 'float-then-reclaim',
        history: {
          ops: [
            { kind: 'open', note: 'n1' },
            { kind: 'move', index: 0, target: { kind: 'floating', x: 40, y: 40 } },
            { kind: 'open', note: 'n2' },
            { kind: 'moveTabToNewColumn', index: 0, tab: 1 },
            { kind: 'move', index: 1, target: { kind: 'floating', x: 300, y: 200 } },
            { kind: 'moveTabToNewColumn', index: 0, tab: 0 },
            { kind: 'normalize' },
          ],
        },
      },
    ],
  },
  resolve: (history) => history.ops,
  model: () => true,
  reached: (ops, trace) => {
    const states = new Set<string>()
    let before: PlacementView | null = null
    for (let index = 0; index < trace.length; index += 1) {
      const value = trace[index]!.value
      if (isThrown(value)) continue
      const after = value as PlacementView
      if (after.columns.length === MAX_COLUMNS) states.add('at-max-columns')
      if (before !== null) {
        const op = ops[index - 1]!
        if (op.kind === 'detachTab') states.add('detached-tab')
        if (op.kind === 'move' && op.target.kind === 'column') {
          const place = `col:${op.target.column}`
          const occupant = before.panes.findIndex((pane) => pane.place === place)
          if (occupant !== -1 && occupant !== op.index) states.add('occupied-column-trade')
        }
      }
      before = after
    }
    return states
  },
  driver: (ops, observe) => {
    let workspace = createWorkspace(1000)
    observe('initial', placementView(workspace))
    ops.forEach((op, index) => {
      try {
        workspace = applyPlacementOp(workspace, op, 2000 + index)
        observe(`step ${index + 1}`, placementView(workspace))
      } catch (error) {
        observe(`step ${index + 1}`, thrown(error))
      }
    })
  },
  check: (ops, observations) => {
    for (let index = 0; index < observations.length; index += 1) {
      const observation = observations[index]!
      if (isThrown(observation.value))
        return violation(
          observation.checkpoint,
          `production threw: ${observation.value.threw}`,
          LAW_PLACEMENT,
        )
      const broken = placementViolation(observation, paneBoundAt(ops, observations, index))
      if (broken) return broken
      if (index === 0) continue
      const previous = observations[index - 1]!.value as PlacementView
      const after =
        moveViolation(ops[index - 1]!, previous, observation.value as PlacementView) ??
        newColumnViolation(ops[index - 1]!, previous, observation.value as PlacementView) ??
        detachViolation(ops[index - 1]!, previous, observation.value as PlacementView)
      if (after) return after
    }
    return pass
  },
  calibrations: [
    {
      name: 'the move is ignored',
      law: LAW_PLACEMENT,
      difference: 'did not land in the column',
      history: { fixed: 'fill-then-swap' },
      corrupt: (trace) =>
        trace.map((observation, index) =>
          index === 4
            ? { checkpoint: observation.checkpoint, value: trace[3]!.value }
            : observation,
        ),
    },
    {
      name: 'the columns stop adding up',
      law: LAW_PLACEMENT,
      difference: 'do not add up to 100',
      history: { fixed: 'fill-then-swap' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 5) return observation
          const state = observation.value as PlacementView
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              columns: state.columns.map((width, position) =>
                position === 0 ? width + 3 : width,
              ),
            },
          }
        }),
    },
    {
      name: 'the tab did not open the column',
      law: LAW_PLACEMENT,
      difference: 'did not open the column',
      history: { fixed: 'fill-then-swap' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 3) return observation
          const state = observation.value as PlacementView
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              panes: state.panes.map((pane, position) =>
                position === state.panes.length - 1
                  ? { ...pane, tabs: [], active: null }
                  : pane,
              ),
            },
          }
        }),
    },
  ],
})

// ---------------------------------------------------------------------------
// 5. The boundary between two columns is the width before it
// ---------------------------------------------------------------------------

const LAW_BOUNDARY = 'the boundary after a handle is the width before the next column'

type BoundaryCase = { widths: number[]; handle: number }
type BoundaryPlan = { columns: Columns; handle: number }

function boundaryPlan(c: BoundaryCase): BoundaryPlan {
  return {
    columns: c.widths.map((width, index) => ({ id: `c${index}`, width })),
    handle: c.handle,
  }
}

oracleProperty<BoundaryCase, true, BoundaryPlan>({
  id: 'workspace.boundaries',
  law: {
    statement:
      'For every column list and handle, the boundary after that handle is the sum of the widths of the columns up to and including it: 0 before the first column, the whole width at or past the last one, and never more than the columns hold.',
    authority:
      'Decision of 2026-12-10: the notes area is a list of columns with a splitter between each pair; src/components/splitter.tsx keeps the drag in view state and the owner turns it into widths. src/lib/workspace.ts owns the boundary arithmetic the view calls.',
    limits:
      'The oracle judges the pure boundary arithmetic. It does not judge the pointer geometry that produced the handle position, nor the DOM measurement of the splitter.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: fc.record({
      widths: fc.array(fc.integer({ min: MIN_COLUMN, max: 100 }), {
        minLength: 1,
        maxLength: MAX_COLUMNS,
      }),
      handle: fc.integer({ min: -1, max: MAX_COLUMNS + 1 }),
    }),
    runs: 200,
    fixedSeeds: [31],
    states: ['first-handle', 'last-handle', 'past-the-last', 'before-the-first'],
    bases: 1,
    constructed: [
      {
        name: 'first-handle',
        enters: ['first-handle'],
        build: () => ({ widths: [40, 60], handle: 0 }),
      },
      {
        name: 'last-handle',
        enters: ['last-handle'],
        build: () => ({ widths: [40, 60], handle: 1 }),
      },
      {
        name: 'past-the-last',
        enters: ['past-the-last'],
        build: () => ({ widths: [40, 60], handle: 2 }),
      },
      {
        name: 'before-the-first',
        enters: ['before-the-first'],
        build: () => ({ widths: [40, 60], handle: -1 }),
      },
    ],
    fixed: [{ name: 'two-columns', history: { widths: [40, 60], handle: 0 } }],
  },
  resolve: boundaryPlan,
  model: () => true,
  reached: (plan) => {
    if (plan.handle < 0) return ['before-the-first']
    if (plan.handle >= plan.columns.length) return ['past-the-last']
    if (plan.handle === plan.columns.length - 1) return ['last-handle']
    if (plan.handle === 0) return ['first-handle']
    return []
  },
  driver: (plan, observe) => {
    try {
      observe('boundary', boundaryPosition(plan.columns, plan.handle))
    } catch (error) {
      observe('boundary', thrown(error))
    }
  },
  check: (plan, observations) => {
    const observed = observations[0]!.value
    if (isThrown(observed))
      return violation(
        observations[0]!.checkpoint,
        `production threw: ${observed.threw}`,
        LAW_BOUNDARY,
      )
    const widths = plan.columns.map((column) => column.width)
    const end = Math.max(0, Math.min(plan.handle + 1, widths.length))
    const expected = widths.slice(0, end).reduce((sum, width) => sum + width, 0)
    if (observed !== expected)
      return violation(
        observations[0]!.checkpoint,
        'the boundary is not the widths before the next column',
        LAW_BOUNDARY,
        { actual: observed, expected },
      )
    return pass
  },
  calibrations: [
    {
      name: 'the boundary skips the first column',
      law: LAW_BOUNDARY,
      difference: 'not the widths before the next column',
      history: { fixed: 'two-columns' },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: (observation.value as number) - 40,
        })),
    },
  ],
})

// ---------------------------------------------------------------------------
// 6. The previewed new column is the one that is born
// ---------------------------------------------------------------------------

const LAW_NEW_COLUMN = 'the previewed new column is the one that is born'

type NewColumnCase = { widths: number[] }
type NewColumnPlan = { workspace: Workspace }

function newColumnWorkspace(widths: number[]): Workspace {
  return {
    id: 'workspace',
    activePaneId: 'p0',
    sidebar: 320,
    updatedAt: 1000,
    columns: widths.map((width, index) => ({ id: `c${index}`, width })),
    panes: widths.map((_, index) => ({
      id: `p${index}`,
      notes: index === 0 ? ['n1'] : [],
      activeNoteId: index === 0 ? 'n1' : null,
      placement: { kind: 'column', columnId: `c${index}` },
    })),
  }
}

oracleProperty<NewColumnCase, true, NewColumnPlan>({
  id: 'workspace.new-column-width',
  law: {
    statement:
      'For every docked layout, the width `newColumnWidth` previews is exactly the width a new right-edge column takes when the first pane sends its tab there, is a whole share at least the minimum, and is 0 exactly when no column can be born.',
    authority:
      'Decision of 2026-12-10: a tab dropped on the right edge opens a column, and the view previews its share with `.drop-ghost`; src/components/note-panes.tsx calls `newColumnWidth` and `src/lib/workspace.ts` births the column with `moveTabToNewColumn`.',
    limits:
      'The oracle judges the pure model only. The pointer zone that offers the drop and the stylesheet of the ghost are not judged.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: fc.record({
      widths: fc.array(fc.integer({ min: MIN_COLUMN, max: 100 }), {
        minLength: 1,
        maxLength: MAX_COLUMNS,
      }),
    }),
    runs: 200,
    fixedSeeds: [47],
    states: ['below-the-bound', 'at-the-bound'],
    bases: 1,
    constructed: [
      {
        name: 'below-the-bound',
        enters: ['below-the-bound'],
        build: () => ({ widths: [50, 50] }),
      },
      {
        name: 'at-the-bound',
        enters: ['at-the-bound'],
        build: () => ({ widths: [17, 17, 17, 17, 16, 16] }),
      },
    ],
    fixed: [{ name: 'two-columns', history: { widths: [60, 40] } }],
  },
  resolve: (history) => ({ workspace: newColumnWorkspace(history.widths) }),
  model: () => true,
  reached: (plan) =>
    plan.workspace.columns.length >= MAX_COLUMNS ? ['at-the-bound'] : ['below-the-bound'],
  driver: (plan, observe) => {
    observe('before', placementView(plan.workspace))
    try {
      observe('preview', newColumnWidth(plan.workspace.columns))
    } catch (error) {
      observe('preview', thrown(error))
    }
    try {
      const born = moveTabToNewColumn(
        plan.workspace,
        plan.workspace.panes[0]!.id,
        'n1',
        3000,
      )
      observe('born', placementView(born))
    } catch (error) {
      observe('born', thrown(error))
    }
  },
  check: (plan, observations) => {
    const before = observations[0]!.value as PlacementView
    const preview = observations[1]!.value
    const born = observations[2]!.value
    for (const [checkpoint, value] of [
      ['preview', preview],
      ['born', born],
    ] as const) {
      if (isThrown(value))
        return violation(checkpoint, `production threw: ${value.threw}`, LAW_NEW_COLUMN)
    }
    const after = born as PlacementView
    const width = preview as number

    if (width !== 0) {
      if (!Number.isInteger(width) || width < MIN_COLUMN)
        return violation('preview', 'the preview is not a usable share', LAW_NEW_COLUMN, {
          actual: width,
        })
      if (after.columns.length !== before.columns.length + 1)
        return violation('born', 'the previewed column was not born', LAW_NEW_COLUMN, {
          actual: after.columns.length,
          expected: before.columns.length + 1,
        })
      if (after.columns[after.columns.length - 1] !== width)
        return violation('born', 'the born column does not match the preview', LAW_NEW_COLUMN, {
          actual: after.columns[after.columns.length - 1],
          expected: width,
        })
      const total = after.columns.reduce((sum, value) => sum + value, 0)
      if (total !== 100)
        return violation('born', 'the columns do not add up to 100', LAW_NEW_COLUMN, {
          actual: after.columns,
        })
      return pass
    }

    return (
      sameNewPaneView(
        'born',
        'the preview refused a column that was born',
        before,
        after,
      ) ?? pass
    )
  },
  calibrations: [
    {
      name: 'a preview one wider than the column',
      law: LAW_NEW_COLUMN,
      difference: 'does not match the preview',
      history: { constructed: 'below-the-bound' },
      corrupt: (trace) =>
        trace.map((observation, index) =>
          index === 1
            ? {
                checkpoint: observation.checkpoint,
                value: (observation.value as number) + 1,
              }
            : observation,
        ),
    },
    {
      name: 'a preview that promises a column at the bound',
      law: LAW_NEW_COLUMN,
      difference: 'was not born',
      history: { constructed: 'at-the-bound' },
      corrupt: (trace) =>
        trace.map((observation, index) =>
          index === 1
            ? { checkpoint: observation.checkpoint, value: 30 }
            : observation,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// 7. Opening in a new pane is a move, not a clone
// ---------------------------------------------------------------------------

const LAW_NEW_PANE = 'opening in a new pane is a move, not a clone'

type OpenCase = { kind: 'closed' | 'open' | 'at-bound' }
type OpenPlan = { workspace: Workspace; note: string }

function sixColumnWorkspace(): Workspace {
  const widths = [17, 17, 17, 17, 16, 16]
  return {
    id: 'workspace',
    activePaneId: 'p0',
    sidebar: 320,
    updatedAt: 1000,
    columns: widths.map((width, index) => ({ id: `c${index}`, width })),
    panes: widths.map((_, index) => ({
      id: `p${index}`,
      notes: [],
      activeNoteId: null,
      placement: { kind: 'column', columnId: `c${index}` },
    })),
  }
}

function openPlan(kind: OpenCase['kind']): OpenPlan {
  const base = createWorkspace(1000)
  const firstPane = base.panes[0]!.id

  if (kind === 'at-bound') {
    return { workspace: sixColumnWorkspace(), note: 'n1' }
  }

  const one = openNoteIn(base, firstPane, 'n1', 1001)
  if (kind === 'closed') return { workspace: one, note: 'n2' }

  const two = openNoteIn(one, firstPane, 'n2', 1002)
  return { workspace: moveTabToNewColumn(two, firstPane, 'n2', 1003), note: 'n1' }
}

function sameNewPaneView(
  checkpoint: string,
  difference: string,
  expected: PlacementView,
  actual: PlacementView,
): Verdict | undefined {
  if (JSON.stringify(expected) !== JSON.stringify(actual))
    return violation(checkpoint, difference, LAW_NEW_PANE, { actual, expected })
  return undefined
}

oracleProperty<OpenCase, true, OpenPlan>({
  id: 'workspace.open-in-new-pane',
  law: {
    statement:
      'For every workspace and note, opening that note in a new pane either appends one column holding just the note and makes it active, or, when the note was already open, moves it there and takes it out of its old pane (closing that pane when it was floating and lost its last tab), or, at the column bound, changes nothing; every other tab, pane and column stays where it was, and the note is never open twice.',
    authority:
      'AGENTS.md row-menu rule (2026-12-12 user request): "Open in a new pane" opens a new column and moves the note instead of cloning it when it is already open. src/lib/workspace.ts owns `openNoteInNewPane` over `bornColumn`; src/lib/workspace.test.ts pins the same cases by example.',
    limits:
      'The oracle judges the pure model only. The row menu that calls it, the dialog and the DOM are not judged here.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: fc.record({ kind: fc.constantFrom('closed', 'open', 'at-bound') }),
    runs: 200,
    fixedSeeds: [37],
    states: ['closed-note', 'already-open', 'at-column-bound'],
    bases: 1,
    constructed: [
      {
        name: 'a-closed-note',
        enters: ['closed-note'],
        build: () => ({ kind: 'closed' }),
      },
      {
        name: 'an-open-note',
        enters: ['already-open'],
        build: () => ({ kind: 'open' }),
      },
      {
        name: 'at-the-column-bound',
        enters: ['at-column-bound'],
        build: () => ({ kind: 'at-bound' }),
      },
    ],
    fixed: [{ name: 'closed', history: { kind: 'closed' } }],
  },
  resolve: (history) => openPlan(history.kind),
  model: () => true,
  reached: (plan) => {
    const states = new Set<string>()
    if (plan.workspace.columns.length >= MAX_COLUMNS) states.add('at-column-bound')
    if (plan.workspace.panes.some((pane) => pane.notes.includes(plan.note))) {
      states.add('already-open')
    } else {
      states.add('closed-note')
    }
    return states
  },
  driver: (plan, observe) => {
    observe('before', placementView(plan.workspace))
    try {
      observe('opened', placementView(openNoteInNewPane(plan.workspace, plan.note, 3000)))
    } catch (error) {
      observe('opened', thrown(error))
    }
  },
  check: (plan, observations) => {
    const before = observations[0]!.value as PlacementView
    const observed = observations[1]!.value
    if (isThrown(observed))
      return violation(
        observations[1]!.checkpoint,
        `production threw: ${observed.threw}`,
        LAW_NEW_PANE,
      )
    const after = observed as PlacementView
    const widths = after.columns
    if (
      widths.length > MAX_COLUMNS ||
      widths.reduce((sum, width) => sum + width, 0) !== 100 ||
      widths.some((width) => !Number.isInteger(width) || width < MIN_COLUMN)
    )
      return violation('after open in a new pane', 'the columns broke their bounds', LAW_NEW_PANE, {
        actual: widths,
      })

    const note = plan.note
    const owner = before.panes.findIndex((pane) => pane.tabs.includes(note))

    if (before.columns.length >= MAX_COLUMNS)
      return (
        sameNewPaneView(
          'after open in a new pane',
          'changed a layout at the bound',
          before,
          after,
        ) ?? pass
      )

    const panes: PlacementPane[] = []
    before.panes.forEach((pane, index) => {
      if (index !== owner) {
        panes.push(pane)
        return
      }
      const at = pane.tabs.indexOf(note)
      const remaining = pane.tabs.filter((id) => id !== note)
      if (remaining.length === 0 && pane.place.startsWith('float:')) return
      panes.push({
        ...pane,
        tabs: remaining,
        active:
          pane.active === note ? remaining[at] ?? remaining[at - 1] ?? null : pane.active,
      })
    })
    panes.push({ tabs: [note], active: note, place: `col:${before.columns.length}` })

    if (JSON.stringify(after.panes) !== JSON.stringify(panes))
      return violation(
        'after open in a new pane',
        'the note was not moved into a pane of its own',
        LAW_NEW_PANE,
        { actual: after.panes, expected: panes },
      )
    if (after.active !== panes.length - 1)
      return violation(
        'after open in a new pane',
        'the new pane is not the active one',
        LAW_NEW_PANE,
        { actual: after.active, expected: panes.length - 1 },
      )
    if (after.columns.length !== before.columns.length + 1)
      return violation(
        'after open in a new pane',
        'the new pane did not open exactly one column',
        LAW_NEW_PANE,
        { actual: after.columns.length, expected: before.columns.length + 1 },
      )
    return pass
  },
  calibrations: [
    {
      name: 'a clone that keeps the old tab',
      law: LAW_NEW_PANE,
      difference: 'not moved into a pane of its own',
      history: { constructed: 'an-open-note' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const state = observation.value as PlacementView
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              panes: state.panes.map((pane, position) =>
                position === 0
                  ? { ...pane, tabs: [...pane.tabs, 'n1'], active: 'n1' }
                  : pane,
              ),
            },
          }
        }),
    },
    {
      name: 'a change at the column bound',
      law: LAW_NEW_PANE,
      difference: 'changed a layout at the bound',
      history: { constructed: 'at-the-column-bound' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const state = observation.value as PlacementView
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              panes: state.panes.map((pane, position) =>
                position === 0
                  ? { ...pane, tabs: ['n1'], active: 'n1' }
                  : pane,
              ),
            },
          }
        }),
    },
    {
      name: 'a new pane that is not active',
      law: LAW_NEW_PANE,
      difference: 'not the active one',
      history: { constructed: 'a-closed-note' },
      corrupt: (trace) =>
        trace.map((observation, index) =>
          index === 1
            ? {
                checkpoint: observation.checkpoint,
                value: { ...(observation.value as PlacementView), active: 0 },
              }
            : observation,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// 8. A floating pane keeps its size and returns to it
// ---------------------------------------------------------------------------

const LAW_FLOAT_SIZE = 'a floating pane keeps its size and returns to it'

type FloatPaneView = {
  tabs: string[]
  active: string | null
  place: string
  width: number | null
  height: number | null
  minimized: boolean
  lastWidth: number | null
  lastHeight: number | null
}

type FloatView = { panes: FloatPaneView[]; active: number; columns: number[] }

function isFloatPlace(place: string): boolean {
  return /^float:-?[\d.]+,-?[\d.]+$/.test(place)
}

function floatView(workspace: Workspace): FloatView {
  return {
    panes: workspace.panes.map((pane) => {
      const placement = pane.placement
      return {
        tabs: [...pane.notes],
        active: pane.activeNoteId,
        place:
          placement.kind === 'floating'
            ? `float:${placement.x},${placement.y}`
            : placeLabel(placement, workspace.columns),
        width: placement.kind === 'floating' ? placement.width : null,
        height: placement.kind === 'floating' ? placement.height : null,
        minimized: placement.kind === 'floating' && placement.minimized === true,
        lastWidth: pane.lastFloat?.width ?? null,
        lastHeight: pane.lastFloat?.height ?? null,
      }
    }),
    active: workspace.panes.findIndex((pane) => pane.id === workspace.activePaneId),
    columns: workspace.columns.map((column) => column.width),
  }
}

function floatSeed(): Workspace {
  const empty = createWorkspace(1000)
  const first = empty.panes[0]!.id
  const one = openNoteIn(empty, first, 'n1', 1001)
  const two = openNoteIn(one, first, 'n2', 1002)
  const split = moveTabToNewColumn(two, first, 'n2', 1003)
  return movePane(split, split.panes[1]!.id, { kind: 'floating', x: 24, y: 24 }, 1004)
}

type FloatOp =
  | { kind: 'resize'; pane: number; width: number; height: number }
  | { kind: 'minimize'; pane: number; minimized: boolean; x: number; y: number }
  | { kind: 'dock'; pane: number; after: number }
  | { kind: 'float'; pane: number; x: number; y: number }
  | {
      kind: 'floatSized'
      pane: number
      x: number
      y: number
      width: number
      height: number
    }

const floatOp: fc.Arbitrary<FloatOp> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('resize' as const),
      pane: fc.integer({ min: 0, max: 2 }),
      width: fc.integer({ min: 0, max: 900 }),
      height: fc.integer({ min: 0, max: 700 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('minimize' as const),
      pane: fc.integer({ min: 0, max: 2 }),
      minimized: fc.boolean(),
      x: fc.integer({ min: 0, max: 900 }),
      y: fc.integer({ min: 0, max: 700 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('dock' as const),
      pane: fc.integer({ min: 0, max: 2 }),
      after: fc.integer({ min: -1, max: 1 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('float' as const),
      pane: fc.integer({ min: 0, max: 2 }),
      x: fc.integer({ min: -100, max: 800 }),
      y: fc.integer({ min: -100, max: 600 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('floatSized' as const),
      pane: fc.integer({ min: 0, max: 2 }),
      x: fc.integer({ min: -100, max: 800 }),
      y: fc.integer({ min: -100, max: 600 }),
      width: fc.integer({ min: 0, max: 900 }),
      height: fc.integer({ min: 0, max: 700 }),
    }),
  },
)

function applyFloatOp(workspace: Workspace, op: FloatOp, now: number): Workspace {
  const paneId = (index: number) => workspace.panes[index]?.id ?? 'missing'
  switch (op.kind) {
    case 'resize':
      return resizeFloating(workspace, paneId(op.pane), { width: op.width, height: op.height }, now)
    case 'minimize':
      return op.minimized
        ? minimizeFloating(workspace, paneId(op.pane), { x: op.x, y: op.y }, now)
        : restoreFloating(workspace, paneId(op.pane), { x: op.x, y: op.y }, now)
    case 'dock':
      return dockPane(
        workspace,
        paneId(op.pane),
        op.after >= 0 ? workspace.columns[op.after]?.id ?? null : null,
        now,
      )
    case 'float':
      return movePane(workspace, paneId(op.pane), { kind: 'floating', x: op.x, y: op.y }, now)
    case 'floatSized':
      return movePane(
        workspace,
        paneId(op.pane),
        { kind: 'floating', x: op.x, y: op.y, width: op.width, height: op.height },
        now,
      )
  }
}

function floatInvariantViolation(observation: Observation): Verdict | undefined {
  const state = observation.value as FloatView
  if (state.panes.length === 0)
    return violation(observation.checkpoint, 'the workspace lost every pane', LAW_FLOAT_SIZE)
  if (state.columns.length === 0)
    return violation(
      observation.checkpoint,
      'the notes area lost its docked column',
      LAW_FLOAT_SIZE,
      { actual: 0, expected: 'at least one docked column' },
    )
  if (state.active < 0 || state.active >= state.panes.length)
    return violation(observation.checkpoint, 'the active pane does not exist', LAW_FLOAT_SIZE)

  for (const pane of state.panes) {
    if (pane.active === null) {
      if (pane.tabs.length !== 0)
        return violation(observation.checkpoint, 'a pane with tabs has no active tab', LAW_FLOAT_SIZE)
    } else if (!pane.tabs.includes(pane.active)) {
      return violation(
        observation.checkpoint,
        'the active note is not one of its pane tabs',
        LAW_FLOAT_SIZE,
      )
    }
    if ((pane.width === null) !== (pane.height === null))
      return violation(observation.checkpoint, 'a pane has half a size', LAW_FLOAT_SIZE)
    if (pane.width !== null) {
      if (
        !Number.isInteger(pane.width) ||
        !Number.isInteger(pane.height) ||
        pane.width < MIN_FLOAT.width ||
        pane.height! < MIN_FLOAT.height
      )
        return violation(
          observation.checkpoint,
          'a floating pane broke the minimum size',
          LAW_FLOAT_SIZE,
          { actual: { width: pane.width, height: pane.height } },
        )
    } else if (pane.minimized) {
      return violation(
        observation.checkpoint,
        'a docked pane is minimized',
        LAW_FLOAT_SIZE,
      )
    }
    if (
      pane.lastWidth !== null &&
      (!Number.isInteger(pane.lastWidth) ||
        !Number.isInteger(pane.lastHeight) ||
        pane.lastWidth < MIN_FLOAT.width ||
        pane.lastHeight! < MIN_FLOAT.height)
    )
      return violation(observation.checkpoint, 'a stored size broke the minimum', LAW_FLOAT_SIZE)
  }

  const open = state.panes.flatMap((pane) => pane.tabs)
  if (new Set(open).size !== open.length)
    return violation(observation.checkpoint, 'a note is open in more than one tab', LAW_FLOAT_SIZE)

  if (state.columns.length > MAX_COLUMNS)
    return violation(observation.checkpoint, 'more columns than the bound', LAW_FLOAT_SIZE)
  const total = state.columns.reduce((sum, width) => sum + width, 0)
  if (state.columns.length > 0 && total !== 100)
    return violation(observation.checkpoint, 'the columns do not add up to 100', LAW_FLOAT_SIZE)
  if (state.columns.some((width) => !Number.isInteger(width) || width < MIN_COLUMN))
    return violation(observation.checkpoint, 'a column broke the minimum', LAW_FLOAT_SIZE)

  const places = state.panes.map((pane) => pane.place)
  const unknown = places.find(
    (place) =>
      !isFloatPlace(place) &&
      (columnIndex(place) < 0 || columnIndex(place) >= state.columns.length),
  )
  if (unknown !== undefined)
    return violation(observation.checkpoint, 'a pane lives in no known place', LAW_FLOAT_SIZE)
  const docked = places.map(columnIndex).filter((index) => index >= 0)
  if (new Set(docked).size !== docked.length)
    return violation(observation.checkpoint, 'two panes share one column', LAW_FLOAT_SIZE)
  for (let index = 0; index < state.columns.length; index += 1) {
    if (!docked.includes(index))
      return violation(observation.checkpoint, 'a column holds no pane', LAW_FLOAT_SIZE)
  }
  return undefined
}

function sameFloatView(
  checkpoint: string,
  difference: string,
  expected: FloatView,
  actual: FloatView,
): Verdict | undefined {
  if (JSON.stringify(expected) === JSON.stringify(actual)) return undefined
  return violation(checkpoint, difference, LAW_FLOAT_SIZE, { actual, expected })
}

function sameFloatPanes(
  checkpoint: string,
  difference: string,
  expected: FloatPaneView[],
  expectedActive: number,
  actual: FloatView,
): Verdict | undefined {
  if (
    JSON.stringify(expected) !== JSON.stringify(actual.panes) ||
    expectedActive !== actual.active
  )
    return violation(checkpoint, difference, LAW_FLOAT_SIZE, {
      actual: { panes: actual.panes, active: actual.active },
      expected: { panes: expected, active: expectedActive },
    })
  return undefined
}

function unchangedFloat(kind: string, before: FloatView, after: FloatView): Verdict | undefined {
  return sameFloatView(
    `after ${kind}`,
    `a ${kind} that cannot happen changed the layout`,
    before,
    after,
  )
}

/** The size-and-place effect shared by a plain float and a sized one. */
function floatEffect(
  paneIndex: number,
  x: number,
  y: number,
  width: number,
  height: number,
  before: FloatView,
  after: FloatView,
): Verdict | undefined {
  const pane = before.panes[paneIndex]
  if (!pane) return unchangedFloat('float', before, after)
  const wasFloating = pane.width !== null
  const dropped = wasFloating ? -1 : columnIndex(pane.place)
  // Floating the last docked pane leaves an empty docked pane where its column
  // was, so the notes area always keeps a column to dock a panel on.
  const respawned = dropped >= 0 && before.columns.length === 1
  const shifted = (place: string): string => {
    const index = columnIndex(place)
    return dropped >= 0 && index > dropped ? `col:${index - 1}` : place
  }
  const panes = before.panes.map((candidate, index) =>
    index === paneIndex
      ? {
          ...candidate,
          place: `float:${x},${y}`,
          width,
          height,
          minimized: wasFloating ? candidate.minimized : false,
          lastWidth: width,
          lastHeight: height,
        }
      : { ...candidate, place: shifted(candidate.place) },
  )
  if (respawned) {
    panes.push({
      tabs: [],
      active: null,
      place: 'col:0',
      width: null,
      height: null,
      minimized: false,
      lastWidth: null,
      lastHeight: null,
    })
  }
  if (wasFloating) {
    if (JSON.stringify(after.columns) !== JSON.stringify(before.columns))
      return violation('after float', 'floating a panel changed the columns', LAW_FLOAT_SIZE)
  } else if (respawned) {
    if (JSON.stringify(after.columns) !== JSON.stringify([100]))
      return violation('after float', 'the docked column did not fill the area', LAW_FLOAT_SIZE, {
        actual: after.columns,
        expected: [100],
      })
  } else if (after.columns.length !== before.columns.length - 1) {
    return violation('after float', 'the emptied column stayed behind', LAW_FLOAT_SIZE, {
      actual: after.columns.length,
      expected: before.columns.length - 1,
    })
  }
  return sameFloatPanes(
    'after float',
    'the floated pane has the wrong size',
    panes,
    paneIndex,
    after,
  )
}

function floatOpViolation(
  op: FloatOp,
  before: FloatView,
  after: FloatView,
): Verdict | undefined {
  const pane = before.panes[op.pane]
  switch (op.kind) {
    case 'resize': {
      if (
        !pane ||
        pane.width === null ||
        !Number.isFinite(op.width) ||
        !Number.isFinite(op.height)
      )
        return unchangedFloat('resize', before, after)
      const width = Math.max(MIN_FLOAT.width, Math.round(op.width))
      const height = Math.max(MIN_FLOAT.height, Math.round(op.height))
      const expected: FloatView = {
        ...before,
        panes: before.panes.map((candidate, index) =>
          index === op.pane
            ? { ...candidate, width, height, lastWidth: width, lastHeight: height }
            : candidate,
        ),
      }
      return sameFloatView('after resize', 'the resize did not set the pane size', expected, after)
    }
    case 'minimize': {
      const place = `float:${op.x},${op.y}`
      if (!pane || pane.width === null) return unchangedFloat('minimize', before, after)
      if (pane.minimized === op.minimized && pane.place === place)
        return unchangedFloat('minimize', before, after)
      const expected: FloatView = {
        ...before,
        panes: before.panes.map((candidate, index) =>
          index === op.pane ? { ...candidate, place, minimized: op.minimized } : candidate,
        ),
      }
      return sameFloatView(
        'after minimize',
        'a minimize changed more than the flag and the place',
        expected,
        after,
      )
    }
    case 'dock': {
      if (!pane || pane.width === null) return unchangedFloat('dock', before, after)
      // A docked pane with no tab is a free slot: the panel fills it instead of
      // opening another column beside it.
      const slotIndex =
        op.after >= 0
          ? before.panes.findIndex(
              (candidate) =>
                candidate.place === `col:${op.after}` && candidate.tabs.length === 0,
            )
          : -1
      if (slotIndex !== -1) {
        if (JSON.stringify(after.columns) !== JSON.stringify(before.columns))
          return violation(
            'after dock',
            'filling a free docked pane changed the columns',
            LAW_FLOAT_SIZE,
            { actual: after.columns, expected: before.columns },
          )
        const panes = before.panes
          .map((candidate, index) =>
            index === slotIndex && pane.tabs.length > 0
              ? {
                  ...candidate,
                  tabs: [...candidate.tabs, ...pane.tabs],
                  active: pane.active ?? candidate.active,
                }
              : candidate,
          )
          .filter((_, index) => index !== op.pane)
        const expectedActive =
          pane.tabs.length > 0
            ? panes.findIndex((candidate) => candidate.place === `col:${op.after}`)
            : before.active === op.pane
              ? 0
              : before.active > op.pane
                ? before.active - 1
                : before.active
        return sameFloatPanes(
          'after dock',
          'docking onto the free docked pane did not fill it',
          panes,
          expectedActive,
          after,
        )
      }
      if (before.columns.length >= MAX_COLUMNS) return unchangedFloat('dock', before, after)
      const at =
        op.after >= 0 && op.after < before.columns.length
          ? op.after + 1
          : before.columns.length
      const slide = (place: string): string => {
        const index = columnIndex(place)
        return index >= at ? `col:${index + 1}` : place
      }
      const panes = before.panes.map((candidate, index) =>
        index === op.pane
          ? {
              ...candidate,
              place: `col:${at}`,
              width: null,
              height: null,
              minimized: false,
              lastWidth: candidate.width,
              lastHeight: candidate.height,
            }
          : { ...candidate, place: isFloatPlace(candidate.place) ? candidate.place : slide(candidate.place) },
      )
      if (after.columns.length !== before.columns.length + 1)
        return violation('after dock', 'the dock did not open its column', LAW_FLOAT_SIZE, {
          actual: after.columns.length,
          expected: before.columns.length + 1,
        })
      return sameFloatPanes(
        'after dock',
        'the dock lost the floating size',
        panes,
        op.pane,
        after,
      )
    }
    case 'float': {
      if (!pane) return unchangedFloat('float', before, after)
      const wasFloating = pane.width !== null
      const width = wasFloating ? pane.width! : pane.lastWidth ?? DEFAULT_FLOAT.width
      const height = wasFloating ? pane.height! : pane.lastHeight ?? DEFAULT_FLOAT.height
      return floatEffect(op.pane, op.x, op.y, width, height, before, after)
    }
    case 'floatSized': {
      if (!pane) return unchangedFloat('float', before, after)
      return floatEffect(
        op.pane,
        op.x,
        op.y,
        Math.max(MIN_FLOAT.width, Math.round(op.width)),
        Math.max(MIN_FLOAT.height, Math.round(op.height)),
        before,
        after,
      )
    }
  }
}

oracleProperty<{ ops: FloatOp[] }, true, FloatOp[]>({
  id: 'workspace.float-size',
  law: {
    statement:
      'For every sequence of resizing, minimizing, docking and floating, a floating pane keeps the size it was resized to (rounded and at least the minimum), collapsing and restoring write the given place and toggle only the flag, docking stores the floating size as the last float and drops the flag, floating a docked pane returns exactly that stored size (or the default when it never floated), floating the last docked pane leaves an empty docked column behind, and nothing changes a tab, a pane it was not aimed at, or the column sum.',
    authority:
      'Decision of 2026-12-11: a floating panel keeps its own size, remembers it while docked, and returns to it; the minimum keeps the header reachable. Decision of 2026-12-13: the bar place arrives from the view through minimizeFloating and restoreFloating, so this law no longer owns where the bar lands. src/lib/workspace.ts owns resizeFloating, minimizeFloating and lastFloat; src/lib/workspace.test.ts pins the same cases by example.',
    limits:
      'The oracle judges the pure model only. The pointer geometry of the resize handle, the viewport clamp and the measured DOM are not judged here. After a dock or float it checks the column count — one docked column always stays — and the invariants, not the exact refit proportions.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: fc.record({ ops: fc.array(floatOp, { minLength: 1, maxLength: 12 }) }),
    runs: 200,
    fixedSeeds: [43, 59],
    states: ['resized', 'minimized', 'docked', 'refloated'],
    bases: 1,
    constructed: [
      {
        name: 'resize-the-panel',
        enters: ['resized'],
        build: (generated) => ({
          ops: [
            { kind: 'resize', pane: 1, width: 600, height: 420 },
            ...generated.ops.slice(0, 8),
          ],
        }),
      },
      {
        name: 'minimize-the-panel',
        enters: ['minimized'],
        build: (generated) => ({
          ops: [{ kind: 'minimize', pane: 1, minimized: true, x: 60, y: 60 }, ...generated.ops.slice(0, 8)],
        }),
      },
      {
        name: 'dock-the-panel',
        enters: ['docked'],
        build: (generated) => ({
          ops: [{ kind: 'dock', pane: 1, after: 0 }, ...generated.ops.slice(0, 8)],
        }),
      },
      {
        name: 'round-trip',
        enters: ['refloated'],
        build: (generated) => ({
          ops: [
            { kind: 'resize', pane: 1, width: 600, height: 420 },
            { kind: 'dock', pane: 1, after: 0 },
            { kind: 'float', pane: 1, x: 60, y: 60 },
            ...generated.ops.slice(0, 8),
          ],
        }),
      },
      {
        name: 'float-with-a-size',
        enters: ['refloated'],
        build: (generated) => ({
          ops: [
            { kind: 'floatSized', pane: 1, x: 60, y: 60, width: 640, height: 400 },
            ...generated.ops.slice(0, 8),
          ],
        }),
      },
    ],
    fixed: [
      {
        name: 'resize-once',
        history: { ops: [{ kind: 'resize', pane: 1, width: 500, height: 400 }] },
      },
    ],
  },
  resolve: (history) => history.ops,
  model: () => true,
  reached: (ops, trace) => {
    const states = new Set<string>()
    let before: FloatView | null = null
    for (let index = 0; index < trace.length; index += 1) {
      const value = trace[index]!.value
      if (isThrown(value)) continue
      const after = value as FloatView
      if (before !== null) {
        const op = ops[index - 1]!
        if (JSON.stringify(before) !== JSON.stringify(after)) {
          if (op.kind === 'resize') states.add('resized')
          if (op.kind === 'minimize') states.add('minimized')
          if (op.kind === 'dock') states.add('docked')
          if (op.kind === 'float' || op.kind === 'floatSized') states.add('refloated')
        }
      }
      before = after
    }
    return states
  },
  driver: (ops, observe) => {
    let workspace = floatSeed()
    observe('initial', floatView(workspace))
    ops.forEach((op, index) => {
      try {
        workspace = applyFloatOp(workspace, op, 2000 + index)
        observe(`step ${index + 1}`, floatView(workspace))
      } catch (error) {
        observe(`step ${index + 1}`, thrown(error))
      }
    })
  },
  check: (ops, observations) => {
    for (let index = 0; index < observations.length; index += 1) {
      const observation = observations[index]!
      if (isThrown(observation.value))
        return violation(
          observation.checkpoint,
          `production threw: ${observation.value.threw}`,
          LAW_FLOAT_SIZE,
        )
      const broken = floatInvariantViolation(observation)
      if (broken) return broken
      if (index === 0) continue
      const failure = floatOpViolation(
        ops[index - 1]!,
        observations[index - 1]!.value as FloatView,
        observation.value as FloatView,
      )
      if (failure) return failure
    }
    return pass
  },
  calibrations: [
    {
      name: 'a resize below the minimum',
      law: LAW_FLOAT_SIZE,
      difference: 'broke the minimum size',
      history: { constructed: 'resize-the-panel' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const state = observation.value as FloatView
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              panes: state.panes.map((pane, position) =>
                position === 1 ? { ...pane, width: 10 } : pane,
              ),
            },
          }
        }),
    },
    {
      name: 'a minimize that loses the stored size',
      law: LAW_FLOAT_SIZE,
      difference: 'changed more than the flag',
      history: { constructed: 'minimize-the-panel' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const state = observation.value as FloatView
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              panes: state.panes.map((pane, position) =>
                position === 1 ? { ...pane, lastWidth: null, lastHeight: null } : pane,
              ),
            },
          }
        }),
    },
    {
      name: 'a dock that forgets the stored size',
      law: LAW_FLOAT_SIZE,
      difference: 'lost the floating size',
      history: { constructed: 'dock-the-panel' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const state = observation.value as FloatView
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              panes: state.panes.map((pane, position) =>
                position === 1 ? { ...pane, lastWidth: null, lastHeight: null } : pane,
              ),
            },
          }
        }),
    },
    {
      name: 'a refloat that returns the default size',
      law: LAW_FLOAT_SIZE,
      difference: 'the floated pane has the wrong size',
      history: { constructed: 'round-trip' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 3) return observation
          const state = observation.value as FloatView
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              panes: state.panes.map((pane, position) =>
                position === 1 ? { ...pane, width: DEFAULT_FLOAT.width } : pane,
              ),
            },
          }
        }),
    },
    {
      name: 'a sized move ignores the requested size',
      law: LAW_FLOAT_SIZE,
      difference: 'the floated pane has the wrong size',
      history: { constructed: 'float-with-a-size' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const state = observation.value as FloatView
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              panes: state.panes.map((pane, position) =>
                position === 1 ? { ...pane, width: DEFAULT_FLOAT.width } : pane,
              ),
            },
          }
        }),
    },
  ],
})

// ---------------------------------------------------------------------------
// 9. Clamping only moves a floating pane inside the viewport
// ---------------------------------------------------------------------------

// A placement may also carry the bottom pin: then its y is not free, the clamp
// puts its bottom edge on the floor whatever y was stored, and the nearest-point
// formulation only chooses x.

const LAW_CLAMP = 'clamping only moves a floating pane inside the viewport'

type ClampHistory = {
  placement: {
    kind: 'floating'
    x: number
    y: number
    z: number
    width: number
    height: number
  }
  bounds: { width: number; height: number }
  pinned: boolean
}

type ClampCase = {
  placement: FloatingPlacement
  bounds: { width: number; height: number }
}

type ClampView = { place: string; width: number; height: number; pinned: boolean }

function clampView(placement: FloatingPlacement): ClampView {
  return {
    place: placeLabel(placement),
    width: placement.width,
    height: placement.height,
    pinned: placement.pinned === 'bottom',
  }
}

oracleProperty<ClampHistory, true, ClampCase>({
  id: 'workspace.clamp',
  law: {
    statement:
      'For every floating pane, viewport and pane size, clamping leaves a pane that already fits untouched, otherwise returns the nearest point where the whole pane is inside the viewport, keeps its size and stacking order, and changes nothing when applied again. A viewport smaller than the pane pins it to the top-left, so its header stays reachable. A pane pinned to the bottom has no y to choose: whatever y it stored, the clamp puts its bottom edge on the viewport floor, keeps the pin and moves x no further than the nearest place.',
    authority:
      'Decision by santuan (GitHub santuan), 2026-12-10: a floating panel must never be lost outside the screen, and a resize must bring it back without moving it when it still fits. Decision of 2026-12-15, santuan (GitHub santuan): "A bottom-pinned panel stays anchored to the viewport bottom: its bottom edge is the viewport\'s bottom (y = bounds.height - height) for render, minimize, restore and viewport resize". User: "Cuando muevo un floating hasta abajo de todo. Quiero que quede como pinned pero en el sentido de layout, no en el sentido de pinear nota." src/components/note-panes.tsx calls the same rule while rendering, on drop and on resize.',
    limits:
      'The oracle judges the pure clamp. It does not judge the DOM measurement that supplies the bounds, nor the resize listener that re-runs it, nor the drag that decides a release rests on the floor and stores the pin.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: fc.record({
      placement: fc.record({
        kind: fc.constant('floating' as const),
        x: fc.integer({ min: -3000, max: 6000 }),
        y: fc.integer({ min: -3000, max: 6000 }),
        z: fc.integer({ min: 1, max: 50 }),
        width: fc.integer({ min: MIN_FLOAT.width, max: 900 }),
        height: fc.integer({ min: MIN_FLOAT.height, max: 900 }),
      }),
      bounds: fc.record({
        width: fc.integer({ min: 0, max: 4000 }),
        height: fc.integer({ min: 0, max: 3000 }),
      }),
      pinned: fc.boolean(),
    }),
    runs: 200,
    fixedSeeds: [29],
    states: ['fits', 'overflows', 'viewport-smaller', 'pinned'],
    bases: 1,
    constructed: [
      {
        name: 'fits-exactly',
        enters: ['fits'],
        build: () => ({
          placement: { kind: 'floating' as const, x: 752, y: 580, z: 1, width: 448, height: 320 },
          bounds: { width: 1200, height: 900 },
          pinned: false,
        }),
      },
      {
        name: 'overflows-the-edge',
        enters: ['overflows'],
        build: () => ({
          placement: { kind: 'floating' as const, x: 753, y: 580, z: 1, width: 448, height: 320 },
          bounds: { width: 1200, height: 900 },
          pinned: false,
        }),
      },
      {
        name: 'viewport-smaller-than-the-pane',
        enters: ['viewport-smaller', 'overflows'],
        build: () => ({
          placement: { kind: 'floating' as const, x: 100, y: 100, z: 1, width: 448, height: 320 },
          bounds: { width: 300, height: 200 },
          pinned: false,
        }),
      },
      {
        name: 'pinned-in-mid-air',
        enters: ['pinned', 'overflows'],
        build: () => ({
          placement: { kind: 'floating' as const, x: 400, y: 100, z: 1, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          pinned: true,
        }),
      },
    ],
    fixed: [
      {
        name: 'big-screen-saved-narrow-screen',
        history: {
          placement: { kind: 'floating', x: 1800, y: 1200, z: 3, width: 448, height: 320 },
          bounds: { width: 900, height: 600 },
          pinned: false,
        },
      },
      {
        name: 'viewport-smaller-than-pane',
        history: {
          placement: { kind: 'floating', x: 100, y: 100, z: 1, width: 448, height: 320 },
          bounds: { width: 300, height: 200 },
          pinned: false,
        },
      },
    ],
  },
  resolve: (history) => ({
    placement: {
      ...history.placement,
      ...(history.pinned ? { pinned: 'bottom' as const } : {}),
    },
    bounds: history.bounds,
  }),
  model: () => true,
  reached: ({ placement, bounds }) => {
    const maxX = Math.max(0, bounds.width - placement.width)
    const maxY = Math.max(0, bounds.height - placement.height)
    const pinned = placement.pinned === 'bottom'
    // A pinned pane has one allowed y, so it "fits" only when it already sits there.
    const targetY = pinned ? maxY : clampWithin(placement.y, 0, maxY)
    const fits =
      placement.x >= 0 &&
      placement.x <= maxX &&
      placement.y === targetY
    const states: string[] = [fits ? 'fits' : 'overflows']
    if (bounds.width < placement.width || bounds.height < placement.height) {
      states.push('viewport-smaller')
    }
    if (pinned) states.push('pinned')
    return states
  },
  driver: (history, observe) => {
    try {
      const clamped = clampFloating(history.placement, history.bounds)
      observe('clamped', clampView(clamped))
      try {
        observe('clamped again', clampView(clampFloating(clamped, history.bounds)))
      } catch (error) {
        observe('clamped again', thrown(error))
      }
    } catch (error) {
      observe('clamped', thrown(error))
      observe('clamped again', thrown('skipped after the first error'))
    }
  },
  check: (history, observations) => {
    for (const observation of observations) {
      if (isThrown(observation.value))
        return violation(observation.checkpoint, `production threw: ${observation.value.threw}`, LAW_CLAMP)
    }
    const { bounds, placement } = history
    const size = { width: placement.width, height: placement.height }
    const first = observations[0]!.value as ClampView
    const second = observations[1]!.value as ClampView
    const maxX = Math.max(0, bounds.width - size.width)
    const maxY = Math.max(0, bounds.height - size.height)
    const pinned = placement.pinned === 'bottom'

    const match = /^float:(-?[\d.]+),(-?[\d.]+),(-?\d+)$/.exec(first.place)
    if (!match)
      return violation('clamped', 'clamping dropped the floating place', LAW_CLAMP)

    const x = Number(match[1])
    const y = Number(match[2])
    const z = Number(match[3])

    if (first.width !== size.width || first.height !== size.height)
      return violation('clamped', 'the clamp changed the pane size', LAW_CLAMP, {
        actual: { width: first.width, height: first.height },
        expected: size,
      })
    if (x < 0 || x > maxX)
      return violation('clamped', 'the pane is outside the viewport', LAW_CLAMP, {
        actual: x,
        expected: `0..${maxX}`,
      })
    if (y < 0 || y > maxY)
      return violation('clamped', 'the pane is outside the viewport', LAW_CLAMP, {
        actual: y,
        expected: `0..${maxY}`,
      })
    if (first.pinned !== pinned)
      return violation(
        'clamped',
        pinned ? 'clamping dropped the bottom pin' : 'clamping invented a bottom pin',
        LAW_CLAMP,
        { actual: first.pinned, expected: pinned },
      )
    if (pinned && y !== maxY)
      return violation('clamped', 'a pinned pane left the bottom edge', LAW_CLAMP, {
        actual: y,
        expected: maxY,
      })
    if (z !== placement.z)
      return violation('clamped', 'clamping changed the stacking order', LAW_CLAMP)

    const targetY = pinned ? maxY : clampWithin(placement.y, 0, maxY)
    const fits = placement.x >= 0 && placement.x <= maxX && placement.y === targetY
    if (fits && (x !== placement.x || y !== placement.y))
      return violation('clamped', 'clamping moved a pane that already fit', LAW_CLAMP)

    if (
      first.place !== second.place ||
      first.width !== second.width ||
      first.height !== second.height ||
      first.pinned !== second.pinned
    )
      return violation('clamped', 'clamping twice changed the result', LAW_CLAMP)

    // Second formulation: the result is the nearest point of the box to the
    // original, so no other point inside it can be closer. A pinned pane has
    // one y to choose, so only its x takes part in the comparison.
    const distance = (ax: number, ay: number) =>
      (ax - placement.x) ** 2 + (ay - placement.y) ** 2
    const places: ReadonlyArray<readonly [number, number]> = pinned
      ? [
          [0, maxY],
          [maxX, maxY],
        ]
      : [
          [0, 0],
          [maxX, 0],
          [0, maxY],
          [maxX, maxY],
          [x, 0],
          [x, maxY],
          [0, y],
          [maxX, y],
        ]
    for (const [ax, ay] of places) {
      if (distance(ax, ay) < distance(x, y))
        return violation('clamped', 'a nearer point inside the box exists', LAW_CLAMP, {
          actual: { x, y },
          expected: { x: ax, y: ay },
        })
    }

    return pass
  },
  calibrations: [
    {
      name: 'the clamp leaves the pane off screen',
      law: LAW_CLAMP,
      difference: 'outside the viewport',
      history: { fixed: 'big-screen-saved-narrow-screen' },
      corrupt: (trace) =>
        trace.map((observation, index) =>
          index === 0
            ? {
                checkpoint: observation.checkpoint,
                value: { ...(observation.value as ClampView), place: 'float:1800,1200,3' },
              }
            : observation,
        ),
    },
    {
      name: 'the clamp reorders the panes',
      law: LAW_CLAMP,
      difference: 'stacking order',
      history: { fixed: 'viewport-smaller-than-pane' },
      corrupt: (trace) =>
        trace.map((observation, index) =>
          index === 0
            ? {
                checkpoint: observation.checkpoint,
                value: { ...(observation.value as ClampView), place: 'float:0,0,9' },
              }
            : observation,
        ),
    },
    {
      name: 'the clamp shrinks the pane',
      law: LAW_CLAMP,
      difference: 'changed the pane size',
      history: { fixed: 'big-screen-saved-narrow-screen' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 0) return observation
          const value = observation.value as ClampView
          return {
            checkpoint: observation.checkpoint,
            value: { ...value, width: value.width - 1 },
          }
        }),
    },
    {
      name: 'a pinned pane stays where it stored its y',
      law: LAW_CLAMP,
      difference: 'a pinned pane left the bottom edge',
      history: { constructed: 'pinned-in-mid-air' },
      corrupt: (trace) =>
        trace.map((observation, index) =>
          index === 0
            ? {
                checkpoint: observation.checkpoint,
                value: { ...(observation.value as ClampView), place: 'float:400,100,1' },
              }
            : observation,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// 10. The repaired columns keep their proportions
// ---------------------------------------------------------------------------

const LAW_COLUMNS = 'the repaired columns keep their proportions'

type ColumnHistory = { widths: number[] }
type ColumnPlan = { raw: unknown; widths: number[] }
type ColumnView = { columns: number[] }

function evenColumnWidths(count: number): number[] {
  if (count === 0 || count * MIN_COLUMN > 100) return []
  const base = Math.floor(100 / count)
  const remainder = 100 - base * count
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0))
}

/** The documented refit: proportions, whole percentages, the first max takes the drift. */
function fitColumns(widths: number[]): number[] {
  if (widths.length === 0 || widths.length * MIN_COLUMN > 100) return []
  const values = widths.map((width) =>
    Number.isFinite(width) ? Math.max(MIN_COLUMN, Math.round(width)) : MIN_COLUMN,
  )
  const sum = values.reduce((total, value) => total + value, 0)
  if (!Number.isFinite(sum) || sum <= 0) return evenColumnWidths(values.length)

  const scaled = values.map((value) =>
    Math.max(MIN_COLUMN, Math.round((value * 100) / sum)),
  )
  let total = scaled.reduce((acc, value) => acc + value, 0)
  let guard = 0
  while (total !== 100 && guard < 1000) {
    guard += 1
    const up = total < 100
    let index = -1
    for (let position = 0; position < scaled.length; position += 1) {
      if (!up && scaled[position]! <= MIN_COLUMN) continue
      if (index === -1 || scaled[position]! > scaled[index]!) index = position
    }
    if (index === -1) return evenColumnWidths(scaled.length)
    scaled[index] = scaled[index]! + (up ? 1 : -1)
    total += up ? 1 : -1
  }
  return scaled
}

function columnWorkspace(widths: number[]): unknown {
  return {
    id: 'workspace',
    activePaneId: 'p0',
    sidebar: 320,
    updatedAt: 1,
    columns: widths.map((width, index) => ({ id: `c${index}`, width })),
    panes: widths.map((_, index) => ({
      id: `p${index}`,
      notes: index === 0 ? ['n1'] : [],
      activeNoteId: index === 0 ? 'n1' : null,
      placement: { kind: 'column', columnId: `c${index}` },
    })),
  }
}

oracleProperty<ColumnHistory, true, ColumnPlan>({
  id: 'workspace.column-fit',
  law: {
    statement:
      'For every saved column list, the repaired widths keep the proportions, are whole percentages of at least the minimum that add up to 100, and when several columns tie for the widest the first one takes the rounding drift; a layout at the column bound is refit the same way.',
    authority:
      'src/lib/workspace.ts `fitWidths` and `balance`: "the widest column gives or takes the rounding drift, so a saved layout keeps its proportions". Decision of 2026-12-12 (this session): the tie goes to the first of the widest columns, which is the current behavior and is now promised by the law.',
    limits:
      'The oracle judges the refit arithmetic only. It does not judge how the widths are painted or the splitter pointer geometry.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: fc.record({
      widths: fc.array(fc.integer({ min: 0, max: 200 }), {
        minLength: 1,
        maxLength: MAX_COLUMNS,
      }),
    }),
    runs: 200,
    fixedSeeds: [53],
    states: ['below-100', 'above-100', 'tie-at-the-max'],
    bases: 1,
    constructed: [
      {
        name: 'below-100',
        enters: ['below-100', 'tie-at-the-max'],
        build: () => ({ widths: [33, 33, 33] }),
      },
      {
        name: 'above-100',
        enters: ['above-100', 'tie-at-the-max'],
        build: () => ({ widths: [34, 34, 33] }),
      },
      {
        name: 'saved-proportions',
        enters: ['above-100'],
        build: () => ({ widths: [60, 40, 16] }),
      },
    ],
    fixed: [{ name: 'half-and-half', history: { widths: [50, 50] } }],
  },
  resolve: (history) => ({ raw: columnWorkspace(history.widths), widths: history.widths }),
  model: () => true,
  reached: (plan) => {
    const states = new Set<string>()
    const values = plan.widths.map((width) => Math.max(MIN_COLUMN, Math.round(width)))
    const sum = values.reduce((total, value) => total + value, 0)
    if (sum < 100) states.add('below-100')
    if (sum > 100) states.add('above-100')
    const max = Math.max(...values)
    if (values.filter((value) => value === max).length > 1) states.add('tie-at-the-max')
    return states
  },
  driver: (plan, observe) => {
    try {
      const normalized = normalizeWorkspace(plan.raw, 5000)
      observe('columns', normalized.columns.map((column) => column.width))
    } catch (error) {
      observe('columns', thrown(error))
    }
  },
  check: (plan, observations) => {
    const observed = observations[0]!.value
    if (isThrown(observed))
      return violation(
        observations[0]!.checkpoint,
        `production threw: ${observed.threw}`,
        LAW_COLUMNS,
      )
    const expected = fitColumns(plan.widths)
    if (JSON.stringify(observed) !== JSON.stringify(expected))
      return violation(
        observations[0]!.checkpoint,
        'the repaired columns do not keep the proportions',
        LAW_COLUMNS,
        { actual: observed, expected },
      )
    return pass
  },
  calibrations: [
    {
      name: 'the first max does not take the drift',
      law: LAW_COLUMNS,
      difference: 'do not keep the proportions',
      history: { constructed: 'above-100' },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: [34, 33, 33],
        })),
    },
    {
      name: 'the columns do not add up',
      law: LAW_COLUMNS,
      difference: 'do not keep the proportions',
      history: { constructed: 'saved-proportions' },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: [60, 39, 16],
        })),
    },
  ],
})

// ---------------------------------------------------------------------------
// 11. A floating panel and the viewport
// ---------------------------------------------------------------------------

const LAW_FLOATING_VIEWPORT =
  'a floating panel stays inside the viewport and collapses onto the edge it rests on'

type FrameBounds = { width: number; height: number }

/** The stored geometry, with the flags that decide how much of it paints. */
type FramePlace = {
  x: number
  y: number
  width: number
  height: number
  minimized: boolean
  /** Pinned to the bottom edge: its y is derived from the floor, never stored. */
  pinned: boolean
}

type FrameOp =
  | { kind: 'drag'; dx: number; dy: number }
  | { kind: 'resize'; width: number; height: number }
  | { kind: 'minimize' }
  | { kind: 'restore' }
  | { kind: 'viewport'; width: number; height: number }

type FrameSeed = { x: number; y: number; width: number; height: number }
type FrameHistory = {
  placement: FrameSeed
  bounds: FrameBounds
  pinned: boolean
  ops: FrameOp[]
}
type FrameStep = { frame: FramePlace; bounds: FrameBounds }
type FrameBox = { x: number; y: number; width: number; height: number }
type FrameView = { stored: FramePlace; painted: FrameBox }

const frameOp: fc.Arbitrary<FrameOp> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('drag' as const),
      dx: fc.integer({ min: -1200, max: 1200 }),
      dy: fc.integer({ min: -900, max: 900 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('resize' as const),
      width: fc.integer({ min: 0, max: 1200 }),
      height: fc.integer({ min: 0, max: 900 }),
    }),
  },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('minimize' as const) }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('restore' as const) }) },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('viewport' as const),
      width: fc.integer({ min: 200, max: 2400 }),
      height: fc.integer({ min: 100, max: 1500 }),
    }),
  },
)

function clampWithin(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(value, high))
}

/**
 * The box the shell paints. A collapsed panel is its 48px header, nothing is
 * larger than the viewport, the box never starts outside it, and a panel pinned
 * to the bottom derives its top from the floor instead of its stored y.
 */
function paintedBox(frame: FramePlace, bounds: FrameBounds): FrameBox {
  const width = Math.min(frame.width, bounds.width)
  const height = Math.min(frame.minimized ? MINIMIZED_FLOAT_HEIGHT : frame.height, bounds.height)
  return {
    x: clampWithin(frame.x, 0, bounds.width - width),
    y: frame.pinned
      ? Math.max(0, bounds.height - height)
      : clampWithin(frame.y, 0, bounds.height - height),
    width,
    height,
  }
}

/** A panel parked on the floor: its painted bottom edge is the viewport's. */
function restsOnFloor(frame: FramePlace, bounds: FrameBounds): boolean {
  const box = paintedBox({ ...frame, minimized: false }, bounds)
  return box.y + box.height >= bounds.height
}

/** The bar's place: the bottom edge it rested on, otherwise the panel's top edge. */
function collapsedFrame(frame: FramePlace, bounds: FrameBounds): FramePlace {
  const box = paintedBox({ ...frame, minimized: false }, bounds)
  const height = Math.min(MINIMIZED_FLOAT_HEIGHT, bounds.height)
  return {
    ...frame,
    x: box.x,
    y: restsOnFloor(frame, bounds) ? Math.max(0, bounds.height - height) : box.y,
    minimized: true,
  }
}

/** Where the clamp puts the panel's stored size when its bar grows back. */
function restoredFrame(frame: FramePlace, bounds: FrameBounds): FramePlace {
  const box = paintedBox({ ...frame, minimized: false }, bounds)
  return { ...frame, x: box.x, y: box.y, minimized: false }
}

/**
 * A finished drag from the box the panel paints. The release decides the pin
 * again: the view drops it while the panel follows the pointer and stores it
 * back exactly when the released box rests on the floor, so a drag up unpins and
 * a drag to the floor pins.
 */
function draggedFrame(
  frame: FramePlace,
  dx: number,
  dy: number,
  bounds: FrameBounds,
): FramePlace {
  const box = paintedBox(frame, bounds)
  const x = clampWithin(box.x + dx, 0, bounds.width - box.width)
  const y = clampWithin(box.y + dy, 0, bounds.height - box.height)
  return { ...frame, x, y, pinned: y + box.height >= bounds.height }
}

/** The model rounds and raises a resize to the minimum; the render caps it. */
function resizedFrame(frame: FramePlace, width: number, height: number): FramePlace {
  return {
    ...frame,
    width: Math.max(MIN_FLOAT.width, Math.round(width)),
    height: Math.max(MIN_FLOAT.height, Math.round(height)),
  }
}

function nextFrameStep(step: FrameStep, op: FrameOp): FrameStep {
  switch (op.kind) {
    case 'drag':
      return { frame: draggedFrame(step.frame, op.dx, op.dy, step.bounds), bounds: step.bounds }
    case 'resize':
      return { frame: resizedFrame(step.frame, op.width, op.height), bounds: step.bounds }
    case 'minimize':
      return { frame: collapsedFrame(step.frame, step.bounds), bounds: step.bounds }
    case 'restore':
      return { frame: restoredFrame(step.frame, step.bounds), bounds: step.bounds }
    case 'viewport':
      return { frame: step.frame, bounds: { width: op.width, height: op.height } }
  }
}

function frameOf(workspace: Workspace, paneId: string): FloatingPlacement {
  const pane = workspace.panes.find((candidate) => candidate.id === paneId)
  if (!pane || pane.placement.kind !== 'floating')
    throw new Error('the pane must be floating')
  return pane.placement
}

/** What the shell paints, from the same two rules its style reads. */
function frameView(workspace: Workspace, paneId: string, bounds: FrameBounds): FrameView {
  const placement = frameOf(workspace, paneId)
  const box = clampFloating(floatingBox(placement, bounds), bounds)
  return {
    stored: {
      x: placement.x,
      y: placement.y,
      width: placement.width,
      height: placement.height,
      minimized: placement.minimized === true,
      pinned: placement.pinned === 'bottom',
    },
    painted: { x: box.x, y: box.y, width: box.width, height: box.height },
  }
}

/** One op through the calls the view makes, bounds included. */
function driveFrameOp(
  workspace: Workspace,
  paneId: string,
  op: FrameOp,
  bounds: FrameBounds,
): { workspace: Workspace; bounds: FrameBounds } {
  switch (op.kind) {
    case 'drag': {
      const placement = frameOf(workspace, paneId)
      // The drag starts from the box on screen: the pointer's travel is added to
      // the painted place, and the release drops the pin and stores it back when
      // the bottom rests on the floor.
      const box = clampFloating(floatingBox(placement, bounds), bounds)
      const { pinned: _pin, ...free } = placement
      const freeBox = floatingBox(free, bounds)
      const fitted = clampFloating(
        { ...freeBox, x: box.x + op.dx, y: box.y + op.dy },
        bounds,
      )
      const rests = fitted.y + freeBox.height >= bounds.height
      return {
        workspace: movePane(workspace, paneId, {
          kind: 'floating',
          x: fitted.x,
          y: fitted.y,
          ...(rests ? { pinned: 'bottom' as const } : {}),
        }),
        bounds,
      }
    }
    case 'resize':
      return {
        workspace: resizeFloating(workspace, paneId, { width: op.width, height: op.height }),
        bounds,
      }
    case 'minimize':
      return {
        workspace: minimizeFloating(
          workspace,
          paneId,
          collapseFloating(frameOf(workspace, paneId), bounds),
        ),
        bounds,
      }
    case 'restore': {
      const placement = frameOf(workspace, paneId)
      const fitted = clampFloating(
        floatingBox({ ...placement, minimized: false }, bounds),
        bounds,
      )
      return {
        workspace: restoreFloating(workspace, paneId, { x: fitted.x, y: fitted.y }),
        bounds,
      }
    }
    case 'viewport':
      return { workspace, bounds: { width: op.width, height: op.height } }
  }
}

/** The checkpoint's name and the difference a wrong stored place is reported under. */
function frameCheckpoint(index: number, op: FrameOp | undefined): string {
  return index === 0 ? 'seed' : `after op ${index} (${op!.kind})`
}

function frameDifference(
  op: FrameOp | undefined,
  actual: FramePlace,
  expected: FramePlace,
): string {
  if (!op) return 'the seed did not store the place it was given'
  if (actual.pinned !== expected.pinned) {
    return expected.pinned
      ? 'the stored place lost its bottom pin'
      : 'the stored place kept a bottom pin'
  }
  switch (op.kind) {
    case 'minimize':
      return 'the collapse did not leave the panel where the view measured the bar'
    case 'restore':
      return 'the restore did not grow the panel from the bar'
    case 'drag':
      return 'the drag left the box the clamp allows'
    case 'resize':
      return 'the resize changed more than the stored size'
    case 'viewport':
      return 'a viewport change rewrote the stored place'
  }
}

oracleProperty<FrameHistory, FrameStep[], FrameHistory>({
  id: 'workspace.floating-viewport',
  law: {
    statement:
      'For every floating panel, viewport, pin and sequence of drags, resizes, collapses, restores and viewport changes: a drag ends inside the box the clamp allows and keeps the size, unpins a panel it starts away from the floor and pins the one whose released bottom edge lands on the floor; a resize rounds the size up to the minimum and moves nothing else; a collapse stores the bar at the panel x and at the bottom edge when the panel rests on the floor, otherwise at its top edge; a restore stores the panel at the place the clamp allows for its size, so a bar on the floor grows upward from it; a viewport change rewrites nothing; a pinned panel keeps its pin through collapse, restore, resize and viewport changes and paints its bottom edge on the floor; and whatever the panel stores, the painted box is inside the viewport, a bar is only its 48px header, and collapse after restore returns to the same bar.',
    authority:
      'Decision of 2026-12-13, santuan (GitHub santuan): "Si un flotante su bottom toca el fondo del viewport, cuando se minimiza no debe quedar en el medio. Sino abajo de todo a la derecha", answered as "Conserva su borde inferior": the bar keeps the panel bottom edge and its x. Decision of 2026-12-15, santuan (GitHub santuan): "Cuando muevo un floating hasta abajo de todo. Quiero que quede como pinned pero en el sentido de layout, no en el sentido de pinear nota", and the pin survives minimize, restore and a viewport resize. src/lib/workspace.ts owns collapseFloating, minimizeFloating, restoreFloating, clampFloating, floatingBox and movePane; src/components/note-panes.tsx measures the bounds and makes the same calls.',
    limits:
      'The oracle judges the pure model and the geometry rules the style reads. It does not judge the DOM measurement that supplies the bounds, the pointer handlers that feed a drag delta, the grab offset that turns a pointer into a release point, the corner resize gesture that resizeFloatingBox owns (the separate workspace.resize-edges law), the keyboard nudge steps, the persisted row read by normalizeWorkspace, or which of two painted panels has the focus.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: fc.record({
      placement: fc.record({
        x: fc.integer({ min: -400, max: 1600 }),
        y: fc.integer({ min: -400, max: 1400 }),
        width: fc.integer({ min: MIN_FLOAT.width, max: 900 }),
        height: fc.integer({ min: MIN_FLOAT.height, max: 700 }),
      }),
      bounds: fc.record({
        width: fc.integer({ min: 200, max: 2400 }),
        height: fc.integer({ min: 100, max: 1500 }),
      }),
      pinned: fc.boolean(),
      ops: fc.array(frameOp, { minLength: 1, maxLength: 10 }),
    }),
    runs: 200,
    fixedSeeds: [71, 83],
    states: ['expanded', 'collapsed', 'rests-on-the-floor', 'viewport-smaller', 'pinned'],
    bases: 1,
    constructed: [
      {
        name: 'collapse-a-panel-on-the-floor',
        enters: ['expanded', 'rests-on-the-floor', 'collapsed'],
        build: (generated) => ({
          ...generated,
          placement: { x: 700, y: 480, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          ops: [{ kind: 'minimize' }, ...generated.ops.slice(0, 3)],
        }),
      },
      {
        name: 'collapse-a-panel-in-mid-air',
        enters: ['expanded', 'collapsed'],
        build: (generated) => ({
          ...generated,
          placement: { x: 700, y: 120, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          ops: [{ kind: 'minimize' }, ...generated.ops.slice(0, 3)],
        }),
      },
      {
        name: 'restore-a-bar-from-the-floor',
        enters: ['collapsed', 'rests-on-the-floor', 'expanded'],
        build: (generated) => ({
          ...generated,
          placement: { x: 700, y: 480, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          ops: [{ kind: 'minimize' }, { kind: 'restore' }, ...generated.ops.slice(0, 3)],
        }),
      },
      {
        name: 'shrink-the-viewport',
        enters: ['viewport-smaller', 'expanded'],
        build: (generated) => ({
          ...generated,
          placement: { x: 400, y: 300, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          ops: [{ kind: 'viewport', width: 300, height: 200 }, ...generated.ops.slice(0, 3)],
        }),
      },
      {
        name: 'drag-to-the-floor',
        enters: ['rests-on-the-floor', 'expanded'],
        build: (generated) => ({
          ...generated,
          placement: { x: 400, y: 120, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          pinned: false,
          ops: [{ kind: 'drag', dx: 0, dy: 900 }, ...generated.ops.slice(0, 3)],
        }),
      },
      {
        name: 'pin-a-panel-on-the-floor',
        enters: ['pinned', 'rests-on-the-floor', 'collapsed', 'expanded'],
        build: (generated) => ({
          ...generated,
          placement: { x: 400, y: 120, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          pinned: false,
          ops: [
            { kind: 'drag', dx: 0, dy: 900 },
            { kind: 'minimize' },
            { kind: 'restore' },
            ...generated.ops.slice(0, 2),
          ],
        }),
      },
      {
        name: 'drag-a-pinned-panel-up',
        enters: ['pinned', 'expanded'],
        build: (generated) => ({
          ...generated,
          placement: { x: 400, y: 480, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          pinned: true,
          ops: [{ kind: 'drag', dx: 0, dy: -300 }, ...generated.ops.slice(0, 3)],
        }),
      },
    ],
    fixed: [
      {
        name: 'collapse-on-the-floor',
        history: {
          placement: { x: 700, y: 480, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          pinned: false,
          ops: [{ kind: 'minimize' }],
        },
      },
      {
        name: 'restore-from-the-floor',
        history: {
          placement: { x: 700, y: 480, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          pinned: false,
          ops: [{ kind: 'minimize' }, { kind: 'restore' }],
        },
      },
      {
        name: 'drag-from-the-middle',
        history: {
          placement: { x: 400, y: 200, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          pinned: false,
          ops: [{ kind: 'drag', dx: -500, dy: -400 }],
        },
      },
      {
        name: 'grow-the-viewport',
        history: {
          placement: { x: 700, y: 480, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          pinned: false,
          ops: [
            { kind: 'minimize' },
            { kind: 'restore' },
            { kind: 'viewport', width: 1200, height: 1000 },
          ],
        },
      },
      {
        name: 'pin-on-the-floor',
        history: {
          placement: { x: 400, y: 120, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          pinned: false,
          ops: [{ kind: 'drag', dx: 0, dy: 900 }],
        },
      },
      {
        name: 'pinned-from-load',
        history: {
          placement: { x: 400, y: 100, width: 448, height: 320 },
          bounds: { width: 1200, height: 800 },
          pinned: true,
          ops: [{ kind: 'minimize' }],
        },
      },
    ],
  },
  resolve: (history) => history,
  model: (history) => {
    let step: FrameStep = {
      frame: { ...history.placement, minimized: false, pinned: history.pinned },
      bounds: history.bounds,
    }
    const steps = [step]
    for (const op of history.ops) {
      step = nextFrameStep(step, op)
      steps.push(step)
    }
    return steps
  },
  reached: (_history, _trace, expected) => {
    const states = new Set<string>()
    for (const step of expected) {
      states.add(step.frame.minimized ? 'collapsed' : 'expanded')
      if (restsOnFloor(step.frame, step.bounds)) states.add('rests-on-the-floor')
      if (step.bounds.width < step.frame.width || step.bounds.height < step.frame.height)
        states.add('viewport-smaller')
      if (step.frame.pinned) states.add('pinned')
    }
    return states
  },
  driver: (history, observe) => {
    const seed = floatSeed()
    const paneId = seed.panes[1]!.id
    let bounds = history.bounds
    let workspace = movePane(seed, paneId, {
      kind: 'floating',
      x: history.placement.x,
      y: history.placement.y,
      width: history.placement.width,
      height: history.placement.height,
      ...(history.pinned ? { pinned: 'bottom' as const } : {}),
    })
    const record = (index: number, op: FrameOp | undefined) => {
      const checkpoint = frameCheckpoint(index, op)
      try {
        observe(checkpoint, frameView(workspace, paneId, bounds))
      } catch (error) {
        observe(checkpoint, thrown(error))
      }
    }
    record(0, undefined)
    for (const [index, op] of history.ops.entries()) {
      try {
        const driven = driveFrameOp(workspace, paneId, op, bounds)
        workspace = driven.workspace
        bounds = driven.bounds
      } catch (error) {
        observe(frameCheckpoint(index + 1, op), thrown(error))
        return
      }
      record(index + 1, op)
    }
  },
  check: (history, observations, expected) => {
    for (const [index, observation] of observations.entries()) {
      const checkpoint = observation.checkpoint
      if (isThrown(observation.value))
        return violation(
          checkpoint,
          `production threw: ${observation.value.threw}`,
          LAW_FLOATING_VIEWPORT,
        )
      const step = expected[index]
      const before = expected[index - 1]
      if (!step || (index > 0 && !before))
        return violation(checkpoint, 'the trace outlived the plan', LAW_FLOATING_VIEWPORT)

      const op = index === 0 ? undefined : history.ops[index - 1]
      const view = observation.value as FrameView
      const want = paintedBox(step.frame, step.bounds)

      // The reported bug has its own name: a panel on the floor whose bar stays
      // where the header was.
      if (
        op?.kind === 'minimize' &&
        before &&
        restsOnFloor(before.frame, before.bounds) &&
        view.stored.y !== step.frame.y
      )
        return violation(
          checkpoint,
          'the collapsed bar left the bottom edge it rested on',
          LAW_FLOATING_VIEWPORT,
          { actual: view.stored, expected: step.frame },
        )

      if (JSON.stringify(view.stored) !== JSON.stringify(step.frame))
        return violation(
          checkpoint,
          frameDifference(op, view.stored, step.frame),
          LAW_FLOATING_VIEWPORT,
          { actual: view.stored, expected: step.frame },
        )
      if (JSON.stringify(view.painted) !== JSON.stringify(want))
        return violation(
          checkpoint,
          'the painted box is not the one the law owes',
          LAW_FLOATING_VIEWPORT,
          { actual: view.painted, expected: want },
        )
    }
    return pass
  },
  calibrations: [
    {
      name: 'the bar lands where the panel header was',
      law: LAW_FLOATING_VIEWPORT,
      difference: 'bottom edge it rested on',
      history: { fixed: 'collapse-on-the-floor' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const view = observation.value as FrameView
          return {
            checkpoint: observation.checkpoint,
            value: {
              stored: { ...view.stored, y: 480 },
              painted: { ...view.painted, y: 480 },
            },
          }
        }),
    },
    {
      name: 'the bar reserves the panel stored height',
      law: LAW_FLOATING_VIEWPORT,
      difference: 'painted box is not the one the law owes',
      history: { fixed: 'collapse-on-the-floor' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const view = observation.value as FrameView
          return {
            checkpoint: observation.checkpoint,
            value: { ...view, painted: { ...view.painted, height: 320 } },
          }
        }),
    },
    {
      name: 'the collapse rescales the panel',
      law: LAW_FLOATING_VIEWPORT,
      difference: 'did not leave the panel where the view measured the bar',
      history: { fixed: 'collapse-on-the-floor' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const view = observation.value as FrameView
          return {
            checkpoint: observation.checkpoint,
            value: { ...view, stored: { ...view.stored, width: 447 } },
          }
        }),
    },
    {
      name: 'the restore leaves the panel on the bar',
      law: LAW_FLOATING_VIEWPORT,
      difference: 'did not grow the panel from the bar',
      history: { fixed: 'restore-from-the-floor' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 2) return observation
          const view = observation.value as FrameView
          return {
            checkpoint: observation.checkpoint,
            value: { stored: { ...view.stored, y: 752 }, painted: { ...view.painted, y: 752 } },
          }
        }),
    },
    {
      name: 'the drag escapes the clamp',
      law: LAW_FLOATING_VIEWPORT,
      difference: 'the drag left the box the clamp allows',
      history: { fixed: 'drag-from-the-middle' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const view = observation.value as FrameView
          return {
            checkpoint: observation.checkpoint,
            value: { stored: { ...view.stored, x: -40 }, painted: { ...view.painted, x: -40 } },
          }
        }),
    },
    {
      name: 'the viewport change rewrites the place',
      law: LAW_FLOATING_VIEWPORT,
      difference: 'a viewport change rewrote the stored place',
      history: { fixed: 'grow-the-viewport' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 3) return observation
          const view = observation.value as FrameView
          return {
            checkpoint: observation.checkpoint,
            value: { ...view, stored: { ...view.stored, y: view.stored.y + 10 } },
          }
        }),
    },
    {
      name: 'a drag to the floor forgets the pin',
      law: LAW_FLOATING_VIEWPORT,
      difference: 'the stored place lost its bottom pin',
      history: { fixed: 'pin-on-the-floor' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const view = observation.value as FrameView
          return {
            checkpoint: observation.checkpoint,
            value: { ...view, stored: { ...view.stored, pinned: false } },
          }
        }),
    },
    {
      name: 'a pinned panel paints at its stored y',
      law: LAW_FLOATING_VIEWPORT,
      difference: 'the painted box is not the one the law owes',
      history: { fixed: 'pinned-from-load' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 0) return observation
          const view = observation.value as FrameView
          return {
            checkpoint: observation.checkpoint,
            value: { ...view, painted: { ...view.painted, y: view.stored.y } },
          }
        }),
    },
  ],
})

// ---------------------------------------------------------------------------
// 12. Resizing a floating panel from an edge or a corner
// ---------------------------------------------------------------------------

const LAW_RESIZE_EDGES =
  'a resize moves only the edges it names, keeps the panel inside the viewport and never drops it below the minimum'

type EdgeBox = { x: number; y: number; width: number; height: number }
type EdgeBounds = { width: number; height: number }

/** A travel that is not a number cannot live in a replayed history, so it travels as a code. */
type TravelCode = 'nan' | 'pos-inf' | 'neg-inf'
type Travel = number | TravelCode

const NON_FINITE_TRAVEL: Record<TravelCode, number> = {
  nan: Number.NaN,
  'pos-inf': Number.POSITIVE_INFINITY,
  'neg-inf': Number.NEGATIVE_INFINITY,
}

const EDGE_NAMES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

type ResizeHistory = {
  bounds: EdgeBounds
  rawLeft: number
  rawTop: number
  rawWidth: number
  rawHeight: number
  edge: ResizeEdge
  dx: Travel
  dy: Travel
  pinned: boolean
}

type ResizeCase = {
  box: EdgeBox
  bounds: EdgeBounds
  edge: ResizeEdge
  dx: number
  dy: number
  pinned: boolean
}

const travelArbitrary: fc.Arbitrary<Travel> = fc.oneof(
  fc.integer({ min: -1500, max: 1500 }),
  fc.constantFrom<TravelCode>('nan', 'pos-inf', 'neg-inf'),
)

/**
 * A painted floating box: `resizeFloatingBox` is called by the view with the box
 * on screen, which the viewport clamp already keeps inside the viewport with a
 * non-negative size (`src/components/note-panes.tsx` startResize). A box outside
 * the viewport or with a negative size is not a legal input and the grammar
 * rejects it. The ranges are 2400x1500 for the viewport, 900x700 for the panel
 * size and 0..900 / 0..700 for its raw place; `resolve` caps the box to the
 * viewport, so a panel larger than its viewport is still generated. The history
 * stays raw primitives, so a constructed history can be taken back and shrunk.
 */
const resizeHistoryArbitrary: fc.Arbitrary<ResizeHistory> = fc.record({
  bounds: fc.record({
    width: fc.integer({ min: 0, max: 2400 }),
    height: fc.integer({ min: 0, max: 1500 }),
  }),
  rawLeft: fc.integer({ min: 0, max: 900 }),
  rawTop: fc.integer({ min: 0, max: 700 }),
  rawWidth: fc.integer({ min: 0, max: 900 }),
  rawHeight: fc.integer({ min: 0, max: 700 }),
  edge: fc.constantFrom(...EDGE_NAMES),
  dx: travelArbitrary,
  dy: travelArbitrary,
  pinned: fc.boolean(),
})

/** A constructed history in the raw shape the grammar generates. */
function rawResize(
  box: EdgeBox,
  bounds: EdgeBounds,
  edge: ResizeEdge,
  dx: Travel,
  dy: Travel,
  pinned: boolean,
): ResizeHistory {
  return {
    bounds,
    rawLeft: box.x,
    rawTop: box.y,
    rawWidth: box.width,
    rawHeight: box.height,
    edge,
    dx,
    dy,
    pinned,
  }
}

function decodeResize(history: ResizeHistory): ResizeCase {
  const width = Math.min(history.rawWidth, history.bounds.width)
  const height = Math.min(history.rawHeight, history.bounds.height)
  return {
    box: {
      x: Math.min(history.rawLeft, history.bounds.width - width),
      y: Math.min(history.rawTop, history.bounds.height - height),
      width,
      height,
    },
    bounds: history.bounds,
    edge: history.edge,
    dx: typeof history.dx === 'number' ? history.dx : NON_FINITE_TRAVEL[history.dx],
    dy: typeof history.dy === 'number' ? history.dy : NON_FINITE_TRAVEL[history.dy],
    pinned: history.pinned,
  }
}

function clampBetween(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(value, high))
}

/** The smallest size the viewport leaves a floating panel in each axis. */
function minimumBox(bounds: EdgeBounds): EdgeBounds {
  return {
    width: Math.min(MIN_FLOAT.width, Math.max(0, bounds.width)),
    height: Math.min(MIN_FLOAT.height, Math.max(0, bounds.height)),
  }
}

/**
 * The independent rule of a drag on an edge or a corner: the grabbed side
 * follows the pointer and the opposite side stays fixed; the grabbed side stops
 * at the minimum size and at the viewport's border. A panel pinned to the bottom
 * has its floor as the fixed bottom edge, so only its top, left and right edges
 * move, and a drag on its bottom edge changes nothing.
 */
function expectedResize(c: ResizeCase): EdgeBox {
  const { box, bounds, edge, dx, dy, pinned } = c
  const minimum = minimumBox(bounds)
  let left = box.x
  let right = box.x + box.width
  let top = box.y
  let bottom = box.y + box.height

  if (edge.includes('w')) {
    const fixedRight = Math.min(right, bounds.width)
    left = clampBetween(box.x + dx, 0, Math.max(0, fixedRight - minimum.width))
    right = fixedRight
  }
  if (edge.includes('e')) {
    const fixedLeft = clampBetween(box.x, 0, bounds.width)
    right = clampBetween(right + dx, Math.min(bounds.width, fixedLeft + minimum.width), bounds.width)
    left = fixedLeft
  }
  if (pinned) {
    const height = edge.includes('n')
      ? clampBetween(box.height - dy, minimum.height, bounds.height)
      : Math.min(Math.max(0, box.height), bounds.height)
    top = Math.max(0, bounds.height - height)
    bottom = bounds.height
  } else {
    if (edge.includes('n')) {
      const fixedBottom = Math.min(bottom, bounds.height)
      top = clampBetween(box.y + dy, 0, Math.max(0, fixedBottom - minimum.height))
      bottom = fixedBottom
    }
    if (edge.includes('s')) {
      const fixedTop = clampBetween(box.y, 0, bounds.height)
      bottom = clampBetween(
        bottom + dy,
        Math.min(bounds.height, fixedTop + minimum.height),
        bounds.height,
      )
      top = fixedTop
    }
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}

oracleProperty<ResizeHistory, true, ResizeCase>({
  id: 'workspace.resize-edges',
  law: {
    statement:
      'For every box the view can paint, viewport, edge or corner of the eight, pointer travel drawn from finite numbers, NaN and both infinities, and whether the panel is pinned to the bottom: a travel or box that is not finite returns the box unchanged; a side drag moves only its side and a corner both of its sides, so every edge the gesture does not name keeps its coordinate; the box stays inside the viewport and keeps its unnamed axis; when the panel started at or above the minimum size the grabbed axis still is; a pinned panel keeps its bottom edge on the viewport floor, so a bottom drag changes nothing and its top follows the upward drag; and the result never throws.',
    authority:
      'Decision of 2026-12-15, santuan (GitHub santuan): "CUando eso sucede puedo redimencionar de arriba, izquierda o derecha." and "Cuando esta floating quiero redimenzionarlo de todos los lados y corners", answered by the spec: "Each handle moves only its named edge(s) while the opposite edge stays fixed; the minimum size and viewport bounds are respected" and "a bottom-pinned one keeps its bottom edge fixed". src/lib/workspace.ts owns resizeFloatingBox; src/components/note-panes.tsx startResize and resizeFromKeyboard pass the painted box, the edge and the pointer travel.',
    limits:
      'The oracle judges the pure edge rule, with the painted box the view hands it. It does not judge the handle hit areas, the pointer handlers that measure the travel, the keyboard nudge step, the storage of the result by resizeFloating, or a box that the viewport clamp never produced.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: resizeHistoryArbitrary,
    runs: 200,
    fixedSeeds: [97],
    states: ['side', 'corner', 'pinned', 'not-a-number', 'at-the-minimum', 'at-the-viewport'],
    bases: 1,
    constructed: [
      {
        name: 'a-west-side',
        enters: ['side'],
        build: () =>
          rawResize(
            { x: 200, y: 100, width: 400, height: 300 },
            { width: 1200, height: 800 },
            'w',
            40,
            0,
            false,
          ),
      },
      {
        name: 'a-north-east-corner',
        enters: ['corner'],
        build: () =>
          rawResize(
            { x: 200, y: 100, width: 400, height: 300 },
            { width: 1200, height: 800 },
            'ne',
            30,
            -20,
            false,
          ),
      },
      {
        name: 'a-pinned-top-edge',
        enters: ['side', 'pinned'],
        build: () =>
          rawResize(
            { x: 200, y: 500, width: 400, height: 300 },
            { width: 1200, height: 800 },
            'n',
            0,
            -40,
            true,
          ),
      },
      {
        name: 'a-travel-that-is-not-a-number',
        enters: ['side', 'not-a-number'],
        build: () =>
          rawResize(
            { x: 200, y: 100, width: 400, height: 300 },
            { width: 1200, height: 800 },
            'e',
            'nan',
            0,
            false,
          ),
      },
      {
        name: 'a-shrink-to-the-minimum',
        enters: ['side', 'at-the-minimum'],
        build: () =>
          rawResize(
            { x: 200, y: 100, width: 400, height: 300 },
            { width: 1200, height: 800 },
            'e',
            -1500,
            0,
            false,
          ),
      },
      {
        name: 'a-grow-to-the-viewport-edge',
        enters: ['side', 'at-the-viewport'],
        build: () =>
          rawResize(
            { x: 200, y: 100, width: 400, height: 300 },
            { width: 1200, height: 800 },
            'e',
            1500,
            0,
            false,
          ),
      },
    ],
  },
  resolve: decodeResize,
  model: () => true,
  reached: (c) => {
    const states: string[] = [c.edge.length === 2 ? 'corner' : 'side']
    if (c.pinned) states.push('pinned')
    if (!Number.isFinite(c.dx) || !Number.isFinite(c.dy)) {
      states.push('not-a-number')
      return states
    }
    const result = expectedResize(c)
    const minimum = minimumBox(c.bounds)
    if (
      ((c.edge.includes('w') || c.edge.includes('e')) && result.width === minimum.width) ||
      (c.edge.includes('n') && result.height === minimum.height)
    ) {
      states.push('at-the-minimum')
    }
    const atViewport =
      (c.edge.includes('w') && result.x === 0) ||
      (c.edge.includes('e') && result.x + result.width === c.bounds.width) ||
      (!c.pinned && c.edge.includes('n') && result.y === 0) ||
      (!c.pinned && c.edge.includes('s') && result.y + result.height === c.bounds.height)
    if (atViewport) states.push('at-the-viewport')
    return states
  },
  driver: (c, observe) => {
    try {
      observe('resized', resizeFloatingBox(c.box, c.edge, c.dx, c.dy, c.bounds, c.pinned))
    } catch (error) {
      observe('resized', thrown(error))
    }
  },
  check: (c, observations) => {
    const observation = observations[0]!
    if (isThrown(observation.value))
      return violation(
        observation.checkpoint,
        `production threw: ${observation.value.threw}`,
        LAW_RESIZE_EDGES,
      )
    const actual = observation.value as EdgeBox
    const { box, bounds, edge, pinned } = c
    const minimum = minimumBox(bounds)

    if (!Number.isFinite(c.dx) || !Number.isFinite(c.dy)) {
      if (JSON.stringify(actual) !== JSON.stringify(box))
        return violation(
          observation.checkpoint,
          'a travel that is not a number changed the box',
          LAW_RESIZE_EDGES,
          { actual, expected: box },
        )
      return pass
    }

    if (pinned && actual.y + actual.height !== bounds.height)
      return violation(
        observation.checkpoint,
        'a pinned panel left the bottom edge',
        LAW_RESIZE_EDGES,
        { actual: actual.y + actual.height, expected: bounds.height },
      )

    const inside =
      actual.x >= 0 &&
      actual.y >= 0 &&
      actual.x + actual.width <= bounds.width &&
      actual.y + actual.height <= bounds.height
    if (!inside)
      return violation(
        observation.checkpoint,
        'the resized panel left the viewport',
        LAW_RESIZE_EDGES,
        { actual, bounds },
      )

    const horizontal = edge.includes('w') || edge.includes('e')
    const vertical = edge.includes('n') || (edge.includes('s') && !pinned)
    const movedUnnamedSide =
      (!horizontal && (actual.x !== box.x || actual.width !== box.width)) ||
      (!vertical && !pinned && (actual.y !== box.y || actual.height !== box.height)) ||
      (edge.includes('w') && actual.x + actual.width !== box.x + box.width) ||
      (edge.includes('e') && actual.x !== box.x) ||
      (!pinned && edge.includes('n') && actual.y + actual.height !== box.y + box.height) ||
      (!pinned && edge.includes('s') && actual.y !== box.y)
    if (movedUnnamedSide)
      return violation(
        observation.checkpoint,
        'a resize moved a side it does not name',
        LAW_RESIZE_EDGES,
        { actual, box, edge },
      )

    if (horizontal && box.width >= minimum.width && actual.width < minimum.width)
      return violation(
        observation.checkpoint,
        'the resized panel is below the minimum size',
        LAW_RESIZE_EDGES,
        { actual: actual.width, expected: minimum.width },
      )
    if (vertical && box.height >= minimum.height && actual.height < minimum.height)
      return violation(
        observation.checkpoint,
        'the resized panel is below the minimum size',
        LAW_RESIZE_EDGES,
        { actual: actual.height, expected: minimum.height },
      )

    const expected = expectedResize(c)
    if (JSON.stringify(actual) !== JSON.stringify(expected))
      return violation(
        observation.checkpoint,
        'the resized box is not the one the law owes',
        LAW_RESIZE_EDGES,
        { actual, expected },
      )

    return pass
  },
  calibrations: [
    {
      name: 'the east edge drags the left side along',
      law: LAW_RESIZE_EDGES,
      difference: 'a resize moved a side it does not name',
      history: { constructed: 'a-grow-to-the-viewport-edge' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const actual = observation.value as EdgeBox
          return {
            checkpoint: observation.checkpoint,
            value: { ...actual, x: actual.x + 10, width: actual.width - 10 },
          }
        }),
    },
    {
      name: 'a pinned panel resizes from its bottom edge',
      law: LAW_RESIZE_EDGES,
      difference: 'a pinned panel left the bottom edge',
      history: { constructed: 'a-pinned-top-edge' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const actual = observation.value as EdgeBox
          return {
            checkpoint: observation.checkpoint,
            value: { ...actual, y: actual.y - 20, height: actual.height },
          }
        }),
    },
    {
      name: 'a corner moves only one of its sides',
      law: LAW_RESIZE_EDGES,
      difference: 'the resized box is not the one the law owes',
      history: { constructed: 'a-north-east-corner' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const actual = observation.value as EdgeBox
          return {
            checkpoint: observation.checkpoint,
            value: { ...actual, width: actual.width + 10 },
          }
        }),
    },
    {
      name: 'a travel that is not a number still resizes',
      law: LAW_RESIZE_EDGES,
      difference: 'a travel that is not a number changed the box',
      history: { constructed: 'a-travel-that-is-not-a-number' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const actual = observation.value as EdgeBox
          return {
            checkpoint: observation.checkpoint,
            value: { ...actual, width: actual.width - 10 },
          }
        }),
    },
    {
      name: 'a shrink slips below the minimum',
      law: LAW_RESIZE_EDGES,
      difference: 'the resized panel is below the minimum size',
      history: { constructed: 'a-shrink-to-the-minimum' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const actual = observation.value as EdgeBox
          return {
            checkpoint: observation.checkpoint,
            value: { ...actual, width: minimumBox({ width: 1200, height: 800 }).width - 10 },
          }
        }),
    },
  ],
})
