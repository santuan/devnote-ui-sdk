import {
  getHotkeyManager,
  toHotkeyRegistrationView,
  type HotkeyRegistrationView,
} from '@tanstack/solid-hotkeys'
import { createSignal, onCleanup, Show } from 'solid-js'
import { t } from '~/lib/i18n'
import { pendingLeaderKeys } from '~/lib/leader-hint'

/**
 * The keys a leader sequence has matched so far. It reads the engine's own
 * registrations, so the hint appears when the leader step matches and goes away
 * by itself when the next key completes the command or the sequence timeout
 * lets the attempt expire — there is no second key listener.
 */
export function usePendingLeader() {
  const manager = getHotkeyManager()
  const views = (): HotkeyRegistrationView[] =>
    Array.from(manager.registrations.state.values(), toHotkeyRegistrationView)
  const [keys, setKeys] = createSignal<readonly string[] | null>(null, { ownedWrite: true })

  function sync() {
    const next = pendingLeaderKeys(views())
    const current = keys()
    const same =
      current === next ||
      (current !== null &&
        next !== null &&
        current.length === next.length &&
        current.every((key, index) => key === next[index]))
    if (!same) setKeys(next)
  }

  sync()
  const subscription = manager.registrations.subscribe(sync)
  onCleanup(() => subscription.unsubscribe())

  return keys
}

/**
 * The pending leader as a floating chip at the bottom edge of the window. It
 * paints no frame beyond a hairline and takes no pointer events, so it never
 * covers the command it is waiting for.
 */
export function LeaderChip(props: { keys: readonly string[] | null }) {
  return (
    <Show when={props.keys}>
      <div class="leader-chip" role="status" data-testid="leader-chip">
        <span class="leader-chip-label">{t('leader.prefix')}</span>
        <span class="visually-hidden">{t('leader.waiting')}</span>
      </div>
    </Show>
  )
}
