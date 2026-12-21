// A rightward swipe that starts in the left edge zone opens the stacked drawer.
// The state machine is pure so the shell only wires touch events to it.

export const EDGE_SWIPE_ZONE = 24
export const EDGE_SWIPE_SLOP = 10
export const EDGE_SWIPE_THRESHOLD = 48

export type EdgeSwipeState =
  | { phase: 'idle' }
  | { phase: 'pending'; startX: number; startY: number }
  | { phase: 'horizontal'; startX: number; startY: number; reached: boolean }
  | { phase: 'cancelled' }

export const IDLE_EDGE_SWIPE: EdgeSwipeState = { phase: 'idle' }

export type EdgeSwipeStart = {
  /** Stacked and the drawer closed: desktop and an open drawer never listen. */
  enabled: boolean
  touchCount: number
  x: number
  y: number
  /** Inputs, editable text and scrollers that can go further left keep their own gestures. */
  ignored?: boolean
  /** The logo toggle sits past the zone on a wider header; its own swipe still belongs to the drawer. */
  fromEdgeControl?: boolean
}

export function startEdgeSwipe(input: EdgeSwipeStart): EdgeSwipeState {
  if (!input.enabled || input.ignored || input.touchCount !== 1) return IDLE_EDGE_SWIPE
  if (!input.fromEdgeControl && (input.x < 0 || input.x > EDGE_SWIPE_ZONE)) return IDLE_EDGE_SWIPE
  return { phase: 'pending', startX: input.x, startY: input.y }
}

export type EdgeSwipeMoveInput = {
  touchCount: number
  x: number
  y: number
}

export type EdgeSwipeMove = {
  state: EdgeSwipeState
  preventDefault: boolean
}

export function moveEdgeSwipe(state: EdgeSwipeState, input: EdgeSwipeMoveInput): EdgeSwipeMove {
  if (state.phase === 'idle' || state.phase === 'cancelled') {
    return { state, preventDefault: false }
  }
  if (input.touchCount !== 1) {
    return { state: { phase: 'cancelled' }, preventDefault: false }
  }

  const dx = input.x - state.startX
  const dy = input.y - state.startY

  if (state.phase === 'pending') {
    if (Math.abs(dx) <= EDGE_SWIPE_SLOP && Math.abs(dy) <= EDGE_SWIPE_SLOP) {
      return { state, preventDefault: false }
    }
    // Vertical scroll, a leftward drag or a diagonal that is not mostly
    // rightward belongs to the page; only a rightward horizontal gesture does
    // not.
    if (dx <= 0 || dx <= Math.abs(dy)) {
      return { state: { phase: 'cancelled' }, preventDefault: false }
    }
    return {
      state: {
        phase: 'horizontal',
        startX: state.startX,
        startY: state.startY,
        reached: dx >= EDGE_SWIPE_THRESHOLD,
      },
      preventDefault: true,
    }
  }

  if (dx <= 0) {
    return { state: { phase: 'cancelled' }, preventDefault: false }
  }
  return {
    state: {
      ...state,
      reached: state.reached || dx >= EDGE_SWIPE_THRESHOLD,
    },
    preventDefault: true,
  }
}

export function endEdgeSwipe(state: EdgeSwipeState): { open: boolean } {
  return { open: state.phase === 'horizontal' && state.reached }
}
