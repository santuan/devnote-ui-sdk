/**
 * The pointer geometry of the notes workspace, as pure data.
 *
 * The view measures the DOM and hands the rectangles here; this module decides
 * which drop a release would perform. Keeping the routing pure is what makes the
 * pointer behavior testable without a browser, and it is the only place that
 * knows the order of the targets: a strip beats a dock header, a dock header
 * beats the right edge, and the edge only opens a column when the model can
 * still birth one. A workspace always keeps one docked column, so a lone panel
 * has no empty notes area to capture: it docks on a pane's header band or at the
 * right edge, never on a pane's body. The window's client box is the surface: a
 * point outside it is no drop at all, so a release past the window changes
 * nothing instead of opening a column or floating the note off the screen. A
 * point inside the window but outside the notes area — the sidebar, the top bar —
 * counts like a pane body, and the right edge stays the notes area's own band, so
 * the notes panel never opens a column.
 *
 * `stripAt` and `dockTargetAt` keep the last match in the array, because the
 * caller lists panes in the order they are mounted and overlapping boxes must
 * resolve the same way the old view did.
 */
import { newColumnWidth, type Columns } from './workspace'
import type { TabDrop } from './tab-drag'

export type Rect = { left: number; top: number; right: number; bottom: number }

export type Point = { x: number; y: number }

/**
 * A pane's tab strip. `card` is the whole pane box and only the tab geometry
 * receives it, while the pane has no tabs: an empty strip has no children and
 * collapses to a line, so the card is the target that keeps the drop as easy to
 * aim at as a full strip. A floating panel gets real strips only and aims at the
 * pane's header band instead.
 */
export type StripTarget = { paneId: string; rect: Rect; card?: Rect }

export type BodyTarget = { paneId: string; rect: Rect }

export type DockTarget = { paneId: string; columnId: string; rect: Rect }

/** A floating panel dropped on a pane docks after it, joins its strip, or docks at the edge. */
export type PanelDrop =
  | { kind: 'dock'; paneId: string; columnId: string }
  | { kind: 'group'; paneId: string }
  | { kind: 'column'; width: number }

export type TabGeometry = {
  strips: readonly StripTarget[]
  bodies: readonly BodyTarget[]
  /** The notes area: its right band is the only edge that opens a column. */
  layout: Rect | null
  /** The window's client box: the surface a release has to land in. */
  surface: Rect | null
  columns: Columns
  sourcePaneId: string
  sourceFloating: boolean
  point: Point
}

export type PanelGeometry = {
  /** Real strips only, never a card: a panel aims at the header band, not a body. */
  strips: readonly StripTarget[]
  docks: readonly DockTarget[]
  layout: Rect | null
  surface: Rect | null
  columns: Columns
  sourcePaneId: string
  point: Point
}

/** A hit box includes its edges, the same way the view compared its rects. */
export function contains(rect: Rect, x: number, y: number): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
}

/** A release has to land on the surface; a surface nobody measured blocks nothing. */
function onSurface(surface: Rect | null, point: Point): boolean {
  return !surface || contains(surface, point.x, point.y)
}

/**
 * The box a strip receives drops in: an empty pane has no strip to aim at, so
 * its whole card stands in for the collapsed line.
 */
function stripBox(target: StripTarget): Rect {
  return target.card ?? target.rect
}

/**
 * The last strip in mount order that receives the point, skipping one pane. An
 * empty pane answers over its whole card, so aiming at tab-strip height lands
 * where it would if the pane carried a tab.
 */
export function stripAt(
  strips: readonly StripTarget[],
  x: number,
  y: number,
  exceptPaneId?: string,
): StripTarget | null {
  let found: StripTarget | null = null
  for (const strip of strips) {
    if (strip.paneId === exceptPaneId) continue
    if (contains(stripBox(strip), x, y)) found = strip
  }
  return found
}

/** The last target in mount order that contains the point, skipping one pane. */
export function lastContaining<T extends { paneId: string; rect: Rect }>(
  targets: readonly T[],
  x: number,
  y: number,
  exceptPaneId?: string,
): T | null {
  let found: T | null = null
  for (const target of targets) {
    if (target.paneId === exceptPaneId) continue
    if (contains(target.rect, x, y)) found = target
  }
  return found
}

/**
 * The width a column opened at the pointer would take; 0 keeps the drop off.
 * The edge zone is a share of the layout clamped between 48 and 80 pixels, and
 * it is the layout's own right band: a point past the box's edges is outside
 * the notes area, so it never opens a column, however far right it sits.
 */
export function edgeColumn(layout: Rect | null, columns: Columns, point: Point): number {
  if (!layout) return 0
  if (!contains(layout, point.x, point.y)) return 0
  const zone = Math.max(48, Math.min(80, (layout.right - layout.left) * 0.12))
  if (point.x < layout.right - zone) return 0
  return newColumnWidth(columns)
}

/** Where a dragged tab would land if the pointer lifted now. */
export function tabDropAt(geometry: TabGeometry): TabDrop | null {
  const { point, sourcePaneId, sourceFloating } = geometry
  // A release past the window has left the surface, so it is no drop at all: no
  // strip, body, edge column or floating pane. A synthetic or pointer-captured
  // release past the window lands here, and the view then leaves the tab exactly
  // where it was. Inside the window, the sidebar and the top bar are ordinary
  // space: the tab floats there like it would over a pane's body.
  if (!onSurface(geometry.surface, point)) return null
  const strip = stripAt(geometry.strips, point.x, point.y)
  // Its own strip is where the tab already is: a drag there puts nothing back.
  if (strip) {
    return strip.paneId === sourcePaneId ? null : { kind: 'pane', paneId: strip.paneId }
  }

  const width = edgeColumn(geometry.layout, geometry.columns, point)
  if (width > 0) return { kind: 'column', width }

  // A tab coming out of a floating panel returns to the pane under the pointer
  // instead of spawning another floating panel at that same point.
  if (sourceFloating) {
    const body = lastContaining(geometry.bodies, point.x, point.y, sourcePaneId)
    if (body) return { kind: 'pane', paneId: body.paneId }
  }

  // Anywhere else the tab leaves its pane and floats at the pointer, so a
  // single-pane workspace can still detach one without another body to aim at.
  return { kind: 'floating', x: point.x, y: point.y }
}

/** Where a floating panel would land if the pointer lifted now. */
export function panelDropAt(geometry: PanelGeometry): PanelDrop | null {
  const { point, sourcePaneId } = geometry
  // A release past the window's box is no drop for a panel either: it docks
  // nothing and opens no column, and the view leaves it floating where the drag
  // let go. Over the sidebar it captures nothing, so it keeps floating too.
  if (!onSurface(geometry.surface, point)) return null
  // The panel follows the pointer and its own strip sits under it, so the source
  // pane is skipped: the strip behind it is the one that receives the notes.
  const strip = stripAt(geometry.strips, point.x, point.y, sourcePaneId)
  if (strip) return { kind: 'group', paneId: strip.paneId }

  const dock = lastContaining(geometry.docks, point.x, point.y, sourcePaneId)
  if (dock) return { kind: 'dock', paneId: dock.paneId, columnId: dock.columnId }

  // The right edge docks at the end: the ghost says the column arrives at the
  // right, and a release anywhere else leaves the panel floating where it is.
  const width = edgeColumn(geometry.layout, geometry.columns, point)
  if (width > 0) return { kind: 'column', width }
  return null
}
