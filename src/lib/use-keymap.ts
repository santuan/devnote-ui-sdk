import { createSignal } from 'solid-js'
import type { Hotkey } from '@tanstack/solid-hotkeys'
import type { CommandId } from './commands'
import {
  activatePreset,
  activePreset,
  addPreset,
  deletePreset,
  keymapConflicts,
  presetHotkeys,
  renamePreset,
  replacePreset,
  resetBinding as resetBindingIn,
  resetPreset as resetPresetIn,
  setBinding as setBindingIn,
  setLeader as setLeaderIn,
  type BindingSpec,
  type Keymap,
  type Preset,
} from './keymap'
import { readKeymap, writeKeymap } from './keymap-storage'

/**
 * The live keymap: one signal of saved presets, the preset in use, and the
 * hotkeys that preset asks the engine for. Every edit rewrites both the signal
 * and the store, so what the app runs is always what it saved.
 */
export function useKeymap() {
  // The recorder reports a chord from its own key listener, outside any Solid
  // owner, so the signal accepts writes from it.
  const [keymap, setKeymap] = createSignal<Keymap>(readKeymap(), { ownedWrite: true })

  const preset = (): Preset => activePreset(keymap())
  const hotkeys = (): Record<CommandId, Hotkey | null> => presetHotkeys(preset())
  const conflicts = () => keymapConflicts(preset())

  function commit(next: Keymap) {
    if (next === keymap()) return
    setKeymap(next)
    writeKeymap(next)
  }

  function save(next: Preset) {
    commit(replacePreset(keymap(), next))
  }

  return {
    keymap,
    preset,
    hotkeys,
    conflicts,
    bind: (id: CommandId, spec: BindingSpec | null) => save(setBindingIn(preset(), id, spec)),
    resetBinding: (id: CommandId) => save(resetBindingIn(preset(), id)),
    leader: (leader: string) => save(setLeaderIn(preset(), leader)),
    resetPreset: () => save(resetPresetIn(preset())),
    rename: (name: string) => commit(renamePreset(keymap(), keymap().active, name)),
    saveAs: (name: string) => commit(addPreset(keymap(), name)),
    use: (id: string) => commit(activatePreset(keymap(), id)),
    remove: () => commit(deletePreset(keymap(), keymap().active)),
  }
}

export type KeymapApi = ReturnType<typeof useKeymap>
