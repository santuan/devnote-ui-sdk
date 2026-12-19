/**
 * Oracle: the copy a tab drag carries is a promise to the user about what a
 * release would do. It has to say the same thing the release will do, at every
 * pointer position: reorder inside its own strip, join the strip under the
 * pointer, open a column on the right edge, or float anywhere else. A copy that
 * disagrees with the drop is worse than no copy at all, because it teaches the
 * wrong gesture.
 *
 * The oracle judges the pure hint only. It does not judge the pointer geometry
 * that produced a drop, the DOM copy `bindDragPreview` builds, or how the
 * stylesheet paints it; `src/components/tab-drag.test.ts` holds those.
 */
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
import {
  previewCenterShift,
  previewGrip,
  tabBoundary,
  tabDropHint,
  type TabDrop,
  type TabDropHint,
} from './tab-drag'

const LAW_HINT = 'the copy shows what a release would do'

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

type Case = { drop: TabDrop | null; own: boolean }

const dropArbitrary: fc.Arbitrary<TabDrop | null> = fc.oneof(
  fc.constant(null),
  fc.record({ kind: fc.constant('pane' as const), paneId: fc.string() }),
  fc.record({ kind: fc.constant('column' as const), width: fc.integer({ min: 0, max: 100 }) }),
  fc.record({ kind: fc.constant('floating' as const), x: fc.integer(), y: fc.integer() }),
)

function promised(drop: TabDrop | null): TabDropHint {
  if (drop?.kind === 'pane') return 'group'
  if (drop?.kind === 'column') return 'column'
  return 'float'
}

oracleProperty<Case, true, Case>({
  id: 'tab-drag.hint',
  law: {
    statement:
      'For every drop target and every position inside or outside the tab’s own strip, the hint shown on the copy equals what releasing there does: reorder inside its own strip, group over another strip, column on the right edge, and float anywhere else.',
    authority:
      'Decision by santuan (GitHub santuan), 2026-12-11: a dragged tab must indicate that it started floating before the release, and the copy shows the drop outcome live. src/components/note-panes.tsx owns the geometry; src/lib/tab-drag.ts owns the mapping.',
    limits:
      'The oracle judges the pure mapping only. It does not judge the pointer geometry that produced a drop, the DOM copy, or the stylesheet.',
  },
  owns: ['src/lib/tab-drag.ts'],
  histories: {
    arbitrary: fc.record({ drop: dropArbitrary, own: fc.boolean() }),
    runs: 200,
    fixedSeeds: [3, 11],
    states: ['own-strip', 'another-strip', 'right-edge', 'no-target'],
    bases: 1,
    constructed: [
      {
        name: 'over-its-own-strip',
        enters: ['own-strip'],
        build: () => ({ drop: { kind: 'floating', x: 0, y: 0 }, own: true }),
      },
      {
        name: 'over-another-strip',
        enters: ['another-strip'],
        build: () => ({ drop: { kind: 'pane', paneId: 'p1' }, own: false }),
      },
      {
        name: 'on-the-right-edge',
        enters: ['right-edge'],
        build: () => ({ drop: { kind: 'column', width: 30 }, own: false }),
      },
      {
        name: 'outside-every-target',
        enters: ['no-target'],
        build: () => ({ drop: null, own: false }),
      },
    ],
    fixed: [
      { name: 'over its own strip', history: { drop: { kind: 'floating', x: 0, y: 0 }, own: true } },
      { name: 'over a body', history: { drop: { kind: 'floating', x: 10, y: 20 }, own: false } },
      { name: 'over another strip', history: { drop: { kind: 'pane', paneId: 'p1' }, own: false } },
    ],
  },
  resolve: (history) => history,
  model: () => true,
  reached: (history) => {
    if (history.own) return ['own-strip']
    if (history.drop?.kind === 'pane') return ['another-strip']
    if (history.drop?.kind === 'column') return ['right-edge']
    return ['no-target']
  },
  driver: (history, observe) => {
    try {
      observe('hint', tabDropHint(history.drop, history.own))
    } catch (error) {
      observe('hint', thrown(error))
    }
  },
  check: (history, observations) => {
    const observed = observations[0]!.value
    if (isThrown(observed))
      return violation(observations[0]!.checkpoint, `production threw: ${observed.threw}`, LAW_HINT)
    const shown = observed as TabDropHint
    const wanted = history.own ? 'reorder' : promised(history.drop)
    if (shown !== wanted)
      return violation(observations[0]!.checkpoint, 'the copy promised another drop', LAW_HINT, {
        actual: shown,
        expected: wanted,
      })

    // Second formulation: the own strip overrides every target, and a target's
    // payload (its id, width or point) never changes the promise.
    if (tabDropHint(null, true) !== 'reorder' || tabDropHint({ kind: 'pane', paneId: 'x' }, true) !== 'reorder')
      return violation(observations[0]!.checkpoint, 'the own strip did not override every target', LAW_HINT)
    if (!history.own) {
      if (
        history.drop?.kind === 'pane' &&
        tabDropHint({ kind: 'pane', paneId: `${history.drop.paneId}-other` }, false) !== shown
      )
        return violation(observations[0]!.checkpoint, 'the pane id changed the promise', LAW_HINT)
      if (
        history.drop?.kind === 'column' &&
        tabDropHint({ kind: 'column', width: history.drop.width + 1 }, false) !== shown
      )
        return violation(observations[0]!.checkpoint, 'the column width changed the promise', LAW_HINT)
      if (
        history.drop?.kind === 'floating' &&
        tabDropHint({ kind: 'floating', x: history.drop.x + 1, y: history.drop.y - 1 }, false) !== shown
      )
        return violation(observations[0]!.checkpoint, 'the point changed the promise', LAW_HINT)
      if (history.drop === null && tabDropHint({ kind: 'floating', x: 0, y: 0 }, false) !== shown)
        return violation(observations[0]!.checkpoint, 'no target and a floating point disagree', LAW_HINT)
    }
    return pass
  },
  calibrations: [
    {
      name: 'a copy that floats while it would reorder',
      law: LAW_HINT,
      difference: 'the copy promised another drop',
      history: { fixed: 'over its own strip' },
      corrupt: (trace) =>
        trace.map((observation) => ({ ...observation, value: 'float' as TabDropHint })),
    },
    {
      name: 'a copy that groups while it would float',
      law: LAW_HINT,
      difference: 'the copy promised another drop',
      history: { fixed: 'over a body' },
      corrupt: (trace) =>
        trace.map((observation) => ({ ...observation, value: 'group' as TabDropHint })),
    },
  ],
})

// ---------------------------------------------------------------------------
// 2. The copy sits in the pointer's hand
// ---------------------------------------------------------------------------

const LAW_ANCHOR = 'the copy is centered under the pointer and hangs below it'
type AnchorCase = {
  left: number
  top: number
  width: number
  copyWidth: number
  offset: number
}

const ANCHOR_CASE: AnchorCase = {
  left: 100,
  top: 50,
  width: 88,
  copyWidth: 160,
  offset: 14,
}

oracleProperty<AnchorCase, true, AnchorCase>({
  id: 'tab-drag.anchor',
  law: {
    statement:
      'For every tab box, copy width and offset, the copy’s grip point is the tab’s horizontal center and sits `offset` pixels above the copy’s top, and the centering shift puts the copy’s center exactly on the tab’s center, so the copy hangs centered and a little below the pointer.',
    authority:
      'Decision by santuan (GitHub santuan), 2026-12-11: the floating copy follows the pointer centered, with a small offset below it. src/lib/tab-drag.ts owns the mapping; src/components/note-panes.tsx measures the copy.',
    limits:
      'The oracle judges the anchor arithmetic only. It does not judge the pointer events, the measured copy, or the stylesheet.',
  },
  owns: ['src/lib/tab-drag.ts'],
  histories: {
    arbitrary: fc.record({
      left: fc.integer(),
      top: fc.integer(),
      width: fc.integer({ min: 1, max: 2000 }),
      copyWidth: fc.integer({ min: 1, max: 2000 }),
      offset: fc.integer({ min: 0, max: 64 }),
    }),
    runs: 200,
    fixedSeeds: [5, 17],
    states: ['offset-zero', 'copy-narrower', 'copy-wider'],
    bases: 1,
    constructed: [
      {
        name: 'hanging-on-the-tab',
        enters: ['offset-zero'],
        build: () => ({ ...ANCHOR_CASE, offset: 0 }),
      },
      {
        name: 'narrow-copy',
        enters: ['copy-narrower'],
        build: () => ({ ...ANCHOR_CASE, width: 200, copyWidth: 40 }),
      },
      {
        name: 'wide-copy',
        enters: ['copy-wider'],
        build: () => ({ ...ANCHOR_CASE, width: 40, copyWidth: 200 }),
      },
    ],
    fixed: [{ name: 'a short tab and a wide copy', history: ANCHOR_CASE }],
  },
  resolve: (history) => history,
  model: () => true,
  reached: (history) => {
    if (history.offset === 0) return ['offset-zero']
    if (history.copyWidth < history.width) return ['copy-narrower']
    if (history.copyWidth > history.width) return ['copy-wider']
    return []
  },
  driver: (history, observe) => {
    try {
      observe('anchor', {
        grip: previewGrip(history, history.offset),
        shift: previewCenterShift(history.width, history.copyWidth),
      })
    } catch (error) {
      observe('anchor', thrown(error))
    }
  },
  check: (history, observations) => {
    const observed = observations[0]!.value
    if (isThrown(observed))
      return violation(
        observations[0]!.checkpoint,
        `production threw: ${observed.threw}`,
        LAW_ANCHOR,
      )
    const shown = observed as {
      grip: { x: number; y: number }
      shift: number
    }
    const gripX = history.left + history.width / 2
    const gripY = history.top - history.offset
    if (shown.grip.x !== gripX || shown.grip.y !== gripY)
      return violation(observations[0]!.checkpoint, 'the grip is not the tab center', LAW_ANCHOR, {
        actual: shown.grip,
        expected: { x: gripX, y: gripY },
      })

    const copyCenter = history.left + shown.shift + history.copyWidth / 2
    const tabCenter = history.left + history.width / 2
    if (copyCenter !== tabCenter)
      return violation(observations[0]!.checkpoint, 'the copy is not centered', LAW_ANCHOR, {
        actual: copyCenter,
        expected: tabCenter,
      })
    return pass
  },
  calibrations: [
    {
      name: 'a grip held at the tab’s corner',
      law: LAW_ANCHOR,
      difference: 'the grip is not the tab center',
      history: { fixed: 'a short tab and a wide copy' },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: {
            ...(observation.value as { grip: { x: number; y: number }; shift: number }),
            grip: { x: ANCHOR_CASE.left, y: ANCHOR_CASE.top },
          },
        })),
    },
    {
      name: 'a copy that grows to the right',
      law: LAW_ANCHOR,
      difference: 'the copy is not centered',
      history: { fixed: 'a short tab and a wide copy' },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: {
            ...(observation.value as { grip: { x: number; y: number }; shift: number }),
            shift: 0,
          },
        })),
    },
  ],
})

// ---------------------------------------------------------------------------
// 3. A pointer over its own strip names the insertion boundary
// ---------------------------------------------------------------------------


const LAW_BOUNDARY = 'the strip turns a pointer into an insertion boundary'

type BoundaryPick = 'inside' | 'midpoint' | 'outside'

type BoundaryCase = {
  left: number
  top: number
  width: number
  height: number
  /** The tabs' widths, in strip order; their left edges are cumulative. */
  tabs: number[]
  /** Where the first tab starts, in the strip's scrollable content. */
  start: number
  scroll: number
  /** The destination chosen first, so a generated pointer lands where it says. */
  pick: BoundaryPick
  /** Where along and across the strip an inside or outside pick sits, in thousandths. */
  fx: number
  fy: number
  /** Which tab's midpoint a midpoint pick lands on. */
  tab: number
  /** Which side an outside pick falls past. */
  side: number
}

type BoundaryPlan = {
  strip: { left: number; top: number; right: number; bottom: number }
  tabs: { left: number; width: number }[]
  point: { x: number; y: number }
  scroll: number
}

/**
 * The plan a boundary history asks for: the strip and its tabs are laid out
 * first, then the pointer is drawn from them, so every pick reaches the place
 * it names instead of leaving two independent generators to cross by luck.
 */
function boundaryPlan(c: BoundaryCase): BoundaryPlan {
  let left = c.start
  const tabs = c.tabs.map((width) => {
    const tab = { left, width }
    left += width
    return tab
  })
  const strip = { left: c.left, top: c.top, right: c.left + c.width, bottom: c.top + c.height }
  const width = Math.max(0, strip.right - strip.left)
  const height = Math.max(0, strip.bottom - strip.top)
  const along = (value: number) => strip.left + Math.floor((value / 1000) * width)
  const across = (value: number) => strip.top + Math.floor((value / 1000) * height)

  if (c.pick === 'outside') {
    const shift = 1 + (c.fx % 5)
    switch (c.side % 4) {
      case 0:
        return { strip, tabs, scroll: c.scroll, point: { x: strip.left - shift, y: across(c.fy) } }
      case 1:
        return { strip, tabs, scroll: c.scroll, point: { x: strip.right + shift, y: across(c.fy) } }
      case 2:
        return { strip, tabs, scroll: c.scroll, point: { x: along(c.fx), y: strip.top - shift } }
      default:
        return { strip, tabs, scroll: c.scroll, point: { x: along(c.fx), y: strip.bottom + shift } }
    }
  }

  if (c.pick === 'midpoint' && tabs.length > 0) {
    const visible = tabs.filter((tab) => {
      const mid = strip.left - c.scroll + tab.left + tab.width / 2
      return mid >= strip.left && mid <= strip.right
    })
    if (visible.length > 0) {
      const chosen = visible[c.tab % visible.length]!
      return {
        strip,
        tabs,
        scroll: c.scroll,
        point: {
          x: strip.left - c.scroll + chosen.left + chosen.width / 2,
          y: across(c.fy),
        },
      }
    }
  }

  return { strip, tabs, scroll: c.scroll, point: { x: along(c.fx), y: across(c.fy) } }
}

/** The same rule written independently: the count of midpoints the pointer reached. */
function expectedBoundary(plan: BoundaryPlan): number | null {
  const { strip, point } = plan
  if (point.x < strip.left || point.x > strip.right) return null
  if (point.y < strip.top || point.y > strip.bottom) return null
  const at = point.x - strip.left + plan.scroll
  for (let index = 0; index < plan.tabs.length; index += 1) {
    const tab = plan.tabs[index]!
    if (at < tab.left + tab.width / 2) return index
  }
  return plan.tabs.length
}

const STRIP: BoundaryCase = {
  left: 0,
  top: 0,
  width: 600,
  height: 40,
  tabs: [100, 100],
  start: 0,
  scroll: 0,
  pick: 'inside',
  fx: 0,
  fy: 500,
  tab: 0,
  side: 0,
}

oracleProperty<BoundaryCase, true, BoundaryPlan>({
  id: 'tab-drag.boundary',
  law: {
    statement:
      'For every strip box, tab layout, scroll offset and pointer: a pointer inside the strip, its edges included, names the index of the first tab whose midpoint it has not reached, so the tab count is the end and a pointer exactly on a midpoint lands after that tab; a pointer outside the strip names no boundary at all.',
    authority:
      'Decision of 2026-12-13 (this session): the midpoint rule lived inside src/components/note-panes.tsx, where no test could reach it. It is extracted into src/lib/tab-drag.ts so the view only measures the DOM.',
    limits:
      'The oracle judges the pure rule only. It does not judge the DOM measurement that supplies the boxes, the pointer events, or the insertion line the stylesheet paints.',
  },
  owns: ['src/lib/tab-drag.ts'],
  histories: {
    arbitrary: fc.record({
      left: fc.integer({ min: -100, max: 800 }),
      top: fc.integer({ min: -100, max: 600 }),
      width: fc.integer({ min: 0, max: 600 }),
      height: fc.integer({ min: 0, max: 200 }),
      tabs: fc.array(fc.integer({ min: 0, max: 200 }), { maxLength: 6 }),
      start: fc.integer({ min: -200, max: 200 }),
      scroll: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 400 })),
      pick: fc.constantFrom('inside' as const, 'midpoint' as const, 'outside' as const),
      fx: fc.integer({ min: 0, max: 1000 }),
      fy: fc.integer({ min: 0, max: 1000 }),
      tab: fc.integer({ min: 0, max: 5 }),
      side: fc.integer({ min: 0, max: 3 }),
    }),
    runs: 200,
    fixedSeeds: [2, 13],
    states: ['front', 'back', 'at-a-midpoint', 'scrolled', 'one-tab', 'outside'],
    bases: 1,
    constructed: [
      {
        name: 'before-the-first-midpoint',
        enters: ['front'],
        build: () => ({ ...STRIP, fx: 0 }),
      },
      {
        name: 'past-the-last-midpoint',
        enters: ['back'],
        build: () => ({ ...STRIP, fx: 1000 }),
      },
      {
        name: 'exactly-on-a-midpoint',
        enters: ['at-a-midpoint'],
        build: () => ({ ...STRIP, pick: 'midpoint', tab: 0 }),
      },
      {
        // The strip is scrolled, so the same screen point reads a later tab than
        // it would at scroll 0: 60 becomes 210 in the strip's content.
        name: 'a-scrolled-strip',
        enters: ['scrolled'],
        build: () => ({ ...STRIP, scroll: 150, fx: 100 }),
      },
      {
        name: 'a-strip-of-one-tab',
        enters: ['one-tab'],
        build: () => ({ ...STRIP, tabs: [80], fx: 500 }),
      },
      {
        name: 'outside-the-strip',
        enters: ['outside'],
        build: () => ({ ...STRIP, pick: 'outside', side: 0 }),
      },
    ],
    fixed: [
      { name: 'after-the-last', history: { ...STRIP, fx: 1000 } },
      { name: 'on-the-left-edge', history: { ...STRIP, fx: 0, fy: 0 } },
      { name: 'on-a-midpoint', history: { ...STRIP, pick: 'midpoint', tab: 0 } },
    ],
  },
  resolve: boundaryPlan,
  model: () => true,
  reached: (plan) => {
    const { point, strip } = plan
    if (
      point.x < strip.left ||
      point.x > strip.right ||
      point.y < strip.top ||
      point.y > strip.bottom
    )
      return ['outside']
    if (plan.tabs.length === 0) return []
    const at = point.x - strip.left + plan.scroll
    if (plan.tabs.some((tab) => at === tab.left + tab.width / 2)) return ['at-a-midpoint']
    if (plan.tabs.length === 1) return ['one-tab']
    const boundary = expectedBoundary(plan)
    if (plan.scroll !== 0) return ['scrolled']
    if (boundary === 0) return ['front']
    if (boundary === plan.tabs.length) return ['back']
    return []
  },
  driver: (plan, observe) => {
    try {
      observe('boundary', tabBoundary(plan.strip, plan.tabs, plan.point, plan.scroll))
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
    const shown = observed as number | null
    const { point, strip } = plan
    // The strip's own edges are inclusive: a pointer exactly on one is inside.
    const inside =
      point.x >= strip.left &&
      point.x <= strip.right &&
      point.y >= strip.top &&
      point.y <= strip.bottom
    if (inside && shown === null)
      return violation(observations[0]!.checkpoint, 'the strip edge was treated as outside', LAW_BOUNDARY)
    const wanted = expectedBoundary(plan)
    if (shown !== wanted)
      return violation(
        observations[0]!.checkpoint,
        'the boundary does not match the midpoints',
        LAW_BOUNDARY,
        { actual: shown, expected: wanted },
      )
    if (shown !== null && (shown < 0 || shown > plan.tabs.length))
      return violation(
        observations[0]!.checkpoint,
        'the boundary left the strip',
        LAW_BOUNDARY,
        { actual: shown, expected: `0..${plan.tabs.length}` },
      )
    return pass
  },
  calibrations: [
    {
      name: 'a boundary that ignores the pointer',
      law: LAW_BOUNDARY,
      difference: 'does not match the midpoints',
      history: { fixed: 'after-the-last' },
      corrupt: (trace) => trace.map((observation) => ({ ...observation, value: 0 })),
    },
    {
      name: 'the strip edge treated as outside',
      law: LAW_BOUNDARY,
      difference: 'the strip edge was treated as outside',
      history: { fixed: 'on-the-left-edge' },
      corrupt: (trace) => trace.map((observation) => ({ ...observation, value: null })),
    },
  ],
})

