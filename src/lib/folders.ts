import type { Collection } from '@tanstack/db'
import {
  canAdoptFolder,
  compareFolders,
  compareNotes,
  folderNameError,
  nextOrder,
  noteFolderId,
  type Folder,
} from './note-tree'
import type { Note } from './notes-db'
import {
  vaultActive,
  vaultFolderCreated,
  vaultFolderDeleted,
  vaultFolderMoved,
  vaultFolderRenamed,
  vaultNewFolderPath,
  vaultNoteMoved,
} from './vault/bridge'

/**
 * The collections the folder writes need, narrowed to the methods they use: the
 * same split `notes-lifecycle` makes, so a test hands in a local collection and
 * the app hands in the real ones.
 */
export type FolderCollections = {
  notes: Pick<Collection<Note, string>, 'toArray' | 'get' | 'update'>
  folders: Pick<Collection<Folder, string>, 'toArray' | 'get' | 'insert' | 'update' | 'delete'>
}

/**
 * What creating a folder actually needs: the folder rows alone. A path that is
 * only being found or added (an import's directory chain) carries no notes, so
 * narrowing here keeps that caller from inventing a note collection it never
 * reads.
 */
export type FolderRows = Pick<FolderCollections, 'folders'>

/**
 * Creates a folder at the end of its group. An empty name and a parent that is
 * not there are refused instead of written: a folder with no name has no row to
 * paint, and one under a missing parent would be unreachable from the root.
 */
export function createFolder(
  db: FolderRows,
  parentId: string | null,
  name: string,
): string | undefined {
  const trimmed = name.trim()
  if (folderNameError(trimmed)) return undefined
  if (parentId !== null && !db.folders.get(parentId)) return undefined
  return insertFolder(db, parentId, trimmed)
}

/** The one place a folder row is born, so both creation paths order it alike. */
function insertFolder(db: FolderRows, parentId: string | null, name: string): string {
  const siblings = db.folders.toArray.filter((folder) => folder.parentId === parentId)
  const folder: Folder = {
    id: crypto.randomUUID(),
    name,
    parentId,
    order: nextOrder(siblings),
    createdAt: Date.now(),
  }
  if (!vaultActive()) {
    db.folders.insert(folder)
    return folder.id
  }
  const vaultPath = vaultNewFolderPath(db.folders.toArray, parentId, name)
  const next: Folder = { ...folder, name: vaultPath.slice(vaultPath.lastIndexOf('/') + 1), vaultPath }
  db.folders.insert(next)
  vaultFolderCreated(next)
  return next.id
}

/**
 * Renames a folder. The name is metadata, so no note row is written and the tree
 * does not reorder under the pointer that left the field.
 */
export function renameFolder(db: FolderCollections, folderId: string, name: string): void {
  const next = name.trim()
  const folder = db.folders.get(folderId)
  if (!folder || next === folder.name || folderNameError(next)) return
  const oldPath = folder.vaultPath
  db.folders.update(folderId, (draft) => {
    draft.name = next
  })
  if (oldPath) vaultFolderRenamed(db, folderId, oldPath)
}

/**
 * Deletes one folder and keeps everything it held. A note is never deleted with
 * its folder: it moves up to the folder's parent keeping its own place, so a
 * delete can only ever lose the folder row itself. Children always carry an
 * order, so they are re-parented after the siblings already there: keeping their
 * numbers would collide with the group they land in.
 */
export function deleteFolder(db: FolderCollections, folderId: string): void {
  const folder = db.folders.get(folderId)
  if (!folder) return
  const oldPath = folder.vaultPath

  const parent = folder.parentId
  const folders = db.folders.toArray

  for (const note of db.notes.toArray) {
    if (noteFolderId(note) !== folderId) continue
    db.notes.update(note.id, (draft) => {
      draft.folderId = parent
    })
  }

  const children = folders
    .filter((candidate) => candidate.parentId === folderId)
    .sort(compareFolders)
  const start = nextOrder(
    folders.filter((candidate) => candidate.parentId === parent && candidate.id !== folderId),
  )
  children.forEach((child, index) => {
    db.folders.update(child.id, (draft) => {
      draft.parentId = parent
      draft.order = start + index
    })
  })

  db.folders.delete(folderId)
  if (oldPath) vaultFolderDeleted(db, oldPath)
}

/**
 * Moves a note into a folder (`null` is the root) and lands it after the notes
 * already there, or at the place `order` names when the drop chose a gap. The
 * order list is the target group's painted sequence with the note in it; ids
 * outside that group are ignored and missing siblings keep their painted place
 * at the end, the same contract `reorderNotes` gives. `updatedAt` is untouched:
 * the list is ordered by it, and a move must not reorder anything the move did
 * not touch. A folder that is not there is refused, because the note would paint
 * at the root while its `folderId` kept naming a hole.
 */
export function moveNoteToFolder(
  db: FolderCollections,
  noteId: string,
  folderId: string | null,
  order?: readonly string[],
): void {
  const note = db.notes.get(noteId)
  if (!note) return
  if (folderId !== null && !db.folders.get(folderId)) return
  const previousPath = note.vaultPath

  if (order) {
    placeNoteInGroup(db, noteId, folderId, order)
    if (previousPath) vaultNoteMoved(db, noteId, previousPath)
    return
  }

  const group = db.notes.toArray.filter(
    (candidate) => candidate.id !== noteId && noteFolderId(candidate) === folderId,
  )
  const landing = appendOrder(db, group)

  db.notes.update(noteId, (draft) => {
    draft.folderId = folderId
    draft.order = landing
  })
  if (previousPath) vaultNoteMoved(db, noteId, previousPath)
}

/**
 * Moves one note and rewrites the group's positions in the same pass, so the
 * moved note arrives at its gap instead of flashing at the end first. The target
 * regains one dense order: the caller's painted ids take their positions, any
 * note the stale list forgot keeps its painted place after them.
 */
function placeNoteInGroup(
  db: FolderCollections,
  noteId: string,
  folderId: string | null,
  order: readonly string[],
): void {
  const siblings = db.notes.toArray
    .filter((candidate) => noteFolderId(candidate) === folderId && candidate.id !== noteId)
    .sort(compareNotes)
  const byId = new Map(siblings.map((note) => [note.id, note]))
  const ordered: string[] = []
  const seen = new Set<string>()

  for (const id of order) {
    if (id !== noteId && !byId.has(id)) continue
    if (seen.has(id)) continue
    seen.add(id)
    ordered.push(id)
  }
  if (!seen.has(noteId)) ordered.push(noteId)
  for (const sibling of siblings) {
    if (!seen.has(sibling.id)) ordered.push(sibling.id)
  }

  ordered.forEach((id, index) => {
    if (id === noteId) {
      db.notes.update(noteId, (draft) => {
        draft.folderId = folderId
        draft.order = index
      })
      return
    }
    if (byId.get(id)?.order === index) return
    db.notes.update(id, (draft) => {
      draft.order = index
    })
  })
}

/**
 * The order that lands one note after every sibling of the group it enters. A
 * note that was never dragged carries no order and sorts last, so a group with
 * one of those is written out first, in the order it paints today: otherwise the
 * moved note would jump above names that have always been there.
 */
function appendOrder(db: FolderCollections, group: readonly Note[]): number {
  const painted = [...group].sort(compareNotes)
  const orders = painted.map((note) => note.order)

  if (!orders.every((order): order is number => typeof order === 'number')) {
    painted.forEach((note, index) => {
      if (note.order === index) return
      db.notes.update(note.id, (draft) => {
        draft.order = index
      })
    })
    return painted.length
  }

  return nextOrder(orders.map((order) => ({ order })))
}

/**
 * Moves a folder under another one (`null` is the root), landing after the
 * siblings already there. A parent that is not there and any drop inside the
 * folder's own subtree are refused: that drop detaches the subtree from the root
 * and makes the tree walk a loop.
 */
export function moveFolderTo(
  db: FolderCollections,
  folderId: string,
  parentId: string | null,
): void {
  const target = db.folders.get(folderId)
  if (!target) return
  const folders = db.folders.toArray
  if (!canAdoptFolder(folders, folderId, parentId)) return
  const oldPath = target.vaultPath

  const order = nextOrder(
    folders.filter((folder) => folder.parentId === parentId && folder.id !== folderId),
  )
  db.folders.update(folderId, (draft) => {
    draft.parentId = parentId
    draft.order = order
  })
  if (oldPath) vaultFolderMoved(db, folderId, oldPath)
}

/**
 * Writes the new order of one group. The given ids are that group's order; an id
 * that is not a child of the parent is ignored, and so is its position, so the
 * group keeps a dense order even when the caller's list went stale. A child the
 * stale list forgot keeps its painted place at the end and takes the next number,
 * so no two children ever share an order.
 */
export function reorderNotes(
  db: FolderCollections,
  folderId: string | null,
  ids: readonly string[],
): void {
  const children = db.notes.toArray
    .filter((note) => noteFolderId(note) === folderId)
    .sort(compareNotes)
  reorderGroup(children, ids, (id, order) => {
    db.notes.update(id, (draft) => {
      draft.order = order
    })
  })
}

/** The same rewrite for folders, inside one parent. */
export function reorderFolders(
  db: FolderCollections,
  parentId: string | null,
  ids: readonly string[],
): void {
  const children = db.folders.toArray
    .filter((folder) => folder.parentId === parentId)
    .sort(compareFolders)
  reorderGroup(children, ids, (id, order) => {
    db.folders.update(id, (draft) => {
      draft.order = order
    })
  })
}

/** One dense, duplicate-free order for every child of a group. */
function reorderGroup(
  children: ReadonlyArray<{ id: string; order?: number }>,
  ids: readonly string[],
  update: (id: string, order: number) => void,
): void {
  const byId = new Map(children.map((child) => [child.id, child]))
  const ordered: string[] = []
  const seen = new Set<string>()

  for (const id of ids) {
    if (!byId.has(id) || seen.has(id)) continue
    seen.add(id)
    ordered.push(id)
  }
  for (const child of children) {
    if (seen.has(child.id)) continue
    seen.add(child.id)
    ordered.push(child.id)
  }

  ordered.forEach((id, order) => {
    if (byId.get(id)?.order === order) return
    update(id, order)
  })
}

/**
 * Turns a path of names into the folder that holds it, creating what is missing
 * one segment at a time. Import uses it to keep a vault's structure, and the
 * second call for the same path finds every folder it made, so nothing is
 * duplicated. A blank segment is not a name: it neither creates a folder nor
 * breaks the chain walked so far.
 *
 * The children are indexed once and updated as folders are created, so a long
 * path costs the existing folders plus its own length instead of re-resolving
 * the whole path for every segment.
 */
export function ensureFolderPath(
  db: FolderRows,
  path: readonly string[],
): string | null {
  const byParent = new Map<string | null, Map<string, string>>()
  for (const folder of db.folders.toArray) {
    let group = byParent.get(folder.parentId)
    if (!group) {
      group = new Map()
      byParent.set(folder.parentId, group)
    }
    if (!group.has(folder.name)) group.set(folder.name, folder.id)
  }

  let leaf: string | null = null
  for (const segment of path) {
    const name = segment.trim()
    if (!name) continue

    const found: string | undefined = byParent.get(leaf)?.get(name)
    if (found !== undefined) {
      leaf = found
      continue
    }

    const created = createFolder(db, leaf, name)
    if (!created) return null
    let group = byParent.get(leaf)
    if (!group) {
      group = new Map()
      byParent.set(leaf, group)
    }
    group.set(name, created)
    leaf = created
  }

  return leaf
}
