/**
 * The notes panel's list-row controls. All three are always present: the two
 * views and the note-search action. None closes; they only reorder, so the
 * saved order is a permutation of `DEFAULT_TABS` and never a subset. The
 * saved-workspaces selector lives in the panel's top row beside Settings, not
 * in this row.
 */
export const DEFAULT_TABS = ['all', 'pinned', 'search'] as const

export type PanelItem = (typeof DEFAULT_TABS)[number]

/** The two filtered views; `search` is an action, never the current view. */
export type NotesTab = Exclude<PanelItem, 'search'>

export function isNotesTab(value: unknown): value is NotesTab {
  return value === 'all' || value === 'pinned'
}

export function isPanelItem(value: unknown): value is PanelItem {
  return isNotesTab(value) || value === 'search'
}

/**
 * A stored order from an earlier build may be missing, partial or unknown. Keep
 * the known controls in their stored order (first occurrence wins) and append
 * every control it did not mention, so a new control appears without a
 * migration — an older hint that names only the two views gets the note-search
 * action at the end, and a retired `workspaces` entry is dropped.
 */
export function normalizeTabs(value: unknown): PanelItem[] {
  if (!Array.isArray(value)) return [...DEFAULT_TABS]

  const tabs: PanelItem[] = []
  for (const item of value) {
    if (isPanelItem(item) && !tabs.includes(item)) tabs.push(item)
  }
  for (const tab of DEFAULT_TABS) {
    if (!tabs.includes(tab)) tabs.push(tab)
  }
  return tabs
}

/** Move the item at `from` to `to`, keeping every other item in place. */
export function reorderTabs<T>(order: readonly T[], from: number, to: number): T[] {
  const next = [...order]
  if (from === to) return next
  if (from < 0 || to < 0 || from >= order.length || to >= order.length) return next

  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved!)
  return next
}
