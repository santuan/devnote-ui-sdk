import { dragThreshold } from '@ui-sdk/core'
import { canAdoptFolder, type Folder, type TreeRow } from './note-tree'

/**
 * The pointer gesture that files and reorders the sidebar, as geometry and
 * model only: the view measures the rows it painted and hands the numbers in, so
 * the hit test, the target and the write a release makes can be read without a
 * DOM.
 *
 * The row menus are the keyboard path to the same moves (`Move to` in both of
 * them), so this module never invents a destination a menu cannot reach: a
 * folder row is where a row is filed, the gap at a row's edge is where it
 * reorders inside its own group, and the empty band past the last row is the
 * root. Nothing here writes: the release is the only write, and the view asks
 * for it once.
 */

/** Which collection a painted row belongs to. */
export type RowKind = TreeRow['kind']

/** A row's identity: the `kind:id` pair the list is keyed by, never the row object. */
export type RowRef = { kind: RowKind; id: string }

/** A row the view painted, with the band it fills and the group it sits in. */
export type RowBox = RowRef & {
  /** The indent the row paints; the hit test never reads it. */
  depth: number
  /** The folder holding the row, or the root. */
  parentId: string | null
  top: number
  bottom: number
}

/** What the pointer is dragging: its identity and the group it came from. */
export type RowSource = RowRef & { parentId: string | null }

/** The box the list itself fills; a release outside it is no drop at all. */
export type ListBand = { left: number; right: number; top: number; bottom: number }

/** A gap at a row's edge, with the group whose order the release writes. */
export type RowInsert = {
  kind: 'before' | 'after'
  row: RowRef
  parentId: string | null
  groupIds: readonly string[]
}

/** Where a release would land. */
export type RowTarget =
  | { kind: 'inside'; folderId: string }
  | RowInsert
  | { kind: 'root' }

/** What a release writes, or nothing at all. */
export type RowDropPlan =
  | { kind: 'move'; folderId: string | null; ids?: string[] }
  | { kind: 'reorder'; parentId: string | null; ids: string[] }

/** One release's worth of measured rows, the pointer and the row it carries. */
export type RowHitInput = {
  rows: readonly RowBox[]
  band: ListBand
  x: number
  y: number
  source: RowSource
  folders: readonly Folder[]
}

/**
 * The share of a folder row's height, at each edge, that reads as the gap
 * around it rather than as the folder itself. A note row has no inside to
 * protect, so its own midpoint is the only split it needs.
 */
const FOLDER_EDGE = 0.25

/**
 * The target under the pointer, or null where a release would change nothing.
 * A target is a promise, so a refusal paints nothing either: the row's own
 * place, the folder it already sits in and a folder its own subtree would
 * swallow are all null.
 */
export function rowTargetAt(input: RowHitInput): RowTarget | null {
  const { rows, band, x, y, source, folders } = input
  if (x < band.left || x > band.right) return null
  if (y < band.top || y > band.bottom) return null
  if (rows.length === 0) return null

  // Past the last row is the root band: the one place outside every folder row,
  // which is what dragging a row out of a folder aims at. A point in a gap
  // belongs to the row below it, so no dead space between two rows can swallow a
  // drop that aimed at the next one.
  const at = rows.findIndex((row) => y <= row.bottom)
  if (at === -1) return { kind: 'root' }

  const row = rows[at]!
  const height = row.bottom - row.top
  const share = height > 0 ? (y - row.top) / height : 0.5

  if (row.kind === 'note') return insertTarget(rows, row, share < 0.5 ? 'before' : 'after', source)

  const side = share < FOLDER_EDGE ? 'before' : share > 1 - FOLDER_EDGE ? 'after' : null
  if (side) {
    const insert = insertTarget(rows, row, side, source)
    if (insert) return insert
    // A note cannot be inserted between folders, so the folder row it is over is
    // the only place it can go. A folder at its own edge is a reorder or nothing.
    if (source.kind !== 'note') return null
  }
  return insideTarget(row, source, folders)
}

/**
 * Filing a row into a folder. The folder's own row is left out when the row is
 * already there, and `canAdoptFolder` is the one guard against a folder
 * swallowing itself or its own subtree — the answer the row menus already give.
 */
function insideTarget(
  row: RowBox,
  source: RowSource,
  folders: readonly Folder[],
): RowTarget | null {
  if (row.id === source.parentId) return null
  if (source.kind === 'folder' && !canAdoptFolder(folders, source.id, row.id)) return null
  return { kind: 'inside', folderId: row.id }
}

/**
 * Reordering inside one group, and for a note a drop into the notes of another
 * group (the root or another folder). `reorderNotes` and `reorderFolders` rewrite
 * a single group's orders and ignore an id outside it, so a folder still changes
 * group only through a folder row or the root band; a note row of another group
 * is how a filed note leaves its folder (or joins a new one) at a chosen place.
 * The group is read from the painted rows, which is also why a folder's siblings
 * are its own and not the rows beside it.
 */
function insertTarget(
  rows: readonly RowBox[],
  row: RowBox,
  side: 'before' | 'after',
  source: RowSource,
): RowTarget | null {
  if (row.kind !== source.kind) return null
  const sameGroup = row.parentId === source.parentId
  if (!sameGroup && source.kind !== 'note') return null

  const groupIds = rows
    .filter((candidate) => candidate.kind === row.kind && candidate.parentId === row.parentId)
    .map((candidate) => candidate.id)
  if (sameGroup && !groupIds.includes(source.id)) return null

  const insert: RowInsert = {
    kind: side,
    row: { kind: row.kind, id: row.id },
    parentId: row.parentId,
    groupIds,
  }
  // The row's own place is not a move, so the line never paints where the row
  // already is: the same comparison the write makes.
  return sameIds(reorderIds(insert, source.id), groupIds) ? null : insert
}

/**
 * The order a before/after release writes: the group's painted ids with the
 * dragged one at the gap. Shifting the dragged id out first keeps the anchor's
 * index, so the ids the list shows are the ids the write covers. Dropping a row
 * at its own edge leaves the group as it is.
 */
export function reorderIds(insert: RowInsert, draggedId: string): string[] {
  if (insert.row.id === draggedId) return [...insert.groupIds]

  const rest = insert.groupIds.filter((id) => id !== draggedId)
  const at = rest.indexOf(insert.row.id)
  if (at === -1) return [...insert.groupIds]

  const gap = insert.kind === 'before' ? at : at + 1
  return [...rest.slice(0, gap), draggedId, ...rest.slice(gap)]
}

/** Whether the press travelled far enough to be a drag rather than a click. */
export function rowDragMoved(dx: number, dy: number): boolean {
  return Math.abs(dx) >= dragThreshold || Math.abs(dy) >= dragThreshold
}

/**
 * What a release writes, or null when it writes nothing: a press that never
 * passed the threshold, a target at the row's current place, the folder it
 * already sits in, or the root it is already at. The view asks once, on release;
 * nothing is written while the pointer moves.
 */
export function rowDropPlan(input: {
  target: RowTarget | null
  source: RowSource
  travel: { dx: number; dy: number }
}): RowDropPlan | null {
  const { target, source, travel } = input
  if (!target) return null
  if (!rowDragMoved(travel.dx, travel.dy)) return null

  if (target.kind === 'inside') {
    if (target.folderId === source.parentId) return null
    return { kind: 'move', folderId: target.folderId }
  }

  // The root band appends the row after its new group, so a row already at the
  // root has nowhere to be moved to.
  if (target.kind === 'root') {
    return source.parentId === null ? null : { kind: 'move', folderId: null }
  }

  const ids = reorderIds(target, source.id)
  if (sameIds(ids, target.groupIds)) return null
  // A note dropped into another group's gap both moves and takes that place in
  // one write; its own group keeps its order untouched.
  if (target.parentId !== source.parentId) {
    return { kind: 'move', folderId: target.parentId, ids }
  }
  return { kind: 'reorder', parentId: target.parentId, ids }
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}
