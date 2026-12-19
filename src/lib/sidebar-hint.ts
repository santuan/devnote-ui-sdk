import { normalizeTabs, type NotesTab, type PanelItem } from './panel-tabs'
import { DEFAULT_SIDEBAR, MAX_SIDEBAR, MIN_SIDEBAR } from './workspace'

/**
 * A synchronous hint of the sidebar for the first paint. The real width lives in
 * the workspace row (OPFS), which is only readable after the database opens.
 * Without this hint the startup shell paints the default state and the loaded app
 * then snaps to the saved one, moving the notes panel and the canvas. The shell
 * is replaced on that swap, so the Layout Instability API would not report the
 * jump: it has to be reserved before it happens.
 *
 * `collapsed` is a view preference (is the notes chrome shown); `tabs` and `view`
 * are the panel's own view preferences; `layout` is whether Focus mode is on.
 * All of them live here so the startup shell can reserve the same chrome and
 * geometry, and every write merges one patch instead of overwriting the rest.
 */
const KEY = 'devnote:sidebar'

/**
 * The shell has one base layout (`left`) and Focus mode (`focus`). The base
 * shell keeps the notes panel on the left; Focus mode keeps the shell the same
 * and shows only the active pane, centered in the canvas.
 */
export type WorkspaceLayout = 'left' | 'focus'

/** The centered pane of Focus mode, in pixels. It has a minimum but no stored maximum. */
export const DEFAULT_FOCUS_WIDTH = 720
export const MIN_FOCUS_WIDTH = 320

/**
 * The band Focus mode keeps clear on the right for the exit control: its 2rem
 * button, the 0.5rem edge offset and a 0.5rem gap to the pane, in pixels at the
 * default root size. The centered pane keeps the same clearance on both sides
 * because its two gutters stay equal.
 */
export const FOCUS_EXIT_CLEARANCE = 48

export function clampFocusWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_FOCUS_WIDTH
  return Math.max(MIN_FOCUS_WIDTH, Math.round(width))
}

/**
 * The widest a centered focus pane can be in a canvas without running under the
 * top-right exit control. Before the canvas is known there is no upper bound.
 */
export function maxFocusWidth(canvasWidth: number): number {
  if (!Number.isFinite(canvasWidth) || canvasWidth <= 0) return Number.POSITIVE_INFINITY
  const safe = Math.floor(canvasWidth - FOCUS_EXIT_CLEARANCE * 2)
  return Math.max(MIN_FOCUS_WIDTH, safe)
}

/** The width the focused pane actually renders at in the measured canvas. */
export function fitFocusWidth(width: number, canvasWidth: number): number {
  return Math.min(clampFocusWidth(width), maxFocusWidth(canvasWidth))
}

/**
 * A hand-edited or older hint may carry anything. `left` is the fallback, so a
 * store written by a newer build (including the retired `right`, `three` and
 * `top` layouts) is read as the base shell instead of throwing.
 */
export function normalizeLayout(value: unknown): WorkspaceLayout {
  return value === 'focus' ? 'focus' : 'left'
}

export type SidebarHint = {
  width: number
  collapsed: boolean
  tabs: PanelItem[]
  view: NotesTab
  layout: WorkspaceLayout
  /**
   * The folders the tree has open, by id. Expansion is view state, not
   * structure: it belongs beside the panel's width so the tree reopens where it
   * was left, and the workspace row keeps only what the workspace models.
   */
  expandedFolders: string[]
  /**
   * The width of the single active pane in Focus mode, in pixels. It is view
   * geometry like the sidebar width, so the startup shell reserves the same
   * centered box before the database opens.
   */
  focusWidth: number
  /**
   * Whether the notes panel was open when Focus mode began. Entering Focus
   * collapses it; leaving Focus restores this answer, and the hint carries it
   * so a reload while focused still reopens an open sidebar on exit.
   */
  focusSidebarOpen: boolean
}

/**
 * A hand-edited hint may carry anything under `expandedFolders`. An id is kept
 * once, in the order it was first seen; anything that is not a non-empty string
 * is not a folder id and is dropped with it.
 */
export function normalizeExpandedFolders(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const ids: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || item === '' || seen.has(item)) continue
    seen.add(item)
    ids.push(item)
  }
  return ids
}

/**
 * The single-column shell a collapsed notes panel uses. Shared by the startup
 * shell and the app so both paint the same full-height canvas row and the swap
 * cannot move the canvas. Overrides the three-column areas the open shell declares.
 */
export const COLLAPSED_SHELL_STYLE =
  "grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);grid-template-areas:'canvas'"

/**
 * The open shell's columns, in the same unit `Workspace.sidebar` uses. Both
 * surfaces call it — the app with its capped width, the startup shell with the
 * width the hint reserved — so the swap to the app paints one geometry. The
 * notes panel stays on the left in both the base shell and Focus mode.
 */
export function shellColumns(width: number): string {
  return `grid-template-columns:${width}px var(--splitter) minmax(0,1fr)`
}

function clamp(width: number): number {
  return Math.max(MIN_SIDEBAR, Math.min(MAX_SIDEBAR, Math.round(width)))
}

const FALLBACK: SidebarHint = {
  width: DEFAULT_SIDEBAR,
  collapsed: false,
  tabs: normalizeTabs(undefined),
  view: 'all',
  layout: 'left',
  expandedFolders: [],
  focusWidth: DEFAULT_FOCUS_WIDTH,
  focusSidebarOpen: true,
}

/** A fresh default record: the arrays are copied so no caller shares one. */
function fallback(): SidebarHint {
  return { ...FALLBACK, tabs: [...FALLBACK.tabs], expandedFolders: [...FALLBACK.expandedFolders] }
}

/**
 * The store, or null on the server and when the browser denies it. Reading the
 * property itself can throw in a sandboxed or blocked-storage page, so it stays
 * inside the guard the same way `keymap-storage.ts` and `database-reset.ts` do.
 */
function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

/** The saved hint, or the default. Safe on the server and when storage is denied. */
export function readSidebarHint(): SidebarHint {
  try {
    const store = storage()
    if (!store) return fallback()
    const raw = store.getItem(KEY)
    if (!raw) return fallback()
    const value: unknown = JSON.parse(raw)
    // A width-only value was stored by an earlier build.
    if (typeof value === 'number' && Number.isFinite(value)) {
      return { ...fallback(), width: clamp(value) }
    }
    if (typeof value === 'object' && value !== null) {
      const record = value as {
        width?: unknown
        collapsed?: unknown
        tabs?: unknown
        view?: unknown
        layout?: unknown
        expandedFolders?: unknown
        focusWidth?: unknown
        focusSidebarOpen?: unknown
      }
      return {
        width:
          typeof record.width === 'number' && Number.isFinite(record.width)
            ? clamp(record.width)
            : FALLBACK.width,
        collapsed: record.collapsed === true,
        tabs: normalizeTabs(record.tabs),
        view: record.view === 'pinned' ? 'pinned' : 'all',
        layout: normalizeLayout(record.layout),
        expandedFolders: normalizeExpandedFolders(record.expandedFolders),
        focusWidth:
          typeof record.focusWidth === 'number' && Number.isFinite(record.focusWidth)
            ? clampFocusWidth(record.focusWidth)
            : DEFAULT_FOCUS_WIDTH,
        // An older hint had Focus always keep the panel closed on exit; the
        // open sidebar is the default the field now restores.
        focusSidebarOpen: record.focusSidebarOpen !== false,
      }
    }
    return fallback()
  } catch {
    return fallback()
  }
}

/**
 * Merge one preference into the hint and write it back. A patch, not the whole
 * record: every caller changes one thing, and a full write would drop the
 * preferences that caller did not know about.
 */
export function writeSidebarHint(patch: Partial<SidebarHint>): SidebarHint {
  const current = readSidebarHint()
  const next: SidebarHint = {
    width: clamp(patch.width ?? current.width),
    collapsed: patch.collapsed ?? current.collapsed,
    tabs: normalizeTabs(patch.tabs ?? current.tabs),
    view: patch.view ?? current.view,
    layout: normalizeLayout(patch.layout ?? current.layout),
    expandedFolders: normalizeExpandedFolders(patch.expandedFolders ?? current.expandedFolders),
    focusWidth: clampFocusWidth(patch.focusWidth ?? current.focusWidth),
    focusSidebarOpen: patch.focusSidebarOpen ?? current.focusSidebarOpen,
  }

  try {
    storage()?.setItem(KEY, JSON.stringify(next))
  } catch {
    // A denied store only costs the first-paint hint; the workspace row still wins.
  }
  return next
}
