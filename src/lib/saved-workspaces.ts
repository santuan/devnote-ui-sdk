import { t } from './i18n'
import { normalizeWorkspace, pruneMissingNotes, type Workspace } from './workspace'

/**
 * The part of the workspace row a saved view restores: the pane and tab
 * arrangement, the columns and their shares, the active pane and the sidebar
 * width. Focus mode and the panel's collapsed state are view preferences in the
 * sidebar hint, so they stay with the app instead of the saved view.
 */
export type WorkspaceSnapshot = Pick<Workspace, 'panes' | 'activePaneId' | 'columns' | 'sidebar'>

/** One named copy of a workspace layout, stored as its own row. */
export type SavedWorkspace = {
  id: string
  name: string
  savedAt: number
  layout: WorkspaceSnapshot
}

export const MAX_WORKSPACE_NAME = 60

/** What is wrong with a workspace name, or `null` when it can be saved. */
export function workspaceNameError(raw: string): string | null {
  const name = raw.trim()
  if (!name) return t('saved.nameRequired')
  if (name.length > MAX_WORKSPACE_NAME) {
    return t('saved.nameTooLong', { max: MAX_WORKSPACE_NAME })
  }
  return null
}

/**
 * A deep copy of the layout the workspace is showing. `normalizeWorkspace`
 * rebuilds every pane, tab strip, placement and column as fresh objects, so the
 * saved row can never share a mutable array with the live row.
 */
export function snapshotOf(workspace: Workspace): WorkspaceSnapshot {
  const copy = normalizeWorkspace(workspace, workspace.updatedAt)
  return layoutOf(copy)
}

export function createSavedWorkspace(input: {
  id: string
  name: string
  workspace: Workspace
  now?: number
}): SavedWorkspace {
  return {
    id: input.id,
    name: input.name.trim(),
    savedAt: input.now ?? Date.now(),
    layout: snapshotOf(input.workspace),
  }
}

/**
 * Reads one persisted row. A row from an older build or a hand-edited store is
 * repaired by the same normalizer that opens the workspace row, so a saved view
 * can never restore a layout the model would reject.
 */
export function normalizeSavedWorkspace(value: unknown, now = Date.now()): SavedWorkspace | null {
  if (!isRecord(value)) return null
  if (typeof value.id !== 'string' || value.id === '') return null

  const rawName = typeof value.name === 'string' ? value.name.trim() : ''
  const name = (rawName || t('saved.untitled')).slice(0, MAX_WORKSPACE_NAME)
  const savedAt =
    typeof value.savedAt === 'number' && Number.isFinite(value.savedAt) ? value.savedAt : now
  const rawLayout = isRecord(value.layout) ? value.layout : {}

  const normalized = normalizeWorkspace(
    {
      id: 'workspace',
      panes: rawLayout.panes,
      activePaneId: rawLayout.activePaneId,
      columns: rawLayout.columns,
      sidebar: rawLayout.sidebar,
      updatedAt: savedAt,
    },
    now,
  )

  return {
    id: value.id,
    name,
    savedAt,
    layout: layoutOf(normalized),
  }
}

/**
 * The workspace row after switching to a saved view. Notes deleted since it was
 * saved are dropped instead of reopening a missing id, and the row is rebuilt so
 * switching never lets the live workspace edit the saved snapshot in place.
 */
export function restoreSavedWorkspace(
  snapshot: WorkspaceSnapshot,
  existingNoteIds: ReadonlySet<string>,
  now = Date.now(),
): Workspace {
  const normalized = normalizeWorkspace(
    {
      id: 'workspace',
      panes: snapshot.panes,
      activePaneId: snapshot.activePaneId,
      columns: snapshot.columns,
      sidebar: snapshot.sidebar,
      updatedAt: now,
    },
    now,
  )
  const pruned = pruneMissingNotes(normalized, existingNoteIds, now)
  return { ...pruned, id: 'workspace', updatedAt: now }
}

/** One line for the saved list: how much the view holds and what floats. */
export function describeSavedLayout(layout: WorkspaceSnapshot): string {
  const panes = layout.panes.length
  const notes = layout.panes.reduce((total, pane) => total + pane.notes.length, 0)
  const floating = layout.panes.filter((pane) => pane.placement.kind === 'floating').length
  return t('saved.summary', { notes, panes, floating })
}

/**
 * Copies every field of `next` onto the persisted draft and drops keys the row
 * no longer owns, like `assignWorkspace` does for the live workspace row.
 */
export function assignSavedWorkspace(draft: SavedWorkspace, next: SavedWorkspace): void {
  const target = draft as unknown as Record<string, unknown>
  const source = next as unknown as Record<string, unknown>
  for (const key of Object.keys(target)) {
    if (!(key in source)) delete target[key]
  }
  Object.assign(draft, next)
}

function layoutOf(workspace: Workspace): WorkspaceSnapshot {
  return {
    panes: workspace.panes,
    activePaneId: workspace.activePaneId,
    columns: workspace.columns,
    sidebar: workspace.sidebar,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
