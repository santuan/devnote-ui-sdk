/**
 * Whether a click may run its command. The click's own button is not enough: an
 * engine that hands the wheel press over as a click reports button 0 there, so
 * it looks primary. The press that preceded it still says which button it was,
 * and the strip records it. A keyboard activation has no press (0) and passes.
 */
export function primaryPress(
  event: { button: number },
  pressedButton: number,
): boolean {
  return event.button === 0 && pressedButton === 0
}

/** Where a dragged tab would land if the pointer lifted now. */
export type TabDrop =
  | { kind: 'pane'; paneId: string }
  | { kind: 'column'; width: number }
  | { kind: 'floating'; x: number; y: number }

/** What the floating copy promises the release will do. */
export type TabDropHint = 'reorder' | 'group' | 'column' | 'float'

/**
 * The copy in the hand says what the release does: reorder inside its own
 * strip, join the strip under the pointer, open a column on the right edge, or
 * float anywhere else. A drop of `null` means the pointer left the layout
 * without a target, which is the same promise as floating.
 */
export function tabDropHint(drop: TabDrop | null, overOwnStrip: boolean): TabDropHint {
  if (overOwnStrip) return 'reorder'
  if (drop?.kind === 'pane') return 'group'
  if (drop?.kind === 'column') return 'column'
  return 'float'
}

/** The point of the copy that stays under the pointer: its center, `offset` px above the copy's top. */
export function previewGrip(
  box: { left: number; top: number; width: number },
  offset: number,
): { x: number; y: number } {
  return { x: box.left + box.width / 2, y: box.top - offset }
}

/** How far a copy wider than its tab shifts so both centers line up. */
export function previewCenterShift(tabWidth: number, copyWidth: number): number {
  return (tabWidth - copyWidth) / 2
}

/** A strip's visible box, edges included. */
export type StripBox = { left: number; top: number; right: number; bottom: number }

/** A tab's place in the strip's scrollable content: its left edge and its width. */
export type TabPlace = { left: number; width: number }

/**
 * The insertion boundary a pointer over its own strip means: the index of the
 * first tab whose midpoint the pointer has not reached, so `tabs.length` is the
 * end, or null when the pointer is outside the strip's visible box. `scroll` is
 * the strip's own horizontal scroll, which maps the content's left edges back
 * onto the screen. The strip's edges are inclusive, and the end index is what a
 * pointer past the last midpoint returns.
 */
export function tabBoundary(
  strip: StripBox,
  tabs: readonly TabPlace[],
  point: { x: number; y: number },
  scroll: number,
): number | null {
  if (point.x < strip.left || point.x > strip.right) return null
  if (point.y < strip.top || point.y > strip.bottom) return null
  const origin = strip.left - scroll
  const at = tabs.findIndex((tab) => point.x < origin + tab.left + tab.width / 2)
  return at === -1 ? tabs.length : at
}
