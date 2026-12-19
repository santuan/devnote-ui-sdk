import { bindDrag, dragThreshold } from '@ui-sdk/core'
import { onCleanup } from 'solid-js'
import { mayStartDrag } from '~/lib/pointer-press'

type SplitterProps = {
  /** Where the pointer is, in the unit `value` uses, or null outside. */
  at: (x: number) => number | null
  onPreview: (value: number) => void
  onCommit: (value: number | null) => void
  value: number
  min: number
  max: number
  label: string
  testid: string
  class?: string
  /** Flex order, so the handle sits between its two columns. */
  order?: number
  /** Keyboard step in `value` units. */
  step?: number
}

/**
 * A vertical drag handle between two boxes. The geometry stays view state: the
 * drag only reports where the pointer is, and the owner decides what the two
 * neighbours become. Used by the notes columns and by the sidebar.
 */
export function Splitter(props: SplitterProps) {
  let element: HTMLDivElement | undefined
  let stop: (() => void) | undefined

  // The drag listens on the document; stop it if the splitter goes away first.
  // `bindDrag`'s stop never calls `onEnd`, so an unmount mid-gesture would leave
  // the owner's preview (and the columns it pins) in place: commit null as well.
  onCleanup(() => {
    props.onCommit(null)
    stop?.()
  })

  function start(event: PointerEvent) {
    if (!mayStartDrag(event) || !element) return
    // bindDrag ends a press below the threshold too, and a click on the handle
    // must not nudge the layout.
    let moved = false
    stop?.()
    stop = bindDrag(element, event, {
      threshold: dragThreshold,
      cancelOnEscape: true,
      onMove: ({ x }) => {
        moved = true
        const next = props.at(x)
        if (next !== null) props.onPreview(next)
      },
      onEnd: (endEvent, canceled) => {
        if (canceled || !moved) {
          props.onCommit(null)
          return
        }
        props.onCommit(props.at(endEvent.clientX))
      },
    })
  }

  return (
    <div
      class={props.class ? `splitter ${props.class}` : 'splitter'}
      ref={element}
      data-testid={props.testid}
      role="separator"
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuenow={Math.round(props.value)}
      aria-valuemin={props.min}
      aria-valuemax={props.max}
      tabindex="0"
      style={props.order === undefined ? undefined : `order:${props.order}`}
      onPointerDown={start}
      onKeyDown={(event) => {
        const direction =
          event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
        if (direction === 0) return
        event.preventDefault()
        const next = props.value + direction * (props.step ?? 2)
        props.onCommit(Math.max(props.min, Math.min(props.max, next)))
      }}
    />
  )
}
