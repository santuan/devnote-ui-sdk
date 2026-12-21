import { describe, expect, test } from 'vitest'
import {
  EDGE_SWIPE_SLOP,
  EDGE_SWIPE_THRESHOLD,
  EDGE_SWIPE_ZONE,
  endEdgeSwipe,
  IDLE_EDGE_SWIPE,
  moveEdgeSwipe,
  startEdgeSwipe,
} from './edge-swipe'

const active = { enabled: true, touchCount: 1, ignored: false }

describe('left-edge swipe to open the stacked drawer', () => {
  test('starts only from a narrow left edge zone', () => {
    expect(startEdgeSwipe({ ...active, x: 0, y: 300 }).phase).toBe('pending')
    expect(startEdgeSwipe({ ...active, x: EDGE_SWIPE_ZONE, y: 300 }).phase).toBe('pending')
    expect(startEdgeSwipe({ ...active, x: EDGE_SWIPE_ZONE + 1, y: 300 }).phase).toBe('idle')
    expect(startEdgeSwipe({ ...active, x: -1, y: 300 }).phase).toBe('idle')
    expect(startEdgeSwipe({ ...active, x: 200, y: 300 }).phase).toBe('idle')
  })

  test('drawer open, desktop and ignored targets never start', () => {
    expect(startEdgeSwipe({ enabled: false, touchCount: 1, x: 4, y: 300 }).phase).toBe('idle')
    expect(startEdgeSwipe({ ...active, ignored: true, x: 4, y: 300 }).phase).toBe('idle')
  })

  test('a swipe that starts on the logo toggle starts past the narrow edge zone', () => {
    const started = startEdgeSwipe({ ...active, fromEdgeControl: true, x: 36, y: 24 })
    expect(started.phase).toBe('pending')
    expect(startEdgeSwipe({ ...active, fromEdgeControl: true, touchCount: 2, x: 36, y: 24 }).phase).toBe(
      'idle',
    )
  })

  test('multi-touch is ignored at start and cancels an active gesture', () => {
    expect(startEdgeSwipe({ ...active, touchCount: 2, x: 4, y: 300 }).phase).toBe('idle')

    const started = startEdgeSwipe({ ...active, x: 4, y: 300 })
    const moved = moveEdgeSwipe(started, { touchCount: 1, x: 20, y: 300 })
    expect(moved.preventDefault).toBe(true)
    const second = moveEdgeSwipe(moved.state, { touchCount: 2, x: 60, y: 300 })
    expect(second.preventDefault).toBe(false)
    expect(second.state.phase).toBe('cancelled')
    expect(endEdgeSwipe(second.state).open).toBe(false)
  })

  test('movement below the slop stays pending and never prevents the browser default', () => {
    const started = startEdgeSwipe({ ...active, x: 4, y: 300 })
    const moved = moveEdgeSwipe(started, {
      touchCount: 1,
      x: 4 + EDGE_SWIPE_SLOP,
      y: 300,
    })
    expect(moved.state.phase).toBe('pending')
    expect(moved.preventDefault).toBe(false)
    expect(endEdgeSwipe(moved.state).open).toBe(false)
  })

  test('vertical movement dominates and cancels without preventDefault', () => {
    const started = startEdgeSwipe({ ...active, x: 4, y: 300 })
    const moved = moveEdgeSwipe(started, { touchCount: 1, x: 12, y: 340 })
    expect(moved.state.phase).toBe('cancelled')
    expect(moved.preventDefault).toBe(false)
    const later = moveEdgeSwipe(moved.state, { touchCount: 1, x: 120, y: 340 })
    expect(later.preventDefault).toBe(false)
    expect(endEdgeSwipe(later.state).open).toBe(false)
  })

  test('a rightward horizontal gesture prevents the browser default immediately and opens on release past the threshold', () => {
    const started = startEdgeSwipe({ ...active, x: 4, y: 300 })
    const horizontal = moveEdgeSwipe(started, { touchCount: 1, x: 22, y: 302 })
    expect(horizontal.state.phase).toBe('horizontal')
    expect(horizontal.preventDefault).toBe(true)
    expect(endEdgeSwipe(horizontal.state).open).toBe(false)

    const below = moveEdgeSwipe(horizontal.state, {
      touchCount: 1,
      x: 4 + EDGE_SWIPE_THRESHOLD - 1,
      y: 302,
    })
    expect(below.preventDefault).toBe(true)
    expect(endEdgeSwipe(below.state).open).toBe(false)

    const reached = moveEdgeSwipe(below.state, {
      touchCount: 1,
      x: 4 + EDGE_SWIPE_THRESHOLD,
      y: 302,
    })
    expect(reached.preventDefault).toBe(true)
    expect(endEdgeSwipe(reached.state).open).toBe(true)
  })

  test('leftward travel is cancelled and never prevents the browser default', () => {
    const started = startEdgeSwipe({ ...active, x: 20, y: 300 })
    const moved = moveEdgeSwipe(started, { touchCount: 1, x: 2, y: 300 })
    expect(moved.state.phase).toBe('cancelled')
    expect(moved.preventDefault).toBe(false)
    expect(endEdgeSwipe(moved.state).open).toBe(false)
  })

  test('a tap at the edge has no movement and stays idle', () => {
    const started = startEdgeSwipe({ ...active, x: 12, y: 40 })
    const moved = moveEdgeSwipe(started, { touchCount: 1, x: 12, y: 40 })
    expect(moved.preventDefault).toBe(false)
    expect(endEdgeSwipe(moved.state).open).toBe(false)
  })

  test('an idle session ignores moves and releases', () => {
    const moved = moveEdgeSwipe(IDLE_EDGE_SWIPE, { touchCount: 1, x: 100, y: 300 })
    expect(moved.state).toBe(IDLE_EDGE_SWIPE)
    expect(moved.preventDefault).toBe(false)
    expect(endEdgeSwipe(moved.state).open).toBe(false)
  })
})
