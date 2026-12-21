/** A column of the notes area. Each one holds exactly one pane. */
export type ColumnId = string

export type WorkspaceColumn = {
  id: ColumnId
  /** Share of the notes area, a whole percent; every column adds up to 100. */
  width: number
}

/** Visual order, which is also the order the splitters sit in. */
export type Columns = WorkspaceColumn[]

/** The minimum share of the notes area one column keeps. */
export const MIN_COLUMN = 16
/** Six columns at the minimum already use 96% of the area. */
export const MAX_COLUMNS = 6
/** The share a column born from a dropped tab asks for. */
export const NEW_COLUMN_WIDTH = 30

/** The sidebar defaults to 20rem, and the model keeps it inside a usable band. */
export const DEFAULT_SIDEBAR = 320
/** Toggle, wordmark, both view tabs and the three actions fit at 300px. */
export const MIN_SIDEBAR = 300
export const MAX_SIDEBAR = 720

export type FloatingPlacement = {
  kind: 'floating'
  x: number
  y: number
  z: number
  width: number
  height: number
  /** Collapsed to its header bar; the stored size is what Restore brings back. */
  minimized?: boolean
  /** Anchored to the viewport bottom as a layout placement; y is derived from bounds. */
  pinned?: 'bottom'
}

export const DEFAULT_FLOAT = { width: 448, height: 320 }
export const MIN_FLOAT = { width: 260, height: 200 }
/** The height a floating panel keeps while it is collapsed to its header bar. */
export const MINIMIZED_FLOAT_HEIGHT = 48

export type Placement = { kind: 'column'; columnId: ColumnId } | FloatingPlacement

export type PlacementTarget =
  | { kind: 'column'; columnId: ColumnId }
  | {
      kind: 'floating'
      x: number
      y: number
      width?: number
      height?: number
      pinned?: 'bottom'
    }

export type FloatSize = { width: number; height: number }

export type FloatBox = {
  x: number
  y: number
  width: number
  height: number
}

export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export type Pane = {
  id: string
  /** Tabs in strip order. A note sits in at most one tab of the whole workspace. */
  notes: string[]
  /** The tab on screen: a member of `notes`, or null exactly when there are none. */
  activeNoteId: string | null
  placement: Placement
  /** The size the panel had the last time it floated, so it comes back to it. */
  lastFloat?: FloatSize
}

export type Workspace = {
  id: 'workspace'
  panes: Pane[]
  activePaneId: string
  columns: Columns
  /** The sidebar's width in pixels; the view caps it to the window. */
  sidebar: number
  updatedAt: number
}

const CASCADE_STEP = 32
const CASCADE_ORIGIN = 24

export function createWorkspace(now = Date.now()): Workspace {
  return resetLayout(DEFAULT_SIDEBAR, now)
}

/** One empty pane in its own column, and the sidebar width a reset keeps. */
function resetLayout(sidebar: number, now: number): Workspace {
  const column: WorkspaceColumn = { id: newId(), width: 100 }
  const pane: Pane = {
    id: newId(),
    notes: [],
    activeNoteId: null,
    placement: { kind: 'column', columnId: column.id },
  }
  return {
    id: 'workspace',
    panes: [pane],
    activePaneId: pane.id,
    columns: [column],
    sidebar,
    updatedAt: now,
  }
}

/**
 * The notes area always shows one docked column. A floating panel is not a
 * column, so when the last column goes away the workspace gets an empty docked
 * pane back: its header is the target a floating panel aims at, and `dockPane`
 * fills that free slot instead of opening another column.
 */
function keepMainPane(workspace: Workspace, now: number): Workspace {
  if (workspace.columns.length > 0 || workspace.panes.length === 0) return workspace
  const column: WorkspaceColumn = { id: newId(), width: 100 }
  const pane: Pane = {
    id: newId(),
    notes: [],
    activeNoteId: null,
    placement: { kind: 'column', columnId: column.id },
  }
  return {
    ...workspace,
    panes: [...workspace.panes, pane],
    columns: [column],
    updatedAt: now,
  }
}

/**
 * Opening a note never splits: panes are born from a tab dropped on the right
 * edge. A note that is already open anywhere comes to the front as a tab, and a
 * new one joins the active pane's strip.
 */
export function openNote(
  workspace: Workspace,
  noteId: string,
  now = Date.now(),
): Workspace {
  const active = activePane(workspace)
  if (!active) return workspace
  return openNoteIn(workspace, active.id, noteId, now)
}

/**
 * Opens a note as a tab of one named pane. The empty pane's button uses it, so a
 * click cannot land in a pane that the asynchronous activation has not reached
 * yet. A note already open anywhere is brought to the front instead of cloned.
 */
export function openNoteIn(
  workspace: Workspace,
  paneId: string,
  noteId: string,
  now = Date.now(),
): Workspace {
  const owner = workspace.panes.find((pane) => pane.notes.includes(noteId))
  if (owner) {
    if (owner.activeNoteId === noteId && workspace.activePaneId === owner.id) {
      return workspace
    }
    return {
      ...workspace,
      panes: workspace.panes.map((pane) =>
        pane.id === owner.id ? { ...pane, activeNoteId: noteId } : pane,
      ),
      activePaneId: owner.id,
      updatedAt: now,
    }
  }

  const pane = workspace.panes.find((candidate) => candidate.id === paneId) ?? activePane(workspace)
  if (!pane) return workspace

  return {
    ...workspace,
    panes: workspace.panes.map((candidate) =>
      candidate.id === pane.id ? { ...candidate, ...withTab(candidate, noteId) } : candidate,
    ),
    activePaneId: pane.id,
    updatedAt: now,
  }
}

/**
 * Opens a whole folder's notes as tabs of one pane, in the order the tree paints
 * them. A note already open in another pane is brought forward there instead of
 * cloned, so the one-tab-per-note invariant still holds. The strip shows the
 * folder's first note, not its last.
 */
export function openNotesIn(
  workspace: Workspace,
  paneId: string,
  noteIds: readonly string[],
  now = Date.now(),
): Workspace {
  const target = workspace.panes.find((candidate) => candidate.id === paneId) ?? activePane(workspace)
  if (!target || noteIds.length === 0) return workspace

  let panes = workspace.panes
  let activePaneId = workspace.activePaneId

  for (const noteId of noteIds) {
    const owner = panes.find((pane) => pane.notes.includes(noteId))
    if (owner) {
      panes = panes.map((pane) =>
        pane.id === owner.id ? { ...pane, activeNoteId: noteId } : pane,
      )
      activePaneId = owner.id
      continue
    }
    panes = panes.map((pane) =>
      pane.id === target.id ? { ...pane, notes: [...pane.notes, noteId] } : pane,
    )
  }

  const settled = panes.find((pane) => pane.id === target.id)
  if (!settled) return workspace
  const first = noteIds.find((noteId) => settled.notes.includes(noteId))

  // The target is the pane the user pointed at, so it keeps the focus unless
  // every note was already open somewhere else and nothing landed in it.
  if (first !== undefined) activePaneId = target.id

  return {
    ...workspace,
    panes: panes.map((pane) =>
      pane.id === target.id
        ? { ...pane, activeNoteId: first ?? settled.activeNoteId }
        : pane,
    ),
    activePaneId,
    updatedAt: now,
  }
}

/**
 * Opens a note in a pane of its own. A closed note is born in a new column; a
 * note already open moves there, so there is never a second tab for one note.
 * A layout at MAX_COLUMNS has nowhere to put it and stays as it is.
 */
export function openNoteInNewPane(
  workspace: Workspace,
  noteId: string,
  now = Date.now(),
): Workspace {
  const owner = workspace.panes.find((pane) => pane.notes.includes(noteId))
  if (owner) return moveTabToNewColumn(workspace, owner.id, noteId, now)

  const born = bornColumn(workspace)
  if (!born) return workspace

  return openNoteIn(
    {
      ...workspace,
      panes: [...workspace.panes, born.pane],
      columns: born.columns,
      updatedAt: now,
    },
    born.pane.id,
    noteId,
    now,
  )
}

/** Adds a tab at the end of the strip, however many it already holds. */
function withTab(pane: Pane, noteId: string): Pick<Pane, 'notes' | 'activeNoteId'> {
  return { notes: [...pane.notes, noteId], activeNoteId: noteId }
}

/**
 * Closing every pane resets the workspace to one empty pane. Zero panes would
 * leave the next note without a place to open, and the model never allows it.
 * The sidebar keeps the width it had.
 */
export function closeAllPanes(workspace: Workspace, now = Date.now()): Workspace {
  return resetLayout(workspace.sidebar, now)
}

export function closePane(
  workspace: Workspace,
  paneId: string,
  now = Date.now(),
): Workspace {
  const pane = workspace.panes.find((candidate) => candidate.id === paneId)
  if (!pane) return workspace

  const panes = workspace.panes.filter((candidate) => candidate.id !== paneId)
  if (panes.length === 0) {
    return resetLayout(workspace.sidebar, now)
  }

  const activePaneId =
    workspace.activePaneId === paneId
      ? panes[0]!.id
      : workspace.activePaneId

  return keepMainPane(
    {
      ...workspace,
      panes,
      columns: dropColumnOf(workspace.columns, pane),
      activePaneId,
      updatedAt: now,
    },
    now,
  )
}

/** Brings one tab to the front. The pane keeps every other tab open. */
export function activateTab(
  workspace: Workspace,
  paneId: string,
  noteId: string,
  now = Date.now(),
): Workspace {
  const pane = workspace.panes.find((candidate) => candidate.id === paneId)
  if (!pane || !pane.notes.includes(noteId)) return workspace
  if (pane.activeNoteId === noteId && workspace.activePaneId === paneId) {
    return workspace
  }
  return {
    ...workspace,
    panes: workspace.panes.map((candidate) =>
      candidate.id === paneId ? { ...candidate, activeNoteId: noteId } : candidate,
    ),
    activePaneId: paneId,
    updatedAt: now,
  }
}

/**
 * Closing a tab hands the pane to its neighbour. The last one closes the pane
 * and its column; when it was the only pane, the workspace keeps one fresh
 * empty docked pane.
 */
export function closeTab(
  workspace: Workspace,
  paneId: string,
  noteId: string,
  now = Date.now(),
): Workspace {
  const pane = workspace.panes.find((candidate) => candidate.id === paneId)
  if (!pane) return workspace
  const at = pane.notes.indexOf(noteId)
  if (at === -1) return workspace

  const notes = pane.notes.filter((id) => id !== noteId)
  if (notes.length === 0) return closePane(workspace, paneId, now)
  const activeNoteId =
    pane.activeNoteId === noteId ? notes[at] ?? notes[at - 1] ?? null : pane.activeNoteId

  return {
    ...workspace,
    panes: workspace.panes.map((candidate) =>
      candidate.id === paneId ? { ...candidate, notes, activeNoteId } : candidate,
    ),
    updatedAt: now,
  }
}

/**
 * Closes every tab to the right of `noteId`, which stays where it is. The pane
 * keeps its place and so does the strip's left side; when the closing takes the
 * tab that was active, the anchor takes the pane, so it never loses its active
 * tab.
 */
export function closeTabsAfter(
  workspace: Workspace,
  paneId: string,
  noteId: string,
  now = Date.now(),
): Workspace {
  const pane = workspace.panes.find((candidate) => candidate.id === paneId)
  if (!pane) return workspace
  const at = pane.notes.indexOf(noteId)
  if (at === -1 || at === pane.notes.length - 1) return workspace

  const notes = pane.notes.slice(0, at + 1)
  const activeNoteId =
    pane.activeNoteId !== null && notes.includes(pane.activeNoteId) ? pane.activeNoteId : noteId

  return {
    ...workspace,
    panes: workspace.panes.map((candidate) =>
      candidate.id === paneId ? { ...candidate, notes, activeNoteId } : candidate,
    ),
    updatedAt: now,
  }
}

/**
 * Closes every tab in the pane except `noteId`, which stays open and becomes the
 * pane's active tab. Other panes keep their tabs, and the pane and its column
 * survive because the anchor never leaves.
 */
export function closeOtherTabs(
  workspace: Workspace,
  paneId: string,
  noteId: string,
  now = Date.now(),
): Workspace {
  const pane = workspace.panes.find((candidate) => candidate.id === paneId)
  if (!pane) return workspace
  if (!pane.notes.includes(noteId) || pane.notes.length <= 1) return workspace

  return {
    ...workspace,
    panes: workspace.panes.map((candidate) =>
      candidate.id === paneId
        ? { ...candidate, notes: [noteId], activeNoteId: noteId }
        : candidate,
    ),
    updatedAt: now,
  }
}

/**
 * Moves one tab to another position inside its own strip. `before` is a boundary
 * in the strip as it stands before the drop: `0` is the front and
 * `notes.length` the end, so the tab lands immediately before the tab currently
 * there. A drop on the tab's own borders returns the workspace unchanged.
 */
export function reorderTab(
  workspace: Workspace,
  paneId: string,
  noteId: string,
  before: number,
  now = Date.now(),
): Workspace {
  const pane = workspace.panes.find((candidate) => candidate.id === paneId)
  if (!pane || !Number.isFinite(before)) return workspace
  const from = pane.notes.indexOf(noteId)
  if (from === -1) return workspace

  const boundary = clampInt(before, 0, pane.notes.length)
  const notes = pane.notes.filter((id) => id !== noteId)
  // The boundary counts the dragged tab too, so a boundary past it shifts by one
  // once the tab is out of the strip.
  notes.splice(boundary > from ? boundary - 1 : boundary, 0, noteId)
  if (notes.every((id, index) => id === pane.notes[index])) return workspace

  return {
    ...workspace,
    panes: workspace.panes.map((candidate) =>
      candidate.id === paneId ? { ...candidate, notes } : candidate,
    ),
    updatedAt: now,
  }
}

/**
 * Moves one tab into another pane, which takes it as a new tab. A pane that
 * loses its last tab goes away, and so does its column.
 */
export function moveTabToPane(
  workspace: Workspace,
  paneId: string,
  noteId: string,
  targetPaneId: string,
  now = Date.now(),
): Workspace {
  const source = workspace.panes.find((pane) => pane.id === paneId)
  const target = workspace.panes.find((pane) => pane.id === targetPaneId)
  if (!source || !target || source.id === target.id) return workspace
  if (!source.notes.includes(noteId)) return workspace

  const panes = placeTab(workspace.panes, source, noteId, target)
  const columns = panes.some((pane) => pane.id === source.id)
    ? workspace.columns
    : dropColumnOf(workspace.columns, source)

  return keepMainPane(
    {
      ...workspace,
      panes,
      columns,
      activePaneId: target.id,
      updatedAt: now,
    },
    now,
  )
}

/**
 * Moves every tab of one pane into another, the way a floating panel dropped on
 * a tab strip joins it. The emptied source pane goes away with its column, if it
 * had one, and the target shows the source's front tab.
 */
export function groupPane(
  workspace: Workspace,
  sourcePaneId: string,
  targetPaneId: string,
  now = Date.now(),
): Workspace {
  const source = workspace.panes.find((pane) => pane.id === sourcePaneId)
  const target = workspace.panes.find((pane) => pane.id === targetPaneId)
  if (!source || !target || source.id === target.id) return workspace
  if (source.notes.length === 0) return workspace

  const notes = [...target.notes]
  for (const noteId of source.notes) {
    if (!notes.includes(noteId)) notes.push(noteId)
  }
  const activeNoteId =
    source.activeNoteId !== null && notes.includes(source.activeNoteId)
      ? source.activeNoteId
      : notes[0] ?? null

  return keepMainPane(
    {
      ...workspace,
      panes: workspace.panes
        .filter((pane) => pane.id !== source.id)
        .map((pane) => (pane.id === target.id ? { ...pane, notes, activeNoteId } : pane)),
      columns: dropColumnOf(workspace.columns, source),
      activePaneId: target.id,
      updatedAt: now,
    },
    now,
  )
}

/**
 * Moves one tab to a new column at the right edge. This is how a notes column is
 * born, now that opening a note only adds a tab. The new column asks for a
 * fixed share and the existing ones shrink to make room.
 */
export function moveTabToNewColumn(
  workspace: Workspace,
  paneId: string,
  noteId: string,
  now = Date.now(),
): Workspace {
  const source = workspace.panes.find((pane) => pane.id === paneId)
  if (!source || !source.notes.includes(noteId)) return workspace
  const born = bornColumn(workspace)
  if (!born) return workspace

  // A docked source keeps its column, because the split is two panes and one
  // may start empty. A floating source is just the tab's old container: when
  // the tab leaves, the panel goes with it.
  const panes = placeTab(
    [...workspace.panes, born.pane],
    source,
    noteId,
    born.pane,
    source.placement.kind === 'column',
  )

  return {
    ...workspace,
    panes,
    columns: born.columns,
    activePaneId: born.pane.id,
    updatedAt: now,
  }
}

/**
 * The pane of the first docked column: the workspace's main pane, where a tab
 * pinned from its menu goes. A layout of nothing but floating panels has none.
 */
export function mainPane(workspace: Workspace): Pane | undefined {
  const first = workspace.columns[0]
  if (!first) return undefined
  return workspace.panes.find(
    (pane) => pane.placement.kind === 'column' && pane.placement.columnId === first.id,
  )
}

/**
 * Pins one tab to the main pane, which takes it as a new tab. The pane it left
 * closes when it has no tab left, and so does its column.
 */
export function moveTabToMainPane(
  workspace: Workspace,
  paneId: string,
  noteId: string,
  now = Date.now(),
): Workspace {
  const target = mainPane(workspace)
  if (!target || target.id === paneId) return workspace
  return moveTabToPane(workspace, paneId, noteId, target.id, now)
}

/** One more column at the end takes its share, and the pane born in it starts empty. */
function bornColumn(workspace: Workspace): { columns: Columns; pane: Pane } | null {
  if (workspace.columns.length >= MAX_COLUMNS) return null

  const widths = appendWidths(workspace.columns.map((column) => column.width))
  if (widths.length !== workspace.columns.length + 1) return null

  const columns = workspace.columns.map((column, index) => ({
    ...column,
    width: widths[index]!,
  }))
  columns.push({ id: newId(), width: widths[widths.length - 1]! })
  const created = columns[columns.length - 1]!

  return {
    columns,
    pane: {
      id: newId(),
      notes: [],
      activeNoteId: null,
      placement: { kind: 'column', columnId: created.id },
    },
  }
}

/**
 * Takes one tab out of its pane into a floating panel at `at`, the way dragging
 * a tab outside the layout does. The emptied source pane goes away, and the
 * panel remembers the last size the source floated at.
 */
export function moveTabToFloating(
  workspace: Workspace,
  paneId: string,
  noteId: string,
  at: { x: number; y: number },
  now = Date.now(),
): Workspace {
  const source = workspace.panes.find((pane) => pane.id === paneId)
  if (!source || !source.notes.includes(noteId)) return workspace
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return workspace

  const size = source.lastFloat ?? DEFAULT_FLOAT
  const pane: Pane = {
    id: newId(),
    notes: [],
    activeNoteId: null,
    placement: {
      kind: 'floating',
      x: at.x,
      y: at.y,
      z: nextZ(workspace),
      width: size.width,
      height: size.height,
    },
  }

  return moveTabToPane(
    { ...workspace, panes: [...workspace.panes, pane] },
    paneId,
    noteId,
    pane.id,
    now,
  )
}

/**
 * Puts the tab at the front of the target and takes it out of the source. A
 * grouping move closes the emptied pane; opening a column keeps it, because the
 * whole point of the drop is two panes, one of which may start empty.
 */
function placeTab(
  panes: Pane[],
  source: Pane,
  noteId: string,
  target: Pane,
  keepSource = false,
): Pane[] {
  const at = source.notes.indexOf(noteId)
  const notes = source.notes.filter((id) => id !== noteId)
  const emptied: Pane = {
    ...source,
    notes,
    activeNoteId:
      source.activeNoteId === noteId ? notes[at] ?? notes[at - 1] ?? null : source.activeNoteId,
  }

  // A move appends to the target's strip: dragging a tab in never closes
  // another.
  return panes
    .map((pane) =>
      pane.id === source.id
        ? emptied
        : pane.id === target.id
          ? { ...pane, notes: [...pane.notes, noteId], activeNoteId: noteId }
          : pane,
    )
    .filter((pane) => keepSource || pane.id !== source.id || pane.notes.length > 0)
}

/**
 * A column holds one pane, so landing on a taken column trades places with the
 * pane already there, floating or slotted. The moved pane keeps its note either
 * way, and a column that loses its pane goes away.
 */
export function movePane(
  workspace: Workspace,
  paneId: string,
  target: PlacementTarget,
  now = Date.now(),
): Workspace {
  const pane = workspace.panes.find((candidate) => candidate.id === paneId)
  if (!pane) return workspace

  if (target.kind === 'column') {
    const column = workspace.columns.find((candidate) => candidate.id === target.columnId)
    if (!column) return workspace
    if (pane.placement.kind === 'column' && pane.placement.columnId === column.id) {
      return workspace
    }

    const placement: Placement = { kind: 'column', columnId: column.id }
    const occupant = workspace.panes.find(
      (candidate) =>
        candidate.id !== paneId &&
        candidate.placement.kind === 'column' &&
        candidate.placement.columnId === column.id,
    )
    // Leaving the floating state keeps the size, and swapping keeps the other
    // pane where it floated.
    const lastFloat =
      pane.placement.kind === 'floating'
        ? { width: pane.placement.width, height: pane.placement.height }
        : pane.lastFloat

    return {
      ...workspace,
      panes: workspace.panes.map((candidate) => {
        if (candidate.id === paneId) return { ...candidate, placement, lastFloat }
        if (occupant && candidate.id === occupant.id) {
          return { ...candidate, placement: pane.placement }
        }
        return candidate
      }),
      activePaneId: paneId,
      updatedAt: now,
    }
  }

  if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) return workspace

  const size: FloatSize = {
    width: keepSize(target.width, pane, 'width'),
    height: keepSize(target.height, pane, 'height'),
  }
  const minimized = pane.placement.kind === 'floating' ? pane.placement.minimized : undefined
  const placement: Placement = {
    kind: 'floating',
    x: target.x,
    y: target.y,
    z: nextZ(workspace, paneId),
    ...size,
    ...(minimized ? { minimized: true } : {}),
    ...(target.pinned === 'bottom' ? { pinned: 'bottom' as const } : {}),
  }

  return keepMainPane(
    {
      ...workspace,
      panes: workspace.panes.map((candidate) =>
        candidate.id === paneId ? { ...candidate, placement, lastFloat: size } : candidate,
      ),
      columns: dropColumnOf(workspace.columns, pane),
      activePaneId: paneId,
      updatedAt: now,
    },
    now,
  )
}

/** How close a dragged floating panel's bottom edge gets to the floor before it snaps there. */
export const BOTTOM_SNAP = 32

/** Whether a floating box dragged to `y` rests inside the bottom snap zone. */
export function snapsToBottom(
  y: number,
  height: number,
  bounds: { height: number },
): boolean {
  return y + height >= bounds.height - BOTTOM_SNAP
}

/**
 * Floating geometry is viewport pixels, so the model cannot clamp by itself.
 * The view passes the bounds it measured, and the same pure rule runs on drop,
 * on resize and while rendering a workspace saved on another screen.
 */
export function clampFloating(
  placement: FloatingPlacement,
  bounds: { width: number; height: number },
): FloatingPlacement {
  return {
    ...placement,
    x: Math.max(0, Math.min(placement.x, bounds.width - placement.width)),
    y:
      placement.pinned === 'bottom'
        ? Math.max(0, bounds.height - placement.height)
        : Math.max(0, Math.min(placement.y, bounds.height - placement.height)),
  }
}

/**
 * The box a floating panel actually occupies: a minimized panel is its header
 * bar, not its stored size, and a panel saved on a bigger screen is capped to
 * the one it is on. The view clamps, drags and nudges against this box, so a
 * collapsed panel only reserves its bar and can reach the bottom edge.
 */
export function floatingBox(
  placement: FloatingPlacement,
  bounds: { width: number; height: number },
): FloatingPlacement {
  const width = Math.min(placement.width, bounds.width)
  const height =
    placement.minimized === true
      ? Math.min(MINIMIZED_FLOAT_HEIGHT, bounds.height)
      : Math.min(placement.height, bounds.height)
  return {
    ...placement,
    width,
    height,
    ...(placement.pinned === 'bottom' ? { y: Math.max(0, bounds.height - height) } : {}),
  }
}

/**
 * The place a floating panel's header bar takes when it collapses. A panel
 * whose bottom edge rests on the viewport's bottom collapses downward, so the
 * bar keeps that edge instead of landing where the panel's header was; any
 * other panel keeps its top edge and does not move on collapse. Either way the
 * bar keeps the panel's x, so its right edge stays where the panel's was, and
 * both coordinates land inside the viewport for the bar it renders.
 *
 * The view measures the bounds, since the model has none: the same split the
 * clamp and `restoreFloating` use.
 */
export function collapseFloating(
  placement: FloatingPlacement,
  bounds: { width: number; height: number },
): { x: number; y: number } {
  const box = clampFloating(floatingBox({ ...placement, minimized: false }, bounds), bounds)
  const height = Math.min(MINIMIZED_FLOAT_HEIGHT, bounds.height)
  const rests = box.y + box.height >= bounds.height
  return { x: box.x, y: rests ? Math.max(0, bounds.height - height) : box.y }
}

/**
 * A floating panel keeps its own size. The model raises it to the minimum, and
 * the view caps it to the viewport when the drag ends, since the model has no
 * idea how large a screen it is on.
 */
export function resizeFloating(
  workspace: Workspace,
  paneId: string,
  box: { width: number; height: number; x?: number; y?: number },
  now = Date.now(),
): Workspace {
  const pane = workspace.panes.find((candidate) => candidate.id === paneId)
  if (!pane || pane.placement.kind !== 'floating') return workspace
  if (!Number.isFinite(box.width) || !Number.isFinite(box.height)) return workspace

  const width = Math.max(MIN_FLOAT.width, Math.round(box.width))
  const height = Math.max(MIN_FLOAT.height, Math.round(box.height))
  const x =
    typeof box.x === 'number' && Number.isFinite(box.x)
      ? Math.round(box.x)
      : pane.placement.x
  const y =
    typeof box.y === 'number' && Number.isFinite(box.y)
      ? Math.round(box.y)
      : pane.placement.y
  if (
    width === pane.placement.width &&
    height === pane.placement.height &&
    x === pane.placement.x &&
    y === pane.placement.y
  ) {
    return workspace
  }

  const placement: FloatingPlacement = { ...pane.placement, x, y, width, height }
  return {
    ...workspace,
    panes: workspace.panes.map((candidate) =>
      candidate.id === paneId
        ? { ...candidate, placement, lastFloat: { width, height } }
        : candidate,
    ),
    updatedAt: now,
  }
}

/**
 * Resizes a floating panel from one edge or corner by the pointer travel. The
 * opposite edge stays fixed, the box keeps the minimum size and never leaves the
 * viewport. A bottom-pinned panel keeps its bottom edge on the viewport bottom,
 * so a bottom drag is ignored and only its top, left and right edges move.
 */
export function resizeFloatingBox(
  box: FloatBox,
  edge: ResizeEdge,
  dx: number,
  dy: number,
  bounds: { width: number; height: number },
  pinnedBottom = false,
): FloatBox {
  if (
    !Number.isFinite(dx) ||
    !Number.isFinite(dy) ||
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.height) ||
    !Number.isFinite(box.x) ||
    !Number.isFinite(box.y) ||
    !Number.isFinite(box.width) ||
    !Number.isFinite(box.height)
  ) {
    return { ...box }
  }

  const minWidth = Math.min(MIN_FLOAT.width, Math.max(0, bounds.width))
  const minHeight = Math.min(MIN_FLOAT.height, Math.max(0, bounds.height))
  let left = box.x
  let right = box.x + box.width
  let top = box.y
  let bottom = box.y + box.height

  const west = edge.includes('w')
  const east = edge.includes('e')
  const north = edge.includes('n')
  const south = edge.includes('s') && !pinnedBottom

  if (west) {
    const rightEdge = Math.min(box.x + box.width, bounds.width)
    const maxLeft = Math.max(0, rightEdge - minWidth)
    left = Math.min(Math.max(box.x + dx, 0), maxLeft)
    right = rightEdge
  }
  if (east) {
    const leftEdge = Math.min(Math.max(box.x, 0), bounds.width)
    const minRight = Math.min(bounds.width, leftEdge + minWidth)
    right = Math.min(Math.max(box.x + box.width + dx, minRight), bounds.width)
    left = leftEdge
  }

  if (pinnedBottom) {
    bottom = bounds.height
    let height = Math.min(Math.max(0, box.height), bounds.height)
    if (north) {
      height = Math.min(Math.max(box.height - dy, minHeight), bounds.height)
    }
    top = Math.max(0, bounds.height - height)
  } else {
    if (north) {
      const bottomEdge = Math.min(box.y + box.height, bounds.height)
      const maxTop = Math.max(0, bottomEdge - minHeight)
      top = Math.min(Math.max(box.y + dy, 0), maxTop)
      bottom = bottomEdge
    }
    if (south) {
      const topEdge = Math.min(Math.max(box.y, 0), bounds.height)
      const minBottom = Math.min(bounds.height, topEdge + minHeight)
      bottom = Math.min(Math.max(box.y + box.height + dy, minBottom), bounds.height)
      top = topEdge
    }
  }

  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * Collapses a floating panel to its header bar at the place the view measured
 * with `collapseFloating`. The model has no viewport, so the place arrives from
 * the view — the same split `restoreFloating` uses — and writing it in one go
 * keeps the stored position the one on screen.
 */
export function minimizeFloating(
  workspace: Workspace,
  paneId: string,
  at: { x: number; y: number },
  now = Date.now(),
): Workspace {
  const pane = workspace.panes.find((candidate) => candidate.id === paneId)
  if (!pane || pane.placement.kind !== 'floating') return workspace

  const placement = pane.placement
  const x = Number.isFinite(at.x) ? Math.round(at.x) : placement.x
  const y = Number.isFinite(at.y) ? Math.round(at.y) : placement.y
  if (placement.minimized === true && placement.x === x && placement.y === y) {
    return workspace
  }

  const { minimized: _previous, ...rest } = placement
  const next: FloatingPlacement = { ...rest, x, y, minimized: true }
  return {
    ...workspace,
    panes: workspace.panes.map((candidate) =>
      candidate.id === paneId ? { ...candidate, placement: next } : candidate,
    ),
    updatedAt: now,
  }
}

/**
 * Brings a collapsed panel back at the place the view's clamp allows for the
 * size it is about to show, in one write. A bar resting on the viewport's bottom
 * edge therefore grows upward from there instead of hanging past it, and the
 * stored position is the one on screen. Collapsing it again keeps that edge,
 * because `collapseFloating` derives the bar from the panel and the viewport
 * rather than from a remembered place.
 */
export function restoreFloating(
  workspace: Workspace,
  paneId: string,
  at: { x: number; y: number },
  now = Date.now(),
): Workspace {
  const pane = workspace.panes.find((candidate) => candidate.id === paneId)
  if (!pane || pane.placement.kind !== 'floating') return workspace

  const placement = pane.placement
  const { minimized: _previous, ...rest } = placement
  const x = Number.isFinite(at.x) ? Math.round(at.x) : rest.x
  const y = Number.isFinite(at.y) ? Math.round(at.y) : rest.y
  if (placement.minimized !== true && rest.x === x && rest.y === y) return workspace

  return {
    ...workspace,
    panes: workspace.panes.map((candidate) =>
      candidate.id === paneId ? { ...candidate, placement: { ...rest, x, y } } : candidate,
    ),
    updatedAt: now,
  }
}

/**
 * Docks one floating pane as a new column, after `afterColumnId` when it names a
 * column and at the end otherwise. The panel keeps its size as `lastFloat`, so a
 * later detach reopens it the same way.
 */
export function dockPane(
  workspace: Workspace,
  paneId: string,
  afterColumnId: ColumnId | null,
  now = Date.now(),
): Workspace {
  const pane = workspace.panes.find((candidate) => candidate.id === paneId)
  if (!pane || pane.placement.kind !== 'floating') return workspace

  // A docked column with no tabs is a free slot: the panel fills it instead of
  // opening another column beside it, which would leave the empty one behind.
  const slot = afterColumnId
    ? workspace.panes.find(
        (candidate) =>
          candidate.placement.kind === 'column' &&
          candidate.placement.columnId === afterColumnId &&
          candidate.notes.length === 0,
      )
    : undefined
  if (slot) {
    if (pane.notes.length === 0) return closePane(workspace, paneId, now)
    return groupPane(workspace, paneId, slot.id, now)
  }

  if (workspace.columns.length >= MAX_COLUMNS) return workspace

  const target = afterColumnId
    ? workspace.columns.findIndex((column) => column.id === afterColumnId)
    : -1
  const index = target === -1 ? workspace.columns.length : target + 1
  const widths = insertWidths(
    workspace.columns.map((column) => column.width),
    index,
  )
  if (widths.length !== workspace.columns.length + 1) return workspace

  const column: WorkspaceColumn = { id: newId(), width: widths[index]! }
  const columns: Columns = []
  let cursor = 0
  for (let position = 0; position < widths.length; position += 1) {
    if (position === index) {
      columns.push(column)
      continue
    }
    columns.push({ ...workspace.columns[cursor]!, width: widths[position]! })
    cursor += 1
  }

  const lastFloat = { width: pane.placement.width, height: pane.placement.height }
  return {
    ...workspace,
    panes: workspace.panes.map((candidate) =>
      candidate.id === paneId
        ? {
            ...candidate,
            placement: { kind: 'column', columnId: column.id },
            lastFloat,
          }
        : candidate,
    ),
    columns,
    activePaneId: paneId,
    updatedAt: now,
  }
}

/** Where the splitter before `handle + 1` sits, as a share of the area. */
export function boundaryPosition(columns: Columns, handle: number): number {
  return columns
    .slice(0, Math.max(0, Math.min(handle + 1, columns.length)))
    .reduce((sum, column) => sum + column.width, 0)
}

/**
 * Moves the boundary after `handle`. Only its two neighbours change, and each
 * keeps the minimum, so the columns stay whole percentages that add up to 100.
 */
export function splitColumns(columns: Columns, handle: number, at: number): Columns {
  if (!Number.isFinite(at) || !Number.isFinite(handle)) return columns
  const index = Math.trunc(handle)
  if (index < 0 || index >= columns.length - 1) return columns
  const before = columns
    .slice(0, index)
    .reduce((sum, column) => sum + column.width, 0)
  const pair = columns[index]!.width + columns[index + 1]!.width
  const next = clampInt(at - before, MIN_COLUMN, pair - MIN_COLUMN)
  if (next === columns[index]!.width) return columns
  return columns.map((column, position) =>
    position === index
      ? { ...column, width: next }
      : position === index + 1
        ? { ...column, width: pair - next }
        : column,
  )
}

export function setSplitter(
  workspace: Workspace,
  handle: number,
  at: number,
  now = Date.now(),
): Workspace {
  const columns = splitColumns(workspace.columns, handle, at)
  if (columns === workspace.columns) return workspace
  return { ...workspace, columns, updatedAt: now }
}

export function setSidebar(
  workspace: Workspace,
  width: number,
  now = Date.now(),
): Workspace {
  if (!Number.isFinite(width)) return workspace
  const next = clampInt(width, MIN_SIDEBAR, MAX_SIDEBAR)
  if (next === workspace.sidebar) return workspace
  return { ...workspace, sidebar: next, updatedAt: now }
}

/** The share a new right-edge column would take, or 0 when none can be born. */
export function newColumnWidth(columns: Columns): number {
  if (columns.length >= MAX_COLUMNS) return 0
  const widths = appendWidths(columns.map((column) => column.width))
  if (widths.length !== columns.length + 1) return 0
  return widths[widths.length - 1]!
}

export function activatePane(
  workspace: Workspace,
  paneId: string,
  now = Date.now(),
): Workspace {
  if (!workspace.panes.some((pane) => pane.id === paneId)) return workspace
  if (workspace.activePaneId === paneId) return workspace
  return { ...workspace, activePaneId: paneId, updatedAt: now }
}

export function pruneMissingNotes(
  workspace: Workspace,
  existingNoteIds: ReadonlySet<string>,
  now = Date.now(),
): Workspace {
  let changed = false
  const panes = workspace.panes.map((pane) => {
    const notes = pane.notes.filter((noteId) => existingNoteIds.has(noteId))
    if (notes.length === pane.notes.length) return pane
    changed = true
    return {
      ...pane,
      notes,
      activeNoteId:
        pane.activeNoteId !== null && notes.includes(pane.activeNoteId)
          ? pane.activeNoteId
          : notes[0] ?? null,
    }
  })
  return changed ? { ...workspace, panes, updatedAt: now } : workspace
}

export function activePane(workspace: Workspace): Pane | undefined {
  return (
    workspace.panes.find((pane) => pane.id === workspace.activePaneId) ??
    workspace.panes[0]
  )
}

export function normalizeWorkspace(
  value: unknown,
  now = Date.now(),
): Workspace {
  if (!isRecord(value) || !Array.isArray(value.panes)) {
    return createWorkspace(now)
  }

  const sidebar = readSidebar(value.sidebar)
  const columns = readColumns(value.columns)

  const seenPaneIds = new Set<string>()
  const seenNoteIds = new Set<string>()
  const shapes: PaneShape[] = []

  for (const raw of value.panes) {
    if (!isRecord(raw)) continue
    const id = typeof raw.id === 'string' && raw.id ? raw.id : newId()
    if (seenPaneIds.has(id)) continue
    seenPaneIds.add(id)

    // One note lives in one tab of the whole workspace, so the repair walks
    // every strip and keeps the first occurrence.
    const notes: string[] = []
    for (const noteId of readNotes(raw)) {
      if (seenNoteIds.has(noteId)) continue
      seenNoteIds.add(noteId)
      notes.push(noteId)
    }
    shapes.push({ id, notes, active: raw.activeNoteId, raw: raw.placement, lastFloat: raw.lastFloat })
  }

  if (shapes.length === 0) return resetLayout(sidebar, now)

  const placed = repairPlacements(shapes, columns)
  const folded = foldHomeless(
    placed.panes,
    placed.homeless,
    columns,
    typeof value.activePaneId === 'string' ? value.activePaneId : null,
  )
  if (folded.panes.length === 0) return resetLayout(sidebar, now)

  // A declared column with no pane goes away, and the rest take its share back.
  // A saved layout used to keep an empty column waiting for a drop; the drop
  // preview replaces that placeholder, so an empty column is not a state.
  const used = columns.filter((column) =>
    folded.panes.some(
      (pane) => pane.placement.kind === 'column' && pane.placement.columnId === column.id,
    ),
  )
  const survivors = refit(used)

  const activePaneId =
    folded.activePaneId !== null &&
    folded.panes.some((pane) => pane.id === folded.activePaneId)
      ? folded.activePaneId
      : folded.panes[0]!.id

  const updatedAt =
    typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt)
      ? value.updatedAt
      : now

  return keepMainPane(
    {
      id: 'workspace',
      panes: folded.panes,
      activePaneId,
      columns: survivors,
      sidebar,
      updatedAt,
    },
    now,
  )
}

/** A pane saved before tabs carried one `noteId`; either shape opens. */
function readNotes(raw: Record<string, unknown>): string[] {
  if (Array.isArray(raw.notes)) {
    return raw.notes.filter(
      (noteId): noteId is string => typeof noteId === 'string' && noteId !== '',
    )
  }
  return typeof raw.noteId === 'string' && raw.noteId ? [raw.noteId] : []
}

function pickActive(notes: string[], requested: unknown): string | null {
  if (typeof requested === 'string' && notes.includes(requested)) return requested
  return notes[0] ?? null
}

type PaneShape = {
  id: string
  notes: string[]
  active: unknown
  raw: unknown
  lastFloat: unknown
}

function repairPlacements(
  panes: PaneShape[],
  columns: Columns,
): { panes: Pane[]; homeless: Pane[] } {
  const claimed = new Set<ColumnId>()
  const takenZ = new Set<number>()
  const homeless: Pane[] = []
  let cascadeIndex = 0
  let maxZ = 0

  const floatAt = (): FloatingPlacement => {
    const position = CASCADE_ORIGIN + cascadeIndex * CASCADE_STEP
    cascadeIndex += 1
    return {
      kind: 'floating',
      x: position,
      y: position,
      z: 0,
      width: DEFAULT_FLOAT.width,
      height: DEFAULT_FLOAT.height,
    }
  }

  const rebuilt = (pane: PaneShape, placement: Placement): Pane => ({
    id: pane.id,
    notes: pane.notes,
    activeNoteId: pickActive(pane.notes, pane.active),
    placement,
    ...lastFloatOf(pane),
  })

  const freeColumn = (): ColumnId | null =>
    columns.find((column) => !claimed.has(column.id))?.id ?? null

  const repaired: Array<Pane | null> = panes.map((pane) => {
    const direct = readColumnId(pane.raw)
    const legacy = readSlotIndex(pane.raw)
    const wanted =
      direct ?? (legacy === null ? null : columns[legacy]?.id ?? null)

    if (wanted && columns.some((column) => column.id === wanted) && !claimed.has(wanted)) {
      claimed.add(wanted)
      return rebuilt(pane, { kind: 'column', columnId: wanted })
    }

    // A pane that was floating stays floating even when a column is free; only a
    // pane that never had a usable placement falls back to one.
    if (isFloating(pane.raw)) {
      const geometry = readGeometry(pane.raw)
      if (!geometry) return rebuilt(pane, floatAt())
      const placement: FloatingPlacement = { ...geometry, kind: 'floating', z: 0 }
      const z = readZ(pane.raw)
      if (z !== null && !takenZ.has(z)) {
        placement.z = z
        takenZ.add(z)
        maxZ = Math.max(maxZ, z)
      }
      return rebuilt(pane, placement)
    }

    const fallback = freeColumn()
    if (fallback) {
      claimed.add(fallback)
      return rebuilt(pane, { kind: 'column', columnId: fallback })
    }

    // No column left: a layout saved with more panes than columns folds this one
    // into a tab of the working column instead of parking it over the page.
    homeless.push(rebuilt(pane, floatAt()))
    return null
  })

  for (const pane of repaired) {
    if (!pane) continue
    const placement = pane.placement
    if (placement.kind !== 'floating' || placement.z > 0) continue
    maxZ += 1
    placement.z = maxZ
    takenZ.add(maxZ)
  }

  return { panes: repaired.filter((pane): pane is Pane => pane !== null), homeless }
}

/**
 * Folds panes that found no column into the working one, as extra tabs. A saved
 * layout with more panes than columns opens with every note kept.
 */
function foldHomeless(
  panes: Pane[],
  homeless: Pane[],
  columns: Columns,
  activePaneId: string | null,
): { panes: Pane[]; activePaneId: string | null } {
  if (homeless.length === 0) return { panes, activePaneId: activePaneId ?? null }

  const first = columns[0]
  const host =
    (first
      ? panes.find(
          (pane) => pane.placement.kind === 'column' && pane.placement.columnId === first.id,
        )
      : undefined) ?? panes[0]
  if (!host) return { panes, activePaneId: activePaneId ?? null }

  const notes = [...host.notes]
  let activeNoteId = host.activeNoteId
  let active = activePaneId

  for (const pane of homeless) {
    for (const noteId of pane.notes) {
      if (!notes.includes(noteId)) notes.push(noteId)
    }
    if (activated(active, pane)) {
      active = host.id
      activeNoteId = pane.activeNoteId ?? pane.notes[0] ?? activeNoteId
    }
  }

  return {
    panes: panes.map((pane) =>
      pane.id === host.id
        ? { ...pane, notes, activeNoteId: activeNoteId ?? notes[0] ?? null }
        : pane,
    ),
    activePaneId: active,
  }
}

function activated(activePaneId: string | null, pane: Pane): boolean {
  return activePaneId === pane.id && pane.notes.length > 0
}

/** A column the view can name from a saved `{ kind: 'column', columnId }`. */
function readColumnId(raw: unknown): ColumnId | null {
  if (!isRecord(raw) || raw.kind !== 'column') return null
  return typeof raw.columnId === 'string' && raw.columnId !== '' ? raw.columnId : null
}

/** Two named slots used to be `main`/`aside`, and a 3-tuple had `left`. */
const LEGACY_SLOT_INDEX: Record<string, number> = {
  center: 0,
  main: 0,
  right: 1,
  aside: 1,
}

function readSlotIndex(raw: unknown): number | null {
  if (!isRecord(raw) || raw.kind !== 'slot' || typeof raw.slot !== 'string') return null
  const index = LEGACY_SLOT_INDEX[raw.slot]
  return index === undefined ? null : index
}

/**
 * Reads the persisted columns. The array-of-records shape is current; a number
 * array is a layout saved with slots, and its 3-tuple loses the old left column
 * because that pane now opens as a tab of the column beside it.
 */
function readColumns(raw: unknown): Columns {
  if (Array.isArray(raw) && raw.length > 0) {
    const records = raw.slice(0, MAX_COLUMNS)
    if (records.every((entry) => isRecord(entry))) {
      const seen = new Set<string>()
      const columns: Columns = []
      for (const entry of records) {
        if (!isRecord(entry)) continue
        const id = typeof entry.id === 'string' && entry.id !== '' ? entry.id : newId()
        if (seen.has(id)) continue
        seen.add(id)
        const width =
          typeof entry.width === 'number' && Number.isFinite(entry.width)
            ? entry.width
            : MIN_COLUMN
        columns.push({ id, width })
      }
      if (columns.length > 0) return refit(columns)
      return legacyColumns()
    }

    if (raw.every((value) => typeof value === 'number' && Number.isFinite(value))) {
      const source = raw.length === 3 ? raw.slice(1) : raw.length === 2 ? raw : null
      if (!source) return legacyColumns()
      const widths = fitWidths(source)
      if (widths.length === 0) return legacyColumns()
      return widths.map((width) => ({ id: newId(), width }))
    }
  }

  return legacyColumns()
}

/**
 * A row saved before the column list existed was a two-slot layout, so it opens
 * with two columns. A column that finds no pane is dropped later, which is why a
 * one-pane row still opens as the single working column.
 */
function legacyColumns(): Columns {
  return fitWidths([65, 35]).map((width) => ({ id: newId(), width }))
}

/** Takes the columns' widths back to 100 after one was added or removed. */
function refit(columns: Columns): Columns {
  if (columns.length === 0) return []
  const widths = fitWidths(columns.map((column) => column.width))
  if (widths.length !== columns.length) return oneColumn()
  return columns.map((column, index) => ({ ...column, width: widths[index]! }))
}

/** Drops a pane's column when the pane leaves it, and reshares the space. */
function dropColumnOf(columns: Columns, pane: Pane): Columns {
  const placement = pane.placement
  if (placement.kind !== 'column') return columns
  const remaining = columns.filter((column) => column.id !== placement.columnId)
  if (remaining.length === columns.length) return columns
  return refit(remaining)
}

/** The widths a new right-edge column asks for; empty when the area is full. */
function appendWidths(widths: number[]): number[] {
  if (widths.length >= MAX_COLUMNS) return []
  const shrink = (100 - NEW_COLUMN_WIDTH) / 100
  return fitWidths([...widths.map((width) => width * shrink), NEW_COLUMN_WIDTH])
}

/** The widths after a new column is inserted at `index` and asks for its share. */
function insertWidths(widths: number[], index: number): number[] {
  if (widths.length >= MAX_COLUMNS) return []
  const shrink = (100 - NEW_COLUMN_WIDTH) / 100
  const values = widths.map((width) => width * shrink)
  values.splice(Math.max(0, Math.min(index, values.length)), 0, NEW_COLUMN_WIDTH)
  return fitWidths(values)
}

/**
 * Whole percentages that add up to 100 and keep every column at the minimum.
 * The widest column gives or takes the rounding drift, so a saved layout keeps
 * its proportions instead of being thrown away.
 */
function fitWidths(widths: number[]): number[] {
  if (widths.length === 0) return []
  if (widths.length * MIN_COLUMN > 100) return []

  const values = widths.map((width) =>
    Number.isFinite(width) ? Math.max(MIN_COLUMN, Math.round(width)) : MIN_COLUMN,
  )
  const sum = values.reduce((total, value) => total + value, 0)
  if (!Number.isFinite(sum) || sum <= 0) return evenWidths(values.length)

  const scaled = values.map((value) =>
    Math.max(MIN_COLUMN, Math.round((value * 100) / sum)),
  )
  return balance(scaled)
}

function balance(values: number[]): number[] {
  let total = values.reduce((sum, value) => sum + value, 0)
  let guard = 0

  while (total !== 100 && guard < 1000) {
    guard += 1
    const up = total < 100
    let index = -1
    for (let position = 0; position < values.length; position += 1) {
      if (!up && values[position]! <= MIN_COLUMN) continue
      if (index === -1 || values[position]! > values[index]!) index = position
    }
    if (index === -1) return evenWidths(values.length)
    values[index] = values[index]! + (up ? 1 : -1)
    total += up ? 1 : -1
  }

  return values
}

function evenWidths(count: number): number[] {
  if (count === 0 || count * MIN_COLUMN > 100) return []
  const base = Math.floor(100 / count)
  const remainder = 100 - base * count
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0))
}

function oneColumn(): Columns {
  return [{ id: newId(), width: 100 }]
}

function readSidebar(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_SIDEBAR
  return clampInt(raw, MIN_SIDEBAR, MAX_SIDEBAR)
}

function clampInt(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(Math.round(value), high))
}

function isFloating(raw: unknown): boolean {
  return isRecord(raw) && raw.kind === 'floating'
}

function readGeometry(
  raw: unknown,
): {
  x: number
  y: number
  width: number
  height: number
  minimized?: boolean
  pinned?: 'bottom'
} | null {
  if (!isRecord(raw) || raw.kind !== 'floating') return null
  if (typeof raw.x !== 'number' || !Number.isFinite(raw.x)) return null
  if (typeof raw.y !== 'number' || !Number.isFinite(raw.y)) return null
  const minimized = raw.minimized === true
  const pinned = raw.pinned === 'bottom'
  return {
    x: raw.x,
    y: raw.y,
    // A layout saved before the size existed gets the default one.
    width: readSize(raw.width, DEFAULT_FLOAT.width, MIN_FLOAT.width),
    height: readSize(raw.height, DEFAULT_FLOAT.height, MIN_FLOAT.height),
    // Absent rather than false, so a round trip through the model is byte-stable.
    ...(minimized ? { minimized: true } : {}),
    ...(pinned ? { pinned: 'bottom' as const } : {}),
  }
}

function lastFloatOf(pane: { lastFloat: unknown }): { lastFloat?: FloatSize } {
  if (!isRecord(pane.lastFloat)) return {}
  const width = pane.lastFloat.width
  const height = pane.lastFloat.height
  if (typeof width !== 'number' || !Number.isFinite(width)) return {}
  if (typeof height !== 'number' || !Number.isFinite(height)) return {}
  return {
    lastFloat: {
      width: Math.max(MIN_FLOAT.width, Math.round(width)),
      height: Math.max(MIN_FLOAT.height, Math.round(height)),
    },
  }
}

function readSize(value: unknown, fallback: number, minimum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(minimum, Math.round(value))
}

function keepSize(
  requested: number | undefined,
  pane: Pane,
  side: 'width' | 'height',
): number {
  const fallback =
    pane.placement.kind === 'floating'
      ? pane.placement[side]
      : pane.lastFloat?.[side] ?? DEFAULT_FLOAT[side]
  const minimum = MIN_FLOAT[side]
  if (requested === undefined || !Number.isFinite(requested)) {
    return Math.max(minimum, fallback)
  }
  return Math.max(minimum, Math.round(requested))
}

function readZ(raw: unknown): number | null {
  if (!isRecord(raw) || raw.kind !== 'floating') return null
  if (typeof raw.z !== 'number' || !Number.isInteger(raw.z) || raw.z < 1) return null
  return raw.z
}

function nextZ(workspace: Workspace, exceptPaneId?: string): number {
  const highest = workspace.panes.reduce((max, pane) => {
    if (pane.id === exceptPaneId) return max
    return pane.placement.kind === 'floating'
      ? Math.max(max, pane.placement.z)
      : max
  }, 0)
  return highest + 1
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function newId(): string {
  return crypto.randomUUID()
}
