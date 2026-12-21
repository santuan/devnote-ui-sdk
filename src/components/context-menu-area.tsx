import type { JSX } from '@solidjs/web'
import { bindHold } from '@ui-sdk/core'
import type { MenuController } from '@ui-sdk/solid/menu'
import { onCleanup } from 'solid-js'

// A touch long press may end its pointer (or cancel it) just before the browser
// dispatches contextmenu; that window still belongs to the native menu.
const NATIVE_TOUCH_WINDOW_MS = 1000

type ContextMenuAreaProps = {
  controller: MenuController
  disabled?: boolean
  /**
   * How a touch press opens the menu. `hold` binds a long press like the
   * sidebar rows; `native` leaves the browser's text selection and its own
   * context menu alone, for the note body where touch must select words.
   */
  touch?: 'hold' | 'native'
  class?: string
  testid?: string
  'data-testid'?: string
  ref?: (element: HTMLElement) => void
  onClick?: (event: MouseEvent) => void
  children: JSX.Element
}

/**
 * A row that opens a controlled menu at the pointer on right-click or touch
 * long press, and at the row itself from the keyboard's context-menu key. A
 * MenuContextTrigger menu is always a popover, so the row owns the opener.
 */
export function ContextMenuArea(props: ContextMenuAreaProps): JSX.Element {
  let area: HTMLDivElement | undefined
  let stopHold: (() => void) | undefined
  let stopTouch: (() => void) | undefined
  // When a finger or pen last pressed the area: a context menu that arrives in
  // that window belongs to the browser in `native` mode.
  let touchWindowAt = -Infinity

  // bindHold listens for pointers; the owner is what releases those listeners.
  onCleanup(() => stopHold?.())
  onCleanup(() => stopTouch?.())

  function contextMenu(event: MouseEvent) {
    if (props.disabled) return
    const pointerType = (event as PointerEvent).pointerType
    const fromTouch =
      pointerType === 'touch' ||
      pointerType === 'pen' ||
      performance.now() - touchWindowAt < NATIVE_TOUCH_WINDOW_MS
    if (props.touch === 'native' && fromTouch) return
    event.preventDefault()
    // A keyboard invocation has no pointer: anchor to the row. Right-click,
    // pen and touch open where the pointer is.
    const keyboard =
      event.button !== 2 &&
      !event.ctrlKey &&
      pointerType !== 'touch' &&
      pointerType !== 'pen'
    const anchor = keyboard && area ? area : { x: event.clientX, y: event.clientY }
    void props.controller.open({ anchor })
  }

  function attach(element: HTMLDivElement) {
    area = element
    props.ref?.(element)
    stopHold?.()
    stopTouch?.()
    touchWindowAt = -Infinity
    if (props.touch !== 'native') {
      stopHold = bindHold(element, {
        keys: [],
        disabled: () => !!props.disabled,
        onPress: ({ input }) => input === 'touch',
        onHold: ({ event }) => {
          const pointer = event as PointerEvent
          void props.controller.open({
            anchor: { x: pointer.clientX, y: pointer.clientY },
          })
        },
      })
      return
    }
    const track = (event: PointerEvent) => {
      if (event.type !== 'pointerdown') return
      touchWindowAt =
        event.pointerType === 'touch' || event.pointerType === 'pen'
          ? performance.now()
          : -Infinity
    }
    element.addEventListener('pointerdown', track, true)
    stopTouch = () => {
      element.removeEventListener('pointerdown', track, true)
      touchWindowAt = -Infinity
    }
  }

  return (
    <div
      ref={attach}
      class={props.class}
      data-testid={props.testid ?? props['data-testid']}
      onClick={(event) => props.onClick?.(event)}
      onContextMenu={contextMenu}
    >
      {props.children}
    </div>
  )
}
