import { createSignal, onCleanup } from 'solid-js'

export const STACK_BELOW = 960

export type Bounds = { width: number; height: number }

function readViewport(): Bounds {
  if (typeof window === 'undefined') return { width: 1280, height: 800 }
  // The client box excludes a classic scrollbar, which the fixed containing
  // block also excludes: innerWidth would clamp a pane under the scrollbar.
  const root = document.documentElement
  return { width: root.clientWidth, height: root.clientHeight }
}

/**
 * The window's client box, and whether the shell stacks into one column. Two
 * consumers, one listener: the notes area clamps floating panes and both the
 * shell and the notes area stop splitting below the same width.
 */
export function useViewport() {
  const [viewport, setViewport] = createSignal<Bounds>(readViewport(), {
    ownedWrite: true,
  })

  if (typeof window !== 'undefined') {
    // A window resize fires in bursts, and reading the client box forces a
    // layout. Coalesce the whole burst into one measured frame.
    let frame = 0
    const update = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        setViewport(readViewport())
      })
    }
    window.addEventListener('resize', update)
    onCleanup(() => {
      window.removeEventListener('resize', update)
      if (frame) window.cancelAnimationFrame(frame)
    })
  }

  return {
    viewport,
    stacked: () => viewport().width <= STACK_BELOW,
  }
}
