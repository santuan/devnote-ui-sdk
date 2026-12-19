import { describe, expect, test } from 'vitest'
import {
  MAX_WORKSPACE_NAME,
  createSavedWorkspace,
  describeSavedLayout,
  normalizeSavedWorkspace,
  restoreSavedWorkspace,
  snapshotOf,
  workspaceNameError,
} from './saved-workspaces'
import {
  activateTab,
  createWorkspace,
  movePane,
  moveTabToFloating,
  moveTabToNewColumn,
  openNote,
  resizeFloating,
  setSidebar,
  type Workspace,
} from './workspace'

/**
 * A layout with two docked columns, tabs in both and a floating panel:
 * `alpha` and `beta` share the first column, `gamma` sits in the second, and
 * `delta` floats with its own size and position.
 */
function richWorkspace(): Workspace {
  let workspace = openNote(createWorkspace(1000), 'alpha', 1001)
  workspace = openNote(workspace, 'beta', 1002)
  workspace = openNote(workspace, 'gamma', 1003)
  workspace = openNote(workspace, 'delta', 1004)
  const main = workspace.panes[0]!
  workspace = moveTabToNewColumn(workspace, main.id, 'gamma', 1005)
  workspace = moveTabToFloating(workspace, main.id, 'delta', { x: 120, y: 80 }, 1006)
  const floating = workspace.panes.find((pane) => pane.placement.kind === 'floating')!
  workspace = resizeFloating(
    workspace,
    floating.id,
    { width: 520, height: 340, x: 140, y: 90 },
    1007,
  )
  workspace = movePane(
    workspace,
    floating.id,
    { kind: 'floating', x: 160, y: 110, width: 480, height: 300, pinned: 'bottom' },
    1008,
  )
  workspace = setSidebar(workspace, 420, 1009)
  workspace = activateTab(workspace, main.id, 'beta', 1010)
  return workspace
}

const everyNote = new Set(['alpha', 'beta', 'gamma', 'delta'])

function expectNoDuplicateNotes(workspace: Workspace) {
  const notes = workspace.panes.flatMap((pane) => pane.notes)
  expect(new Set(notes).size).toBe(notes.length)
}

describe('saving the current view', () => {
  test('captures tabs, active tab, columns, floating geometry and sidebar width', () => {
    const workspace = richWorkspace()
    const snapshot = snapshotOf(workspace)

    expect(snapshot.panes).toEqual(workspace.panes)
    expect(snapshot.columns).toEqual(workspace.columns)
    expect(snapshot.activePaneId).toBe(workspace.activePaneId)
    expect(snapshot.sidebar).toBe(420)
    const floating = snapshot.panes.find((pane) => pane.placement.kind === 'floating')!
    expect(floating.placement).toMatchObject({
      kind: 'floating',
      x: 160,
      y: 110,
      width: 480,
      height: 300,
      pinned: 'bottom',
    })
    expect(describeSavedLayout(snapshot)).toBe('4 notes in 3 panes · 1 floating')
  })

  test('a snapshot is independent of the workspace it was taken from', () => {
    const workspace = richWorkspace()
    const snapshot = snapshotOf(workspace)
    const pane = workspace.panes[0]!
    const changed = moveTabToNewColumn(workspace, pane.id, 'alpha')

    expect(snapshot.panes).toEqual(workspace.panes)
    expect(snapshot.columns).toEqual(workspace.columns)
    expect(snapshot).not.toEqual(changed)
    expect(snapshot.panes).not.toBe(workspace.panes)
    expect(snapshot.panes[0]).not.toBe(workspace.panes[0])
    expect(snapshot.panes[0]?.notes).not.toBe(workspace.panes[0]?.notes)
    expect(snapshot.columns[0]).not.toBe(workspace.columns[0])
  })

  test('createSavedWorkspace trims the name and stamps the save time', () => {
    const saved = createSavedWorkspace({
      id: 'saved-1',
      name: '  Deep work  ',
      workspace: richWorkspace(),
      now: 1234,
    })

    expect(saved.id).toBe('saved-1')
    expect(saved.name).toBe('Deep work')
    expect(saved.savedAt).toBe(1234)
    expect(saved.layout.panes).toHaveLength(3)
  })

  test('the name must be present and short enough', () => {
    expect(workspaceNameError('')).toBe('Name the workspace first.')
    expect(workspaceNameError('   ')).toBe('Name the workspace first.')
    expect(workspaceNameError('  Writing  ')).toBeNull()
    expect(workspaceNameError('x'.repeat(MAX_WORKSPACE_NAME))).toBeNull()
    expect(workspaceNameError('x'.repeat(MAX_WORKSPACE_NAME + 1))).toBe(
      `Use ${MAX_WORKSPACE_NAME} characters or fewer.`,
    )
  })

  test('a saved summary counts notes, panes and floating panels', () => {
    const single = snapshotOf(openNote(createWorkspace(1000), 'only', 1001))
    expect(describeSavedLayout(single)).toBe('1 note in 1 pane')
    const empty = snapshotOf(createWorkspace(1000))
    expect(describeSavedLayout(empty)).toBe('0 notes in 1 pane')
    expect(describeSavedLayout(snapshotOf(richWorkspace()))).toBe(
      '4 notes in 3 panes · 1 floating',
    )
  })
})

describe('switching to a saved view', () => {
  test('restores every layout field and leaves the snapshot untouched', () => {
    const workspace = richWorkspace()
    const snapshot = snapshotOf(workspace)
    const restored = restoreSavedWorkspace(snapshot, everyNote, 2000)

    expect(restored.panes).toEqual(workspace.panes)
    expect(restored.columns).toEqual(workspace.columns)
    expect(restored.activePaneId).toBe(workspace.activePaneId)
    expect(restored.sidebar).toBe(workspace.sidebar)
    expect(restored.id).toBe('workspace')
    expect(restored.updatedAt).toBe(2000)
    expect(snapshotOf(restored)).toEqual(snapshot)
    expect(snapshot).toEqual(snapshotOf(workspace))
  })

  test('drops notes deleted since the view was saved and keeps the layout valid', () => {
    const saved = snapshotOf(richWorkspace())
    const restored = restoreSavedWorkspace(saved, new Set(['alpha', 'gamma']), 2000)

    expectNoDuplicateNotes(restored)
    expect(restored.panes.flatMap((pane) => pane.notes).sort()).toEqual(['alpha', 'gamma'])
    expect(restored.panes).toHaveLength(3)
    expect(restored.columns).toHaveLength(2)
    const paneWithBeta = restored.panes.find((pane) => pane.notes.includes('alpha'))
    expect(paneWithBeta?.activeNoteId).toBe('alpha')
    for (const pane of restored.panes) {
      expect(pane.activeNoteId === null || pane.notes.includes(pane.activeNoteId)).toBe(true)
    }
    expect(restored.panes.some((pane) => pane.placement.kind === 'floating')).toBe(true)
  })

  test('switching back after editing returns the exact saved layout', () => {
    const original = richWorkspace()
    const snapshot = snapshotOf(original)
    const pane = original.panes[0]!
    const edited = moveTabToFloating(
      setSidebar(original, 360, 1500),
      pane.id,
      'alpha',
      { x: 10, y: 20 },
      1501,
    )
    const restored = restoreSavedWorkspace(snapshot, everyNote, 2000)

    expect(restored.panes).toEqual(original.panes)
    expect(restored.columns).toEqual(original.columns)
    expect(restored.sidebar).toBe(420)
    expect(snapshotOf(restored)).toEqual(snapshot)
    expect(editDiffers(edited)).toBe(true)
  })
})

function editDiffers(workspace: Workspace): boolean {
  return workspace.panes.some((pane) => pane.placement.kind === 'floating' && pane.notes.includes('alpha'))
}

describe('reading saved rows back', () => {
  test('repairs a hand-edited or older row with the workspace normalizer', () => {
    const repaired = normalizeSavedWorkspace(
      {
        id: 'saved-1',
        name: '  ',
        savedAt: 'not-a-time',
        layout: {
          panes: [
            {
              id: 'p1',
              notes: ['a', 'a', ''],
              activeNoteId: 'missing',
              placement: { kind: 'floating', x: 'bad' },
            },
          ],
          columns: [{ id: 'c1', width: 100 }],
          sidebar: 100,
        },
      },
      5000,
    )

    expect(repaired).not.toBeNull()
    expect(repaired?.id).toBe('saved-1')
    expect(repaired?.name).toBe('Untitled workspace')
    expect(repaired?.savedAt).toBe(5000)
    expect(repaired?.layout.activePaneId).toBe('p1')
    // The declared column had no docked pane, so the model keeps a fresh docked
    // pane beside the repaired floating one instead of an orphan column.
    expect(repaired?.layout.columns).toHaveLength(1)
    expect(repaired?.layout.panes).toHaveLength(2)
    const floating = repaired?.layout.panes.find((pane) => pane.id === 'p1')
    expect(floating?.notes).toEqual(['a'])
    expect(floating?.placement.kind).toBe('floating')
    expectNoDuplicateNotes({
      ...createWorkspace(5000),
      ...repaired!.layout,
    })
  })

  test('a row with no id or garbage layout cannot be kept as a snapshot', () => {
    expect(normalizeSavedWorkspace(null)).toBeNull()
    expect(normalizeSavedWorkspace({ name: 'no id' })).toBeNull()
    expect(normalizeSavedWorkspace({ id: '' })).toBeNull()

    const garbage = normalizeSavedWorkspace({ id: 'saved-2', name: 'x'.repeat(80), layout: 'nope' }, 7000)
    expect(garbage?.name).toHaveLength(MAX_WORKSPACE_NAME)
    expect(garbage?.layout.panes).toHaveLength(1)
    expect(garbage?.layout.columns).toHaveLength(1)
    expect(garbage?.savedAt).toBe(7000)
  })
})
