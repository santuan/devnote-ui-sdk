import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import type { Folder } from './note-tree'
import {
  reorderIds,
  rowDropPlan,
  rowTargetAt,
  type RowBox,
  type RowSource,
  type RowTarget,
} from './row-drag'

// The view measures the rows it painted, so the hit test, the target and the
// release it writes are exercised here as numbers. The markup and the paint are
// read from the panel and the stylesheet that own them, the way the other
// guards that share this list do.
const app = readFileSync(new URL('../components/notes-app.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8')

function folder(id: string, name: string, parentId: string | null = null, order = 0): Folder {
  return { id, name, parentId, order, createdAt: 0 }
}

/** One painted row: a 20px band, stacked in the order the tree paints them. */
function row(kind: 'folder' | 'note', id: string, parentId: string | null, at: number): RowBox {
  return { kind, id, parentId, depth: 0, top: at * 20, bottom: at * 20 + 20 }
}

// Work is open, so plans and gamma paint under it, and archive follows the whole
// subtree: two folders of one parent are not always neighbours, which is why the
// group is read from the rows instead of from the rows beside the pointer.
const folders = [
  folder('work', 'Work'),
  folder('archive', 'Archive', null, 1),
  folder('plans', 'Plans', 'work'),
]
const rows = [
  row('folder', 'work', null, 0),
  row('folder', 'plans', 'work', 1),
  row('note', 'gamma', 'work', 2),
  row('folder', 'archive', null, 3),
  row('note', 'alpha', null, 4),
  row('note', 'beta', null, 5),
]
const band = { left: 0, right: 200, top: 0, bottom: 140 }
const travel = { dx: 12, dy: 0 }

const note = (id: string, parentId: string | null = null): RowSource => ({
  kind: 'note',
  id,
  parentId,
})
const folderDrag = (id: string, parentId: string | null = null): RowSource => ({
  kind: 'folder',
  id,
  parentId,
})

function target(y: number, source: RowSource, x = 40): RowTarget | null {
  return rowTargetAt({ rows, band, x, y, source, folders })
}

describe('a row dropped inside a folder', () => {
  test('the folder row under the pointer is the destination', () => {
    expect(target(10, note('alpha'))).toEqual({ kind: 'inside', folderId: 'work' })
  })

  test('a folder is filed into another folder too', () => {
    expect(target(30, folderDrag('archive'))).toEqual({ kind: 'inside', folderId: 'plans' })
  })

  test('a note over a folder row’s edge is filed into it, not between folders', () => {
    // There is no note slot among folders, so the folder row it is over is the
    // only place the row can land.
    expect(target(2, note('alpha'))).toEqual({ kind: 'inside', folderId: 'work' })
  })

  test('a folder is never a target for itself or its own subtree', () => {
    // Its own row, and the row of a folder it already holds.
    expect(target(10, folderDrag('work'))).toBeNull()
    expect(target(30, folderDrag('work'))).toBeNull()
    expect(target(30, folderDrag('plans'))).toBeNull()
  })

  test('a row already filed there is not a destination', () => {
    expect(target(10, note('gamma', 'work'))).toBeNull()
    expect(target(10, folderDrag('plans', 'work'))).toBeNull()
  })
})

describe('a row dropped between siblings', () => {
  test('the gap above a row names it and the group it reorders', () => {
    expect(target(85, note('beta'))).toEqual({
      kind: 'before',
      row: { kind: 'note', id: 'alpha' },
      parentId: null,
      groupIds: ['alpha', 'beta'],
    })
  })

  test('the gap below a row puts it after', () => {
    expect(target(115, note('alpha'))).toEqual({
      kind: 'after',
      row: { kind: 'note', id: 'beta' },
      parentId: null,
      groupIds: ['alpha', 'beta'],
    })
  })

  test('a folder reorders among the folders of its parent, subtree and all', () => {
    expect(target(2, folderDrag('archive'))).toEqual({
      kind: 'before',
      row: { kind: 'folder', id: 'work' },
      parentId: null,
      groupIds: ['work', 'archive'],
    })
  })

  test('the release writes the moved row into its new place', () => {
    const above = target(85, note('beta'))
    const below = target(115, note('alpha'))

    expect(above && reorderIds(above, 'beta')).toEqual(['beta', 'alpha'])
    expect(below && reorderIds(below, 'alpha')).toEqual(['beta', 'alpha'])
  })

  test('a note dropped at another group’s gap joins that group there', () => {
    // beta is a root note; the gap above gamma is where the notes inside work
    // begin, so the drop files beta into work before gamma.
    const above = target(45, note('beta'))
    expect(above).toEqual({
      kind: 'before',
      row: { kind: 'note', id: 'gamma' },
      parentId: 'work',
      groupIds: ['gamma'],
    })
    expect(rowDropPlan({ target: above, source: note('beta'), travel })).toEqual({
      kind: 'move',
      folderId: 'work',
      ids: ['beta', 'gamma'],
    })

    // The other direction is how a filed note leaves its folder: gamma dropped
    // on the root rows becomes a root note where the pointer let go.
    const out = target(105, note('gamma', 'work'))
    expect(out).toEqual({
      kind: 'before',
      row: { kind: 'note', id: 'beta' },
      parentId: null,
      groupIds: ['alpha', 'beta'],
    })
    expect(rowDropPlan({ target: out, source: note('gamma', 'work'), travel })).toEqual({
      kind: 'move',
      folderId: null,
      ids: ['alpha', 'gamma', 'beta'],
    })
  })

  test('a folder still changes group only through a folder body or the root band', () => {
    // A folder among another group's notes has no slot, so the gap is no target.
    expect(target(45, folderDrag('archive'))).toBeNull()
    expect(target(22, folderDrag('archive'))).toBeNull()
  })

  test('its own place is not a move', () => {
    expect(target(115, note('beta'))).toBeNull()
    expect(target(95, note('alpha'))).toBeNull()
    // alpha already paints before beta.
    expect(target(85, note('alpha'))).toBeNull()
  })
})

describe('a row dropped on the root band', () => {
  test('a row inside a folder moves out to the root', () => {
    expect(target(130, note('gamma'))).toEqual({ kind: 'root' })
    expect(target(130, folderDrag('plans'))).toEqual({ kind: 'root' })
    expect(
      rowDropPlan({ target: { kind: 'root' }, source: note('gamma', 'work'), travel }),
    ).toEqual({ kind: 'move', folderId: null })
  })

  test('a row already at the root has nowhere to move', () => {
    expect(rowDropPlan({ target: { kind: 'root' }, source: note('alpha'), travel })).toBeNull()
  })
})

describe('what a release writes', () => {
  test('a folder destination moves the row through folders.ts', () => {
    expect(
      rowDropPlan({ target: { kind: 'inside', folderId: 'work' }, source: note('alpha'), travel }),
    ).toEqual({ kind: 'move', folderId: 'work' })
  })

  test('a reorder names the group and the order it writes', () => {
    const drop = target(85, note('beta'))

    expect(rowDropPlan({ target: drop, source: note('beta'), travel })).toEqual({
      kind: 'reorder',
      parentId: null,
      ids: ['beta', 'alpha'],
    })
  })

  test('a press under the threshold writes nothing', () => {
    const drop = target(85, note('beta'))

    expect(rowDropPlan({ target: drop, source: note('beta'), travel: { dx: 2, dy: 0 } })).toBeNull()
    expect(rowDropPlan({ target: drop, source: note('beta'), travel: { dx: 0, dy: 2 } })).toBeNull()
    expect(
      rowDropPlan({ target: drop, source: note('beta'), travel: { dx: 3, dy: 0 } }),
    ).not.toBeNull()
  })

  test('a release with no target writes nothing', () => {
    expect(rowDropPlan({ target: null, source: note('beta'), travel })).toBeNull()
  })

  test('a release outside the list is no drop', () => {
    expect(target(-1, note('beta'))).toBeNull()
    expect(target(160, note('beta'))).toBeNull()
    expect(target(10, note('beta'), 240)).toBeNull()
    expect(
      rowTargetAt({ rows: [], band, x: 40, y: 10, source: note('beta'), folders }),
    ).toBeNull()
  })
})

describe('a write in the middle of the gesture', () => {
  test('the target is read from the rows’ identity, not from their objects', () => {
    // A live write republishes every row as a new object with the same ids.
    const repainted = rows.map((painted) => ({ ...painted }))

    expect(
      rowTargetAt({ rows: repainted, band, x: 40, y: 85, source: note('beta'), folders }),
    ).toEqual(target(85, note('beta')))
  })
})

describe('the gesture the panel binds', () => {
  const start = app.indexOf('  function startRowDrag')
  const end = app.indexOf('\n  function ', start + 10)
  const gesture = app.slice(start, end)
  const writes = ['moveNoteToFolder(', 'moveFolderTo(', 'reorderNotes(', 'reorderFolders(']

  test('a primary press on either row kind starts it, and the controls keep their own', () => {
    expect(start, 'startRowDrag is gone').toBeGreaterThan(-1)
    expect(gesture).toContain('if (!mayStartDrag(event)) return')
    expect(gesture).toContain(
      "closest('.note-actions, .note-rename, .folder-toggle, .folder-rename')",
    )
    expect(gesture).toContain('bindDrag(handle, event, {')
    expect(gesture).toContain('threshold: dragThreshold')
    expect(gesture).toContain('cancelOnEscape: true')
    // The Pinned view is a filter over the same notes, not the list's order.
    expect(gesture).toContain("if (view() !== 'all') return")
    expect(app.match(/startRowDrag\(event, \w+Source\(/g)).toHaveLength(2)
  })

  test('nothing is written while the pointer moves', () => {
    const move = gesture.indexOf('onMove:')
    const release = gesture.indexOf('onEnd:')

    expect(move).toBeGreaterThan(-1)
    expect(release).toBeGreaterThan(move)
    for (const write of writes) {
      expect(gesture.slice(move, release), `${write} ran mid-gesture`).not.toContain(write)
    }
  })

  test('the release writes once, through folders.ts', () => {
    for (const write of writes) {
      expect(gesture.split(write)).toHaveLength(2)
    }
  })

  test('a press under the threshold is still the click the row always had', () => {
    // The row's own press is untouched: `bindDrag` only swallows the click a real
    // drag sends, so a plain press still opens the note or toggles the folder.
    expect(app).toContain("closest('.note-actions, .note-title, .note-rename')")
    expect(app).toContain('workspace.open(note().id)')
    expect(app).toContain('toggleFolder(current().id)')
    expect(app.match(/onPointerDown=\{\(event\) =>/g)).toHaveLength(2)
  })

  test('the hit test is measured from the rows the list painted', () => {
    // The id survives a repaint, so the drag keeps its subject; the rows are
    // found by `rowKey`, never by holding on to a row object.
    expect(app).toContain('data-row={key}')
    expect(app).toContain('elements.get(rowKey(row))')
  })

  test('a gesture that ends paints nothing behind it', () => {
    expect(gesture).toContain('stopRowDrag?.()')
    expect(gesture).toContain('setDragged(null)')
    expect(gesture).toContain('setRowDrop(null)')
    expect(app).toContain('onCleanup(() => stopRowDrag?.())')
  })
})

describe('the paint a gesture spends', () => {
  test('the dragged row travels by its own transform, never by a layout write', () => {
    expect(css).toContain('.notes [data-dragging]')
    expect(css).toContain('will-change: transform')
    expect(app).toContain('translate3d(')
  })

  test('the insertion line is the pane strip’s accent, on the row’s own edge', () => {
    expect(css).toContain(".notes [data-insert='before']::before")
    expect(css).toContain(".notes [data-insert='after']::before")
    expect(css).toContain('.notes [data-drop] .folder-row')
  })

  test('the row menus stay the keyboard path the drag joins', () => {
    expect(app).toContain('noteMoveTargets(folders(), note())')
    expect(app).toContain('folderMoveTargets(folders(), current().id)')
    expect(app).toContain('<MenuSub>')
  })
})
