import { describe, expect, test } from 'vitest'
import { COMMAND_IDS, DEFAULT_LEADER } from './commands'
import {
  activatePreset,
  activePreset,
  addPreset,
  bindingError,
  defaultBinding,
  defaultKeymap,
  deletePreset,
  keymapConflicts,
  normalizeKeymap,
  presetHotkeys,
  recordedBinding,
  renamePreset,
  replacePreset,
  resetBinding,
  resetPreset,
  setBinding,
  setLeader,
  type Preset,
} from './keymap'
import { readKeymap, writeKeymap } from './keymap-storage'

const defaultPreset = (): Preset => defaultKeymap().presets[0]!

/** A stand-in store for the round trip; the node test runner has none. */
function withStorage(run: () => void): void {
  const values = new Map<string, string>()
  const stub = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    clear: () => values.clear(),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() {
      return values.size
    },
  }
  Object.defineProperty(globalThis, 'localStorage', { value: stub, configurable: true })
  try {
    run()
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

describe('the shipped keymap', () => {
  test('every command answers to either a chord or a key after the leader', () => {
    for (const id of COMMAND_IDS) {
      expect(defaultBinding(id), id).not.toBeNull()
    }
  })

  test('the app opens its command menu with a direct chord', () => {
    expect(defaultBinding('palette.open')).toEqual({ kind: 'chord', keys: 'Mod+K' })
  })

  test('Focus mode ships on the leader', () => {
    expect(defaultBinding('focus.toggle')).toEqual({ kind: 'leader', keys: 'f' })
  })

  test('the default keymap has no two commands on the same keys', () => {
    expect(keymapConflicts(activePreset(defaultKeymap()))).toEqual([])
  })
})

describe('a preset into hotkeys', () => {
  test('a leader binding becomes the leader followed by its key', () => {
    const preset = defaultPreset()
    expect(presetHotkeys(preset)['note.new']).toEqual([DEFAULT_LEADER, 'n'])
  })

  test('a direct chord is left alone', () => {
    expect(presetHotkeys(defaultPreset())['palette.open']).toBe('Mod+K')
  })

  test('an unbound command resolves to nothing', () => {
    const preset = setBinding(defaultPreset(), 'note.new', null)
    expect(presetHotkeys(preset)['note.new']).toBeNull()
  })

  test('changing the leader rewrites every leader binding (S5)', () => {
    const preset = setLeader(defaultPreset(), 'Alt+Space')
    expect(presetHotkeys(preset)['note.new']).toEqual(['Alt+Space', 'n'])
    expect(presetHotkeys(preset)['notes.toggle']).toEqual(['Alt+Space', 'p'])
  })
})

describe('editing bindings', () => {
  test('a command can move from the leader to its own chord', () => {
    const preset = setBinding(defaultPreset(), 'note.new', { kind: 'chord', keys: 'Mod+N' })
    expect(presetHotkeys(preset)['note.new']).toBe('Mod+N')
  })

  test('resetting one command restores what the app ships', () => {
    const preset = setBinding(defaultPreset(), 'note.new', { kind: 'chord', keys: 'Mod+N' })
    expect(defaultBinding('note.new')).toEqual({ kind: 'leader', keys: 'n' })
    expect(presetHotkeys(resetBinding(preset, 'note.new'))['note.new']).toEqual([DEFAULT_LEADER, 'n'])
  })

  test('resetting a preset keeps its name and restores every binding', () => {
    const edited = setBinding(defaultPreset(), 'palette.open', { kind: 'chord', keys: 'Mod+P' })
    const reset = resetPreset(edited)
    expect(reset.name).toBe(edited.name)
    expect(reset.id).toBe(edited.id)
    expect(presetHotkeys(reset)).toEqual(presetHotkeys(defaultPreset()))
  })

  test('a conflict is refused and names the command already on those keys (S6)', () => {
    const message = bindingError(defaultPreset(), 'note.new', {
      kind: 'chord',
      keys: 'Mod+K',
    })
    expect(message).toContain('Command menu')
    expect(message).toContain('Mod+K')
  })

  test('two commands cannot share a key after the leader', () => {
    const message = bindingError(defaultPreset(), 'note.new', { kind: 'leader', keys: 'w' })
    expect(message).toContain('Close tab')
  })

  test('a chord the library cannot register is refused', () => {
    expect(bindingError(defaultPreset(), 'note.new', { kind: 'chord', keys: 'Ctl+K' })).not.toBeNull()
    expect(bindingError(defaultPreset(), 'note.new', { kind: 'chord', keys: '' })).not.toBeNull()
  })

  test('a recorded chord is stored the way the catalog writes it', () => {
    expect(recordedBinding(DEFAULT_LEADER, 'N')).toEqual({ kind: 'chord', keys: 'n' })
    expect(recordedBinding(DEFAULT_LEADER, 'Mod+Shift+N')).toEqual({
      kind: 'chord',
      keys: 'Mod+Shift+N',
    })
  })

  test('a recorded leader sequence keeps the leader off its tail', () => {
    expect(recordedBinding(DEFAULT_LEADER, [DEFAULT_LEADER, 'T'])).toEqual({
      kind: 'leader',
      keys: 't',
    })
    expect(recordedBinding(DEFAULT_LEADER, ['G', 'G'])).toBeNull()
  })

  test('a free chord is accepted', () => {
    expect(bindingError(defaultPreset(), 'note.new', { kind: 'chord', keys: 'Mod+Shift+N' })).toBeNull()
  })
})

describe('presets', () => {
  test('the default keymap ships one active preset', () => {
    const keymap = defaultKeymap()
    expect(keymap.presets).toHaveLength(1)
    expect(activePreset(keymap).id).toBe(keymap.active)
  })

  test('saving a preset keeps the current keys under a new name (S3)', () => {
    const keymap = addPreset(defaultKeymap(), 'My keys')
    const copy = activePreset(keymap)
    // Editing the copy leaves the preset it came from on its own keys.
    const edited = replacePreset(
      keymap,
      setBinding(copy, 'note.new', { kind: 'chord', keys: 'Mod+N' }),
    )
    expect(keymap.presets).toHaveLength(2)
    expect(activePreset(keymap).name).toBe('My keys')
    expect(presetHotkeys(activePreset(edited))['note.new']).toBe('Mod+N')
    expect(presetHotkeys(edited.presets[0]!)['note.new']).toEqual([DEFAULT_LEADER, 'n'])
  })

  test('a preset can be renamed and switched (S3)', () => {
    const saved = addPreset(defaultKeymap(), 'My keys')
    const renamed = renamePreset(saved, activePreset(saved).id, 'Work')
    expect(activePreset(renamed).name).toBe('Work')

    const shipped = renamed.presets[0]!
    const back = activatePreset(renamed, shipped.id)
    expect(activePreset(back).id).toBe(shipped.id)
  })

  test('the last preset cannot be deleted', () => {
    const keymap = defaultKeymap()
    expect(deletePreset(keymap, keymap.active)).toBe(keymap)
  })

  test('deleting the active preset activates another one', () => {
    const keymap = addPreset(defaultKeymap(), 'My keys')
    const deleted = deletePreset(keymap, keymap.active)
    expect(deleted.presets).toHaveLength(1)
    expect(deleted.active).toBe(deleted.presets[0]!.id)
  })
})

describe('reading a saved keymap (S7)', () => {
  test('nothing saved reads as the default keymap', () => {
    expect(readKeymap()).toEqual(defaultKeymap())
  })

  test('a saved keymap comes back exactly as it was written', () => {
    withStorage(() => {
      const keymap = addPreset(
        defaultKeymap(),
        'Work',
      )
      const withAlt = replacePreset(keymap, setLeader(activePreset(keymap), 'Alt+Space'))
      writeKeymap(withAlt)
      expect(readKeymap()).toEqual(withAlt)
    })
  })

  test('garbage is replaced by the default keymap', () => {
    expect(normalizeKeymap(null)).toEqual(defaultKeymap())
    expect(normalizeKeymap({ version: 99 })).toEqual(defaultKeymap())
    expect(normalizeKeymap('nope')).toEqual(defaultKeymap())
  })

  test('unknown commands are dropped and missing ones get what the app ships', () => {
    const stored = {
      ...defaultKeymap(),
      presets: [
        {
          id: 'p1',
          name: 'Half',
          leader: DEFAULT_LEADER,
          bindings: { 'gone.command': { kind: 'chord', keys: 'Mod+G' }, 'note.new': null },
        },
      ],
      active: 'p1',
    }
    const keymap = normalizeKeymap(stored)
    const preset = keymap.presets[0]!
    expect(preset.bindings['note.new']).toBeNull()
    expect(Object.keys(preset.bindings)).not.toContain('gone.command')
    expect(preset.bindings['palette.open']).toEqual({ kind: 'chord', keys: 'Mod+K' })
  })

  test('a bad leader or a bad binding falls back instead of breaking the preset', () => {
    const stored = {
      version: 1,
      active: 'p1',
      presets: [
        {
          id: 'p1',
          name: 'Broken',
          leader: 'Ctl',
          bindings: { 'palette.open': { kind: 'chord', keys: '' } },
        },
      ],
    }
    const preset = normalizeKeymap(stored).presets[0]!
    expect(preset.leader).toBe(DEFAULT_LEADER)
    expect(preset.bindings['palette.open']).toEqual({ kind: 'chord', keys: 'Mod+K' })
  })

  test('a hand-edited collision keeps the earlier command and drops the later one', () => {
    const stored = {
      version: 1,
      active: 'p1',
      presets: [
        {
          id: 'p1',
          name: 'Colliding',
          leader: DEFAULT_LEADER,
          bindings: {
            ...defaultKeymap().presets[0]!.bindings,
            'note.new': { kind: 'chord', keys: 'Mod+K' },
          },
        },
      ],
    }
    const preset = normalizeKeymap(stored).presets[0]!
    expect(preset.bindings['palette.open']).toEqual({ kind: 'chord', keys: 'Mod+K' })
    expect(preset.bindings['note.new']).toBeNull()
    expect(keymapConflicts(preset)).toEqual([])
  })
})
