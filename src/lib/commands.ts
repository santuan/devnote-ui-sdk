import { locale, t, type MessageKey } from './i18n'

/**
 * The app's actions, declared once. The command menu, the shortcut engine and
 * the keymap editor all read this catalog, so an action is named, grouped and
 * bound in one place. A declaration holds no callback: each action registers
 * itself where it is implemented (see `app-hotkeys.tsx`).
 *
 * `chord` is the direct keys the app ships; `leader` is the key the action
 * answers to after the leader. An action ships with exactly one of them, and a
 * preset can move it between the two.
 *
 * (Declared here rather than with `defineAppHotkeys`: that helper needs the
 * `const` type parameters of TypeScript 6, and this app is on 5.9. The catalog
 * is still the single source the provider-less registrations read.)
 */
export type CommandDeclaration = {
  /** Name in the menu and in the keymap editor. */
  name: string
  /** Menu section, which is also the editor's grouping. */
  group: string
  /** The direct chord the app ships, or null when the action lives on the leader. */
  chord: string | null
  /** The key after the leader the app ships, or null. */
  leader: string | null
}

export const COMMANDS = {
  'palette.open': { name: 'Command menu', group: 'Palette', chord: 'Mod+K', leader: null },
  'note.find': { name: 'Search notes', group: 'Palette', chord: 'Mod+P', leader: null },
  'shortcuts.open': {
    name: 'Keyboard shortcuts',
    group: 'Palette',
    chord: 'Mod+/',
    leader: null,
  },
  'note.new': { name: 'New note', group: 'Notes', chord: null, leader: 'n' },
  'pane.closeTab': { name: 'Close tab', group: 'Panes', chord: null, leader: 'w' },
  'pane.split': {
    name: 'Move tab to a new column',
    group: 'Panes',
    chord: null,
    leader: 'c',
  },
  'panes.closeAll': { name: 'Close all panes', group: 'Panes', chord: null, leader: 'x' },
  'notes.toggle': { name: 'Toggle notes panel', group: 'View', chord: null, leader: 'p' },
  'focus.toggle': {
    name: 'Toggle focus mode',
    group: 'View',
    chord: null,
    leader: 'f',
  },
  'settings.open': { name: 'Settings', group: 'App', chord: null, leader: 's' },
  'export.notes': { name: 'Export notes', group: 'App', chord: null, leader: 'e' },
} as const satisfies Record<string, CommandDeclaration>

export type CommandId = keyof typeof COMMANDS & string

/** Declaration order, which is also the order the menu and the editor list. */
export const COMMAND_IDS = Object.keys(COMMANDS) as CommandId[]

/**
 * The leader the app ships. It is a chord with a modifier on purpose: the first
 * step of a sequence is the one the engine checks against what the user is
 * doing, and a bare key would be swallowed by the editor as typing. With a
 * modifier chord the leader still fires while a note has focus, so `<leader>n`
 * is a command and not an "n" in the text.
 */
export const DEFAULT_LEADER = 'Mod+Space'

/**
 * How long the leader waits for the command's key, in milliseconds. The
 * engine's own default is one second, which makes the Prefix mode chip flash
 * and vanish before it can be read; a longer wait keeps the mode — and the
 * chip that names it — active until the next key completes it, any other key
 * cancels it, or the wait runs out.
 */
export const LEADER_PREFIX_TIMEOUT = 5000

/** Search terms beyond the name, so the menu finds an action by what it does. */
export const COMMAND_KEYWORDS = {
  'palette.open': ['search', 'run', 'go to'],
  'note.find': ['find', 'open', 'quick open', 'switch', 'notes'],
  'shortcuts.open': ['keys', 'hotkeys', 'keymap', 'leader'],
  'note.new': ['create', 'add'],
  'pane.closeTab': ['panel', 'close note'],
  'pane.split': ['column', 'split', 'pane'],
  'panes.closeAll': ['reset', 'layout'],
  'notes.toggle': ['sidebar', 'panel', 'hide', 'show'],
  'focus.toggle': ['zen', 'focus', 'centered', 'mode', 'distraction'],
  'settings.open': ['preferences', 'options'],
  'export.notes': ['backup', 'zip', 'markdown', 'download'],
} satisfies Partial<Record<CommandId, readonly string[]>>

const COMMAND_NAME_KEYS: Record<CommandId, MessageKey> = {
  'palette.open': 'command.palette.open.name',
  'note.find': 'command.note.find.name',
  'shortcuts.open': 'command.shortcuts.open.name',
  'note.new': 'command.note.new.name',
  'pane.closeTab': 'command.pane.closeTab.name',
  'pane.split': 'command.pane.split.name',
  'panes.closeAll': 'command.panes.closeAll.name',
  'notes.toggle': 'command.notes.toggle.name',
  'focus.toggle': 'command.focus.toggle.name',
  'settings.open': 'command.settings.open.name',
  'export.notes': 'command.export.notes.name',
}

const COMMAND_GROUP_KEYS: Record<string, MessageKey> = {
  Palette: 'command.group.palette',
  Notes: 'command.group.notes',
  Panes: 'command.group.panes',
  View: 'command.group.view',
  App: 'command.group.app',
}

const COMMAND_KEYWORD_KEYS: Record<CommandId, MessageKey> = {
  'palette.open': 'command.palette.open.keywords',
  'note.find': 'command.note.find.keywords',
  'shortcuts.open': 'command.shortcuts.open.keywords',
  'note.new': 'command.note.new.keywords',
  'pane.closeTab': 'command.pane.closeTab.keywords',
  'pane.split': 'command.pane.split.keywords',
  'panes.closeAll': 'command.panes.closeAll.keywords',
  'notes.toggle': 'command.notes.toggle.keywords',
  'focus.toggle': 'command.focus.toggle.keywords',
  'settings.open': 'command.settings.open.keywords',
  'export.notes': 'command.export.notes.keywords',
}

export function commandName(id: CommandId): string {
  return t(COMMAND_NAME_KEYS[id])
}

export function commandGroup(id: CommandId): string {
  const key = COMMAND_GROUP_KEYS[COMMANDS[id].group]
  return key ? t(key) : COMMANDS[id].group
}

/** Search terms beyond the name, so the menu finds an action by what it does. */
export function commandKeywords(id: CommandId): string[] {
  const base = [...(COMMAND_KEYWORDS[id] ?? [])]
  if (locale() === 'en') return base
  const extra = t(COMMAND_KEYWORD_KEYS[id]).split(/\s+/).filter(Boolean)
  return [...base, ...extra]
}
