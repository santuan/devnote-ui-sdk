import { defaultKeymap, normalizeKeymap, type Keymap } from './keymap'

/**
 * The keymap is a view preference of the browser, like the sidebar hint: it is
 * readable synchronously, before the database opens, so the shortcuts are live
 * on the first frame. `normalizeKeymap` is what makes a denied, cleared or
 * hand-edited store harmless.
 */
const KEY = 'devnote:keymap'

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    // A browser that denies the store throws on the property read itself.
    return null
  }
}

/** The saved keymap, or what the app ships. Safe on the server and when denied. */
export function readKeymap(): Keymap {
  const store = storage()
  if (!store) return defaultKeymap()
  try {
    const raw = store.getItem(KEY)
    return raw === null ? defaultKeymap() : normalizeKeymap(JSON.parse(raw))
  } catch {
    return defaultKeymap()
  }
}

export function writeKeymap(keymap: Keymap): void {
  const store = storage()
  if (!store) return
  try {
    store.setItem(KEY, JSON.stringify(keymap))
  } catch {
    // A denied store costs the saved presets, not the session: the keymap the
    // user is editing still applies until the page is closed.
  }
}
