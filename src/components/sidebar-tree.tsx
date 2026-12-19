import type { Folder, TreeRow } from '../lib/note-tree'
import { t } from '../lib/i18n'
import {
  buildTreeRows,
  descendantFolderIds,
  folderIndex,
  folderPath,
} from '../lib/note-tree'
import type { Note } from '../lib/notes-db'
import type { NotesTab } from '../lib/panel-tabs'
import type { VaultFile } from '../lib/vault/paths'

/**
 * What the panel paints: the All notes view is the folder tree, and the Pinned
 * view is a flat filter of the same notes. Pinning is a question about a note
 * and folders are structure, so mixing the two would move rows the Pinned view
 * never asked for (a pinned note's place in a tree it does not show).
 */
export type SidebarTreeInput = {
  folders: readonly Folder[]
  notes: readonly Note[]
  view: NotesTab
  expanded: ReadonlySet<string>
  /** Vault media files, listed under their folders; never in the Pinned filter. */
  files?: readonly VaultFile[]
}

export function sidebarRows(input: SidebarTreeInput): TreeRow[] {
  if (input.view === 'pinned') {
    return input.notes
      .filter((note) => note.pinned)
      .map((note) => ({ kind: 'note' as const, id: note.id, depth: 0 }))
  }

  return buildTreeRows(input.folders, input.notes, input.expanded, input.files ?? [])
}

/**
 * A row's depth, carried to CSS as the one property that indents it: the row
 * sets `--depth`, the padding rule multiplies it, and no level needs its own
 * selector.
 */
export function depthStyle(depth: number): string {
  return `--depth:${depth}`
}

/**
 * A row's identity across live writes. `For` keys by reference, and every write
 * republishes the tree as new row objects, so the list is keyed by this string
 * instead: the field or menu open in a row survives the write that changed it.
 */
export function rowKey(row: Pick<TreeRow, 'kind' | 'id'>): string {
  return `${row.kind}:${row.id}`
}

/** One entry of a `Move to` submenu: what it is called and where it files. */
export type MoveTarget = {
  /** The ui-sdk menu item's value; `move:root` is the root. */
  value: string
  /** The destination folder, or `null` for the root. */
  folderId: string | null
  /** The full path, so two folders called Projects never read alike. */
  label: string
}

/** Every folder in the order the tree paints it, whatever happens to be open. */
function foldersInTreeOrder(folders: readonly Folder[]): Folder[] {
  const byId = folderIndex(folders)
  const expanded = new Set(byId.keys())
  return buildTreeRows(folders, [], expanded).flatMap((row) => {
    if (row.kind !== 'folder') return []
    const found = byId.get(row.id)
    return found ? [found] : []
  })
}

function targetFor(
  folders: readonly Folder[],
  byId: ReadonlyMap<string, Folder>,
  folder: Folder,
): MoveTarget {
  return {
    value: `move:${folder.id}`,
    folderId: folder.id,
    label: folderPath(folders, folder.id, byId).join(' / '),
  }
}

/**
 * The folders a note can be filed into: every folder by path, plus `Root` only
 * when the note is already inside one. The folder the note sits in is left out,
 * because moving a row where it already is only reorders it.
 */
export function noteMoveTargets(
  folders: readonly Folder[],
  note: Pick<Note, 'folderId'>,
): MoveTarget[] {
  const current = note.folderId ?? null
  const byId = folderIndex(folders)
  const targets = foldersInTreeOrder(folders)
    .filter((folder) => folder.id !== current)
    .map((folder) => targetFor(folders, byId, folder))

  return current === null
    ? targets
    : [{ value: 'move:root', folderId: null, label: t('folder.root') }, ...targets]
}

/**
 * The folders a folder can be filed into: everything `canAdoptFolder` allows, so
 * it never lands in its own subtree, plus `Root` when it is nested. Its current
 * parent is left out for the same reason a note's folder is.
 */
export function folderMoveTargets(folders: readonly Folder[], folderId: string): MoveTarget[] {
  const byId = folderIndex(folders)
  const current = byId.get(folderId)?.parentId ?? null
  const blocked = descendantFolderIds(folders, folderId)
  const targets = foldersInTreeOrder(folders)
    .filter((folder) => folder.id !== current && folder.id !== folderId)
    .filter((folder) => !blocked.has(folder.id))
    .map((folder) => targetFor(folders, byId, folder))

  return current === null
    ? targets
    : [{ value: 'move:root', folderId: null, label: t('folder.root') }, ...targets]
}
