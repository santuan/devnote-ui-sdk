import { t } from './i18n'
import { isReservedDeviceName, MAX_FOLDER_NAME_LENGTH } from './file-names'
import type { Note } from './notes-db'
import type { VaultFile } from './vault/paths'

/**
 * A folder in the sidebar tree. `parentId: null` is the root, so the model has
 * one shape for every level and a hand-edited parent can always fall back to it.
 */
export type Folder = {
  id: string
  name: string
  parentId: string | null
  order: number
  createdAt: number
  /** Vault rows only: the directory's path inside the vault, relative to its root. */
  vaultPath?: string
}

/**
 * One painted row. A flat list, because the view only needs to paint what is
 * expanded: a folder's children are rows too, and their `depth` says how far in
 * they sit.
 */
export type TreeRow =
  | { kind: 'folder'; id: string; depth: number }
  | { kind: 'note'; id: string; depth: number }
  | { kind: 'file'; id: string; depth: number }

/**
 * A note with no folder, or with one that no longer exists, is at the root. The
 * second case is a row left behind by a delete that ran without its repair, and
 * it must still be reachable.
 */
export function noteFolderId(note: Pick<Note, 'folderId'>): string | null {
  return note.folderId ?? null
}

/**
 * Folder order is explicit and always written. Note order is optional: a note
 * that was never dragged has none, and falls back to the order the list has
 * always had (`updatedAt`, newest first), so an untouched library keeps its
 * exact shape and only a drag changes it.
 */
export function compareFolders(a: Folder, b: Folder): number {
  return a.order - b.order || a.name.localeCompare(b.name)
}

export function compareNotes(a: Note, b: Note): number {
  const left = a.order ?? Number.POSITIVE_INFINITY
  const right = b.order ?? Number.POSITIVE_INFINITY
  if (left !== right) return left < right ? -1 : 1
  return b.updatedAt - a.updatedAt || a.title.localeCompare(b.title)
}

type Index = {
  ids: Set<string>
  children: Map<string | null, Folder[]>
  notes: Map<string | null, Note[]>
}

/**
 * The parent pointers are the only structure there is, so a hand-edited row can
 * form a loop (`a` inside `b`, `b` inside `a`). A folder that sits on its own
 * parent chain is painted at the root instead of being dropped or walked twice.
 * Every folder's chain is resolved once and remembered, so a deep tree costs a
 * linear walk instead of a linear `find` inside every parent step.
 */
function indexTree(folders: readonly Folder[], notes: readonly Note[]): Index {
  const byId = new Map<string, Folder>()
  for (const folder of folders) {
    if (!byId.has(folder.id)) byId.set(folder.id, folder)
  }
  const ids = new Set(byId.keys())
  const looping = new Set<string>()
  const resolved = new Map<string, boolean>()

  for (const folder of folders) {
    if (resolved.has(folder.id)) continue
    const path: string[] = []
    const onPath = new Set<string>()
    let cursor: string | null = folder.id
    let loops = false

    while (cursor !== null) {
      const known = resolved.get(cursor)
      if (known !== undefined) {
        loops = known
        break
      }
      if (onPath.has(cursor)) {
        loops = true
        break
      }
      const node = byId.get(cursor)
      if (!node) break
      onPath.add(cursor)
      path.push(cursor)
      const parent = node.parentId
      cursor = parent !== null && ids.has(parent) ? parent : null
    }

    for (const id of path) {
      resolved.set(id, loops)
      if (loops) looping.add(id)
    }
  }

  const children = new Map<string | null, Folder[]>()
  const notesByFolder = new Map<string | null, Note[]>()

  for (const folder of folders) {
    const parent =
      folder.parentId !== null && ids.has(folder.parentId) && !looping.has(folder.id)
        ? folder.parentId
        : null
    push(children, parent, folder)
  }
  for (const note of notes) {
    const folderId = noteFolderId(note)
    push(notesByFolder, folderId !== null && ids.has(folderId) ? folderId : null, note)
  }

  for (const group of children.values()) group.sort(compareFolders)
  for (const group of notesByFolder.values()) group.sort(compareNotes)

  return { ids, children, notes: notesByFolder }
}

function push<T>(groups: Map<string | null, T[]>, key: string | null, value: T): void {
  const group = groups.get(key)
  if (group) group.push(value)
  else groups.set(key, [value])
}

/**
 * The rows the sidebar paints, in order: a folder before the notes beside it,
 * everything inside it only while it is expanded. Folders sort by their own
 * order, notes by theirs and then by `updatedAt`, which is what a fresh library
 * already looks like.
 */
export function buildTreeRows(
  folders: readonly Folder[],
  notes: readonly Note[],
  expanded: ReadonlySet<string>,
  files: readonly VaultFile[] = [],
): TreeRow[] {
  const index = indexTree(folders, notes)
  const folderIdByPath = new Map<string, string>()
  for (const folder of folders) {
    if (folder.vaultPath) folderIdByPath.set(folder.vaultPath, folder.id)
  }
  const filesByFolder = new Map<string | null, VaultFile[]>()
  for (const file of files) {
    const folderId = file.dir === '' ? null : (folderIdByPath.get(file.dir) ?? null)
    push(filesByFolder, folderId, file)
  }
  for (const group of filesByFolder.values()) {
    group.sort((left, right) => left.name.localeCompare(right.name) || left.path.localeCompare(right.path))
  }
  const rows: TreeRow[] = []

  const walk = (parentId: string | null, depth: number): void => {
    for (const folder of index.children.get(parentId) ?? []) {
      rows.push({ kind: 'folder', id: folder.id, depth })
      if (expanded.has(folder.id)) walk(folder.id, depth + 1)
    }
    for (const note of index.notes.get(parentId) ?? []) {
      rows.push({ kind: 'note', id: note.id, depth })
    }
    for (const file of filesByFolder.get(parentId) ?? []) {
      rows.push({ kind: 'file', id: file.path, depth })
    }
  }

  walk(null, 0)
  return rows
}

/**
 * Every note inside a folder, at any depth, in the order the tree paints them.
 * This is the list "open all in this pane" hands to the workspace.
 */
export function notesInFolder(
  folders: readonly Folder[],
  notes: readonly Note[],
  folderId: string,
): Note[] {
  const index = indexTree(folders, notes)
  const found: Note[] = []
  const seen = new Set<string>()

  const walk = (current: string): void => {
    if (seen.has(current)) return
    seen.add(current)
    // The tree paints every child folder before the notes beside it, so its
    // notes come before the folder's own notes too.
    for (const child of index.children.get(current) ?? []) walk(child.id)
    for (const note of index.notes.get(current) ?? []) found.push(note)
  }

  walk(folderId)
  return found
}

/**
 * How many notes each folder holds at any depth, in one pass over the tree.
 * The sidebar computes this for every folder row on repaint, so calling
 * `notesInFolder` per row would rebuild the whole index once per folder.
 */
export function noteCountsByFolder(
  folders: readonly Folder[],
  notes: readonly Note[],
): Map<string, number> {
  const index = indexTree(folders, notes)
  const counts = new Map<string, number>()

  const count = (id: string, path: Set<string>): number => {
    const known = counts.get(id)
    if (known !== undefined) return known
    if (path.has(id)) return 0
    path.add(id)
    let total = (index.notes.get(id) ?? []).length
    const children = new Set<string>()
    for (const child of index.children.get(id) ?? []) {
      if (children.has(child.id)) continue
      children.add(child.id)
      total += count(child.id, path)
    }
    path.delete(id)
    counts.set(id, total)
    return total
  }

  for (const folder of folders) count(folder.id, new Set())
  return counts
}

/** Every folder below `folderId`, never including it. */
export function descendantFolderIds(
  folders: readonly Folder[],
  folderId: string,
): Set<string> {
  const children = new Map<string, string[]>()
  for (const folder of folders) {
    if (folder.parentId === null) continue
    const group = children.get(folder.parentId)
    if (group) group.push(folder.id)
    else children.set(folder.parentId, [folder.id])
  }

  const ids = new Set<string>()
  const stack = [...(children.get(folderId) ?? [])]
  while (stack.length > 0) {
    const id = stack.pop()!
    if (id === folderId || ids.has(id)) continue
    ids.add(id)
    for (const child of children.get(id) ?? []) stack.push(child)
  }
  return ids
}

/**
 * Whether `folderId` may be dropped inside `parentId`. A folder can never be
 * its own parent or its own descendant; that drop would detach the subtree from
 * the root and make the tree walk a loop.
 */
export function canAdoptFolder(
  folders: readonly Folder[],
  folderId: string,
  parentId: string | null,
): boolean {
  if (parentId === null) return true
  if (parentId === folderId) return false
  if (!folders.some((folder) => folder.id === parentId)) return false
  return !descendantFolderIds(folders, folderId).has(parentId)
}

/** Folders by id, first row wins; the one map every path walk shares. */
export function folderIndex(folders: readonly Folder[]): Map<string, Folder> {
  const byId = new Map<string, Folder>()
  for (const folder of folders) {
    if (!byId.has(folder.id)) byId.set(folder.id, folder)
  }
  return byId
}

/** The folder chain from the root down to `folderId`, stopping at a missing parent or a loop. */
function folderChain(
  folders: readonly Folder[],
  folderId: string | null,
  byId: ReadonlyMap<string, Folder> = folderIndex(folders),
): Folder[] {
  const chain: Folder[] = []
  const seen = new Set<string>()
  let cursor = folderId
  while (cursor !== null && !seen.has(cursor)) {
    seen.add(cursor)
    const folder = byId.get(cursor)
    if (!folder) break
    chain.push(folder)
    cursor = folder.parentId
  }
  return chain.reverse()
}

/** The folder's names from the root down, which is the path a zip entry uses. */
export function folderPath(
  folders: readonly Folder[],
  folderId: string | null,
  byId: ReadonlyMap<string, Folder> = folderIndex(folders),
): string[] {
  return folderChain(folders, folderId, byId).map((folder) => folder.name)
}

/** The folder's own id plus every ancestor's, from the root down. */
export function folderPathIds(folders: readonly Folder[], folderId: string | null): string[] {
  return folderChain(folders, folderId).map((folder) => folder.id)
}

/**
 * A folder name has to survive the Markdown + zip interchange: it becomes a
 * directory entry on export, and import skips hidden directories. Refuse a
 * name that cannot make that round trip instead of silently losing it.
 */
export function folderNameError(name: string): string | null {
  const trimmed = name.trim()
  if (!trimmed) return t('folder.nameRequired')
  if (trimmed === '.' || trimmed === '..' || trimmed.startsWith('.')) {
    return t('folder.nameDot')
  }
  if (/[\\/]/.test(trimmed)) return t('folder.nameSlash')
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return t('folder.nameControl')
  }
  if (trimmed.length > MAX_FOLDER_NAME_LENGTH) return t('folder.nameTooLong')
  if (isReservedDeviceName(trimmed)) return t('folder.nameReserved')
  return null
}

/** The order a new sibling takes at the end of its group. */
export function nextOrder(siblings: readonly { order: number }[]): number {
  return siblings.reduce((max, sibling) => Math.max(max, sibling.order + 1), 0)
}
