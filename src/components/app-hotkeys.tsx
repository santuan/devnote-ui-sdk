import { createHotkeys, type Hotkey } from '@tanstack/solid-hotkeys'
import type { Accessor } from 'solid-js'
import { COMMAND_IDS, LEADER_PREFIX_TIMEOUT, type CommandId } from '~/lib/commands'

/** What one command does, and whether it can run right now. */
export type CommandAction = {
  run: () => void
  enabled: () => boolean
}

export type CommandActions = Record<CommandId, CommandAction>

/**
 * Registers every command with the engine, bound to its callback. The keys come
 * from the preset in use, as an accessor, so a rebound key applies on the next
 * press and an unbound command registers nothing. A command that cannot run is
 * registered as disabled, so the engine's own list reports it honestly instead
 * of firing a callback that returns early.
 */
export function AppHotkeys(props: {
  hotkeys: Accessor<Record<CommandId, Hotkey | null>>
  actions: CommandActions
}) {
  createHotkeys(
    () =>
      COMMAND_IDS.map((id) => {
        const action = props.actions[id]
        return {
          hotkey: props.hotkeys()[id],
          callback: () => action.run(),
          options: { enabled: action.enabled() },
        }
      }),
    // Every leader binding is a sequence, so this is the Prefix mode's window.
    { timeout: LEADER_PREFIX_TIMEOUT },
  )

  return null
}
