import type { JSX } from '@solidjs/web'
import { Toggle } from '@ui-sdk/solid/toggle'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/solid/tooltip'
import { createSignal, For, onCleanup } from 'solid-js'
import { Icon } from '~/components/icon'
import { Logo } from '~/components/logo'
import { t, type MessageKey } from '~/lib/i18n'
import { mayStartDrag } from '~/lib/pointer-press'
import type { NotesTab, PanelItem } from '~/lib/panel-tabs'

const TAB_LABELS: Record<NotesTab, MessageKey> = {
  all: 'panel.tab.all',
  pinned: 'panel.tab.pinned',
}

const TAB_ICONS: Record<NotesTab, 'list' | 'pushpin'> = {
  all: 'list',
  pinned: 'pushpin',
}

/**
 * An icon-only control of the panel's own row. Hand-rolled for the same reason
 * the panel's close is: the control has to be a `2rem` square so the startup
 * shell can reserve its exact box, and a ui-sdk button carries its own padding.
 * The tooltip supplies the description; the label is the accessible name.
 */
export function PanelIconButton(props: {
  label: string
  testid: string
  onClick: () => void
  /** Warm a lazy surface on hover or keyboard focus, before the press asks for it. */
  onPrefetch?: () => void
  children: JSX.Element
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={(part) => {
          // Keep the trigger part's own pointer and focus handlers, and run
          // the prefetch beside them: overriding them here would shadow the tooltip.
          const trigger = part as typeof part & {
            onPointerEnter?: (event: PointerEvent) => void
            onFocus?: (event: FocusEvent) => void
          }
          return (
            <button
              {...part}
              type="button"
              class="panel-tab"
              data-testid={props.testid}
              aria-label={props.label}
              onPointerEnter={(event) => {
                trigger.onPointerEnter?.(event)
                props.onPrefetch?.()
              }}
              onFocus={(event) => {
                trigger.onFocus?.(event)
                props.onPrefetch?.()
              }}
              onClick={() => props.onClick()}
            >
              {props.children}
            </button>
          )
        }}
      />
      <TooltipContent>{props.label}</TooltipContent>
    </Tooltip>
  )
}

// The single toggle unmounts and remounts across the panel collapse, and the
// browser drops :hover from a newly inserted element until the pointer moves.
// The last fine-pointer sample survives the swap and is checked against the new
// button's box before its first paint, so carry hover only when it lands under
// the pointer (never in the right or top layout).
const pointer = { active: false, fine: false, x: 0, y: 0 }

function samplePointer(event: PointerEvent) {
  const fine =
    event.pointerType !== 'touch' &&
    typeof window !== 'undefined' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches
  pointer.active = fine
  pointer.fine = fine
  if (fine) {
    pointer.x = event.clientX
    pointer.y = event.clientY
  }
}

function pointerOver(element: HTMLElement): boolean {
  if (!pointer.active || !pointer.fine) return false
  const box = element.getBoundingClientRect()
  return (
    pointer.x >= box.left &&
    pointer.x < box.right &&
    pointer.y >= box.top &&
    pointer.y < box.bottom
  )
}

/**
 * The panel's master control, shown in the panel row while it is open and in the
 * main pane's header while it is hidden. It is the same square Devnote logo
 * toggle in both places: the wordmark rests on the button, and hover or focus
 * reveals the panel icon over the same square.
 */
export function PanelToggle(props: {
  pressed: boolean
  onPressedChange: (pressed: boolean) => void
  /** Right-click opens the collapsed logo's action column; never attached while the panel is open. */
  onContextMenu?: (event: MouseEvent) => void
  /** Hovering the collapsed logo opens the same column without stealing focus. */
  onHoverOpen?: (event: PointerEvent) => void
  onHoverLeave?: (event: PointerEvent) => void
  class?: string
}) {
  let button: HTMLButtonElement | undefined
  return (
    <Tooltip>
      <TooltipTrigger
        ref={(element) => {
          button = element
          // The ref runs before the new button is connected, so measuring
          // waits for the microtask that finishes the mount, still before paint.
          queueMicrotask(() => {
            if (button === element && element.isConnected && pointerOver(element)) {
              element.setAttribute('data-hover', '')
            }
          })
        }}
        render={(part) => {
          // Keep the trigger part's own pointer handlers and run the hover-face
          // sampler beside them; overriding them here would shadow the tooltip.
          const trigger = part as typeof part & {
            onPointerEnter?: (event: PointerEvent) => void
            onPointerMove?: (event: PointerEvent) => void
            onPointerDown?: (event: PointerEvent) => void
            onPointerLeave?: (event: PointerEvent) => void
            onContextMenu?: (event: MouseEvent) => void
          }
          return (
            <Toggle
              {...part}
              class={props.class ? `panel-logo-toggle ${props.class}` : 'panel-logo-toggle'}
              data-testid="notes-toggle"
              aria-label={t('panel.identity')}
              pressed={props.pressed}
              onPressedChange={props.onPressedChange}
              onPointerEnter={(event) => {
                trigger.onPointerEnter?.(event)
                samplePointer(event)
                props.onHoverOpen?.(event)
              }}
              onPointerMove={(event) => {
                trigger.onPointerMove?.(event)
                samplePointer(event)
              }}
              onPointerDown={(event) => {
                trigger.onPointerDown?.(event)
                samplePointer(event)
              }}
              onPointerLeave={(event) => {
                trigger.onPointerLeave?.(event)
                pointer.active = false
                button?.removeAttribute('data-hover')
                props.onHoverLeave?.(event)
              }}
              onContextMenu={(event) => {
                trigger.onContextMenu?.(event)
                props.onContextMenu?.(event)
              }}
            >
              <Logo class="panel-logo" />
              <Icon name="panel-left" class="panel-logo-icon" />
            </Toggle>
          )
        }}
      />
      <TooltipContent side="right">
        {props.pressed ? t('panel.hide') : t('panel.show')}
      </TooltipContent>
    </Tooltip>
  )
}

type PanelTabsProps = {
  order: PanelItem[]
  view: NotesTab
  onSelect: (tab: NotesTab) => void
  onReorder: (from: number, to: number) => void
  onSearch: () => void
  leading?: JSX.Element
  actions?: JSX.Element
  status?: JSX.Element
}

/**
 * The panel's chrome, in two rows: the identity control and the panel's own
 * actions above, then the list controls (the two views and note search) with
 * the store's status on the right. None of the controls closes, and the three
 * list controls drag to change their place together; the drag reorders as the
 * pointer crosses a control's centre, so the row is the preview.
 */
export function PanelTabs(props: PanelTabsProps) {
  const [reordering, setReordering] = createSignal(false, { ownedWrite: true })
  let group: HTMLDivElement | undefined
  let drag: { pointerId: number; index: number; startX: number; moved: boolean } | null = null
  // The press that ends a drag still emits a click on the captured control. The
  // window is short on purpose: a real press right after a drop must still work.
  let ignoreClickUntil = 0

  function captureClick(event: MouseEvent) {
    if (performance.now() < ignoreClickUntil) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  function attachGroup(element: HTMLDivElement) {
    group?.removeEventListener('click', captureClick, true)
    group = element
    element.addEventListener('click', captureClick, true)
  }

  onCleanup(() => group?.removeEventListener('click', captureClick, true))

  function begin(event: PointerEvent) {
    if (!mayStartDrag(event)) return
    const target =
      event.target instanceof Element ? event.target.closest<HTMLElement>('.panel-tab') : null
    if (!target || !group?.contains(target)) return
    const controls = [...group.querySelectorAll<HTMLElement>('.panel-tab')]
    const index = controls.indexOf(target)
    if (index === -1) return
    drag = { pointerId: event.pointerId, index, startX: event.clientX, moved: false }
    // The pointer leaves the 2rem control almost immediately; capturing on the
    // control itself keeps click and pointer events attached to what was pressed.
    target.setPointerCapture(event.pointerId)
  }

  function nearestTab(x: number): number | null {
    const tabs = [...(group?.querySelectorAll<HTMLElement>('.panel-tab') ?? [])]
    if (tabs.length === 0) return null
    let nearest = 0
    let distance = Infinity
    tabs.forEach((tab, index) => {
      const box = tab.getBoundingClientRect()
      const next = Math.abs(x - (box.left + box.width / 2))
      if (next < distance) {
        distance = next
        nearest = index
      }
    })
    return nearest
  }

  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return
    if (!drag.moved) {
      if (Math.abs(event.clientX - drag.startX) < 6) return
      drag.moved = true
      setReordering(true)
    }
    const target = nearestTab(event.clientX)
    if (target === null || target === drag.index) return
    props.onReorder(drag.index, target)
    drag.index = target
  }

  function end(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return
    const moved = drag.moved
    drag = null
    setReordering(false)
    if (moved) ignoreClickUntil = performance.now() + 300
  }

  return (
    <>
      <div class="panel-tabs">
        <div class="panel-leading">{props.leading}</div>
        <div class="panel-tab-actions">{props.actions}</div>
      </div>
      <div class="panel-list-row">
        <div class="panel-views">
          <div
            class="panel-tab-group"
            ref={attachGroup}
            data-reordering={reordering() || undefined}
            onPointerDown={begin}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          >
            <For each={props.order}>
              {(item) =>
                item === 'search' ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={(part) => (
                        <button
                          {...part}
                          type="button"
                          class="panel-tab"
                          data-testid="notes-search"
                          aria-label={t('app.searchNotes')}
                          onClick={() => {
                            if (performance.now() < ignoreClickUntil) return
                            props.onSearch()
                          }}
                        >
                          <Icon name="search" />
                        </button>
                      )}
                    />
                    <TooltipContent>{t('app.searchNotes')}</TooltipContent>
                  </Tooltip>
                ) : (
                  <Tooltip>
                    <TooltipTrigger
                      render={(part) => (
                        <button
                          {...part}
                          type="button"
                          class="panel-tab"
                          data-testid={`notes-tab-${item}`}
                          aria-label={t(TAB_LABELS[item])}
                          aria-pressed={props.view === item ? 'true' : 'false'}
                          onClick={() => {
                            if (performance.now() < ignoreClickUntil) return
                            props.onSelect(item)
                          }}
                        >
                          <Icon name={TAB_ICONS[item]} />
                        </button>
                      )}
                    />
                    <TooltipContent>{t(TAB_LABELS[item])}</TooltipContent>
                  </Tooltip>
                )
              }
            </For>
          </div>
        </div>
        {props.status}
      </div>
    </>
  )
}
