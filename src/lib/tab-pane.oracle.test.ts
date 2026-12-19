/**
 * Oracle: every tab or panel drop does what its destination promises, and the
 * panes left behind are exactly the ones still needed.
 *
 * The model in `src/lib/workspace.ts` owns promises that no view can repair
 * afterwards:
 *
 * - A reorder moves a tab inside one strip and nothing else: the same notes,
 *   the same front tab, the same panes and columns.
 * - A tab dropped on another strip lands at the end of that strip and is shown,
 *   and a pane that gave up its last tab goes away with its column. The notes
 *   area always keeps one docked column, so emptying the last one docked brings
 *   an empty docked pane back in a whole column instead of leaving none.
 * - A panel joined to a strip (a floating panel dropped on it, or a panel
 *   dropped on an empty column) appends its tabs without losing one, shows its
 *   front tab, and the panel and its column go away, with the same empty docked
 *   pane coming back when that was the last column.
 * - A panel docked after a column becomes a column right after it with the same
 *   tabs; when the target column's pane is empty it fills that column instead
 *   of opening another, and an empty panel dropped there simply closes.
 * - No drop changes a pane or a column it was not aimed at.
 *
 * Observations record panes as their strip, front tab and place (a column
 * position or a floating point), plus the active pane and the column widths.
 * They never record pane ids or column ids: the model mints random ones, so a
 * recorded id would make a replay differ from the run it replays.
 *
 * The oracle judges the pure model only. The pointer geometry that chooses a
 * destination belongs to `src/components/note-panes.tsx` and
 * `src/lib/tab-drag.oracle.test.ts`; the placement postconditions of a moved
 * pane, a tab sent to a new column and a detached tab belong to
 * `workspace.placement`; the per-operation postconditions of opening, closing
 * and floating belong to `workspace.operations`. After a column is dropped the
 * invariants check the remaining widths as a count, a sum of 100 and the
 * minimum share; the exact refit belongs to the same `workspace.placement`.
 */
import type { Observation, Verdict } from '@tanstack/oracles'
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
import {
  MAX_COLUMNS,
  MIN_COLUMN,
  closeTab,
  createWorkspace,
  dockPane,
  groupPane,
  movePane,
  moveTabToFloating,
  moveTabToNewColumn,
  moveTabToPane,
  openNote,
  openNoteIn,
  reorderTab,
  type Columns,
  type Placement,
  type Workspace,
} from './workspace'

const LAW = 'a drop does what its destination promises'

const NOTES = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'] as const

/** A pane as the law reads it: the strip, the tab on screen and where it lives. */
type PaneView = { tabs: string[]; active: string | null; place: string }

type DropView = {
  panes: PaneView[]
  active: number
  columns: number[]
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

function placeOf(placement: Placement, columns: Columns): string {
  if (placement.kind === 'floating') return `float:${placement.x},${placement.y}`
  const index = columns.findIndex((column) => column.id === placement.columnId)
  return `col:${index}`
}

function view(workspace: Workspace): DropView {
  const active = workspace.panes.findIndex((pane) => pane.id === workspace.activePaneId)
  return {
    panes: workspace.panes.map((pane) => ({
      tabs: [...pane.notes],
      active: pane.activeNoteId,
      place: placeOf(pane.placement, workspace.columns),
    })),
    active: active === -1 ? -1 : active,
    columns: workspace.columns.map((column) => column.width),
  }
}

function columnIndex(place: string): number {
  const match = /^col:(\d+)$/.exec(place)
  return match ? Number(match[1]) : -1
}

function isFloatingPlace(place: string): boolean {
  return /^float:-?[\d.]+,-?[\d.]+$/.test(place)
}

/** The place of a surviving pane once the column at `dropped` is gone. */
function dropPlace(place: string, dropped: number): string {
  const index = columnIndex(place)
  return index > dropped ? `col:${index - 1}` : place
}

/** The place of a docked pane once a column opens at `at`. */
function insertPlace(place: string, at: number): string {
  const index = columnIndex(place)
  return index >= at ? `col:${index + 1}` : place
}

// ---------------------------------------------------------------------------
// 1. Gestures and their promised effect
// ---------------------------------------------------------------------------

type ReorderOp = { kind: 'reorder'; pane: number; tab: number; before: number }
type StripMoveOp = { kind: 'toStrip'; from: number; tab: number; to: number }
type GroupOp = { kind: 'group'; from: number; to: number }
type DockOp = { kind: 'dock'; pane: number; after: number }

type Op =
  | { kind: 'open'; note: string }
  | ReorderOp
  | StripMoveOp
  | GroupOp
  | DockOp
  | { kind: 'float'; pane: number; x: number; y: number }
  | { kind: 'toColumn'; pane: number; tab: number }
  | { kind: 'dockOnEmpty' }
  | { kind: 'closeTab'; pane: number; tab: number }

const PANE_INDEX = fc.integer({ min: 0, max: 4 })
const TAB_INDEX = fc.integer({ min: 0, max: 4 })

const opArbitrary: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant('open' as const), note: fc.constantFrom(...NOTES) }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('reorder' as const),
      pane: PANE_INDEX,
      tab: TAB_INDEX,
      before: fc.integer({ min: -2, max: 6 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('toStrip' as const),
      from: PANE_INDEX,
      tab: TAB_INDEX,
      to: PANE_INDEX,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('group' as const),
      from: PANE_INDEX,
      to: PANE_INDEX,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('dock' as const),
      pane: PANE_INDEX,
      after: fc.integer({ min: -1, max: 3 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('float' as const),
      pane: PANE_INDEX,
      x: fc.integer({ min: -200, max: 1200 }),
      y: fc.integer({ min: -200, max: 800 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('toColumn' as const),
      pane: PANE_INDEX,
      tab: TAB_INDEX,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant('dockOnEmpty' as const) }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('closeTab' as const),
      pane: PANE_INDEX,
      tab: TAB_INDEX,
    }),
  },
)

/**
 * Three docked columns (one empty, the slot the panel-drop gesture needs) and
 * one floating panel, so every gesture has something real to act on from the
 * first step. Built with `openNoteIn`, so a defect in the active-pane choice
 * cannot change the structure the constructed histories rely on.
 */
function seedWorkspace(): Workspace {
  const empty = createWorkspace(1000)
  const firstPane = empty.panes[0]!.id
  const first = openNoteIn(empty, firstPane, 'n1', 1001)
  const twoTabs = openNoteIn(first, firstPane, 'n2', 1002)
  const threeTabs = openNoteIn(twoTabs, firstPane, 'n3', 1003)
  const split = moveTabToNewColumn(threeTabs, firstPane, 'n3', 1004)
  const secondPane = split.panes[1]!.id
  const emptied = moveTabToNewColumn(split, secondPane, 'n3', 1005)
  const thirdPane = emptied.panes[2]!.id
  const fourTabs = openNoteIn(emptied, thirdPane, 'n4', 1006)
  const fiveTabs = openNoteIn(fourTabs, thirdPane, 'n5', 1007)
  return moveTabToFloating(fiveTabs, thirdPane, 'n4', { x: 120, y: 80 }, 1008)
}

function apply(workspace: Workspace, op: Op, now: number): Workspace {
  const paneId = (index: number) => workspace.panes[index]?.id ?? 'missing'
  const noteOf = (index: number, tab: number) => workspace.panes[index]?.notes[tab] ?? 'missing'

  switch (op.kind) {
    case 'open':
      return openNote(workspace, op.note, now)
    case 'reorder':
      return reorderTab(workspace, paneId(op.pane), noteOf(op.pane, op.tab), op.before, now)
    case 'toStrip':
      return moveTabToPane(workspace, paneId(op.from), noteOf(op.from, op.tab), paneId(op.to), now)
    case 'group':
      return groupPane(workspace, paneId(op.from), paneId(op.to), now)
    case 'dock':
      return dockPane(
        workspace,
        paneId(op.pane),
        op.after >= 0 ? workspace.columns[op.after]?.id ?? null : null,
        now,
      )
    case 'float':
      return movePane(workspace, paneId(op.pane), { kind: 'floating', x: op.x, y: op.y }, now)
    case 'toColumn':
      return moveTabToNewColumn(workspace, paneId(op.pane), noteOf(op.pane, op.tab), now)
    case 'dockOnEmpty': {
      // The gesture is "drop the panel in hand on the empty pane's header": the
      // panel is the one floating, and without an empty column there is no drop.
      const floating = workspace.panes.find((pane) => pane.placement.kind === 'floating')
      const slot = workspace.panes.find(
        (pane) => pane.placement.kind === 'column' && pane.notes.length === 0,
      )
      if (!floating || !slot || slot.placement.kind !== 'column') return workspace
      return dockPane(workspace, floating.id, slot.placement.columnId, now)
    }
    case 'closeTab':
      return closeTab(workspace, paneId(op.pane), noteOf(op.pane, op.tab), now)
  }
}

// ---------------------------------------------------------------------------
// 2. Shared invariants and one comparison helper
// ---------------------------------------------------------------------------

function invariantViolation(observation: Observation): Verdict | undefined {
  const state = observation.value as DropView

  if (state.panes.length === 0)
    return violation(observation.checkpoint, 'the workspace lost every pane', LAW)
  const places = state.panes.map((pane) => pane.place)
  if (!places.some((place) => columnIndex(place) >= 0))
    return violation(
      observation.checkpoint,
      'the notes area lost its docked column',
      LAW,
      { actual: 0, expected: 'at least one docked column' },
    )
  if (state.active < 0 || state.active >= state.panes.length)
    return violation(observation.checkpoint, 'the active pane does not exist', LAW)

  for (const pane of state.panes) {
    if (pane.active === null) {
      if (pane.tabs.length !== 0)
        return violation(observation.checkpoint, 'a pane with tabs has no active tab', LAW, {
          actual: pane.tabs,
          expected: 'one active tab',
        })
      continue
    }
    if (!pane.tabs.includes(pane.active))
      return violation(
        observation.checkpoint,
        'the active note is not one of its pane tabs',
        LAW,
        { actual: pane.active, expected: pane.tabs },
      )
  }

  const open = state.panes.flatMap((pane) => pane.tabs)
  if (new Set(open).size !== open.length)
    return violation(observation.checkpoint, 'a note is open in more than one tab', LAW)

  if (state.columns.length > MAX_COLUMNS)
    return violation(observation.checkpoint, 'more columns than the bound', LAW, {
      actual: state.columns.length,
      expected: `at most ${MAX_COLUMNS}`,
    })
  const total = state.columns.reduce((sum, width) => sum + width, 0)
  if (state.columns.length > 0 && total !== 100)
    return violation(observation.checkpoint, 'the columns do not add up to 100', LAW, {
      actual: state.columns,
    })
  if (state.columns.some((width) => !Number.isInteger(width) || width < MIN_COLUMN))
    return violation(observation.checkpoint, 'a column broke the minimum', LAW, {
      actual: state.columns,
    })

  const unknown = places.find(
    (place) =>
      !isFloatingPlace(place) &&
      (columnIndex(place) < 0 || columnIndex(place) >= state.columns.length),
  )
  if (unknown !== undefined)
    return violation(observation.checkpoint, 'a pane lives in no known place', LAW, {
      actual: unknown,
    })

  const docked = places.map(columnIndex).filter((index) => index >= 0)
  if (new Set(docked).size !== docked.length)
    return violation(observation.checkpoint, 'two panes share one column', LAW)
  for (let index = 0; index < state.columns.length; index += 1) {
    if (!docked.includes(index))
      return violation(observation.checkpoint, 'a column holds no pane', LAW, { actual: index })
  }

  return undefined
}

function sameView(
  checkpoint: string,
  difference: string,
  expected: DropView,
  actual: DropView,
): Verdict | undefined {
  if (JSON.stringify(expected) === JSON.stringify(actual)) return undefined
  return violation(checkpoint, difference, LAW, { actual, expected })
}

function samePanes(
  checkpoint: string,
  difference: string,
  expected: PaneView[],
  expectedActive: number,
  actual: DropView,
): Verdict | undefined {
  if (JSON.stringify(expected) !== JSON.stringify(actual.panes) || expectedActive !== actual.active)
    return violation(checkpoint, difference, LAW, {
      actual: { panes: actual.panes, active: actual.active },
      expected: { panes: expected, active: expectedActive },
    })
  return undefined
}

/** A drop whose panes or tab cannot exist leaves the layout exactly as it was. */
function unchangedViolation(kind: string, before: DropView, after: DropView): Verdict | undefined {
  return sameView(
    `after ${kind}`,
    `a ${kind} that cannot happen changed the layout`,
    before,
    after,
  )
}

// ---------------------------------------------------------------------------
// 3. What each drop promises
// ---------------------------------------------------------------------------

/** The boundary is a position in the strip as it stood before the drop. */
function reorderViolation(op: ReorderOp, before: DropView, after: DropView): Verdict | undefined {
  const pane = before.panes[op.pane]
  const note = pane?.tabs[op.tab]
  if (!pane || note === undefined || !Number.isInteger(op.before))
    return unchangedViolation('reorder', before, after)

  const boundary = Math.max(0, Math.min(op.before, pane.tabs.length))
  const remaining = pane.tabs.filter((id) => id !== note)
  const landing = pane.tabs.filter((id, index) => id !== note && index < boundary).length
  const tabs = [...remaining]
  tabs.splice(landing, 0, note)

  const expected: DropView = {
    panes: before.panes.map((candidate, index) =>
      index === op.pane ? { tabs, active: candidate.active, place: candidate.place } : candidate,
    ),
    active: before.active,
    columns: before.columns,
  }
  return sameView(
    'after reorder',
    'the tab did not land at the drop boundary',
    expected,
    after,
  )
}

/** A tab dropped on another strip joins it; the source pane goes with its last tab. */
function stripMoveViolation(
  op: StripMoveOp,
  before: DropView,
  after: DropView,
): Verdict | undefined {
  const source = before.panes[op.from]
  const target = before.panes[op.to]
  const note = source?.tabs[op.tab]
  if (!source || !target || op.from === op.to || note === undefined)
    return unchangedViolation('tab drop', before, after)

  const remaining = source.tabs.filter((id) => id !== note)
  const sourceActive =
    source.active === note ? remaining[op.tab] ?? remaining[op.tab - 1] ?? null : source.active
  const dropped = remaining.length === 0 ? columnIndex(source.place) : -1

  const panes: PaneView[] = []
  before.panes.forEach((pane, index) => {
    const place = dropped >= 0 ? dropPlace(pane.place, dropped) : pane.place
    if (index === op.from) {
      if (remaining.length > 0) panes.push({ tabs: remaining, active: sourceActive, place })
      return
    }
    if (index === op.to) {
      panes.push({ tabs: [...pane.tabs, note], active: note, place })
      return
    }
    panes.push({ ...pane, place })
  })

  const targetAt = panes.findIndex((pane) => pane.tabs.includes(note))
  if (targetAt === -1)
    return violation('after tab drop', 'the dropped tab is not open anymore', LAW, {
      actual: after.panes,
    })

  if (dropped >= 0) {
    // The notes area always keeps one docked column: emptying the last one
    // brings an empty docked pane back in a column of its own.
    const kept = before.columns.length === 1
    const columns = Math.max(1, before.columns.length - 1)
    if (after.columns.length !== columns)
      return violation('after tab drop', 'the emptied pane left its column behind', LAW, {
        actual: after.columns,
        expected: `${columns} columns`,
      })
    if (kept)
      return sameView(
        'after tab drop',
        'the emptied last column did not get its empty docked pane back',
        {
          panes: [...panes, { tabs: [], active: null, place: 'col:0' }],
          active: targetAt,
          columns: [100],
        },
        after,
      )
    return samePanes(
      'after tab drop',
      'the tab drop changed the pane it did not land on',
      panes,
      targetAt,
      after,
    )
  }

  return sameView(
    'after tab drop',
    'the tab did not join the strip it was dropped on',
    { panes, active: targetAt, columns: before.columns },
    after,
  )
}

/** A panel joined to a strip appends its tabs, shows its front tab, and goes away. */
function groupViolation(op: GroupOp, before: DropView, after: DropView): Verdict | undefined {
  const source = before.panes[op.from]
  const target = before.panes[op.to]
  if (!source || !target || op.from === op.to || source.tabs.length === 0)
    return unchangedViolation('group', before, after)

  const dropped = columnIndex(source.place)
  const tabs = [...target.tabs, ...source.tabs]
  const activeNote = source.active ?? tabs[0] ?? null

  const panes: PaneView[] = []
  before.panes.forEach((pane, index) => {
    if (index === op.from) return
    const place = dropped >= 0 ? dropPlace(pane.place, dropped) : pane.place
    if (index === op.to) panes.push({ tabs, active: activeNote, place })
    else panes.push({ ...pane, place })
  })

  const targetAt = op.to - (op.from < op.to ? 1 : 0)

  if (dropped >= 0) {
    // The notes area always keeps one docked column: emptying the last one
    // brings an empty docked pane back in a column of its own.
    const kept = before.columns.length === 1
    const columns = Math.max(1, before.columns.length - 1)
    if (after.columns.length !== columns)
      return violation('after group', 'the grouped pane left its column behind', LAW, {
        actual: after.columns,
        expected: `${columns} columns`,
      })
    if (kept)
      return sameView(
        'after group',
        'the emptied last column did not get its empty docked pane back',
        {
          panes: [...panes, { tabs: [], active: null, place: 'col:0' }],
          active: targetAt,
          columns: [100],
        },
        after,
      )
    return samePanes(
      'after group',
      'grouping changed the pane it was not dropped on',
      panes,
      targetAt,
      after,
    )
  }

  return sameView(
    'after group',
    'the panel did not join the strip it was dropped on',
    { panes, active: targetAt, columns: before.columns },
    after,
  )
}

/** A floating panel docks after a column, fills an empty one, or closes when empty. */
function dockViolation(op: DockOp, before: DropView, after: DropView): Verdict | undefined {
  const floating = before.panes[op.pane]
  if (!floating || !isFloatingPlace(floating.place))
    return unchangedViolation('dock', before, after)

  const slotColumn = op.after >= 0 && op.after < before.columns.length ? op.after : -1
  const slotIndex =
    slotColumn >= 0 ? before.panes.findIndex((pane) => pane.place === `col:${slotColumn}`) : -1

  if (slotIndex >= 0 && before.panes[slotIndex]!.tabs.length === 0) {
    if (floating.tabs.length === 0) {
      // An empty panel has nothing to dock: it closes, and the empty column stays.
      const panes = before.panes.filter((_, index) => index !== op.pane)
      if (JSON.stringify(after.columns) !== JSON.stringify(before.columns))
        return violation('after dock', 'closing the empty panel changed the columns', LAW, {
          actual: after.columns,
          expected: before.columns,
        })
      if (JSON.stringify(after.panes) !== JSON.stringify(panes))
        return violation('after dock', 'the empty panel did not close', LAW, {
          actual: after.panes,
          expected: panes,
        })
      return undefined
    }

    const tabs = [...before.panes[slotIndex]!.tabs, ...floating.tabs]
    const panes = before.panes.flatMap((pane, index) => {
      if (index === op.pane) return []
      if (index === slotIndex) return [{ ...pane, tabs, active: floating.active }]
      return [pane]
    })
    const targetAt = panes.findIndex((pane) => pane.tabs.includes(tabs[0]!))
    if (JSON.stringify(after.columns) !== JSON.stringify(before.columns))
      return violation('after dock', 'filling the empty column changed the columns', LAW, {
        actual: after.columns,
        expected: before.columns,
      })
    return samePanes(
      'after dock',
      'the panel did not fill the empty column it was dropped on',
      panes,
      targetAt,
      after,
    )
  }

  if (before.columns.length >= MAX_COLUMNS) return unchangedViolation('dock', before, after)

  const at = slotColumn >= 0 ? slotColumn + 1 : before.columns.length
  const panes = before.panes.map((pane, index) =>
    index === op.pane
      ? { tabs: [...pane.tabs], active: pane.active, place: `col:${at}` }
      : { ...pane, place: insertPlace(pane.place, at) },
  )

  if (after.columns.length !== before.columns.length + 1)
    return violation('after dock', 'the panel did not open a column', LAW, {
      actual: after.columns,
      expected: `${before.columns.length + 1} columns`,
    })

  return samePanes(
    'after dock',
    'the panel did not dock after the column it was dropped on',
    panes,
    op.pane,
    after,
  )
}

/**
 * Dropping a panel on an empty column's header is the gesture that must fill
 * that column. The driver resolves the target from the state, because the view
 * hit-tests the DOM; with no empty column the gesture cannot happen.
 */
function dockOnEmptyViolation(before: DropView, after: DropView): Verdict | undefined {
  const slot = before.panes.find(
    (pane) => columnIndex(pane.place) >= 0 && pane.tabs.length === 0,
  )
  const floating = before.panes.findIndex((pane) => isFloatingPlace(pane.place))
  if (!slot || floating < 0)
    return unchangedViolation('dock on an empty column', before, after)
  return dockViolation(
    { kind: 'dock', pane: floating, after: columnIndex(slot.place) },
    before,
    after,
  )
}

// ---------------------------------------------------------------------------
// 4. The property
// ---------------------------------------------------------------------------
oracleProperty<{ ops: Op[] }, true, Op[]>({
  id: 'tab-pane.drops',
  law: {
    statement:
      'For every sequence of opening a note, reordering a tab, dropping a tab on another strip, sending a tab to a new column, joining a panel to a strip, floating a pane, docking a panel (also on the header of an empty column) and closing a tab, the workspace keeps at least one pane and at least one docked column, an active pane that exists, every pane showing one of its own tabs, every note open in at most one tab, exactly one pane per column and whole columns that add up to 100 with the minimum share each; a reorder moves only that strip and lands the tab at the boundary it was dropped on, keeping the front tab; a tab dropped on another strip is appended and shown there, and a pane that loses its last tab goes away with its column, that column coming back as an empty docked pane in a column of 100 when it was the last one docked; a panel joined to a strip appends its tabs without losing one and shows its front tab, and the panel and its column go away, with the same empty docked pane in a column of 100 coming back when that was the last one docked; a floating panel docked after a column becomes a column right after that one with the same tabs, filling that column when its pane is empty instead of opening another and closing instead when the panel is empty; and no drop changes a pane or a column it was not aimed at.',
    authority:
      'Decision by santuan (GitHub santuan), 2026-12-11, on the user request in this session and the recorded decisions (a tab dragged inside its strip reorders; a panel dropped on a strip groups there; a panel dropped on an empty column fills it instead of opening another; an empty panel just closes). AGENTS.md fixes the same rules: a note lives in one tab of the whole workspace, a column holds one pane, a move that empties its source closes it, and a docked pane lives in exactly one column. src/lib/workspace.ts holds the model; src/lib/workspace.test.ts pins the same gestures by example.',
    limits:
      'The oracle judges the pure model only. The pointer geometry that picks a destination and the DOM copy belong to src/components/note-panes.tsx, src/components/tab-drag.test.ts and src/lib/tab-drag.oracle.test.ts. The placement postconditions of a moved pane, a tab sent to a new column and a detached tab belong to workspace.placement, and the per-operation postconditions of opening, closing and floating belong to workspace.operations; this law uses those gestures and checks only the shared invariants and the drops it owns. After a column is dropped it checks the remaining widths as a count, a sum of 100 and the minimum, not their exact refit, except when the last docked column goes away and the empty docked pane comes back in a column of 100, which is checked exactly. The last docked column emptied by a drop is exercised by a fixed history and its calibration; the measured reach line reports which outcomes they did reach.',
  },
  owns: ['src/lib/workspace.ts'],
  histories: {
    arbitrary: fc.record({
      ops: fc.array(opArbitrary, { minLength: 1, maxLength: 12 }),
    }),
    runs: 200,
    fixedSeeds: [19, 53],
    states: [
      'reordered-and-changed',
      'tab-joined-a-strip',
      'pane-emptied',
      'panel-joined-a-strip',
      'panel-filled-an-empty-column',
      'panel-docked-a-column',
      'main-pane-kept',
    ],
    measured: ['floating-panel'],
    bases: 1,
    constructed: [
      {
        name: 'reorder-the-strip',
        enters: ['reordered-and-changed'],
        build: (generated) => ({
          ops: [{ kind: 'reorder', pane: 0, tab: 0, before: 2 }, ...generated.ops.slice(0, 10)],
        }),
      },
      {
        name: 'group-the-panel',
        enters: ['panel-joined-a-strip'],
        build: (generated) => ({ ops: [{ kind: 'group', from: 3, to: 0 }, ...generated.ops.slice(0, 10)] }),
      },
      {
        name: 'join-the-empty-strip',
        enters: ['tab-joined-a-strip'],
        build: (generated) => ({
          ops: [{ kind: 'toStrip', from: 0, tab: 0, to: 1 }, ...generated.ops.slice(0, 10)],
        }),
      },
      {
        name: 'fill-the-empty-column',
        enters: ['panel-filled-an-empty-column'],
        build: (generated) => ({ ops: [{ kind: 'dockOnEmpty' }, ...generated.ops.slice(0, 10)] }),
      },
      {
        name: 'dock-the-panel',
        enters: ['panel-docked-a-column'],
        build: (generated) => ({ ops: [{ kind: 'dock', pane: 3, after: 0 }, ...generated.ops.slice(0, 10)] }),
      },
      {
        name: 'empty-the-last-docked-column',
        enters: ['main-pane-kept', 'pane-emptied'],
        build: (generated) => ({
          ops: [
            { kind: 'group', from: 0, to: 2 },
            { kind: 'group', from: 1, to: 0 },
            { kind: 'group', from: 0, to: 1 },
            ...generated.ops.slice(0, 9),
          ],
        }),
      },
    ],
    fixed: [
      {
        name: 'reorder-to-the-front',
        history: { ops: [{ kind: 'reorder', pane: 0, tab: 0, before: 2 }] },
      },
      {
        name: 'group-the-panel',
        history: { ops: [{ kind: 'group', from: 3, to: 0 }] },
      },
      {
        name: 'dock-on-the-empty-column',
        history: { ops: [{ kind: 'dock', pane: 3, after: 1 }] },
      },
      {
        name: 'dock-after-the-first-column',
        history: { ops: [{ kind: 'dock', pane: 3, after: 0 }] },
      },
      {
        name: 'dock-at-the-end',
        history: { ops: [{ kind: 'dock', pane: 3, after: -1 }] },
      },
      {
        name: 'close-the-last-tab-of-the-panel',
        history: { ops: [{ kind: 'closeTab', pane: 3, tab: 0 }] },
      },
      {
        // Two groups leave one docked column holding every note; the third takes
        // that last column's tabs into the floating panel, so the notes area has
        // to bring an empty docked pane back in a column of 100.
        name: 'empty-the-last-docked-column',
        history: {
          ops: [
            { kind: 'group', from: 0, to: 2 },
            { kind: 'group', from: 1, to: 0 },
            { kind: 'group', from: 0, to: 1 },
          ],
        },
      },
      {
        // The same outcome from a tab drop: the last docked column is left with a
        // single tab, and dropping that tab on the floating panel empties it.
        name: 'drop-the-last-tab-of-the-last-column',
        history: {
          ops: [
            { kind: 'group', from: 0, to: 2 },
            { kind: 'group', from: 1, to: 0 },
            { kind: 'closeTab', pane: 0, tab: 1 },
            { kind: 'closeTab', pane: 0, tab: 1 },
            { kind: 'closeTab', pane: 0, tab: 1 },
            { kind: 'toStrip', from: 0, tab: 0, to: 1 },
          ],
        },
      },
      {
        // A drop onto a strip already holding four tabs appends instead of
        // closing anything: the target keeps its four tabs and the fifth lands
        // at the end. The second move empties its docked source, so the third
        // comes from the floating panel that slides into its place.
        name: 'move-into-a-four-tab-strip',
        history: {
          ops: [
            { kind: 'toStrip', from: 2, tab: 0, to: 0 },
            { kind: 'toStrip', from: 2, tab: 0, to: 0 },
            { kind: 'toStrip', from: 2, tab: 0, to: 0 },
          ],
        },
      },
      {
        // Every column the workspace allows is already taken, so docking the
        // panel after a non-empty one changes nothing: no column to open, and
        // the panel keeps floating.
        name: 'dock-at-the-column-bound',
        history: {
          ops: [
            { kind: 'toColumn', pane: 0, tab: 0 },
            { kind: 'toColumn', pane: 0, tab: 0 },
            { kind: 'toColumn', pane: 2, tab: 0 },
            { kind: 'dock', pane: 3, after: 2 },
          ],
        },
      },
    ],
  },
  resolve: (history) => history.ops,
  model: () => true,
  /** Coverage evidence: which promised outcomes the histories reached. */
  reached: (ops, trace) => {
    const states = new Set<string>()
    let before: DropView | null = null
    for (let index = 0; index < trace.length; index += 1) {
      const value = trace[index]!.value
      if (isThrown(value)) continue
      const after = value as DropView
      if (before !== null) {
        const op = ops[index - 1]!
        const changed = JSON.stringify(before) !== JSON.stringify(after)
        if (op.kind === 'reorder' && changed) states.add('reordered-and-changed')
        if (op.kind === 'toStrip' && changed) states.add('tab-joined-a-strip')
        if (op.kind === 'group' && changed) states.add('panel-joined-a-strip')
        if ((op.kind === 'dock' || op.kind === 'dockOnEmpty') && changed) {
          const floating =
            op.kind === 'dock'
              ? before.panes[op.pane]
              : before.panes[before.panes.findIndex((pane) => isFloatingPlace(pane.place))]
          if (floating && isFloatingPlace(floating.place)) {
            if (after.columns.length > before.columns.length) states.add('panel-docked-a-column')
            else if (floating.tabs.length === 0) states.add('panel-closed-on-an-empty-column')
            else states.add('panel-filled-an-empty-column')
          }
        }
        if (after.panes.some((pane) => pane.tabs.length === 0)) states.add('pane-emptied')
        if (after.panes.some((pane) => isFloatingPlace(pane.place))) states.add('floating-panel')
        if (
          after.columns.length === 1 &&
          after.panes.some((pane) => isFloatingPlace(pane.place)) &&
          after.panes.some((pane) => columnIndex(pane.place) === 0 && pane.tabs.length === 0)
        )
          states.add('main-pane-kept')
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
          LAW,
        )
      const broken = invariantViolation(observation)
      if (broken) return broken
      if (index === 0) continue

      const op = ops[index - 1]!
      const before = observations[index - 1]!.value as DropView
      const after = observation.value as DropView
      const failure =
        (op.kind === 'reorder' ? reorderViolation(op, before, after) : undefined) ??
        (op.kind === 'toStrip' ? stripMoveViolation(op, before, after) : undefined) ??
        (op.kind === 'group' ? groupViolation(op, before, after) : undefined) ??
        (op.kind === 'dock' ? dockViolation(op, before, after) : undefined) ??
        (op.kind === 'dockOnEmpty' ? dockOnEmptyViolation(before, after) : undefined)
      if (failure) return failure
    }
    return pass
  },
  calibrations: [
    {
      name: 'a reorder that stays where it was',
      law: LAW,
      difference: 'did not land at the drop boundary',
      history: { fixed: 'reorder-to-the-front' },
      corrupt: (trace) =>
        trace.map((observation, index) =>
          index === 1 ? { checkpoint: observation.checkpoint, value: trace[0]!.value } : observation,
        ),
    },
    {
      name: 'a grouped panel that loses a tab',
      law: LAW,
      difference: 'did not join the strip',
      history: { fixed: 'group-the-panel' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const state = observation.value as DropView
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              panes: state.panes.map((pane) => {
                if (!pane.tabs.includes('n4')) return pane
                const tabs = pane.tabs.filter((id) => id !== 'n4')
                return { ...pane, tabs, active: tabs[0] ?? null }
              }),
            },
          }
        }),
    },
    {
      name: 'a dock that opens a column beside the empty one',
      law: LAW,
      difference: 'did not fill the empty column',
      history: { fixed: 'dock-on-the-empty-column' },
      corrupt: (trace) =>
        trace.map((observation, index) =>
          index === 1 ? { checkpoint: observation.checkpoint, value: trace[0]!.value } : observation,
        ),
    },
    {
      name: 'a dock that lands before its column',
      law: LAW,
      difference: 'did not dock after the column',
      history: { fixed: 'dock-after-the-first-column' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 1) return observation
          const state = observation.value as DropView
          const places = ['col:1', 'col:2', 'col:3', 'col:0']
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              panes: state.panes.map((pane, position) => ({
                ...pane,
                place: places[position] ?? pane.place,
              })),
            },
          }
        }),
    },
    {
      // The last docked column goes away with its pane, and the notes area owes
      // one docked column back: the emptied layout is no state the model allows.
      name: 'the last docked column that is not replaced',
      law: LAW,
      difference: 'lost its docked column',
      history: { fixed: 'empty-the-last-docked-column' },
      corrupt: (trace) =>
        trace.map((observation, index) => {
          if (index !== 3) return observation
          const state = observation.value as DropView
          return {
            checkpoint: observation.checkpoint,
            value: {
              ...state,
              panes: state.panes.filter((pane) => columnIndex(pane.place) < 0),
              columns: [],
            },
          }
        }),
    },
  ],
})
