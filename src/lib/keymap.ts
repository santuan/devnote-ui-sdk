import {
  findAppHotkeyConflicts,
  validateHotkey,
  type AppHotkeyConflict,
  type Hotkey,
} from '@tanstack/solid-hotkeys'
import {
  COMMAND_IDS,
  COMMANDS,
  DEFAULT_LEADER,
  commandName,
  type CommandId,
} from './commands'
import { t } from './i18n'

/**
 * How one action answers to the keyboard:
 *
 * - `chord` runs the action on its own keys, such as `Mod+K`.
 * - `leader` runs it after the leader, such as `<leader>n`. Only the tail is
 *   stored, so changing the leader moves every leader binding with it.
 * - `null` means the action has no shortcut; it still appears in the menu.
 */
export type BindingSpec =
  | { readonly kind: 'chord'; readonly keys: string }
  | { readonly kind: 'leader'; readonly keys: string }

/**
 * One saved keymap. A preset is a complete answer for every command: the leader
 * it uses and the binding of each action, so switching presets never mixes two
 * keymaps.
 */
export type Preset = {
  id: string
  name: string
  leader: string
  bindings: Record<CommandId, BindingSpec | null>
}

/** Every saved preset, and which one the app uses. This is what storage holds. */
export type Keymap = {
  version: number
  active: string
  presets: Preset[]
}

export const KEYMAP_VERSION = 1
/** The shipped preset keeps a fixed id, so an untouched install is identical. */
export const DEFAULT_PRESET_ID = 'default'

/** What the app ships for one action: a chord, a key after the leader, or nothing. */
export function defaultBinding(id: CommandId): BindingSpec | null {
  const declaration = COMMANDS[id]
  if (declaration.chord !== null) return { kind: 'chord', keys: declaration.chord }
  if (declaration.leader !== null) return { kind: 'leader', keys: declaration.leader }
  return null
}

function shippedBindings(): Record<CommandId, BindingSpec | null> {
  const bindings = {} as Record<CommandId, BindingSpec | null>
  for (const id of COMMAND_IDS) bindings[id] = defaultBinding(id)
  return bindings
}

/** A new preset with every action on the keys the app ships. */
export function createPreset(name: string, id: string = crypto.randomUUID()): Preset {
  return {
    id,
    name: name.trim() || t('keymap.untitledPreset'),
    leader: DEFAULT_LEADER,
    bindings: shippedBindings(),
  }
}

/** The keymap of an install that never touched one. */
export function defaultKeymap(): Keymap {
  return {
    version: KEYMAP_VERSION,
    active: DEFAULT_PRESET_ID,
    presets: [createPreset(t('keymap.defaultPreset'), DEFAULT_PRESET_ID)],
  }
}

/**
 * The hotkeys one preset asks for, ready for `HotkeysProvider`. A leader binding
 * becomes the sequence `[leader, ...tail]`: the tail may hold more than one key,
 * which is how `<leader>g g` stays possible.
 */
export function presetHotkeys(preset: Preset): Record<CommandId, Hotkey | null> {
  const hotkeys = {} as Record<CommandId, Hotkey | null>
  for (const id of COMMAND_IDS) {
    const spec = preset.bindings[id] ?? null
    if (spec === null) {
      hotkeys[id] = null
    } else if (spec.kind === 'chord') {
      hotkeys[id] = asHotkey(spec.keys)
    } else {
      hotkeys[id] = asHotkey([preset.leader, ...tailSteps(spec.keys)])
    }
  }
  return hotkeys
}

/**
 * Keys are validated when they are written, and the recorder writes the
 * library's own spelling, so a stored string is already in the engine's
 * language; its type is a literal union, which no runtime string matches
 * without this one cast at the boundary.
 */
function asHotkey(keys: string | string[]): Hotkey {
  return keys as Hotkey
}

function tailSteps(tail: string): string[] {
  return tail.trim().split(/\s+/).filter(Boolean)
}

/**
 * What a recorded hotkey means for one command: the leader followed by keys is a
 * leader binding, a single chord stands on its own, and a sequence that starts
 * with anything else has no place in this model. The recorder speaks the same
 * spelling the preset uses, so the first step compares as text.
 */
export function recordedBinding(leader: string, hotkey: Hotkey): BindingSpec | null {
  const steps = (typeof hotkey === 'string' ? [hotkey] : [...hotkey]).map(asWritten)
  const [first] = steps
  if (first === undefined) return null
  if (steps.length === 1) return { kind: 'chord', keys: first }
  if (first !== leader) return null
  const tail = steps.slice(1).join(' ')
  return tail ? { kind: 'leader', keys: tail } : null
}

/**
 * A recorded letter is a character name (`T`, from the shifted key), while the
 * catalog writes its letters as the user types them (`n`). The engine matches
 * letters either way, so the stored spelling follows the catalog.
 */
function asWritten(step: string): string {
  return step.length === 1 ? step.toLowerCase() : step
}

export function setBinding(
  preset: Preset,
  id: CommandId,
  spec: BindingSpec | null,
): Preset {
  return { ...preset, bindings: { ...preset.bindings, [id]: spec } }
}

export function resetBinding(preset: Preset, id: CommandId): Preset {
  return setBinding(preset, id, defaultBinding(id))
}

export function setLeader(preset: Preset, leader: string): Preset {
  return { ...preset, leader: leader.trim() }
}

/** The same preset on the keys the app ships, keeping its name and id. */
export function resetPreset(preset: Preset): Preset {
  return { ...preset, leader: DEFAULT_LEADER, bindings: shippedBindings() }
}

export function activePreset(keymap: Keymap): Preset {
  return keymap.presets.find((preset) => preset.id === keymap.active) ?? keymap.presets[0]!
}

export function replacePreset(keymap: Keymap, preset: Preset): Keymap {
  const presets = keymap.presets.map((current) => (current.id === preset.id ? preset : current))
  return { ...keymap, presets }
}

/** Saves the active keys under a new name, so the current preset stays as it was. */
export function addPreset(keymap: Keymap, name: string): Keymap {
  const copy = {
    ...activePreset(keymap),
    id: crypto.randomUUID(),
    name: name.trim() || t('keymap.untitledPreset'),
  }
  return { ...keymap, presets: [...keymap.presets, copy], active: copy.id }
}

export function renamePreset(keymap: Keymap, id: string, name: string): Keymap {
  const trimmed = name.trim()
  if (!trimmed) return keymap
  return {
    ...keymap,
    presets: keymap.presets.map((preset) => (preset.id === id ? { ...preset, name: trimmed } : preset)),
  }
}

/** The last preset is the app's floor: there is always one to fall back to. */
export function deletePreset(keymap: Keymap, id: string): Keymap {
  if (keymap.presets.length <= 1) return keymap
  const presets = keymap.presets.filter((preset) => preset.id !== id)
  if (presets.length === keymap.presets.length) return keymap
  const active = keymap.active === id ? presets[0]!.id : keymap.active
  return { ...keymap, presets, active }
}

export function activatePreset(keymap: Keymap, id: string): Keymap {
  if (!keymap.presets.some((preset) => preset.id === id)) return keymap
  return { ...keymap, active: id }
}

/**
 * Every pair of commands that would collide with this preset's keys, on every
 * platform. The defaults are checked in the tests, so a shipped keymap is known
 * to be clean; an edit is refused when it would make a pair.
 */
export function keymapConflicts(preset: Preset): Array<AppHotkeyConflict<CommandId>> {
  const hotkeys = presetHotkeys(preset)
  const inputs = {} as Record<CommandId, { hotkey: Hotkey | null; scope: string }>
  for (const id of COMMAND_IDS) inputs[id] = { hotkey: hotkeys[id], scope: 'global' }
  return findAppHotkeyConflicts(inputs)
}

/**
 * Why a binding cannot be used, or `null` when it can. This is the one rule the
 * editor and the recorder share, so a refusal reads the same wherever it comes
 * from, and a keymap that is saved is always free of collisions.
 */
export function bindingError(
  preset: Preset,
  id: CommandId,
  spec: BindingSpec | null,
): string | null {
  if (spec !== null) {
    const problem = specProblem(preset.leader, spec)
    if (problem) return problem
  }

  const conflicts = keymapConflicts(setBinding(preset, id, spec)).filter((conflict) =>
    conflict.ids.includes(id),
  )
  const [conflict] = conflicts
  if (!conflict) return null

  const other = conflict.ids[0] === id ? conflict.ids[1] : conflict.ids[0]
  const otherSpec = preset.bindings[other] ?? null
  const keys = otherSpec ? describeBinding(otherSpec) : t('keymap.noKeys')
  return t('keymap.bindingConflict', { name: commandName(other), keys })
}

/** Why a leader cannot be used, or `null`. */
export function leaderError(leader: string): string | null {
  const trimmed = leader.trim()
  if (!trimmed) return t('keymap.leaderRequired')
  if (!isStep(trimmed)) return t('keymap.invalidCombination')
  // The leader is the first step of a sequence, and that step is the one the
  // engine compares against what the user is doing: without a modifier it is a
  // typing key, so the editor would take it before any binding could.
  if (!MODIFIER.test(trimmed)) {
    return t('keymap.leaderModifier')
  }
  return null
}

function isLeader(keys: unknown): keys is string {
  return typeof keys === 'string' && leaderError(keys) === null
}

function specProblem(leader: string, spec: BindingSpec): string | null {
  const steps = spec.kind === 'chord' ? [spec.keys] : tailSteps(spec.keys)
  if (steps.length === 0) return t('keymap.shortcutNeedsKey')
  if (!steps.every(isStep)) {
    return t('keymap.invalidCombination')
  }
  if (spec.kind === 'leader' && !isLeader(leader)) {
    return t('keymap.setLeaderFirst')
  }
  return null
}

/** Keys the library knows by name, so a step can be one of them instead of a character. */
const NAMED_KEYS =
  /^(Escape|Enter|Tab|Space|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right)|F([1-9]|1[0-2]))$/

/** A modifier the leader can start with and still fire inside a text field. */
const MODIFIER = /(^|\+)(Mod|Ctrl|Control|Meta|Cmd|Alt|AltGraph)\+/i

/**
 * One step of a binding: a single character, a modified key, or a named key.
 * The library accepts any unknown name as a character (it only warns in dev), so
 * a stored `Ctl+K` would look valid; this is the rule that keeps it out.
 */
function isStep(keys: string): boolean {
  const result = validateHotkey(keys)
  if (!result.valid || result.warnings.length > 0) return false
  if (keys.length === 1) return true
  if (keys.includes('+')) return keys.split('+').every((part) => part.length > 0)
  return NAMED_KEYS.test(keys)
}

function describeBinding(spec: BindingSpec): string {
  return spec.kind === 'chord' ? spec.keys : `<leader> ${spec.keys.trim()}`
}

/**
 * The saved keymap, made safe: a value that no version of this app wrote, or a
 * preset whose parts cannot be read, falls back to what the app ships. Unknown
 * commands are dropped and commands the app gained since are filled with their
 * default, so an old preset keeps working.
 */
export function normalizeKeymap(value: unknown): Keymap {
  if (!isRecord(value) || value.version !== KEYMAP_VERSION) return defaultKeymap()
  const stored = Array.isArray(value.presets) ? value.presets : []

  const presets: Preset[] = []
  for (const entry of stored) {
    const preset = normalizePreset(entry)
    if (preset && !presets.some((kept) => kept.id === preset.id)) presets.push(preset)
  }
  if (presets.length === 0) return defaultKeymap()

  const active =
    typeof value.active === 'string' && presets.some((preset) => preset.id === value.active)
      ? value.active
      : presets[0]!.id
  return { version: KEYMAP_VERSION, active, presets }
}

function normalizePreset(value: unknown): Preset | null {
  if (!isRecord(value)) return null
  if (typeof value.id !== 'string' || !value.id.trim()) return null

  const name =
    typeof value.name === 'string' && value.name.trim()
      ? value.name.trim()
      : t('keymap.untitledPreset')
  const leader = isLeader(value.leader) ? value.leader.trim() : DEFAULT_LEADER

  const bindings = shippedBindings()
  if (isRecord(value.bindings)) {
    for (const [id, raw] of Object.entries(value.bindings)) {
      if (!isCommandId(id)) continue
      const spec = readSpec(raw)
      // A part that cannot be read keeps the app's default instead of leaving a
      // dead shortcut behind.
      if (spec === 'invalid') continue
      if (spec !== null && specProblem(leader, spec) !== null) continue
      bindings[id] = spec
    }
  }

  return { id: value.id, name, leader, bindings: collisionFreeBindings({ id: value.id, name, leader, bindings }) }
}

/**
 * A hand-edited store can name the same keys twice. Keep the first command in
 * catalog order and leave a later colliding one unassigned, so the saved
 * keymap still obeys the collision-free promise the editor makes.
 */
function collisionFreeBindings(preset: Preset): Record<CommandId, BindingSpec | null> {
  const clean = {} as Record<CommandId, BindingSpec | null>
  for (const id of COMMAND_IDS) {
    const spec = preset.bindings[id] ?? null
    if (spec === null) {
      clean[id] = null
      continue
    }
    const probe: Preset = { ...preset, bindings: { ...clean, [id]: spec } }
    const conflicts = keymapConflicts(probe).filter((conflict) => conflict.ids.includes(id))
    clean[id] = conflicts.length === 0 ? spec : null
  }
  return clean
}

function readSpec(value: unknown): BindingSpec | null | 'invalid' {
  if (value === null) return null
  if (!isRecord(value)) return 'invalid'
  if (typeof value.keys !== 'string') return 'invalid'
  if (value.kind === 'chord') return { kind: 'chord', keys: value.keys }
  if (value.kind === 'leader') return { kind: 'leader', keys: value.keys }
  return 'invalid'
}

function isCommandId(value: string): value is CommandId {
  return (COMMAND_IDS as string[]).includes(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
