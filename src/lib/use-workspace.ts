import { createMemo } from 'solid-js'
import { t } from './i18n'
import { saveWorkspace } from './notes-lifecycle'
import type { NotesDatabase } from './notes-db'
import {
  createSavedWorkspace,
  restoreSavedWorkspace,
  workspaceNameError,
  type SavedWorkspace,
} from './saved-workspaces'
import { writeSidebarHint } from './sidebar-hint'
import { useLiveRows } from './use-live-rows'
import { vaultSavedWorkspacesChanged } from './vault/bridge'
import { vaultMediaTabIds } from './vault/session'
import {
  activatePane,
  activateTab,
  closeAllPanes,
  closeOtherTabs,
  closeTab,
  closeTabsAfter,
  dockPane,
  groupPane as groupPaneIn,
  movePane,
  moveTabToMainPane,
  moveTabToNewColumn,
  moveTabToFloating,
  moveTabToPane,
  minimizeFloating,
  openNote,
  openNoteIn,
  openNoteInNewPane,
  openNotesIn,
  reorderTab,
  resizeFloating,
  restoreFloating,
  setSidebar,
  setSplitter,
  type PlacementTarget,
  type Workspace,
} from './workspace'

export function useWorkspace(db: NotesDatabase) {
  const rows = useLiveRows<Workspace>((q) => q.from({ row: db.workspace }))
  const savedRows = useLiveRows<SavedWorkspace>((q) => q.from({ row: db.savedWorkspaces }))

  const current = () => rows()[0] ?? null
  const paneIds = createMemo(() => current()?.panes.map((pane) => pane.id) ?? [])
  // Newest first, then alphabetical, so the list reads by name after a burst of
  // saves from the same moment.
  const saved = () =>
    [...savedRows()].sort((a, b) => b.savedAt - a.savedAt || a.name.localeCompare(b.name))

  function save(next: Workspace, previous: Workspace) {
    if (next !== previous) saveWorkspace(db, next)
  }

  function open(noteId: string) {
    const workspace = current()
    if (!workspace) return
    save(openNote(workspace, noteId), workspace)
  }

  function openIn(paneId: string, noteId: string) {
    const workspace = current()
    if (!workspace) return
    save(openNoteIn(workspace, paneId, noteId), workspace)
  }

  /** The note gets a pane of its own: a closed one opens in a new column. */
  function openInNewPane(noteId: string) {
    const workspace = current()
    if (!workspace) return
    save(openNoteInNewPane(workspace, noteId), workspace)
  }

  /**
   * A whole folder opens in one pane, in the order the tree paints it. The view
   * owns the tree and hands the ids over; the model keeps one tab per note.
   */
  function openNotes(paneId: string, noteIds: readonly string[]) {
    const workspace = current()
    if (!workspace || noteIds.length === 0) return
    save(openNotesIn(workspace, paneId, noteIds), workspace)
  }

  function activate(paneId: string) {
    const workspace = current()
    if (!workspace || workspace.activePaneId === paneId) return
    save(activatePane(workspace, paneId), workspace)
  }

  function activateNote(paneId: string, noteId: string) {
    const workspace = current()
    if (!workspace) return
    save(activateTab(workspace, paneId, noteId), workspace)
  }

  function closeNote(paneId: string, noteId: string) {
    const workspace = current()
    if (!workspace) return
    save(closeTab(workspace, paneId, noteId), workspace)
  }

  function closeNotesAfter(paneId: string, noteId: string) {
    const workspace = current()
    if (!workspace) return
    save(closeTabsAfter(workspace, paneId, noteId), workspace)
  }

  function closeOtherNotes(paneId: string, noteId: string) {
    const workspace = current()
    if (!workspace) return
    save(closeOtherTabs(workspace, paneId, noteId), workspace)
  }

  function move(paneId: string, target: PlacementTarget) {
    const workspace = current()
    if (!workspace) return
    save(movePane(workspace, paneId, target), workspace)
  }

  function moveNote(paneId: string, noteId: string) {
    const workspace = current()
    if (!workspace) return
    save(moveTabToNewColumn(workspace, paneId, noteId), workspace)
  }

  function moveNoteToPane(paneId: string, noteId: string, targetPaneId: string) {
    const workspace = current()
    if (!workspace) return
    save(moveTabToPane(workspace, paneId, noteId, targetPaneId), workspace)
  }

  function moveNoteToMainPane(paneId: string, noteId: string) {
    const workspace = current()
    if (!workspace) return
    save(moveTabToMainPane(workspace, paneId, noteId), workspace)
  }

  function moveNoteToFloating(paneId: string, noteId: string, at: { x: number; y: number }) {
    const workspace = current()
    if (!workspace) return
    save(moveTabToFloating(workspace, paneId, noteId, at), workspace)
  }

  function reorderNote(paneId: string, noteId: string, before: number) {
    const workspace = current()
    if (!workspace) return
    save(reorderTab(workspace, paneId, noteId, before), workspace)
  }

  function groupPane(paneId: string, targetPaneId: string) {
    const workspace = current()
    if (!workspace) return
    save(groupPaneIn(workspace, paneId, targetPaneId), workspace)
  }

  function resize(
    paneId: string,
    box: { width: number; height: number; x?: number; y?: number },
  ) {
    const workspace = current()
    if (!workspace) return
    save(resizeFloating(workspace, paneId, box), workspace)
  }

  function minimize(paneId: string, at: { x: number; y: number }) {
    const workspace = current()
    if (!workspace) return
    save(minimizeFloating(workspace, paneId, at), workspace)
  }

  function restore(paneId: string, at: { x: number; y: number }) {
    const workspace = current()
    if (!workspace) return
    save(restoreFloating(workspace, paneId, at), workspace)
  }

  function dock(paneId: string, afterColumnId: string | null) {
    const workspace = current()
    if (!workspace) return
    save(dockPane(workspace, paneId, afterColumnId), workspace)
  }

  function splitter(handle: number, at: number) {
    const workspace = current()
    if (!workspace) return
    save(setSplitter(workspace, handle, at), workspace)
  }

  function sidebar(width: number) {
    const workspace = current()
    if (!workspace) return
    const next = setSidebar(workspace, width)
    save(next, workspace)
    writeSidebarHint({ width: next.sidebar })
  }

  function closeAll() {
    const workspace = current()
    if (!workspace) return
    save(closeAllPanes(workspace), workspace)
  }

  /**
   * Saves the view the app is showing under a new name. Returns what blocked the
   * save, or `null` when the row was inserted.
   */
  function saveCurrent(rawName: string): string | null {
    const workspace = current()
    if (!workspace) return t('saved.notReady')
    const problem = workspaceNameError(rawName)
    if (problem) return problem
    const name = rawName.trim()
    if (saved().some((entry) => entry.name.toLowerCase() === name.toLowerCase())) {
      return t('saved.duplicate', { name })
    }
    db.savedWorkspaces.insert(
      createSavedWorkspace({ id: crypto.randomUUID(), name, workspace }),
    )
    vaultSavedWorkspacesChanged(db.savedWorkspaces.toArray)
    return null
  }

  /**
   * Replaces the live layout with a saved one. Notes deleted since the save are
   * dropped, and the sidebar hint keeps the restored width for the next start.
   */
  function switchSaved(id: string): string | null {
    const workspace = current()
    const entry = db.savedWorkspaces.get(id)
    if (!workspace || !entry) return t('saved.gone')
    const existing = new Set([
      ...db.notes.toArray.map((note) => note.id),
      ...vaultMediaTabIds(),
    ])
    const next = restoreSavedWorkspace(entry.layout, existing)
    save(next, workspace)
    writeSidebarHint({ width: next.sidebar })
    return null
  }

  function removeSaved(id: string) {
    if (!db.savedWorkspaces.get(id)) return
    db.savedWorkspaces.delete(id)
    vaultSavedWorkspacesChanged(db.savedWorkspaces.toArray)
  }

  const hasOpenNotes = () =>
    current()?.panes.some((pane) => pane.notes.length > 0) ?? false

  return {
    current,
    paneIds,
    saved,
    hasOpenNotes,
    saveCurrent,
    switchSaved,
    removeSaved,
    open,
    openIn,
    openInNewPane,
    openNotes,
    activate,
    activateNote,
    closeNote,
    closeNotesAfter,
    closeOtherNotes,
    closeAll,
    move,
    moveNote,
    moveNoteToPane,
    moveNoteToMainPane,
    moveNoteToFloating,
    reorderNote,
    groupPane,
    resize,
    minimize,
    restore,
    dock,
    splitter,
    sidebar,
  }
}

export type WorkspaceApi = ReturnType<typeof useWorkspace>
