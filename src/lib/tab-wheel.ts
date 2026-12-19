/**
 * The travel a wheel has to accumulate before a tab strip steps once. A mouse
 * notch is close to 100px, so 40 lets one notch move one tab while a trackpad's
 * slow stream still needs a deliberate gesture rather than a touch.
 */
export const WHEEL_STEP_PX = 40

/** The step a wheel gesture earned, and the travel it still holds. */
export type WheelStep = { accum: number; step: -1 | 0 | 1 }

/**
 * Adds one event's vertical travel to the gesture and reports the tab step it
 * earns: +1 down or right, -1 up or left.
 *
 * The remainder is dropped when it steps, so a 120px and a 400px event each
 * advance exactly one tab: a big notch is one request, not two, and the leftover
 * would otherwise fire a second step that nobody asked for. Below the threshold
 * the sign is kept, so two small moves in the same direction add up to one step
 * and a reversed gesture spends what the other one accumulated.
 *
 * `delta` arrives already normalized to pixels; the caller owns `deltaMode`.
 */
export function wheelStep(accum: number, delta: number): WheelStep {
  if (!Number.isFinite(delta)) return { accum, step: 0 }
  const travel = accum + delta
  if (Math.abs(travel) < WHEEL_STEP_PX) return { accum: travel, step: 0 }
  return { accum: 0, step: travel > 0 ? 1 : -1 }
}

/**
 * The tab one place along the strip's own order, wrapping at both ends, so the
 * wheel never stops at an edge.
 *
 * Null means there is nothing to cycle: a strip of fewer than two tabs, or a
 * pane with no active tab at all. An active id that is no longer in the strip
 * (its tab closed while the wheel turned) falls in from the end the gesture came
 * from — the first tab going forward, the last going back — so the move still
 * lands somewhere instead of doing nothing.
 */
export function stepTab(
  notes: readonly string[],
  active: string | null,
  step: -1 | 1,
): string | null {
  if (notes.length < 2 || active === null) return null
  const at = notes.indexOf(active)
  if (at === -1) return step === 1 ? notes[0]! : notes[notes.length - 1]!
  return notes[(at + step + notes.length) % notes.length]!
}
