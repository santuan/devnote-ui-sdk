/**
 * Oracle: the pointer geometry of the notes workspace decides the drop.
 *
 * The view measures rectangles and this module maps a pointer to the drop a
 * release performs. The order is the promise: a strip beats a dock header, a
 * dock header beats the right edge, the edge only opens a column when the model
 * can still birth one, and a tab from a floating panel returns to the pane under
 * the pointer instead of spawning another panel.
 *
 * A tab and a panel receive different strips: an empty pane's whole card stands
 * in for its collapsed line when a tab aims at it, and a panel never gets that
 * card, because a panel aims at a pane's header band and never at its body.
 *
 * The histories are plain rectangles and ids; no DOM is involved. `strips`,
 * `bodies` and `docks` are listed in mount order and the last containing box
 * wins, because overlapping panes must resolve the way the view mounts them.
 *
 * The layout is the notes area's measured box, and it is now part of the
 * routing: a pointer outside it is not a drop anywhere, so a release past the
 * window's edge changes nothing. In the DOM nothing sits outside it; only a
 * pointer that left the surface does.
 *
 * The oracle judges this pure router only. It does not judge the DOM measurement
 * that supplies the rectangles or the pointer events that call it.
 */
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
import type { Columns } from './workspace'
import { MAX_COLUMNS, newColumnWidth } from './workspace'
import {
  edgeColumn,
  panelDropAt,
  tabDropAt,
  type BodyTarget,
  type DockTarget,
  type PanelDrop,
  type Point,
  type Rect,
  type StripTarget,
} from './pane-geometry'

const LAW = 'the pointer geometry decides the drop'

type RectCase = { left: number; top: number; width: number; height: number }

/**
 * The destination a generated history aims at. The branch is chosen first, so
 * every history names a real drop instead of leaving two independent generators
 * to cross by luck: the pointer is then drawn from that branch's own rectangle.
 */
type Branch =
  | 'own-strip'
  | 'other-strip'
  | 'last-strip-wins'
  | 'strip-edge'
  | 'empty-pane-card'
  | 'right-edge'
  | 'edge-at-the-bound'
  | 'dock-header'
  | 'body'
  | 'own-panel-body'
  | 'outside-window'
  | 'outside-area'
  | 'no-target'

/**
 * A generated history: `rect` is the box the branch aims at (a strip, an empty
 * pane's card, a dock header, a body or the layout), and `dx`/`dy` place the
 * pointer inside it once the branch has built the geometry. `widths` is the
 * column list, so its count decides whether the right edge can still open one.
 */
type BranchCase = {
  branch: Branch
  rect: RectCase
  widths: number[]
  sourceFloating: boolean
  dx: number
  dy: number
}

type GeoPlan = {
  strips: StripTarget[]
  bodies: BodyTarget[]
  docks: DockTarget[]
  layout: Rect | null
  /** The window; a branch that measures no window uses its notes area as one. */
  surface?: Rect | null
  columns: Columns
  sourcePaneId: string
  sourceFloating: boolean
  point: Point
}

function toRect(c: RectCase): Rect {
  return { left: c.left, top: c.top, right: c.left + c.width, bottom: c.top + c.height }
}

function rect(x: number, y: number, width: number, height: number): RectCase {
  return { left: x, top: y, width, height }
}

/** The columns a history declares, labelled by their position. */
function columnList(widths: readonly number[]): Columns {
  return widths.map((width, index) => ({ id: `c${index}`, width }))
}

/** `value` folded into `0..modulus-1`, so a generated pointer stays in its box. */
function mod(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus
}

/** The point strictly inside `box`, never on one of its edges. */
function inside(box: Rect, dx: number, dy: number): Point {
  const width = Math.max(1, box.right - box.left)
  const height = Math.max(1, box.bottom - box.top)
  return {
    x: box.left + 1 + mod(dx, Math.max(1, width - 1)),
    y: box.top + 1 + mod(dy, Math.max(1, height - 1)),
  }
}

/** The point exactly on one of `box`'s edges, chosen by `pick`. */
function onEdge(box: Rect, pick: number): Point {
  const midX = box.left + Math.floor((box.right - box.left) / 2)
  const midY = box.top + Math.floor((box.bottom - box.top) / 2)
  switch (mod(pick, 4)) {
    case 0:
      return { x: box.left, y: midY }
    case 1:
      return { x: box.right, y: midY }
    case 2:
      return { x: midX, y: box.top }
    default:
      return { x: midX, y: box.bottom }
  }
}

/** The share of the layout the right edge claims, the same band the module uses. */
function edgeZone(layout: Rect): number {
  return Math.max(48, Math.min(80, (layout.right - layout.left) * 0.12))
}

/** The point inside the layout's edge zone, where a column can still open. */
function inEdge(layout: Rect, dx: number, dy: number): Point {
  const span = Math.max(1, Math.ceil(edgeZone(layout)))
  const height = Math.max(1, layout.bottom - layout.top)
  return { x: layout.right - mod(dx, span), y: layout.top + mod(dy, height) }
}

/** The point inside the layout but clear of its edge zone. */
function clearOfEdge(layout: Rect, dx: number, dy: number): Point {
  const room = Math.floor(layout.right - edgeZone(layout) - layout.left)
  const height = Math.max(1, layout.bottom - layout.top)
  return {
    x: room > 0 ? layout.left + mod(dx, room) : layout.left,
    y: layout.top + mod(dy, height),
  }
}

/**
 * The point outside `box` past one of its four edges, chosen by `dx`, at least
 * one pixel away.
 */
function outside(box: Rect, dx: number, dy: number): Point {
  const away = 1 + mod(dy, 200)
  const alongX = box.left + mod(dx, Math.max(1, box.right - box.left))
  const alongY = box.top + mod(dy, Math.max(1, box.bottom - box.top))
  switch (mod(dx, 4)) {
    case 0:
      return { x: box.left - away, y: alongY }
    case 1:
      return { x: box.right + away, y: alongY }
    case 2:
      return { x: alongX, y: box.top - away }
    default:
      return { x: alongX, y: box.bottom + away }
  }
}

/**
 * The plan a generated history asks for. The branch decides the geometry and
 * the pointer is drawn from the branch's own rectangle, so a generated history
 * reaches the destination it names instead of wherever two independent
 * generators happen to cross.
 */
function branchPlan(history: BranchCase): GeoPlan {
  const layoutOnly = (layout: Rect, point: Point): GeoPlan => ({
    strips: [],
    bodies: [],
    docks: [],
    layout,
    columns: columnList(history.widths),
    sourcePaneId: 'p1',
    sourceFloating: history.sourceFloating,
    point,
  })

  if (history.branch === 'own-strip' || history.branch === 'other-strip') {
    const box = toRect(history.rect)
    return {
      strips: [{ paneId: history.branch === 'own-strip' ? 'p1' : 'p2', rect: box }],
      bodies: [],
      docks: [],
      layout: null,
      columns: columnList(history.widths),
      sourcePaneId: 'p1',
      sourceFloating: history.sourceFloating,
      point: inside(box, history.dx, history.dy),
    }
  }

  if (history.branch === 'last-strip-wins') {
    const box = toRect(history.rect)
    return {
      strips: [
        { paneId: 'p1', rect: box },
        { paneId: 'p2', rect: box },
      ],
      bodies: [],
      docks: [],
      layout: null,
      columns: columnList(history.widths),
      sourcePaneId: 'p3',
      sourceFloating: false,
      point: inside(box, history.dx, history.dy),
    }
  }

  if (history.branch === 'strip-edge') {
    const box = toRect(history.rect)
    return {
      strips: [{ paneId: 'p2', rect: box }],
      bodies: [],
      docks: [],
      layout: null,
      columns: columnList(history.widths),
      sourcePaneId: 'p1',
      sourceFloating: history.sourceFloating,
      point: onEdge(box, history.dx),
    }
  }

  if (history.branch === 'empty-pane-card') {
    const card = toRect(history.rect)
    // The strip collapses to the card's top line; the whole card is the target.
    const line: Rect = { left: card.left, top: card.top, right: card.right, bottom: card.top }
    const width = Math.max(1, card.right - card.left)
    const height = Math.max(1, card.bottom - card.top)
    return {
      strips: [{ paneId: 'p2', rect: line, card }],
      bodies: [],
      docks: [],
      layout: null,
      columns: columnList(history.widths),
      sourcePaneId: 'p1',
      sourceFloating: history.sourceFloating,
      point: {
        x: card.left + mod(history.dx, width),
        y: Math.min(card.bottom, card.top + 1 + mod(history.dy, height)),
      },
    }
  }

  if (history.branch === 'right-edge' || history.branch === 'edge-at-the-bound') {
    const layout = toRect(history.rect)
    return layoutOnly(layout, inEdge(layout, history.dx, history.dy))
  }

  if (history.branch === 'dock-header') {
    const box = toRect(history.rect)
    return {
      strips: [],
      bodies: [],
      docks: [{ paneId: 'p2', columnId: 'c0', rect: box }],
      layout: null,
      columns: columnList(history.widths),
      sourcePaneId: 'p1',
      sourceFloating: true,
      point: inside(box, history.dx, history.dy),
    }
  }

  if (history.branch === 'body' || history.branch === 'own-panel-body') {
    const box = toRect(history.rect)
    return {
      strips: [],
      bodies: [{ paneId: history.branch === 'body' ? 'p2' : 'p1', rect: box }],
      docks: [],
      layout: null,
      columns: columnList(history.widths),
      sourcePaneId: 'p1',
      sourceFloating: true,
      point: inside(box, history.dx, history.dy),
    }
  }

  if (history.branch === 'outside-window') {
    // The notes area and the window are the same box here: the pointer is past
    // the surface, so nothing at all receives the release.
    const surface = toRect(history.rect)
    return {
      ...layoutOnly(surface, outside(surface, history.dx, history.dy)),
      surface,
    }
  }

  if (history.branch === 'outside-area') {
    // The notes area sits inside the window. The pointer has left the area but
    // is still on the surface: a tab floats there, a panel keeps floating.
    const surface = toRect(history.rect)
    const width = Math.max(1, surface.right - surface.left)
    const height = Math.max(1, surface.bottom - surface.top)
    const inset = Math.max(2, Math.floor(Math.min(width, height) / 4))
    const layout: Rect = {
      left: surface.left + inset,
      top: surface.top + inset,
      right: surface.right - inset,
      bottom: surface.bottom - inset,
    }
    const gap = 1 + mod(history.dy, Math.max(1, inset - 1))
    const midX = layout.left + Math.floor((layout.right - layout.left) / 2)
    const midY = layout.top + Math.floor((layout.bottom - layout.top) / 2)
    const point = (() => {
      switch (mod(history.dx, 4)) {
        case 0:
          return { x: layout.left - gap, y: midY }
        case 1:
          return { x: layout.right + gap, y: midY }
        case 2:
          return { x: midX, y: layout.top - gap }
        default:
          return { x: midX, y: layout.bottom + gap }
      }
    })()
    return { ...layoutOnly(layout, point), surface }
  }

  // A no-target history may still sit inside a layout, as long as it stays clear
  // of the edge zone: the notes area under the pointer captures nothing.
  const layout = toRect(history.rect)
  if (history.rect.width <= edgeZone(layout)) {
    return {
      strips: [],
      bodies: [],
      docks: [],
      layout: null,
      columns: columnList(history.widths),
      sourcePaneId: 'p1',
      sourceFloating: history.sourceFloating,
      point: { x: history.dx, y: history.dy },
    }
  }
  return layoutOnly(layout, clearOfEdge(layout, history.dx, history.dy))
}

/** The same last-containing rule, written independently of the module. */
function lastRef<T extends { paneId: string; rect: Rect }>(
  targets: readonly T[],
  x: number,
  y: number,
  exceptPaneId?: string,
): T | null {
  let found: T | null = null
  for (const target of targets) {
    if (target.paneId === exceptPaneId) continue
    const box = target.rect
    if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) found = target
  }
  return found
}

function insideRef(box: Rect, x: number, y: number): boolean {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
}

/**
 * The strip a tab lands in, the way the view promises it: a pane with no tabs
 * has no strip to aim at, so its whole card receives the drop.
 */
function tabStripOf(plan: Plan, x: number, y: number, exceptPaneId?: string): StripTarget | null {
  let found: StripTarget | null = null
  for (const strip of plan.strips) {
    if (strip.paneId === exceptPaneId) continue
    if (insideRef(strip.card ?? strip.rect, x, y)) found = strip
  }
  return found
}

/**
 * The strip a floating panel lands in: real strips only. An empty pane's card is
 * never a panel target, so a release over its body leaves the panel floating;
 * its header band is the dock target, which `docks` supplies.
 */
function panelStripOf(
  plan: Plan,
  x: number,
  y: number,
  exceptPaneId?: string,
): StripTarget | null {
  let found: StripTarget | null = null
  for (const strip of plan.strips) {
    if (strip.paneId === exceptPaneId) continue
    if (insideRef(strip.rect, x, y)) found = strip
  }
  return found
}

/**
 * The strips a floating panel receives: the same panes, with no card. An empty
 * pane's card is a tab target only, so a panel over its body stays floating.
 */
function realStrips(plan: Plan): StripTarget[] {
  return plan.strips.map((strip) => ({ paneId: strip.paneId, rect: strip.rect }))
}

function expectedEdge(plan: Plan): number {
  if (!plan.layout) return 0
  // The edge is the layout's own right band, never a coordinate beyond it: a
  // pointer past the layout's box is outside the surface and drops nothing.
  if (!insideRef(plan.layout, plan.point.x, plan.point.y)) return 0
  const zone = Math.max(
    48,
    Math.min(80, (plan.layout.right - plan.layout.left) * 0.12),
  )
  if (plan.point.x < plan.layout.right - zone) return 0
  return newColumnWidth(plan.columns)
}

type Plan = GeoPlan

type Routing = {
  edge: number
  tab: ReturnType<typeof tabDropAt>
  panel: PanelDrop | null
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

/** A rectangle with a floor on its size, so the branch's pointer has room. */
function boxArb(minWidth: number, minHeight: number): fc.Arbitrary<RectCase> {
  return fc.record({
    left: fc.integer({ min: -100, max: 700 }),
    top: fc.integer({ min: -100, max: 500 }),
    width: fc.integer({ min: minWidth, max: 320 }),
    height: fc.integer({ min: minHeight, max: 200 }),
  })
}

/** One whole-width column: an array of primitives, so a hand-built history is takeable. */
const oneColumn = fc.array(fc.constant(100), { minLength: 1, maxLength: 1 })

const offset = fc.integer({ min: 0, max: 400 })

/** A layout that can still open a column at its right edge. */
const edgeWidths = fc.array(fc.integer({ min: 0, max: 100 }), {
  minLength: 1,
  maxLength: MAX_COLUMNS - 1,
})

/** A layout already holding every column it is allowed: the edge has nowhere to put another. */
const boundWidths = fc.array(fc.integer({ min: 0, max: 100 }), {
  minLength: MAX_COLUMNS,
  maxLength: MAX_COLUMNS,
})

/** One generated history per branch: the destination is chosen before the pointer. */
const branchArbitrary: fc.Arbitrary<BranchCase> = fc.oneof(
  fc.record({
    branch: fc.constant('own-strip' as const),
    rect: boxArb(2, 2),
    widths: oneColumn,
    sourceFloating: fc.boolean(),
    dx: offset,
    dy: offset,
  }),
  fc.record({
    branch: fc.constant('other-strip' as const),
    rect: boxArb(2, 2),
    widths: oneColumn,
    sourceFloating: fc.boolean(),
    dx: offset,
    dy: offset,
  }),
  fc.record({
    branch: fc.constant('last-strip-wins' as const),
    rect: boxArb(2, 2),
    widths: oneColumn,
    sourceFloating: fc.constant(false),
    dx: offset,
    dy: offset,
  }),
  fc.record({
    branch: fc.constant('strip-edge' as const),
    rect: boxArb(0, 0),
    widths: oneColumn,
    sourceFloating: fc.boolean(),
    dx: offset,
    dy: offset,
  }),
  fc.record({
    branch: fc.constant('empty-pane-card' as const),
    rect: boxArb(1, 1),
    widths: oneColumn,
    sourceFloating: fc.boolean(),
    dx: offset,
    dy: offset,
  }),
  fc.record({
    branch: fc.constant('right-edge' as const),
    rect: boxArb(1, 1),
    widths: edgeWidths,
    sourceFloating: fc.boolean(),
    dx: offset,
    dy: offset,
  }),
  fc.record({
    branch: fc.constant('edge-at-the-bound' as const),
    rect: boxArb(1, 1),
    widths: boundWidths,
    sourceFloating: fc.boolean(),
    dx: offset,
    dy: offset,
  }),
  fc.record({
    branch: fc.constant('dock-header' as const),
    rect: boxArb(2, 2),
    widths: oneColumn,
    sourceFloating: fc.constant(true),
    dx: offset,
    dy: offset,
  }),
  fc.record({
    branch: fc.constant('body' as const),
    rect: boxArb(2, 2),
    widths: oneColumn,
    sourceFloating: fc.constant(true),
    dx: offset,
    dy: offset,
  }),
  fc.record({
    branch: fc.constant('own-panel-body' as const),
    rect: boxArb(2, 2),
    widths: oneColumn,
    sourceFloating: fc.constant(true),
    dx: offset,
    dy: offset,
  }),
  fc.record({
    branch: fc.constant('outside-window' as const),
    rect: boxArb(2, 2),
    widths: oneColumn,
    sourceFloating: fc.boolean(),
    dx: offset,
    dy: offset,
  }),
  fc.record({
    branch: fc.constant('outside-area' as const),
    rect: boxArb(8, 8),
    widths: oneColumn,
    sourceFloating: fc.boolean(),
    dx: offset,
    dy: offset,
  }),
  fc.record({
    branch: fc.constant('no-target' as const),
    rect: boxArb(0, 0),
    widths: oneColumn,
    sourceFloating: fc.boolean(),
    dx: offset,
    dy: offset,
  }),
)

oracleProperty<BranchCase, true, GeoPlan>({
  id: 'pane-geometry.routing',
  law: {
    statement:
      'For every set of strip, body and dock rectangles, notes-area box, window box, column list, source pane and pointer: a pointer outside the window box is not a drop at all, so a tab drops nothing and a panel keeps floating. Inside the window a tab drops on the last containing strip (its own strip gives none; a pane with no tabs has no strip to aim at, so its whole card is the target and receives the drop 40px below the collapsed line), otherwise on the right edge when it is inside the notes area’s right band and a column can be born, otherwise on the body of another pane when it comes from a floating panel, otherwise it floats — including over the sidebar or the top bar, which capture no strip, no edge and no body. Inside the window a floating panel drops on the last containing real strip of another pane (an empty pane card is never a panel target), otherwise on a dock header (the header band of a pane, which docks after that column or fills it when it has no tabs), otherwise on the right edge of the notes area, otherwise it stays floating; a pane body, the notes area and the sidebar capture nothing for a panel. Outside the window a panel docks nothing and opens no column either.',
    authority:
      'Decision of 2026-12-12 (this session): the routing in src/components/note-panes.tsx is extracted into src/lib/pane-geometry.ts so it can be judged without a browser. The order is the one documented in AGENTS.md: the floating copy promises the release, the strip then the header then the right edge. Decision of 2026-12-11: a floating panel docks at the end on the right edge. Defect and decision of 2026-12-13: an empty pane has no strip children and no min-height, so its strip rect is a 0px line and a tab released at tab-strip height became a new floating pane; the user asked for the same intent as a pane with tabs ("si hago la intención hacia arriba con un alto de pestañas lo agrega"), so the whole card of an empty pane is the target for a tab. Decision of 2026-12-13 (verbatim "Debería poder arrastrar a ese "alto de pestaña" para agregarlo a esa pane. Hablo de los flotantes. No en todo el recuadro"): the card is a tab target only; a floating panel targets a pane header band and never a whole body. The corner-dock gesture of 2026-12-13 is retired by the same unit: the workspace always keeps one docked column, so there is no empty notes area to capture, and the lone panel docks on the header band of the pane that came back. Decision of 2026-12-13 (this unit, verbatim "release fuera de la ventana no debe crear un pane"): a release outside the layout box is no drop, because a synthetic or pointer-captured release past the window delivered coordinates the old edge rule read as a new column. Decision of 2026-12-14, santuan, answering the one-surface question with "Ventana = superficie (B)": the window client box is the surface, the same box `clampFloating` keeps a panel inside, so a tab released over the sidebar or the top bar floats where it landed instead of vanishing into a silent no-drop; the right edge stays the notes area’s own band, and a release past the window is still no drop at all.',
    limits:
      'The oracle judges the pure router only, including the window containment it enforces once it is given the surface box. It does not judge the DOM measurement that supplies the rectangles, the pointer events that call it, or the stylesheet.',
  },
  owns: ['src/lib/pane-geometry.ts'],
  histories: {
    arbitrary: branchArbitrary,
    // Twelve branches share the runs, so each one lands often enough that a
    // single seed never leaves a declared destination empty.
    runs: 200,
    fixedSeeds: [61, 79],
    states: [
      'own-strip',
      'other-strip',
      'strip-edge',
      'empty-pane-card',
      'right-edge',
      'edge-at-the-bound',
      'body',
      'dock-header',
      'own-panel-body',
      'outside-window',
      'outside-area',
      'no-target',
    ],
    bases: 1,
    constructed: [
      {
        name: 'own-strip',
        enters: ['own-strip'],
        build: () => ({
          branch: 'own-strip',
          rect: rect(0, 0, 100, 100),
          widths: [100],
          sourceFloating: false,
          dx: 49,
          dy: 49,
        }),
      },
      {
        name: 'other-strip',
        enters: ['other-strip'],
        build: () => ({
          branch: 'other-strip',
          rect: rect(0, 0, 100, 100),
          widths: [100],
          sourceFloating: false,
          dx: 49,
          dy: 49,
        }),
      },
      {
        name: 'empty-pane-card',
        enters: ['empty-pane-card'],
        build: () => ({
          // A pane with no tabs: its strip is a 0px line at the card's top, and
          // its whole card is the target, so a drop 40px below that line still
          // joins it.
          branch: 'empty-pane-card',
          rect: rect(0, 0, 300, 200),
          widths: [100],
          sourceFloating: false,
          dx: 149,
          dy: 39,
        }),
      },
      {
        name: 'strip-edge',
        enters: ['strip-edge'],
        build: () => ({
          branch: 'strip-edge',
          rect: rect(0, 0, 100, 100),
          widths: [100],
          sourceFloating: false,
          dx: 0,
          dy: 0,
        }),
      },
      {
        name: 'right-edge',
        enters: ['right-edge'],
        build: () => ({
          branch: 'right-edge',
          rect: rect(0, 0, 300, 200),
          widths: [100],
          sourceFloating: false,
          dx: 20,
          dy: 100,
        }),
      },
      {
        name: 'edge-at-the-bound',
        enters: ['edge-at-the-bound'],
        build: () => ({
          branch: 'edge-at-the-bound',
          rect: rect(0, 0, 300, 200),
          widths: [17, 17, 17, 17, 16, 16],
          sourceFloating: false,
          dx: 20,
          dy: 100,
        }),
      },
      {
        name: 'lone-panel-middle',
        enters: ['no-target'],
        build: () => ({
          branch: 'no-target',
          rect: rect(0, 0, 300, 200),
          widths: [100],
          sourceFloating: true,
          dx: 140,
          dy: 140,
        }),
      },
      {
        name: 'body',
        enters: ['body'],
        build: () => ({
          branch: 'body',
          rect: rect(0, 0, 300, 200),
          widths: [100],
          sourceFloating: true,
          dx: 49,
          dy: 49,
        }),
      },
      {
        // A tab dragged out of a floating panel and released over that panel's
        // own body floats: the source pane is never its own body target.
        name: 'own-panel-body',
        enters: ['own-panel-body'],
        build: () => ({
          branch: 'own-panel-body',
          rect: rect(0, 0, 300, 200),
          widths: [100],
          sourceFloating: true,
          dx: 49,
          dy: 49,
        }),
      },
      {
        name: 'dock-header',
        enters: ['dock-header'],
        build: () => ({
          branch: 'dock-header',
          rect: rect(0, 0, 300, 40),
          widths: [100],
          sourceFloating: true,
          dx: 49,
          dy: 19,
        }),
      },
      {
        name: 'no-target',
        enters: ['no-target'],
        build: () => ({
          // A box narrower than the edge zone, so the layout is dropped: nothing
          // under the pointer captures a tab.
          branch: 'no-target',
          rect: rect(0, 0, 40, 40),
          widths: [100],
          sourceFloating: false,
          dx: 50,
          dy: 50,
        }),
      },
      {
        // A pointer one pixel left of the window: it has left the surface, so
        // nothing under it captures the tab.
        name: 'outside-window',
        enters: ['outside-window'],
        build: () => ({
          branch: 'outside-window',
          rect: rect(0, 0, 300, 200),
          widths: [100],
          sourceFloating: false,
          dx: 0,
          dy: 0,
        }),
      },
      {
        // One pixel past the window's right edge, where the old rule read a
        // column: a panel let go there docks nothing.
        name: 'outside-right-edge',
        enters: ['outside-window'],
        build: () => ({
          branch: 'outside-window',
          rect: rect(0, 0, 300, 200),
          widths: [100],
          sourceFloating: true,
          dx: 1,
          dy: 0,
        }),
      },
      {
        // The notes area sits inside the window: left of it is the sidebar, so
        // the release is still on the surface and the tab floats there.
        name: 'over-the-sidebar',
        enters: ['outside-area'],
        build: () => ({
          branch: 'outside-area',
          rect: rect(0, 0, 300, 200),
          widths: [100],
          sourceFloating: false,
          dx: 0,
          dy: 10,
        }),
      },
    ],
    fixed: [
      {
        name: 'last-strip-wins',
        history: {
          branch: 'last-strip-wins',
          rect: rect(0, 0, 100, 100),
          widths: [100],
          sourceFloating: false,
          dx: 49,
          dy: 49,
        },
      },
    ],
  },
  resolve: (history) => {
    const plan = branchPlan(history)
    // A branch that measures no window uses its notes area as the whole surface,
    // which is the shape every reachable drop already had; the surface branches
    // hand a window box of their own.
    return { ...plan, surface: plan.surface ?? plan.layout ?? null }
  },
  model: () => true,
  reached: (plan) => {
    const { x, y } = plan.point
    const surface = plan.surface ?? plan.layout
    // Containment is the first decision the router makes: past the window's box
    // there is no destination of any kind.
    if (surface && !insideRef(surface, x, y)) return ['outside-window']
    const strip = tabStripOf(plan, x, y)
    if (strip) {
      if (strip.card && !insideRef(strip.rect, x, y)) return ['empty-pane-card']
      if (x === strip.rect.left || x === strip.rect.right || y === strip.rect.top || y === strip.rect.bottom)
        return ['strip-edge']
      return [strip.paneId === plan.sourcePaneId ? 'own-strip' : 'other-strip']
    }
    const edge = expectedEdge(plan)
    if (edge > 0) return ['right-edge']
    if (
      plan.layout &&
      x >=
        plan.layout.right -
          Math.max(
            48,
            Math.min(80, (plan.layout.right - plan.layout.left) * 0.12),
          )
    )
      return ['edge-at-the-bound']
    if (lastRef(plan.docks, x, y, plan.sourcePaneId)) return ['dock-header']
    if (plan.sourceFloating && lastRef(plan.bodies, x, y, plan.sourcePaneId)) {
      return ['body']
    }
    // The pane the panel came from is never its own body target: the tab floats.
    if (plan.sourceFloating && lastRef(plan.bodies, x, y)) return ['own-panel-body']
    // Inside the window but outside the notes area, clear of every strip, dock
    // and body: the surface still takes a tab, and no panel.
    if (plan.layout && !insideRef(plan.layout, x, y)) return ['outside-area']
    return ['no-target']
  },
  driver: (plan, observe) => {
    try {
      observe('routing', {
        edge: edgeColumn(plan.layout, plan.columns, plan.point),
        tab: tabDropAt({
          strips: plan.strips,
          bodies: plan.bodies,
          layout: plan.layout,
          surface: plan.surface ?? plan.layout ?? null,
          columns: plan.columns,
          sourcePaneId: plan.sourcePaneId,
          sourceFloating: plan.sourceFloating,
          point: plan.point,
        }),
        panel: panelDropAt({
          strips: realStrips(plan),
          docks: plan.docks,
          layout: plan.layout,
          surface: plan.surface ?? plan.layout ?? null,
          columns: plan.columns,
          sourcePaneId: plan.sourcePaneId,
          point: plan.point,
        }),
      })
    } catch (error) {
      observe('routing', thrown(error))
    }
  },
  check: (plan, observations) => {
    const observed = observations[0]!.value
    if (isThrown(observed))
      return violation(
        observations[0]!.checkpoint,
        `production threw: ${observed.threw}`,
        LAW,
      )
    const { x, y } = plan.point
    const edge = expectedEdge(plan)
    // An absent surface is not "outside": the strip, body and dock branches mine
    // deliberately drop it so the edge cannot compete with them. Containment is
    // judged against the window the caller measured (or its notes area).
    const surface = plan.surface ?? plan.layout
    const contained = !surface || insideRef(surface, x, y)
    const strip = tabStripOf(plan, x, y)
    const body = plan.sourceFloating ? lastRef(plan.bodies, x, y, plan.sourcePaneId) : null
    const tab = !contained
      ? null
      : strip
        ? strip.paneId === plan.sourcePaneId
          ? null
          : { kind: 'pane' as const, paneId: strip.paneId }
        : edge > 0
          ? { kind: 'column' as const, width: edge }
          : body
            ? { kind: 'pane' as const, paneId: body.paneId }
            : { kind: 'floating' as const, x, y }
    const panelStrip = panelStripOf(plan, x, y, plan.sourcePaneId)
    const dock = lastRef(plan.docks, x, y, plan.sourcePaneId)
    const panel: PanelDrop | null = !contained
      ? null
      : panelStrip
        ? { kind: 'group', paneId: panelStrip.paneId }
        : dock
          ? { kind: 'dock', paneId: dock.paneId, columnId: dock.columnId }
          : edge > 0
            ? { kind: 'column', width: edge }
            : null
    const routing = observed as Routing
    if (routing.edge !== edge)
      return violation(observations[0]!.checkpoint, 'the edge preview changed', LAW, {
        actual: routing.edge,
        expected: edge,
      })
    if (JSON.stringify(routing.tab) !== JSON.stringify(tab))
      return violation(observations[0]!.checkpoint, 'the tab drop changed', LAW, {
        actual: routing.tab,
        expected: tab,
      })
    if (JSON.stringify(routing.panel) !== JSON.stringify(panel))
      return violation(observations[0]!.checkpoint, 'the panel drop changed', LAW, {
        actual: routing.panel,
        expected: panel,
      })
    return pass
  },
  calibrations: [
    {
      name: 'the empty card detaches the tab',
      law: LAW,
      difference: 'the tab drop changed',
      history: { constructed: 'empty-pane-card' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const routing = observation.value as Routing
          return {
            ...observation,
            value: {
              ...routing,
              tab: { kind: 'floating', x: 150, y: 40 },
            },
          }
        }),
    },
    {
      name: 'the empty card joins the panel anyway',
      law: LAW,
      difference: 'the panel drop changed',
      history: { constructed: 'empty-pane-card' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const routing = observation.value as Routing
          return {
            ...observation,
            value: {
              ...routing,
              panel: { kind: 'group', paneId: 'p2' },
            },
          }
        }),
    },
    {
      name: 'the own strip becomes a pane',
      law: LAW,
      difference: 'the tab drop changed',
      history: { constructed: 'own-strip' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const routing = observation.value as Routing
          return {
            ...observation,
            value: {
              ...routing,
              tab: { kind: 'pane', paneId: 'p1' },
            },
          }
        }),
    },
    {
      name: 'the dock loses to the strip',
      law: LAW,
      difference: 'the panel drop changed',
      history: { constructed: 'dock-header' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const routing = observation.value as Routing
          return {
            ...observation,
            value: {
              ...routing,
              panel: { kind: 'group', paneId: 'p2' },
            },
          }
        }),
    },
    {
      name: 'a pane body docks the panel anyway',
      law: LAW,
      difference: 'the panel drop changed',
      history: { constructed: 'body' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const routing = observation.value as Routing
          return {
            ...observation,
            value: {
              ...routing,
              panel: { kind: 'dock', paneId: 'p2', columnId: 'c0' },
            },
          }
        }),
    },
    {
      name: 'a lone panel in the middle docks anyway',
      law: LAW,
      difference: 'the panel drop changed',
      history: { constructed: 'lone-panel-middle' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const routing = observation.value as Routing
          return {
            ...observation,
            value: {
              ...routing,
              panel: { kind: 'column', width: 100 },
            },
          }
        }),
    },
    {
      name: 'the edge is ignored',
      law: LAW,
      difference: 'the edge preview changed',
      history: { constructed: 'right-edge' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const routing = observation.value as Routing
          return { ...observation, value: { ...routing, edge: 0 } }
        }),
    },
    {
      name: 'outside the window floats the tab',
      law: LAW,
      difference: 'the tab drop changed',
      history: { constructed: 'outside-window' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const routing = observation.value as Routing
          return {
            ...observation,
            value: { ...routing, tab: { kind: 'floating', x: -1, y: 0 } },
          }
        }),
    },
    {
      name: 'outside the window opens a column for the panel',
      law: LAW,
      difference: 'the panel drop changed',
      history: { constructed: 'outside-right-edge' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const routing = observation.value as Routing
          return {
            ...observation,
            value: { ...routing, panel: { kind: 'column', width: 100 } },
          }
        }),
    },
    {
      // The trade the surface change buys: over the sidebar the tab is not lost
      // and not docked - it floats where it landed.
      name: 'over the sidebar drops nothing',
      law: LAW,
      difference: 'the tab drop changed',
      history: { constructed: 'over-the-sidebar' },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: { ...(observation.value as Routing), tab: null },
        })),
    },
  ],
})
