/**
 * Whether a pointer press may start a drag.
 *
 * One rule for every drag in the notes area: a tab, a floating panel's header,
 * its corner and a splitter. `@ui-sdk/core` exposes the same predicate through
 * `createDragSession`, but the panes bind `bindDrag` directly, so the check has
 * to live where all four entry points can share it. A second finger is not a
 * second drag: two live drags write the same hover state and each commits a
 * destination measured before the other moved.
 */
export type Press = {
  button: number
  isPrimary: boolean
  pointerType?: string
}

/** A mouse is always primary; an engine that reports no type is trusted like one. */
export function mayStartDrag(event: Press): boolean {
  if (event.button !== 0) return false
  const type = event.pointerType ?? ''
  return event.isPrimary || type === 'mouse' || type === ''
}
