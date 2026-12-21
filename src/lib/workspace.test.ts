import { describe, expect, test } from 'vitest'
import {
  BOTTOM_SNAP,
  MAX_COLUMNS,
  MIN_COLUMN,
  MIN_FLOAT,
  MINIMIZED_FLOAT_HEIGHT,
  activatePane,
  activateTab,
  activePane,
  clampFloating,
  closeAllPanes,
  closeOtherTabs,
  closePane,
  closeTab,
  closeTabsAfter,
  collapseFloating,
  createWorkspace,
  dockPane,
  floatingBox,
  groupPane,
  mainPane,
  minimizeFloating,
  movePane,
  moveTabToFloating,
  moveTabToMainPane,
  moveTabToNewColumn,
  moveTabToPane,
  newColumnWidth,
  normalizeWorkspace,
  openNote,
  openNoteIn,
  openNoteInNewPane,
  openNotesIn,
  pruneMissingNotes,
  reorderTab,
  resizeFloating,
  resizeFloatingBox,
  restoreFloating,
  setSidebar,
  setSplitter,
  snapsToBottom,
  splitColumns,
  type FloatingPlacement,
  type Placement,
  type Workspace,
} from './workspace'

function openNotes(workspace: Workspace): string[] {
  return workspace.panes.flatMap((pane) => pane.notes)
}

function expectNoDuplicateNotes(workspace: Workspace) {
  const notes = openNotes(workspace)
  expect(new Set(notes).size).toBe(notes.length)
}

function columnWidths(workspace: Workspace): number[] {
  return workspace.columns.map((column) => column.width)
}

function widthsOf(columns: Workspace['columns']): number[] {
  return columns.map((column) => column.width)
}

function columnIdOf(workspace: Workspace, index: number): string | null {
  const placement = workspace.panes[index]?.placement
  return placement?.kind === 'column' ? placement.columnId : null
}

/**
 * The whole-workspace invariant: a note sits in at most one tab of the
 * workspace, a pane's active tab is one of its tabs (or null when it has none),
 * at least one pane survives with at least one docked column, every column
 * holds exactly one pane, and the column widths are whole percentages that add
 * up to 100.
 */
function expectValidWorkspace(workspace: Workspace) {
  expectNoDuplicateNotes(workspace)
  expect(workspace.panes.length).toBeGreaterThanOrEqual(1)
  expect(workspace.columns.length).toBeGreaterThanOrEqual(1)

  const claimed: string[] = []
  for (const pane of workspace.panes) {
    if (pane.notes.length === 0) {
      expect(pane.activeNoteId).toBeNull()
    } else {
      expect(pane.notes).toContain(pane.activeNoteId)
    }
    if (pane.placement.kind === 'column') claimed.push(pane.placement.columnId)
  }

  expect(new Set(claimed).size).toBe(claimed.length)
  expect(workspace.columns.length).toBeLessThanOrEqual(MAX_COLUMNS)
  expect(new Set(workspace.columns.map((column) => column.id)).size).toBe(
    workspace.columns.length,
  )

  if (workspace.columns.length > 0) {
    expect(columnWidths(workspace).reduce((sum, width) => sum + width, 0)).toBe(100)
  }
  for (const column of workspace.columns) {
    expect(Number.isInteger(column.width)).toBe(true)
    expect(column.width).toBeGreaterThanOrEqual(MIN_COLUMN)
    expect(claimed).toContain(column.id)
  }
  for (const id of claimed) {
    expect(workspace.columns.some((column) => column.id === id)).toBe(true)
  }
}

function placed(workspace: Workspace, index: number): Placement | undefined {
  return workspace.panes[index]?.placement
}

/** One pane holding `count` notes as tabs. Opening a note never splits. */
function withNotes(count: number): Workspace {
  let workspace = createWorkspace()
  for (let index = 1; index <= count; index += 1) {
    workspace = openNote(workspace, `n${index}`)
  }
  return workspace
}

/** One note per column: the right pane is born from a tab dropped at the edge. */
function withTwoPanes(): Workspace {
  const workspace = withNotes(2)
  return moveTabToNewColumn(workspace, workspace.panes[0]!.id, 'n2')
}

function floatPane(workspace: Workspace, index: number, x = 24, y = 24): Workspace {
  return movePane(workspace, workspace.panes[index]!.id, { kind: 'floating', x, y })
}

/** A saved row with two panes, one slot per column, so the repair keeps both. */
function savedTwoColumns(columns: unknown): Workspace {
  return normalizeWorkspace({
    panes: [
      { id: 'p1', noteId: 'n1', placement: { kind: 'slot', slot: 'center' } },
      { id: 'p2', noteId: 'n2', placement: { kind: 'slot', slot: 'right' } },
    ],
    columns,
    activePaneId: 'p1',
  })
}

describe('layout columns', () => {
  test('a fresh workspace has one column and its pane lives in it', () => {
    const workspace = createWorkspace()
    expect(workspace.columns).toHaveLength(1)
    expect(workspace.columns[0]!.width).toBe(100)
    expect(placed(workspace, 0)).toEqual({
      kind: 'column',
      columnId: workspace.columns[0]!.id,
    })
    expectValidWorkspace(workspace)
  })

  test('six columns is the bound at the minimum share', () => {
    const columns = [
      { id: 'c1', width: 17 },
      { id: 'c2', width: 17 },
      { id: 'c3', width: 17 },
      { id: 'c4', width: 17 },
      { id: 'c5', width: 16 },
      { id: 'c6', width: 16 },
    ]
    const six: Workspace = {
      id: 'workspace',
      activePaneId: 'p1',
      sidebar: 320,
      updatedAt: 1,
      columns,
      panes: columns.map((column, index) => ({
        id: `p${index + 1}`,
        notes: [`n${index + 1}`],
        activeNoteId: `n${index + 1}`,
        placement: { kind: 'column', columnId: column.id },
      })),
    }

    expect(six.columns).toHaveLength(MAX_COLUMNS)
    expectValidWorkspace(six)
    expect(newColumnWidth(six.columns)).toBe(0)
    expect(moveTabToNewColumn(six, 'p1', 'n1')).toBe(six)
  })
})

describe('opening notes', () => {
  test('a fresh workspace has one empty active pane', () => {
    const workspace = createWorkspace()
    expect(workspace.panes).toHaveLength(1)
    expect(workspace.panes[0]?.notes).toEqual([])
    expect(workspace.panes[0]?.activeNoteId).toBeNull()
    expect(workspace.activePaneId).toBe(workspace.panes[0]?.id)
    expectValidWorkspace(workspace)
  })

  test('the first note becomes a tab of the empty active pane', () => {
    const workspace = openNote(createWorkspace(), 'n1')
    expect(workspace.panes).toHaveLength(1)
    expect(workspace.panes[0]!.notes).toEqual(['n1'])
    expect(workspace.panes[0]!.activeNoteId).toBe('n1')
  })

  test('opening a second note adds a tab to the same pane and activates it', () => {
    const workspace = openNote(openNote(createWorkspace(), 'n1'), 'n2')
    expect(workspace.panes).toHaveLength(1)
    expect(workspace.panes[0]!.notes).toEqual(['n1', 'n2'])
    expect(workspace.panes[0]!.activeNoteId).toBe('n2')
  })

  test('opening a note that is already open activates its tab', () => {
    const workspace = withTwoPanes()
    const firstId = workspace.panes[0]!.id
    const back = openNote(workspace, 'n1')
    expect(activePane(back)?.id).toBe(firstId)
    expect(activePane(back)?.activeNoteId).toBe('n1')
    expect(openNotes(back)).toEqual(['n1', 'n2'])
    expectValidWorkspace(back)
  })

  test('a note opened in a named pane joins that pane and activates it', () => {
    const workspace = withTwoPanes()
    const first = workspace.panes[0]!
    const opened = openNoteIn(workspace, first.id, 'n3')

    expect(opened.panes[0]!.notes).toEqual(['n1', 'n3'])
    expect(opened.panes[0]!.activeNoteId).toBe('n3')
    expect(opened.activePaneId).toBe(first.id)
    expectValidWorkspace(opened)
  })

  test('opening in a pane a note already open elsewhere brings its pane forward', () => {
    const workspace = withTwoPanes()
    const opened = openNoteIn(workspace, workspace.panes[0]!.id, 'n2')

    expect(activePane(opened)?.id).toBe(workspace.panes[1]!.id)
    expect(activePane(opened)?.activeNoteId).toBe('n2')
    expect(openNotes(opened)).toEqual(['n1', 'n2'])
  })

  test('opening past four tabs appends a fifth instead of replacing a tab', () => {
    let workspace = withNotes(4)
    workspace = activateTab(workspace, workspace.panes[0]!.id, 'n2')
    const opened = openNote(workspace, 'extra')
    expect(opened.panes).toHaveLength(1)
    expect(openNotes(opened)).toEqual(['n1', 'n2', 'n3', 'n4', 'extra'])
    expect(opened.panes[0]!.activeNoteId).toBe('extra')
    expectValidWorkspace(opened)
  })
})

describe('opening in a new pane', () => {
  test('a closed note opens in a pane of its own, in a new column', () => {
    const opened = openNoteInNewPane(withNotes(1), 'n2')

    expect(opened.panes).toHaveLength(2)
    expect(opened.panes[0]!.notes).toEqual(['n1'])
    expect(opened.panes[1]!.notes).toEqual(['n2'])
    expect(opened.columns).toHaveLength(2)
    expect(activePane(opened)?.id).toBe(opened.panes[1]!.id)
    expect(activePane(opened)?.activeNoteId).toBe('n2')
    expectValidWorkspace(opened)
  })

  test('a note already open moves to the new pane instead of being cloned', () => {
    const workspace = withTwoPanes()
    const opened = openNoteInNewPane(workspace, 'n1')

    expect(opened.panes).toHaveLength(3)
    expect(openNotes(opened)).toEqual(['n2', 'n1'])
    expect(activePane(opened)?.notes).toEqual(['n1'])
    expectValidWorkspace(opened)
  })

  test('a layout at the column limit has nowhere to put it and stays as it is', () => {
    const widths = [17, 17, 17, 17, 16, 16]
    const full: Workspace = {
      id: 'workspace',
      activePaneId: 'p0',
      sidebar: 320,
      columns: widths.map((width, index) => ({ id: `c${index}`, width })),
      panes: widths.map((_, index) => ({
        id: `p${index}`,
        notes: [],
        activeNoteId: null,
        placement: { kind: 'column', columnId: `c${index}` },
      })),
      updatedAt: 1000,
    }

    expect(openNoteInNewPane(full, 'n1')).toBe(full)
  })
})

describe('workspace invariant', () => {
  test('every tab operation keeps one note in at most one tab and a live active tab', () => {
    let workspace = withTwoPanes()
    workspace = openNote(workspace, 'n1')
    workspace = activateTab(workspace, workspace.panes[0]!.id, 'n1')
    workspace = closeTab(workspace, workspace.panes[0]!.id, 'n1')
    expectValidWorkspace(workspace)
  })
})

describe('closing panes', () => {
  test('closing the active pane activates the first remaining one and drops its column', () => {
    const workspace = withTwoPanes()
    const active = activePane(workspace)!
    const closed = closePane(workspace, active.id)
    expect(closed.panes).toHaveLength(1)
    expect(closed.panes[0]!.notes).toEqual(['n1'])
    expect(activePane(closed)?.id).toBe(closed.panes[0]!.id)
    expect(closed.columns).toHaveLength(1)
    expect(columnWidths(closed)).toEqual([100])
    expectValidWorkspace(closed)
  })

  test('closing the last pane leaves a fresh empty one', () => {
    const workspace = withNotes(1)
    const closed = closePane(workspace, workspace.panes[0]!.id)
    expect(closed.panes).toHaveLength(1)
    expect(closed.panes[0]!.notes).toEqual([])
    expect(closed.panes[0]!.activeNoteId).toBeNull()
    expect(closed.activePaneId).toBe(closed.panes[0]?.id)
  })

  test('closing an unknown pane changes nothing', () => {
    const workspace = openNote(createWorkspace(1000), 'n1', 1000)
    expect(closePane(workspace, 'missing', 1000)).toEqual(workspace)
  })
})

describe('closing every pane', () => {
  test('leaves one empty pane with a fresh active pane and keeps the sidebar', () => {
    const workspace = setSidebar(withTwoPanes(), 420)
    const closed = closeAllPanes(workspace, 5000)

    expect(closed.panes).toHaveLength(1)
    expect(closed.panes[0]!.notes).toEqual([])
    expect(closed.panes[0]!.activeNoteId).toBeNull()
    expect(closed.activePaneId).toBe(closed.panes[0]?.id)
    expect(closed.columns).toHaveLength(1)
    expect(closed.sidebar).toBe(420)
    expect(closed.updatedAt).toBe(5000)
  })
})

describe('closing tabs', () => {
  test('closing the active tab activates its next neighbour', () => {
    let workspace = withNotes(3)
    workspace = activateTab(workspace, workspace.panes[0]!.id, 'n1')
    const closed = closeTab(workspace, workspace.panes[0]!.id, 'n1')
    expect(closed.panes[0]!.notes).toEqual(['n2', 'n3'])
    expect(closed.panes[0]!.activeNoteId).toBe('n2')
  })

  test('closing the active last tab falls back to the previous one', () => {
    const workspace = withNotes(3)
    const closed = closeTab(workspace, workspace.panes[0]!.id, 'n3')
    expect(closed.panes[0]!.notes).toEqual(['n1', 'n2'])
    expect(closed.panes[0]!.activeNoteId).toBe('n2')
  })

  test('closing a tab that is not active keeps the active tab', () => {
    const workspace = withNotes(3)
    const closed = closeTab(workspace, workspace.panes[0]!.id, 'n1')
    expect(closed.panes[0]!.notes).toEqual(['n2', 'n3'])
    expect(closed.panes[0]!.activeNoteId).toBe('n3')
  })

  test('closing the last tab of the only pane leaves a fresh empty one', () => {
    const workspace = withNotes(1)
    const closed = closeTab(workspace, workspace.panes[0]!.id, 'n1')
    expect(closed.panes).toHaveLength(1)
    expect(closed.panes[0]!.notes).toEqual([])
    expect(closed.panes[0]!.activeNoteId).toBeNull()
    expect(closed.columns).toHaveLength(1)
    expect(closed.activePaneId).toBe(closed.panes[0]!.id)
    expectValidWorkspace(closed)
  })

  test('closing the last tab of a docked pane closes it and its column', () => {
    const workspace = withTwoPanes()
    const closed = closeTab(workspace, workspace.panes[0]!.id, 'n1')

    expect(closed.panes).toHaveLength(1)
    expect(closed.panes[0]!.notes).toEqual(['n2'])
    expect(closed.columns).toHaveLength(1)
    expect(columnWidths(closed)).toEqual([100])
    expectValidWorkspace(closed)
  })

  test('closing an unknown tab changes nothing', () => {
    const workspace = withNotes(2)
    expect(closeTab(workspace, workspace.panes[0]!.id, 'ghost')).toBe(workspace)
  })
})

describe('closing the tabs to the right', () => {
  test('closes every tab after the anchor and keeps the ones before it', () => {
    const workspace = withNotes(4)
    const closed = closeTabsAfter(workspace, workspace.panes[0]!.id, 'n2')
    expect(closed.panes[0]!.notes).toEqual(['n1', 'n2'])
    expect(closed.panes).toHaveLength(1)
    expect(closed.columns).toHaveLength(1)
    expectValidWorkspace(closed)
  })

  test('an active tab that the closing takes hands the pane to the anchor', () => {
    // Creating the notes left the last one active, so the anchor's neighbour
    // carries the pane and the anchor is what the strip ends on.
    const workspace = withNotes(4)
    const closed = closeTabsAfter(workspace, workspace.panes[0]!.id, 'n2')
    expect(closed.panes[0]!.activeNoteId).toBe('n2')
  })

  test('an active tab left of the anchor keeps the pane', () => {
    let workspace = withNotes(4)
    workspace = activateTab(workspace, workspace.panes[0]!.id, 'n1')
    const closed = closeTabsAfter(workspace, workspace.panes[0]!.id, 'n3')
    expect(closed.panes[0]!.notes).toEqual(['n1', 'n2', 'n3'])
    expect(closed.panes[0]!.activeNoteId).toBe('n1')
  })

  test('another pane keeps every tab it holds', () => {
    const workspace = withTwoPanes()
    const closed = closeTabsAfter(workspace, workspace.panes[0]!.id, 'n1')
    expect(closed.panes[0]!.notes).toEqual(['n1'])
    expect(closed.panes[1]!.notes).toEqual(['n2'])
    expectValidWorkspace(closed)
  })

  test('a strip that already ends at the anchor changes nothing', () => {
    const workspace = withNotes(3)
    expect(closeTabsAfter(workspace, workspace.panes[0]!.id, 'n3')).toBe(workspace)
  })

  test('an unknown tab changes nothing', () => {
    const workspace = withNotes(2)
    expect(closeTabsAfter(workspace, workspace.panes[0]!.id, 'ghost')).toBe(workspace)
  })
})

describe('closing the other tabs', () => {
  test('keeps only the anchor and makes it the active tab', () => {
    const workspace = withNotes(4)
    const closed = closeOtherTabs(workspace, workspace.panes[0]!.id, 'n2')
    expect(closed.panes[0]!.notes).toEqual(['n2'])
    expect(closed.panes[0]!.activeNoteId).toBe('n2')
    expect(closed.panes).toHaveLength(1)
    expect(closed.columns).toHaveLength(1)
    expectValidWorkspace(closed)
  })

  test('another pane keeps every tab it holds', () => {
    const workspace = withTwoPanes()
    const closed = closeOtherTabs(workspace, workspace.panes[0]!.id, 'n1')
    expect(closed.panes[0]!.notes).toEqual(['n1'])
    expect(closed.panes[1]!.notes).toEqual(['n2'])
    expectValidWorkspace(closed)
  })

  test('a strip with only the anchor changes nothing', () => {
    const workspace = withNotes(1)
    expect(closeOtherTabs(workspace, workspace.panes[0]!.id, 'n1')).toBe(workspace)
  })

  test('an unknown tab changes nothing', () => {
    const workspace = withNotes(2)
    expect(closeOtherTabs(workspace, workspace.panes[0]!.id, 'ghost')).toBe(workspace)
  })
})

describe('switching tabs', () => {
  test('activating a tab brings its pane forward and switches the note', () => {
    const workspace = withTwoPanes()
    const firstId = workspace.panes[0]!.id
    const switched = activateTab(workspace, firstId, 'n1')
    expect(activePane(switched)?.id).toBe(firstId)
    expect(activePane(switched)?.activeNoteId).toBe('n1')
  })

  test('activating another tab of the same pane changes the note on screen', () => {
    const workspace = withNotes(2)
    const switched = activateTab(workspace, workspace.panes[0]!.id, 'n1')
    expect(switched.panes[0]!.activeNoteId).toBe('n1')
    expect(switched.panes[0]!.notes).toEqual(['n1', 'n2'])
  })

  test('activating the tab already on screen changes nothing', () => {
    const workspace = withTwoPanes()
    expect(activateTab(workspace, workspace.panes[1]!.id, 'n2')).toBe(workspace)
  })

  test('activating a note that is not a tab of the pane changes nothing', () => {
    const workspace = withNotes(2)
    expect(activateTab(workspace, workspace.panes[0]!.id, 'ghost')).toBe(workspace)
  })

  test('activating an unknown pane changes nothing', () => {
    const workspace = withNotes(2)
    expect(activateTab(workspace, 'missing', 'n1')).toBe(workspace)
  })
})

describe('moving tabs', () => {
  test('moving a tab to the right edge births a column there', () => {
    const workspace = withNotes(2)
    const split = moveTabToNewColumn(workspace, workspace.panes[0]!.id, 'n2')

    expect(split.panes).toHaveLength(2)
    expect(split.panes[0]!.notes).toEqual(['n1'])
    expect(split.panes[1]!.notes).toEqual(['n2'])
    expect(split.columns).toHaveLength(2)
    expect(columnIdOf(split, 1)).toBe(split.columns[1]!.id)
    expect(activePane(split)?.notes).toEqual(['n2'])
    expectValidWorkspace(split)
  })

  test('the only tab sent to the right edge leaves an empty pane and opens the column', () => {
    const workspace = withNotes(1)
    const split = moveTabToNewColumn(workspace, workspace.panes[0]!.id, 'n1')

    expect(split.panes).toHaveLength(2)
    expect(split.panes[0]!.notes).toEqual([])
    expect(split.panes[0]!.activeNoteId).toBeNull()
    expect(split.panes[1]!.notes).toEqual(['n1'])
    expect(split.columns).toHaveLength(2)
    expect(columnWidths(split)).toEqual([70, 30])
    expect(split.activePaneId).toBe(split.panes[1]!.id)
    expectValidWorkspace(split)
  })

  test('a floating panel sends its only tab to a new column and closes', () => {
    const floated = floatPane(withNotes(1), 0)
    const panel = floated.panes.find((pane) => pane.placement.kind === 'floating')!
    expect(panel.notes).toEqual(['n1'])
    // The notes area keeps a docked column even while every tab floats.
    expect(floated.columns).toHaveLength(1)

    const split = moveTabToNewColumn(floated, panel.id, 'n1')
    expect(split.panes.some((pane) => pane.placement.kind === 'floating')).toBe(false)
    expect(split.panes).toHaveLength(2)
    expect(split.panes[0]!.notes).toEqual([])
    expect(split.panes[1]!.notes).toEqual(['n1'])
    expect(split.columns).toHaveLength(2)
    expect(columnWidths(split)).toEqual([70, 30])
    expect(columnIdOf(split, 1)).toBe(split.columns[1]!.id)
    expect(split.activePaneId).toBe(split.panes[1]!.id)
    expectValidWorkspace(split)
  })

  test('the new column takes a share and the source gives it up', () => {
    const split = withTwoPanes()
    const total = columnWidths(split).reduce((sum, width) => sum + width, 0)
    expect(total).toBe(100)
    expect(columnWidths(split)[1]).toBe(30)
  })

  test('moving a tab into an occupied column joins that pane and drops the source column', () => {
    const workspace = withTwoPanes()
    const first = workspace.panes[0]!
    const second = workspace.panes[1]!
    const merged = moveTabToPane(workspace, second.id, 'n2', first.id)

    expect(merged.panes).toHaveLength(1)
    expect(merged.panes[0]!.notes).toEqual(['n1', 'n2'])
    expect(merged.panes[0]!.activeNoteId).toBe('n2')
    expect(merged.columns).toHaveLength(1)
    expect(columnWidths(merged)).toEqual([100])
    expectValidWorkspace(merged)
  })

  test('moving a tab that the pane does not hold changes nothing', () => {
    const workspace = withTwoPanes()
    expect(moveTabToNewColumn(workspace, workspace.panes[0]!.id, 'ghost')).toBe(workspace)
  })

  test('moving a tab between panes takes it out of the source', () => {
    let workspace = withNotes(3)
    workspace = moveTabToNewColumn(workspace, workspace.panes[0]!.id, 'n3')
    const first = workspace.panes[0]!
    const second = workspace.panes[1]!
    const moved = moveTabToPane(workspace, first.id, 'n2', second.id)

    expect(moved.panes).toHaveLength(2)
    expect(moved.panes[0]!.notes).toEqual(['n1'])
    expect(moved.panes[1]!.notes).toEqual(['n3', 'n2'])
    expect(activePane(moved)?.notes).toContain('n2')
    expectValidWorkspace(moved)
  })

  test('a tab moved into a crowded pane keeps every note', () => {
    // A move must never close a note.
    const workspace: Workspace = {
      id: 'workspace',
      activePaneId: 'x',
      sidebar: 320,
      columns: [
        { id: 'c1', width: 50 },
        { id: 'c2', width: 50 },
      ],
      updatedAt: 1,
      panes: [
        {
          id: 'x',
          notes: ['a', 'b', 'c', 'd'],
          activeNoteId: 'd',
          placement: { kind: 'column', columnId: 'c1' },
        },
        {
          id: 'y',
          notes: ['z1', 'z2'],
          activeNoteId: 'z1',
          placement: { kind: 'column', columnId: 'c2' },
        },
      ],
    }

    const moved = moveTabToPane(workspace, 'y', 'z1', 'x')

    expect(moved.panes[0]!.notes).toEqual(['a', 'b', 'c', 'd', 'z1'])
    expect(moved.panes[1]!.notes).toEqual(['z2'])
    expectValidWorkspace(moved)
  })

  test('a pane that loses its last tab disappears', () => {
    const workspace = withTwoPanes()
    const first = workspace.panes[0]!
    const second = workspace.panes[1]!
    const moved = moveTabToPane(workspace, first.id, 'n1', second.id)

    expect(moved.panes).toHaveLength(1)
    expect(moved.panes[0]!.notes).toEqual(['n2', 'n1'])
    expect(moved.activePaneId).toBe(second.id)
    expectValidWorkspace(moved)
  })

  test('moving a tab to its own pane changes nothing', () => {
    const workspace = withNotes(2)
    const paneId = workspace.panes[0]!.id
    expect(moveTabToPane(workspace, paneId, 'n1', paneId)).toBe(workspace)
  })

  test('reordering a tab moves it inside its own strip and keeps the front tab', () => {
    const workspace = withNotes(3)
    const paneId = workspace.panes[0]!.id
    const reordered = reorderTab(workspace, paneId, 'n1', 3)

    expect(reordered.panes[0]!.notes).toEqual(['n2', 'n3', 'n1'])
    expect(reordered.panes[0]!.activeNoteId).toBe('n3')
    expectValidWorkspace(reordered)
  })

  test('the insertion index is a boundary in the strip as it stands before the drop', () => {
    const workspace = withNotes(3)
    const paneId = workspace.panes[0]!.id

    expect(reorderTab(workspace, paneId, 'n3', 0).panes[0]!.notes).toEqual(['n3', 'n1', 'n2'])
    expect(reorderTab(workspace, paneId, 'n1', 2).panes[0]!.notes).toEqual(['n2', 'n1', 'n3'])
    expect(reorderTab(workspace, paneId, 'n2', 3).panes[0]!.notes).toEqual(['n1', 'n3', 'n2'])
  })

  test('an insertion index outside the strip is clamped to its ends', () => {
    const workspace = withNotes(3)
    const paneId = workspace.panes[0]!.id

    expect(reorderTab(workspace, paneId, 'n2', -5).panes[0]!.notes).toEqual(['n2', 'n1', 'n3'])
    expect(reorderTab(workspace, paneId, 'n2', 99).panes[0]!.notes).toEqual(['n1', 'n3', 'n2'])
  })

  test('a drop on the tab’s own borders changes nothing', () => {
    const workspace = withNotes(3)
    const paneId = workspace.panes[0]!.id

    expect(reorderTab(workspace, paneId, 'n1', 0)).toBe(workspace)
    expect(reorderTab(workspace, paneId, 'n2', 1)).toBe(workspace)
    expect(reorderTab(workspace, paneId, 'n2', 2)).toBe(workspace)
    expect(reorderTab(workspace, paneId, 'n3', 3)).toBe(workspace)
  })

  test('reordering a tab the pane does not hold changes nothing', () => {
    const workspace = withNotes(2)
    const paneId = workspace.panes[0]!.id
    expect(reorderTab(workspace, paneId, 'ghost', 0)).toBe(workspace)
  })

  test('reordering one strip leaves the other panes alone', () => {
    const workspace = withTwoPanes()
    const first = workspace.panes[0]!
    const reordered = reorderTab(workspace, first.id, 'n1', 1)

    expect(reordered.panes[1]!.notes).toEqual(['n2'])
    expectValidWorkspace(reordered)
  })

  test('a floating pane dropped on a strip joins its tabs and goes away', () => {
    const workspace = withTwoPanes()
    const second = workspace.panes[1]!
    const floated = movePane(workspace, second.id, { kind: 'floating', x: 40, y: 40 })
    const first = floated.panes[0]!
    const panel = floated.panes[1]!
    const grouped = groupPane(floated, panel.id, first.id)

    expect(grouped.panes).toHaveLength(1)
    expect(grouped.panes[0]!.notes).toEqual(['n1', 'n2'])
    expect(grouped.panes[0]!.activeNoteId).toBe('n2')
    expect(grouped.columns).toHaveLength(1)
    expect(columnWidths(grouped)).toEqual([100])
    expectValidWorkspace(grouped)
  })

  test('grouping a docked pane into another drops its column', () => {
    const workspace = withTwoPanes()
    const first = workspace.panes[0]!
    const second = workspace.panes[1]!
    const grouped = groupPane(workspace, second.id, first.id)

    expect(grouped.panes).toHaveLength(1)
    expect(grouped.panes[0]!.notes).toEqual(['n1', 'n2'])
    expect(grouped.columns).toHaveLength(1)
    expectValidWorkspace(grouped)
  })

  test('an empty pane has nothing to group and the workspace stays as it is', () => {
    const workspace = withTwoPanes()
    const first = workspace.panes[0]!
    const second = workspace.panes[1]!
    const emptied: Workspace = {
      ...workspace,
      panes: workspace.panes.map((pane) =>
        pane.id === second.id ? { ...pane, notes: [], activeNoteId: null } : pane,
      ),
    }

    expect(groupPane(emptied, second.id, first.id)).toBe(emptied)
    expect(groupPane(workspace, first.id, first.id)).toBe(workspace)
  })

  test('a tab dropped on another panel floats there and the emptied column goes away', () => {
    const workspace = withTwoPanes()
    const detached = moveTabToFloating(workspace, workspace.panes[0]!.id, 'n1', {
      x: 100,
      y: 80,
    })

    const floating = detached.panes.find((pane) => pane.placement.kind === 'floating')
    expect(floating?.notes).toEqual(['n1'])
    expect(placed(detached, detached.panes.indexOf(floating!))).toMatchObject({
      x: 100,
      y: 80,
      width: 448,
      height: 320,
    })
    expect(detached.panes).toHaveLength(2)
    expect(detached.panes[0]!.notes).toEqual(['n2'])
    expect(detached.columns).toHaveLength(1)
    expect(columnWidths(detached)).toEqual([100])
    expect(detached.activePaneId).toBe(floating!.id)
    expectValidWorkspace(detached)
  })

  test('detaching one tab leaves the rest of its pane in place', () => {
    const workspace = withNotes(2)
    const detached = moveTabToFloating(workspace, workspace.panes[0]!.id, 'n2', {
      x: 40,
      y: 40,
    })

    expect(detached.panes).toHaveLength(2)
    expect(detached.panes[0]!.notes).toEqual(['n1'])
    expect(detached.panes[0]!.placement.kind).toBe('column')
    expect(detached.columns).toHaveLength(1)
    expect(detached.panes[1]!.notes).toEqual(['n2'])
    expect(detached.panes[1]!.placement.kind).toBe('floating')
    expectValidWorkspace(detached)
  })

  test('detaching an unknown tab changes nothing', () => {
    const workspace = withTwoPanes()
    expect(
      moveTabToFloating(workspace, workspace.panes[0]!.id, 'ghost', { x: 10, y: 10 }),
    ).toBe(workspace)
  })
})

describe('deleted notes', () => {
  test('tabs of a deleted note disappear, the rest stay', () => {
    const workspace = withTwoPanes()
    const pruned = pruneMissingNotes(workspace, new Set(['n2']))
    expect(pruned.panes[0]!.notes).toEqual([])
    expect(pruned.panes[0]!.activeNoteId).toBeNull()
    expect(pruned.panes[1]!.notes).toEqual(['n2'])
  })

  test('a deleted active tab falls back to the first remaining tab', () => {
    const workspace = withNotes(2)
    const pruned = pruneMissingNotes(workspace, new Set(['n1']))
    expect(pruned.panes[0]!.notes).toEqual(['n1'])
    expect(pruned.panes[0]!.activeNoteId).toBe('n1')
  })

  test('nothing changes when every note still exists', () => {
    const workspace = withNotes(1)
    expect(pruneMissingNotes(workspace, new Set(['n1']))).toBe(workspace)
  })
})

describe('persisted state repair', () => {
  test('a valid workspace normalizes to itself, timestamp included', () => {
    const workspace = withTwoPanes()
    const reparsed = JSON.parse(JSON.stringify(workspace))
    expect(normalizeWorkspace(reparsed, 9999)).toEqual(workspace)
  })

  test('garbage falls back to a fresh workspace', () => {
    expect(normalizeWorkspace(null).panes).toHaveLength(1)
    expect(normalizeWorkspace({ panes: 'no' }).panes).toHaveLength(1)
  })

  test('a legacy noteId row opens as a single tab', () => {
    const repaired = normalizeWorkspace({ panes: [{ id: 'p1', noteId: 'n1' }], activePaneId: 'p1' })
    expect(repaired.panes[0]!.notes).toEqual(['n1'])
    expect(repaired.panes[0]!.activeNoteId).toBe('n1')
  })

  test('an active tab that is not in the pane falls back to the first tab', () => {
    const repaired = normalizeWorkspace({
      panes: [{ id: 'p1', notes: ['n1', 'n2'], activeNoteId: 'ghost' }],
      activePaneId: 'p1',
    })
    expect(repaired.panes[0]!.activeNoteId).toBe('n1')
  })

  test('duplicate note ids keep only the first occurrence', () => {
    const repaired = normalizeWorkspace({
      panes: [
        { id: 'p1', notes: ['n1'] },
        { id: 'p2', notes: ['n1'] },
      ],
      activePaneId: 'p2',
    })
    expect(repaired.panes.map((pane) => pane.notes)).toEqual([['n1'], []])
  })

  test('duplicate pane ids and unknown active panes are repaired', () => {
    const repaired = normalizeWorkspace({
      panes: [
        { id: 'p1', noteId: 'n1' },
        { id: 'p1', noteId: 'n2' },
      ],
      activePaneId: 'nope',
    })
    expect(repaired.panes).toHaveLength(1)
    expect(repaired.activePaneId).toBe('p1')
  })

  test('a repaired workspace never has duplicate notes', () => {
    const repaired = normalizeWorkspace({
      panes: [
        { id: 'p1', noteId: 'n1' },
        { id: 'p2', noteId: 'n1' },
        { id: 'p3', noteId: 'n1' },
      ],
      activePaneId: 'p1',
    })
    expectNoDuplicateNotes(repaired)
  })

  test('the sidebar width is repaired to its usable band', () => {
    const saved = (sidebar: unknown) =>
      normalizeWorkspace({ panes: [{ id: 'p1', noteId: 'n1' }], sidebar }).sidebar

    expect(saved(420)).toBe(420)
    expect(saved(10)).toBe(300)
    expect(saved(10_000)).toBe(720)
    expect(saved('wide')).toBe(320)
    expect(saved(undefined)).toBe(320)
    expect(normalizeWorkspace(null).sidebar).toBe(320)
  })
})

describe('column placement', () => {
  test('a fresh workspace puts its pane in its one column', () => {
    const workspace = createWorkspace()
    expect(placed(workspace, 0)).toEqual({
      kind: 'column',
      columnId: workspace.columns[0]!.id,
    })
  })

  test('a tab moved to the right edge births the second pane there', () => {
    const workspace = withTwoPanes()
    expect(columnIdOf(workspace, 1)).toBe(workspace.columns[1]!.id)
  })

  test('dropping a panel on an occupied column trades their places', () => {
    const workspace = withTwoPanes()
    const second = workspace.panes[1]!
    const firstColumn = workspace.columns[0]!.id
    const secondColumn = workspace.columns[1]!.id
    const moved = movePane(workspace, second.id, { kind: 'column', columnId: firstColumn })

    expect(columnIdOf(moved, 0)).toBe(secondColumn)
    expect(columnIdOf(moved, 1)).toBe(firstColumn)
    expect(moved.columns).toBe(workspace.columns)
  })

  test('a floating panel landing in a column leaves the occupant where it floated', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const columnId = workspace.columns[0]!.id
    const moved = movePane(workspace, workspace.panes[1]!.id, {
      kind: 'column',
      columnId,
    })

    expect(placed(moved, 0)).toEqual({
      kind: 'floating',
      x: 24,
      y: 24,
      z: 1,
      width: 448,
      height: 320,
    })
    expect(placed(moved, 1)).toEqual({ kind: 'column', columnId })
    expectNoDuplicateNotes(moved)
  })

  test('floating a panel brings it in front of the others', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const moved = movePane(workspace, workspace.panes[0]!.id, {
      kind: 'floating',
      x: 100,
      y: 120,
    })

    expect(placed(moved, 0)).toEqual({
      kind: 'floating',
      x: 100,
      y: 120,
      z: 2,
      width: 448,
      height: 320,
    })
    expect(placed(moved, 1)).toMatchObject({ kind: 'floating', z: 1 })
    // The first pane's column was the last docked one, so an empty docked pane
    // takes its place instead of leaving the notes area with no column.
    expect(moved.columns).toHaveLength(1)
    expect(columnWidths(moved)).toEqual([100])
    const docked = moved.panes.filter((pane) => pane.placement.kind === 'column')
    expect(docked).toHaveLength(1)
    expect(docked[0]!.notes).toEqual([])
    expectValidWorkspace(moved)
  })

  test('moving a panel to the column it already fills changes nothing', () => {
    const workspace = withNotes(1)
    const columnId = workspace.columns[0]!.id
    expect(movePane(workspace, workspace.panes[0]!.id, { kind: 'column', columnId })).toBe(
      workspace,
    )
  })

  test('moving an unknown pane changes nothing', () => {
    const workspace = withNotes(1)
    expect(
      movePane(workspace, 'missing', {
        kind: 'column',
        columnId: workspace.columns[0]!.id,
      }),
    ).toBe(workspace)
  })

  test('moving a panel to an unknown column changes nothing', () => {
    const workspace = withNotes(1)
    expect(
      movePane(workspace, workspace.panes[0]!.id, {
        kind: 'column',
        columnId: 'ghost',
      }),
    ).toBe(workspace)
  })
})

describe('the main pane', () => {
  test('is the pane of the first docked column', () => {
    const workspace = withTwoPanes()
    expect(mainPane(workspace)?.id).toBe(workspace.panes[0]!.id)
  })

  test('pinning the second pane’s tab merges it into the first', () => {
    const workspace = withTwoPanes()
    const second = workspace.panes[1]!
    const pinned = moveTabToMainPane(workspace, second.id, 'n2')

    expect(pinned.panes).toHaveLength(1)
    expect(pinned.panes[0]!.notes).toEqual(['n1', 'n2'])
    expect(pinned.panes[0]!.activeNoteId).toBe('n2')
    expect(pinned.columns).toHaveLength(1)
    expectValidWorkspace(pinned)
  })

  test('pinning a floating tab returns it to the main pane and closes the panel', () => {
    const workspace = withTwoPanes()
    const second = workspace.panes[1]!
    const floated = movePane(workspace, second.id, { kind: 'floating', x: 24, y: 24 })
    const panel = floated.panes[1]!
    const pinned = moveTabToMainPane(floated, panel.id, 'n2')

    expect(pinned.panes).toHaveLength(1)
    expect(pinned.panes[0]!.notes).toEqual(['n1', 'n2'])
    expect(pinned.panes.some((pane) => pane.placement.kind === 'floating')).toBe(false)
    expect(pinned.columns).toHaveLength(1)
    expectValidWorkspace(pinned)
  })

  test('a tab already in the main pane returns the same workspace', () => {
    const workspace = withTwoPanes()
    const first = workspace.panes[0]!
    expect(moveTabToMainPane(workspace, first.id, 'n1')).toBe(workspace)
  })

  test('a main pane exists even when every tab floats', () => {
    const workspace = floatPane(withNotes(1), 0)
    const main = mainPane(workspace)

    expect(main).toBeDefined()
    expect(main!.placement.kind).toBe('column')
    expect(main!.notes).toEqual([])
    expect(workspace.columns).toHaveLength(1)

    const panel = workspace.panes.find((pane) => pane.placement.kind === 'floating')!
    const pinned = moveTabToMainPane(workspace, panel.id, 'n1')
    expect(pinned.panes.some((pane) => pane.placement.kind === 'floating')).toBe(false)
    expect(mainPane(pinned)!.notes).toEqual(['n1'])
    expectValidWorkspace(pinned)
  })
})

describe('persisted placement', () => {
  test('a valid workspace keeps its placements through a round trip', () => {
    const workspace = withTwoPanes()
    const reparsed = JSON.parse(JSON.stringify(workspace))
    expect(normalizeWorkspace(reparsed, 9999)).toEqual(workspace)
  })

  test('two panels claiming one column: the second takes the free one', () => {
    const repaired = savedTwoColumns(undefined)
    expect(repaired.panes).toHaveLength(2)
    expect(columnIdOf(repaired, 0)).toBe(repaired.columns[0]!.id)
    expect(columnIdOf(repaired, 1)).toBe(repaired.columns[1]!.id)
  })

  test('a panel with an unknown slot falls back to a free column', () => {
    const repaired = normalizeWorkspace({
      panes: [{ id: 'p1', notes: ['n1'], placement: { kind: 'slot', slot: 'ghost' } }],
      activePaneId: 'p1',
    })

    expect(columnIdOf(repaired, 0)).toBe(repaired.columns[0]!.id)
  })

  test('panes past the columns fold into tabs of the working one', () => {
    const repaired = normalizeWorkspace({
      panes: [
        { id: 'p1', noteId: 'n1' },
        { id: 'p2', noteId: 'n2' },
        { id: 'p3', noteId: 'n3' },
        { id: 'p4', noteId: 'n4' },
      ],
      activePaneId: 'p1',
      columns: [50, 50],
    })

    expect(repaired.panes).toHaveLength(2)
    expect(repaired.columns).toHaveLength(2)
    expect(repaired.panes.map((pane) => pane.notes)).toEqual([
      ['n1', 'n3', 'n4'],
      ['n2'],
    ])
    expect(repaired.panes[0]!.activeNoteId).toBe('n1')
  })

  test('a fold keeps every note and gives the working column the active one', () => {
    const repaired = normalizeWorkspace({
      panes: [
        { id: 'p1', noteId: 'n1', placement: { kind: 'slot', slot: 'center' } },
        { id: 'p2', noteId: 'n2', placement: { kind: 'slot', slot: 'right' } },
        { id: 'p3', noteId: 'n3', placement: { kind: 'slot', slot: 'left' } },
      ],
      activePaneId: 'p3',
      columns: [20, 55, 25],
    })

    expect(repaired.panes.map((pane) => pane.notes)).toEqual([['n1', 'n3'], ['n2']])
    expect(repaired.activePaneId).toBe('p1')
    expect(repaired.panes[0]!.activeNoteId).toBe('n3')
    expect(columnWidths(repaired)).toEqual([69, 31])
  })

  test('an empty declared column is dropped and the rest fill the area', () => {
    const repaired = normalizeWorkspace({
      panes: [{ id: 'p1', noteId: 'n1', placement: { kind: 'slot', slot: 'center' } }],
      columns: [65, 35],
      activePaneId: 'p1',
    })

    expect(repaired.columns).toHaveLength(1)
    expect(columnWidths(repaired)).toEqual([100])
  })

  test('floating geometry that is not finite becomes a cascade position', () => {
    const repaired = normalizeWorkspace({
      panes: [
        { id: 'p1', noteId: 'n1', placement: { kind: 'slot', slot: 'center' } },
        { id: 'p2', noteId: 'n2', placement: { kind: 'floating', x: 'far', y: null } },
      ],
      activePaneId: 'p1',
    })

    expect(placed(repaired, 1)).toEqual({
      kind: 'floating',
      x: 24,
      y: 24,
      z: 1,
      width: 448,
      height: 320,
    })
  })

  test('duplicate stacking orders are repaired', () => {
    const repaired = normalizeWorkspace({
      panes: [
        { id: 'p1', noteId: 'n1', placement: { kind: 'floating', x: 10, y: 10, z: 3 } },
        { id: 'p2', noteId: 'n2', placement: { kind: 'floating', x: 20, y: 20, z: 3 } },
      ],
      activePaneId: 'p1',
    })

    expect(placed(repaired, 0)).toEqual({
      kind: 'floating',
      x: 10,
      y: 10,
      z: 3,
      width: 448,
      height: 320,
    })
    expect(placed(repaired, 1)).toEqual({
      kind: 'floating',
      x: 20,
      y: 20,
      z: 4,
      width: 448,
      height: 320,
    })
  })
})

describe('no orphan state', () => {
  test('closing a floating pane leaves the columns untouched', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    expect(columnWidths(workspace)).toEqual([100])

    const closed = closePane(workspace, workspace.panes[1]!.id)
    expect(closed.panes).toHaveLength(1)
    expect(closed.columns).toHaveLength(1)
    expect(columnWidths(closed)).toEqual([100])
    expectValidWorkspace(closed)
  })

  test('closing the last tab of a floating pane closes the pane', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const floating = workspace.panes[1]!
    const closed = closeTab(workspace, floating.id, 'n2')

    expect(closed.panes).toHaveLength(1)
    expect(closed.panes[0]!.placement.kind).toBe('column')
    expect(closed.columns).toHaveLength(1)
    expect(columnWidths(closed)).toEqual([100])
    expectValidWorkspace(closed)
  })

  test('a detach and a regroup leave one column and one pane', () => {
    const workspace = withTwoPanes()
    const first = workspace.panes[0]!
    const second = workspace.panes[1]!
    const detached = moveTabToFloating(workspace, first.id, 'n1', { x: 10, y: 10 })
    const floating = detached.panes.find((pane) => pane.placement.kind === 'floating')!
    const regrouped = moveTabToPane(detached, floating.id, 'n1', second.id)

    expect(regrouped.panes).toHaveLength(1)
    expect(regrouped.columns).toHaveLength(1)
    expect(columnWidths(regrouped)).toEqual([100])
    expect(openNotes(regrouped)).toEqual(['n2', 'n1'])
    expectValidWorkspace(regrouped)
  })
})

describe('docking a floating panel', () => {
  test('docks as a new column after the target and keeps the target', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const floating = workspace.panes[1]!
    const target = workspace.columns[0]!.id
    const docked = dockPane(workspace, floating.id, target)

    expect(docked.panes).toHaveLength(2)
    expect(docked.columns).toHaveLength(2)
    expect(columnIdOf(docked, 0)).toBe(target)
    expect(columnIdOf(docked, 1)).toBe(docked.columns[1]!.id)
    expect(docked.panes[1]!.lastFloat).toEqual({ width: 448, height: 320 })
    expect(docked.activePaneId).toBe(floating.id)
    expectValidWorkspace(docked)
  })

  test('docks at the end when the drop names no target column', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const floating = workspace.panes[1]!
    expect(workspace.columns).toHaveLength(1)

    const docked = dockPane(workspace, floating.id, null)
    expect(docked.columns).toHaveLength(2)
    expect(columnWidths(docked)).toEqual([70, 30])
    expect(columnIdOf(docked, 0)).toBe(workspace.columns[0]!.id)
    expect(columnIdOf(docked, 1)).toBe(docked.columns[1]!.id)
    expect(docked.panes[1]!.notes).toEqual(['n2'])
    expectValidWorkspace(docked)
  })

  test('docking onto a column whose pane is empty fills that pane instead of opening another', () => {
    const single = withNotes(1)
    let workspace = moveTabToNewColumn(single, single.panes[0]!.id, 'n1')
    workspace = openNoteIn(workspace, workspace.panes[1]!.id, 'n3')
    const targetColumn = columnIdOf(workspace, 0)!
    const detached = moveTabToFloating(workspace, workspace.panes[1]!.id, 'n3', { x: 10, y: 10 })
    const floating = detached.panes.find((pane) => pane.placement.kind === 'floating')!

    const docked = dockPane(detached, floating.id, targetColumn)

    expect(docked.columns).toHaveLength(2)
    expect(columnWidths(docked)).toEqual(columnWidths(workspace))
    expect(docked.panes).toHaveLength(2)
    const filled = docked.panes.find(
      (pane) => pane.placement.kind === 'column' && pane.placement.columnId === targetColumn,
    )!
    expect(filled.notes).toEqual(['n3'])
    expect(docked.activePaneId).toBe(filled.id)
    expect(docked.panes.map((pane) => pane.id)).not.toContain(floating.id)
    expectValidWorkspace(docked)
  })

  test('an empty floating panel docked on an empty column just goes away', () => {
    const single = withNotes(1)
    const split = moveTabToNewColumn(single, single.panes[0]!.id, 'n1')
    const floated = floatPane(split, 1)
    const floating = floated.panes[1]!
    // A persisted row can still hand the model an empty floating panel; closing
    // a tab no longer leaves one.
    const workspace: Workspace = {
      ...floated,
      panes: floated.panes.map((pane) =>
        pane.id === floating.id ? { ...pane, notes: [], activeNoteId: null } : pane,
      ),
    }
    const target = columnIdOf(workspace, 0)!

    const docked = dockPane(workspace, floating.id, target)

    expect(docked.panes).toHaveLength(1)
    expect(docked.panes[0]!.notes).toEqual([])
    expect(docked.columns).toHaveLength(1)
    expectValidWorkspace(docked)
  })

  test('a docked or unknown pane cannot dock, and a full layout refuses', () => {
    const docked = withNotes(1)
    expect(dockPane(docked, docked.panes[0]!.id, null)).toBe(docked)
    expect(dockPane(docked, 'missing', null)).toBe(docked)

    const columns = [
      { id: 'c1', width: 17 },
      { id: 'c2', width: 17 },
      { id: 'c3', width: 17 },
      { id: 'c4', width: 17 },
      { id: 'c5', width: 16 },
      { id: 'c6', width: 16 },
    ]
    const full: Workspace = {
      id: 'workspace',
      activePaneId: 'p1',
      sidebar: 320,
      updatedAt: 1,
      columns,
      panes: [
        ...columns.map((column, index) => ({
          id: `p${index + 1}`,
          notes: [],
          activeNoteId: null,
          placement: { kind: 'column' as const, columnId: column.id },
        })),
        {
          id: 'floating',
          notes: ['n1'],
          activeNoteId: 'n1',
          placement: { kind: 'floating' as const, x: 10, y: 10, z: 1, width: 448, height: 320 },
        },
      ],
    }
    expect(dockPane(full, 'floating', null)).toBe(full)
  })

  test('docking a minimized panel drops the flag and keeps its stored size', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const floating = workspace.panes[1]!
    const minimized = minimizeFloating(workspace, floating.id, { x: 24, y: 24 })
    const docked = dockPane(minimized, floating.id, workspace.columns[0]!.id)

    expect(docked.panes[1]!.placement).toEqual({
      kind: 'column',
      columnId: docked.columns[1]!.id,
    })
    expect(docked.panes[1]!.lastFloat).toEqual({ width: 448, height: 320 })
    expectValidWorkspace(docked)
  })
})

describe('minimized floating panels', () => {
  const viewport = { width: 1200, height: 800 }
  const float = (x: number, y: number, z = 1, width = 448, height = 320) =>
    ({ kind: 'floating' as const, x, y, z, width, height })
  const floating = (workspace: Workspace, index: number): FloatingPlacement => {
    const placement = placed(workspace, index)
    if (!placement || placement.kind !== 'floating') throw new Error('the pane must be floating')
    return placement
  }

  test('minimizing keeps the stored size and restoring removes the flag', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    const minimized = minimizeFloating(workspace, pane.id, { x: 24, y: 24 })

    expect(placed(minimized, 1)).toMatchObject({
      kind: 'floating',
      minimized: true,
      width: 448,
      height: 320,
    })

    const restored = restoreFloating(minimized, pane.id, { x: 24, y: 24 })
    expect(placed(restored, 1)).not.toHaveProperty('minimized')
    expect(placed(restored, 1)).toMatchObject({ width: 448, height: 320 })
  })

  test('the same collapse twice changes nothing', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    const minimized = minimizeFloating(workspace, pane.id, { x: 24, y: 24 })
    expect(minimizeFloating(minimized, pane.id, { x: 24, y: 24 })).toBe(minimized)
  })

  test('a docked pane cannot be minimized', () => {
    const workspace = withNotes(1)
    expect(
      minimizeFloating(workspace, workspace.panes[0]!.id, { x: 10, y: 10 }),
    ).toBe(workspace)
  })

  test('moving a minimized panel keeps its flag', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    const minimized = minimizeFloating(workspace, pane.id, { x: 24, y: 24 })
    const moved = movePane(minimized, pane.id, { kind: 'floating', x: 60, y: 60 })

    expect(placed(moved, 1)).toMatchObject({ minimized: true, x: 60, y: 60 })
  })

  test('the minimized flag round-trips through the persisted row', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const minimized = minimizeFloating(workspace, workspace.panes[1]!.id, { x: 24, y: 24 })
    const reparsed = JSON.parse(JSON.stringify(minimized))

    expect(normalizeWorkspace(reparsed, 9999)).toEqual(minimized)
  })

  test('a row that still carries the old bar place reads as if it were absent', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const row = JSON.parse(JSON.stringify(workspace))
    row.panes[1].placement.minimizedAt = { x: 24, y: 752 }

    expect(normalizeWorkspace(row, 9999)).toEqual(workspace)
  })

  test('restoring writes the place the clamp allows, so the panel grows upward', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    // The bar rests on the bottom edge: its own 48px are what the clamp reserved.
    const bottom = minimizeFloating(workspace, pane.id, {
      x: 24,
      y: viewport.height - MINIMIZED_FLOAT_HEIGHT,
    })
    const rest = movePane(bottom, pane.id, {
      kind: 'floating',
      x: 24,
      y: viewport.height - MINIMIZED_FLOAT_HEIGHT,
    })
    const bar = floating(rest, 1)
    const fitted = clampFloating(floatingBox({ ...bar, minimized: false }, viewport), viewport)

    const restored = restoreFloating(rest, pane.id, { x: fitted.x, y: fitted.y })
    expect(placed(restored, 1)).toMatchObject({
      kind: 'floating',
      x: 24,
      y: viewport.height - 320,
      width: 448,
      height: 320,
    })
    expect(placed(restored, 1)).not.toHaveProperty('minimized')
    expectValidWorkspace(restored)
  })

  test('restoring where the panel already rests writes nothing', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    expect(restoreFloating(workspace, pane.id, { x: 24, y: 24 })).toBe(workspace)
  })

  test('collapsing a panel resting on the floor keeps the bottom edge', () => {
    // Bottom 480 + 320 = 800: the panel is parked on the floor.
    expect(collapseFloating(float(700, 480), viewport)).toEqual({
      x: 700,
      y: viewport.height - MINIMIZED_FLOAT_HEIGHT,
    })
  })

  test('collapsing a panel in mid-air keeps its top edge', () => {
    expect(collapseFloating(float(700, 120), viewport)).toEqual({ x: 700, y: 120 })
  })

  test('a panel saved past the floor collapses where it is painted', () => {
    expect(collapseFloating(float(700, 5000), viewport)).toEqual({
      x: 700,
      y: viewport.height - MINIMIZED_FLOAT_HEIGHT,
    })
  })

  test('a panel taller than the viewport collapses onto the floor', () => {
    expect(collapseFloating(float(24, 0, 1, 448, 900), viewport)).toEqual({
      x: 24,
      y: viewport.height - MINIMIZED_FLOAT_HEIGHT,
    })
  })

  test('a panel wider than the viewport collapses at the left edge', () => {
    expect(collapseFloating(float(400, 480, 1, 2000, 320), viewport)).toEqual({
      x: 0,
      y: viewport.height - MINIMIZED_FLOAT_HEIGHT,
    })
  })

  test('collapsing a bar that rests on the floor is a fixed point', () => {
    const bar = { ...float(700, viewport.height - MINIMIZED_FLOAT_HEIGHT), minimized: true }
    expect(collapseFloating(bar, viewport)).toEqual({
      x: 700,
      y: viewport.height - MINIMIZED_FLOAT_HEIGHT,
    })
  })

  test('a viewport shorter than the bar pins it to the top', () => {
    expect(collapseFloating(float(10, 10), { width: 120, height: 30 })).toEqual({ x: 0, y: 0 })
  })

  test('a bar on the floor grows upward and collapses back onto it', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    const floor = { x: 700, y: viewport.height - MINIMIZED_FLOAT_HEIGHT }
    const minimized = minimizeFloating(workspace, pane.id, floor)
    const bar = floating(minimized, 1)
    const fitted = clampFloating(floatingBox({ ...bar, minimized: false }, viewport), viewport)

    const restored = restoreFloating(minimized, pane.id, { x: fitted.x, y: fitted.y })
    expect(placed(restored, 1)).toMatchObject({ y: viewport.height - 320 })
    expect(collapseFloating(floating(restored, 1), viewport)).toEqual(floor)
  })

  test('a viewport that grows keeps the restored panel where it is and collapses it there', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    const floor = { x: 700, y: viewport.height - MINIMIZED_FLOAT_HEIGHT }
    const minimized = minimizeFloating(workspace, pane.id, floor)
    const bar = floating(minimized, 1)
    const fitted = clampFloating(floatingBox({ ...bar, minimized: false }, viewport), viewport)
    const restored = restoreFloating(minimized, pane.id, { x: fitted.x, y: fitted.y })

    // The panel now floats 480..800 inside a 1000px viewport: mid-air, so the
    // bar keeps its header and never jumps back to the remembered floor.
    const taller = { width: 1200, height: 1000 }
    expect(collapseFloating(floating(restored, 1), taller)).toEqual({ x: 700, y: 480 })
  })

  test('a docked pane cannot be restored', () => {
    const workspace = withNotes(1)
    expect(restoreFloating(workspace, workspace.panes[0]!.id, { x: 10, y: 10 })).toBe(workspace)
  })
})

describe('floating bounds', () => {
  const viewport = { width: 1200, height: 800 }
  const float = (x: number, y: number, z = 1, width = 448, height = 320) =>
    ({ kind: 'floating' as const, x, y, z, width, height })

  test('a floating panel already inside the viewport keeps its place', () => {
    const placement = float(200, 120, 3)
    expect(clampFloating(placement, viewport)).toEqual(placement)
  })

  test('a panel is pulled back from the left and top edges', () => {
    expect(clampFloating(float(-300, -80, 2), viewport)).toEqual(float(0, 0, 2))
  })

  test('the right and bottom edges stay on screen', () => {
    expect(clampFloating(float(5000, 5000), viewport)).toEqual(
      float(viewport.width - 448, viewport.height - 320),
    )
  })

  test('the clamp uses the size the panel carries', () => {
    expect(clampFloating(float(5000, 5000, 1, 640, 400), viewport)).toEqual(
      float(viewport.width - 640, viewport.height - 400, 1, 640, 400),
    )
  })

  test('a viewport smaller than the panel pins it to the top, header reachable', () => {
    expect(clampFloating(float(100, 100), { width: 300, height: 200 })).toEqual(
      float(0, 0),
    )
  })

  test('a minimized panel is its header bar, not the size it stores', () => {
    const bar = floatingBox({ ...float(0, 0), minimized: true }, viewport)
    expect(bar).toMatchObject({ width: 448, height: MINIMIZED_FLOAT_HEIGHT })
  })

  test('a minimized panel reaches the bottom edge, since only its bar is reserved', () => {
    const bar = clampFloating(
      floatingBox({ ...float(24, 5000), minimized: true }, viewport),
      viewport,
    )
    expect(bar.y).toBe(viewport.height - MINIMIZED_FLOAT_HEIGHT)
  })
})

describe('floating size', () => {
  test('a floating panel is created with the default size', () => {
    const placement = placed(floatPane(withTwoPanes(), 1), 1)
    expect(placement).toMatchObject({ width: 448, height: 320 })
  })

  test('resizing keeps the position and the stacking order', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const resized = resizeFloating(workspace, workspace.panes[1]!.id, {
      width: 600,
      height: 420,
    })

    expect(placed(resized, 1)).toEqual({
      kind: 'floating',
      x: 24,
      y: 24,
      z: 1,
      width: 600,
      height: 420,
    })
  })

  test('a panel cannot be resized below the minimum', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const resized = resizeFloating(workspace, workspace.panes[1]!.id, {
      width: 10,
      height: 10,
    })
    expect(placed(resized, 1)).toMatchObject({ width: MIN_FLOAT.width, height: MIN_FLOAT.height })
  })

  test('a columned panel is not resizable', () => {
    const workspace = withNotes(1)
    expect(
      resizeFloating(workspace, workspace.panes[0]!.id, { width: 600, height: 420 }),
    ).toBe(workspace)
  })

  test('a size that does not change returns the same workspace', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    expect(
      resizeFloating(workspace, pane.id, {
        width: pane.placement.kind === 'floating' ? pane.placement.width : 0,
        height: pane.placement.kind === 'floating' ? pane.placement.height : 0,
      }),
    ).toBe(workspace)
  })

  test('a layout saved before the size existed gets the default one', () => {
    const repaired = normalizeWorkspace({
      panes: [
        { id: 'p1', noteId: 'n1', placement: { kind: 'floating', x: 10, y: 20, z: 2 } },
      ],
      activePaneId: 'p1',
    })
    expect(placed(repaired, 0)).toEqual({
      kind: 'floating',
      x: 10,
      y: 20,
      z: 2,
      width: 448,
      height: 320,
    })
  })

  test('a saved size below the minimum is raised', () => {
    const repaired = normalizeWorkspace({
      panes: [
        {
          id: 'p1',
          noteId: 'n1',
          placement: { kind: 'floating', x: 10, y: 20, z: 2, width: 40, height: 40 },
        },
      ],
      activePaneId: 'p1',
    })
    expect(placed(repaired, 0)).toMatchObject({
      width: MIN_FLOAT.width,
      height: MIN_FLOAT.height,
    })
  })
})

describe('column sizes', () => {
  test('a fresh workspace has one column filling the area', () => {
    expect(columnWidths(createWorkspace())).toEqual([100])
  })

  test('moving the splitter keeps the total at 100', () => {
    const workspace = withTwoPanes()
    expect(columnWidths(setSplitter(workspace, 0, 40))).toEqual([40, 60])
  })

  test('a splitter stops at the smallest column on both sides', () => {
    const workspace = withTwoPanes()
    expect(columnWidths(setSplitter(workspace, 0, 99))).toEqual([84, MIN_COLUMN])
    expect(columnWidths(setSplitter(workspace, 0, -40))).toEqual([MIN_COLUMN, 84])
  })

  test('splitColumns clamps a position between the minimum and its complement', () => {
    const columns = withTwoPanes().columns
    expect(widthsOf(splitColumns(columns, 0, 99))).toEqual([84, MIN_COLUMN])
    expect(widthsOf(splitColumns(columns, 0, 0))).toEqual([MIN_COLUMN, 84])
  })

  test('a splitter moves only its own two neighbours', () => {
    let workspace = withNotes(4)
    workspace = moveTabToNewColumn(workspace, workspace.panes[0]!.id, 'n4')
    workspace = moveTabToNewColumn(workspace, workspace.panes[0]!.id, 'n3')
    expect(columnWidths(workspace)).toEqual([49, 21, 30])

    const moved = setSplitter(workspace, 1, 80)
    expect(columnWidths(moved)[0]).toBe(49)
    expect(columnWidths(moved)[1]).toBe(31)
    expect(columnWidths(moved)[2]).toBe(20)
  })

  test('a splitter that does not move changes nothing', () => {
    const workspace = withTwoPanes()
    expect(setSplitter(workspace, 0, 70)).toBe(workspace)
  })

  test('a position that is not a number changes nothing', () => {
    const workspace = withTwoPanes()
    expect(setSplitter(workspace, 0, Number.NaN)).toBe(workspace)
  })

  test('a handle outside the columns changes nothing', () => {
    const workspace = withTwoPanes()
    expect(setSplitter(workspace, 5, 40)).toBe(workspace)
    expect(setSplitter(workspace, -1, 40)).toBe(workspace)
  })
})

describe('persisted columns', () => {
  test('a persisted three-column layout drops the old left column and rescales', () => {
    expect(columnWidths(savedTwoColumns([20, 55, 25]))).toEqual([69, 31])
  })

  test('valid columns keep their value', () => {
    expect(columnWidths(savedTwoColumns([60, 40]))).toEqual([60, 40])
  })

  test('garbage falls back to the legacy pair', () => {
    expect(columnWidths(savedTwoColumns(null))).toEqual([65, 35])
    expect(columnWidths(savedTwoColumns('wide'))).toEqual([65, 35])
    expect(columnWidths(savedTwoColumns([10, 'wide', 10]))).toEqual([65, 35])
    expect(columnWidths(savedTwoColumns([1, 2, 3, 4]))).toEqual([65, 35])
  })

  test('columns that do not add up are rescaled to 100', () => {
    expect(columnWidths(savedTwoColumns([50, 100]))).toEqual([33, 67])
  })

  test('columns below the minimum are raised and the widest gives way', () => {
    expect(columnWidths(savedTwoColumns([1, 200]))).toEqual([MIN_COLUMN, 84])
  })

  test('a huge column gives way to the minimum instead of discarding the layout', () => {
    expect(columnWidths(savedTwoColumns([400, 10]))).toEqual([84, MIN_COLUMN])
  })

  test('a sum that overflows falls back to an even pair instead of NaN', () => {
    expect(columnWidths(savedTwoColumns([1e308, 1e308]))).toEqual([50, 50])
  })

  test('repairing columns twice changes nothing', () => {
    const once = savedTwoColumns([18, 61, 21])
    const twice = normalizeWorkspace(JSON.parse(JSON.stringify(once)))
    expect(columnWidths(twice)).toEqual(columnWidths(once))
  })

  test('a saved column list keeps its ids through a round trip', () => {
    const workspace = savedTwoColumns([60, 40])
    const reparsed = JSON.parse(JSON.stringify(workspace))
    expect(normalizeWorkspace(reparsed)).toEqual(workspace)
  })
})

describe('legacy slots', () => {
  test('a saved main or aside slot opens in the first two columns', () => {
    const repaired = normalizeWorkspace({
      panes: [
        { id: 'p1', noteId: 'n1', placement: { kind: 'slot', slot: 'main' } },
        { id: 'p2', noteId: 'n2', placement: { kind: 'slot', slot: 'aside' } },
      ],
      columns: [65, 35],
      activePaneId: 'p1',
    })

    expect(columnIdOf(repaired, 0)).toBe(repaired.columns[0]!.id)
    expect(columnIdOf(repaired, 1)).toBe(repaired.columns[1]!.id)
  })
})

describe('floating size guards', () => {
  test('a size that is not a number changes nothing', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    for (const size of [
      { width: Number.NaN, height: 300 },
      { width: 600, height: Number.POSITIVE_INFINITY },
    ]) {
      expect(resizeFloating(workspace, pane.id, size)).toBe(workspace)
    }
  })
})

describe('remembered floating size', () => {
  test('a panel that never floated takes the default size', () => {
    const workspace = withNotes(1)
    const floated = movePane(workspace, workspace.panes[0]!.id, {
      kind: 'floating',
      x: 40,
      y: 40,
    })
    expect(placed(floated, 0)).toMatchObject({ width: 448, height: 320 })
  })

  test('a floating panel remembers the size it grew to', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    const resized = resizeFloating(workspace, pane.id, { width: 600, height: 420 })

    expect(resized.panes[1]!.lastFloat).toEqual({ width: 600, height: 420 })
  })

  test('leaving the floating state keeps the size for next time', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    const resized = resizeFloating(workspace, pane.id, { width: 600, height: 420 })
    const columnId = resized.columns[0]!.id
    const columned = movePane(resized, pane.id, { kind: 'column', columnId })

    expect(columned.panes[1]!.lastFloat).toEqual({ width: 600, height: 420 })

    const floated = movePane(columned, pane.id, { kind: 'floating', x: 40, y: 40 })
    expect(placed(floated, 1)).toMatchObject({ width: 600, height: 420 })
  })

  test('a persisted remembered size round-trips', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const resized = resizeFloating(workspace, workspace.panes[1]!.id, {
      width: 640,
      height: 400,
    })
    const reparsed = JSON.parse(JSON.stringify(resized))

    expect(normalizeWorkspace(reparsed, 9999)).toEqual(resized)
  })

  test('a remembered size that is not a number is dropped', () => {
    const repaired = normalizeWorkspace({
      panes: [
        {
          id: 'p1',
          noteId: 'n1',
          placement: { kind: 'slot', slot: 'center' },
          lastFloat: { width: Number.NaN, height: 400 },
        },
      ],
      activePaneId: 'p1',
    })

    expect(repaired.panes[0]!.lastFloat).toBeUndefined()
  })

  test('a remembered size below the minimum is raised', () => {
    const repaired = normalizeWorkspace({
      panes: [
        {
          id: 'p1',
          noteId: 'n1',
          placement: { kind: 'slot', slot: 'center' },
          lastFloat: { width: 10, height: 10 },
        },
      ],
      activePaneId: 'p1',
    })

    expect(repaired.panes[0]!.lastFloat).toEqual({ width: 260, height: 200 })
  })
})

describe('the notes area always keeps one docked column', () => {
  const open = () => {
    const workspace = openNote(createWorkspace(1), 'n1', 2)
    return { workspace, paneId: workspace.panes[0]!.id }
  }

  test('floating the last tab of the only pane leaves an empty docked pane behind', () => {
    const { workspace, paneId } = open()
    const next = moveTabToFloating(workspace, paneId, 'n1', { x: 40, y: 60 }, 3)

    expect(next.columns).toHaveLength(1)
    const docked = next.panes.filter((pane) => pane.placement.kind === 'column')
    expect(docked).toHaveLength(1)
    expect(docked[0]!.notes).toEqual([])
    expect(next.panes.find((pane) => pane.placement.kind === 'floating')!.notes).toEqual(['n1'])
  })

  test('closing the last docked pane while a panel floats brings a docked pane back', () => {
    const { workspace, paneId } = open()
    const floated = moveTabToFloating(workspace, paneId, 'n1', { x: 40, y: 60 }, 3)
    const dockedId = floated.panes.find((pane) => pane.placement.kind === 'column')!.id
    const next = closePane(floated, dockedId, 4)

    expect(next.columns).toHaveLength(1)
    expect(next.panes).toHaveLength(2)
    expect(next.panes.some((pane) => pane.placement.kind === 'floating')).toBe(true)
  })

  test('a saved workspace with no docked column is repaired on load', () => {
    const { workspace, paneId } = open()
    const floated = moveTabToFloating(workspace, paneId, 'n1', { x: 40, y: 60 }, 3)
    // The row an older build could have persisted: only floating panes.
    const saved = { ...floated, columns: [] as typeof floated.columns }
    const repaired = normalizeWorkspace(saved, 5)

    expect(repaired.columns).toHaveLength(1)
    expect(repaired.panes.some((pane) => pane.placement.kind === 'column')).toBe(true)
  })
})

/**
 * Opening a folder opens every note in one pane, without a tab cap. The strip
 * still shows the folder's first note, and a note open elsewhere is never cloned.
 */
describe('openNotesIn', () => {
  test('a whole folder lands in one pane, in the order it was given', () => {
    const base = createWorkspace()
    const workspace = openNotesIn(base, base.panes[0]!.id, ['a', 'b', 'c'])

    expect(workspace.panes[0]!.notes).toEqual(['a', 'b', 'c'])
    expect(workspace.panes[0]!.activeNoteId).toBe('a')
    expectValidWorkspace(workspace)
  })

  test('a folder larger than four notes opens every note', () => {
    const base = createWorkspace()
    const ids = Array.from({ length: 7 }, (_, index) => `n${index}`)
    const workspace = openNotesIn(base, base.panes[0]!.id, ids)

    expect(workspace.panes[0]!.notes).toEqual(ids)
    expectNoDuplicateNotes(workspace)
    expectValidWorkspace(workspace)
  })

  test('a note already open elsewhere comes forward there instead of being cloned', () => {
    const workspace = withTwoPanes()
    const target = workspace.panes[0]!.id
    const next = openNotesIn(workspace, target, ['n2', 'n3'])

    expect(openNotes(next).filter((id) => id === 'n2')).toEqual(['n2'])
    expect(next.panes[0]!.notes).toEqual(['n1', 'n3'])
    expect(next.panes[1]!.activeNoteId).toBe('n2')
    expect(next.panes[0]!.activeNoteId).toBe('n3')
    expect(next.activePaneId).toBe(target)
    expectNoDuplicateNotes(next)
  })

  test('a note open as a background tab comes forward in its own pane', () => {
    const base = withTwoPanes()
    const target = base.panes[0]!.id
    const other = base.panes[1]!.id
    const background = openNoteIn(base, other, 'n3')
    expect(background.panes[1]!.activeNoteId).toBe('n3')

    const next = openNotesIn(background, target, ['n2'])

    expect(next.panes[1]!.notes).toEqual(['n2', 'n3'])
    expect(next.panes[1]!.activeNoteId).toBe('n2')
    expect(next.activePaneId).toBe(other)
    expect(next.panes[0]!.notes).toEqual(['n1'])
  })

  test('an empty folder changes nothing', () => {
    const workspace = withNotes(1)
    expect(openNotesIn(workspace, workspace.panes[0]!.id, [])).toBe(workspace)
  })

  test('a pane that is gone falls back to the active one', () => {
    const base = createWorkspace()
    const workspace = openNotesIn(base, 'missing', ['a'])

    expect(workspace.panes[0]!.notes).toEqual(['a'])
  })
})

describe('bottom-pinned floating panels', () => {
  const viewport = { width: 1200, height: 800 }
  const pinnedFloat = (x: number, y: number) =>
    ({ kind: 'floating' as const, x, y, z: 1, width: 448, height: 320, pinned: 'bottom' as const })

  test('a floating move with pinned bottom stores the pin', () => {
    const workspace = withTwoPanes()
    const pane = workspace.panes[1]!
    const pinned = movePane(workspace, pane.id, {
      kind: 'floating',
      x: 400,
      y: viewport.height - 320,
      pinned: 'bottom',
    })
    expect(placed(pinned, 1)).toEqual({
      kind: 'floating',
      x: 400,
      y: viewport.height - 320,
      z: 1,
      width: 448,
      height: 320,
      pinned: 'bottom',
    })
  })

  test('moving a pinned panel off the bottom clears the pin', () => {
    const workspace = withTwoPanes()
    const pane = workspace.panes[1]!
    const pinned = movePane(workspace, pane.id, {
      kind: 'floating',
      x: 400,
      y: viewport.height - 320,
      pinned: 'bottom',
    })
    const moved = movePane(pinned, pane.id, { kind: 'floating', x: 400, y: 120 })
    expect(placed(moved, 1)).toMatchObject({ x: 400, y: 120 })
    expect(placed(moved, 1)).not.toHaveProperty('pinned')
  })

  test('the pinned box keeps its bottom edge on the viewport bottom', () => {
    expect(floatingBox(pinnedFloat(400, 0), viewport)).toMatchObject({
      x: 400,
      y: 480,
      width: 448,
      height: 320,
    })
    expect(floatingBox(pinnedFloat(400, 0), { width: 1200, height: 1000 })).toMatchObject({
      x: 400,
      y: 680,
    })
  })

  test('a pinned minimized bar sits on the bottom edge, and restore keeps the pin', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    const pinned = movePane(workspace, pane.id, {
      kind: 'floating',
      x: 400,
      y: viewport.height - 320,
      pinned: 'bottom',
    })
    const bar = collapseFloating(placed(pinned, 1)!, viewport)
    expect(bar).toEqual({ x: 400, y: viewport.height - MINIMIZED_FLOAT_HEIGHT })
    const minimized = minimizeFloating(pinned, pane.id, bar)
    expect(placed(minimized, 1)).toMatchObject({ pinned: 'bottom', minimized: true })
    const restored = restoreFloating(minimized, pane.id, {
      x: 400,
      y: viewport.height - 320,
    })
    expect(placed(restored, 1)).toMatchObject({
      pinned: 'bottom',
      x: 400,
      y: viewport.height - 320,
    })
  })

  test('a floating box snaps to the bottom when its bottom edge nears the floor', () => {
    const height = 320
    expect(snapsToBottom(viewport.height - height, height, viewport)).toBe(true)
    expect(snapsToBottom(viewport.height - height - (BOTTOM_SNAP - 1), height, viewport)).toBe(true)
    expect(snapsToBottom(viewport.height - height - BOTTOM_SNAP, height, viewport)).toBe(true)
    expect(snapsToBottom(viewport.height - height - (BOTTOM_SNAP + 1), height, viewport)).toBe(false)
    expect(snapsToBottom(viewport.height - height + 80, height, viewport)).toBe(true)
  })

  test('clampFloating keeps a pinned panel on the bottom edge', () => {
    expect(clampFloating(pinnedFloat(5000, 0), viewport)).toMatchObject({
      x: viewport.width - 448,
      y: viewport.height - 320,
      pinned: 'bottom',
    })
  })

  test('resizing a pinned panel can move its left/top and keeps the pin', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    const pinned = movePane(workspace, pane.id, {
      kind: 'floating',
      x: 400,
      y: viewport.height - 320,
      pinned: 'bottom',
    })
    const resized = resizeFloating(pinned, pane.id, {
      x: 360,
      y: viewport.height - 400,
      width: 500,
      height: 400,
    })
    expect(placed(resized, 1)).toMatchObject({
      kind: 'floating',
      x: 360,
      y: viewport.height - 400,
      width: 500,
      height: 400,
      pinned: 'bottom',
    })
    expect(resized.panes[1]!.lastFloat).toEqual({ width: 500, height: 400 })
  })

  test('non-finite resize coordinates are ignored while the size still applies', () => {
    const workspace = floatPane(withTwoPanes(), 1)
    const pane = workspace.panes[1]!
    const resized = resizeFloating(workspace, pane.id, {
      x: Number.NaN,
      y: Number.POSITIVE_INFINITY,
      width: 600,
      height: 420,
    })
    expect(placed(resized, 1)).toMatchObject({ x: 24, y: 24, width: 600, height: 420 })
  })

  test('the pin round-trips through the persisted row and invalid pins are dropped', () => {
    const workspace = withTwoPanes()
    const pane = workspace.panes[1]!
    const pinned = movePane(
      workspace,
      pane.id,
      {
        kind: 'floating',
        x: 400,
        y: viewport.height - 320,
        pinned: 'bottom',
      },
      4321,
    )
    expect(normalizeWorkspace(JSON.parse(JSON.stringify(pinned)), 9999)).toEqual(pinned)

    const row = JSON.parse(JSON.stringify(pinned))
    row.panes[1].placement.pinned = 'top'
    const unpinned = movePane(
      workspace,
      pane.id,
      {
        kind: 'floating',
        x: 400,
        y: viewport.height - 320,
      },
      4321,
    )
    expect(normalizeWorkspace(row, 9999)).toEqual(unpinned)
  })
})

describe('resizing a floating box from any edge or corner', () => {
  const bounds = { width: 1200, height: 800 }
  const box = { x: 200, y: 100, width: 400, height: 300 }

  test('a floating panel moves each side while the opposite side stays fixed', () => {
    expect(resizeFloatingBox(box, 'e', 40, 0, bounds)).toEqual({
      x: 200,
      y: 100,
      width: 440,
      height: 300,
    })
    expect(resizeFloatingBox(box, 'w', 40, 0, bounds)).toEqual({
      x: 240,
      y: 100,
      width: 360,
      height: 300,
    })
    expect(resizeFloatingBox(box, 's', 0, 30, bounds)).toEqual({
      x: 200,
      y: 100,
      width: 400,
      height: 330,
    })
    expect(resizeFloatingBox(box, 'n', 0, 30, bounds)).toEqual({
      x: 200,
      y: 130,
      width: 400,
      height: 270,
    })
  })

  test('a floating corner resizes both of its sides', () => {
    expect(resizeFloatingBox(box, 'ne', 30, -20, bounds)).toEqual({
      x: 200,
      y: 80,
      width: 430,
      height: 320,
    })
    expect(resizeFloatingBox(box, 'sw', -20, 30, bounds)).toEqual({
      x: 180,
      y: 100,
      width: 420,
      height: 330,
    })
  })

  test('a floating resize keeps the minimum size and the viewport bounds', () => {
    expect(resizeFloatingBox(box, 'w', 1000, 0, bounds)).toMatchObject({
      x: box.x + box.width - MIN_FLOAT.width,
      width: MIN_FLOAT.width,
    })
    expect(resizeFloatingBox(box, 'n', 0, 1000, bounds)).toMatchObject({
      y: box.y + box.height - MIN_FLOAT.height,
      height: MIN_FLOAT.height,
    })
    expect(resizeFloatingBox(box, 'e', 5000, 0, bounds).width).toBe(bounds.width - box.x)
    expect(resizeFloatingBox(box, 'w', -5000, 0, bounds).x).toBe(0)
    expect(resizeFloatingBox(box, 's', 0, 5000, bounds).height).toBe(bounds.height - box.y)
    expect(resizeFloatingBox(box, 'n', 0, -5000, bounds).y).toBe(0)
  })

  test('a pinned panel resizes from the top while its bottom stays on the baseline', () => {
    const pinnedBox = { x: 200, y: bounds.height - 300, width: 400, height: 300 }
    expect(resizeFloatingBox(pinnedBox, 'n', 0, -40, bounds, true)).toEqual({
      x: 200,
      y: bounds.height - 340,
      width: 400,
      height: 340,
    })
    expect(resizeFloatingBox(pinnedBox, 'n', 0, 40, bounds, true)).toEqual({
      x: 200,
      y: bounds.height - 260,
      width: 400,
      height: 260,
    })
  })

  test('a pinned panel resizes left and right and keeps the bottom', () => {
    const pinnedBox = { x: 200, y: bounds.height - 300, width: 400, height: 300 }
    expect(resizeFloatingBox(pinnedBox, 'w', -40, 0, bounds, true)).toEqual({
      x: 160,
      y: bounds.height - 300,
      width: 440,
      height: 300,
    })
    expect(resizeFloatingBox(pinnedBox, 'e', 40, 0, bounds, true)).toEqual({
      x: 200,
      y: bounds.height - 300,
      width: 440,
      height: 300,
    })
    expect(resizeFloatingBox(pinnedBox, 'ne', 40, -40, bounds, true)).toEqual({
      x: 200,
      y: bounds.height - 340,
      width: 440,
      height: 340,
    })
  })

  test('a pinned resize ignores a bottom drag and caps at the viewport', () => {
    const pinnedBox = { x: 200, y: bounds.height - 300, width: 400, height: 300 }
    expect(resizeFloatingBox(pinnedBox, 's', 0, 50, bounds, true)).toEqual(pinnedBox)
    expect(resizeFloatingBox(pinnedBox, 'n', 0, -5000, bounds, true)).toEqual({
      x: 200,
      y: 0,
      width: 400,
      height: bounds.height,
    })
  })
})
