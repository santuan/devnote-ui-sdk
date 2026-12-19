import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  clampFocusWidth,
  COLLAPSED_SHELL_STYLE,
  DEFAULT_FOCUS_WIDTH,
  fitFocusWidth,
  FOCUS_EXIT_CLEARANCE,
  maxFocusWidth,
  MIN_FOCUS_WIDTH,
  normalizeExpandedFolders,
  normalizeLayout,
  readSidebarHint,
  shellColumns,
  writeSidebarHint,
} from './sidebar-hint'

const KEY = 'devnote:sidebar'

/** Vitest runs in node, so the store the hint reads has to be faked. */
function memoryStorage(initial: Record<string, string> = {}): Storage {
  const items = new Map(Object.entries(initial))
  return {
    get length() {
      return items.size
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, String(value)),
  }
}

/** Node has no localStorage; stub the one store the hint reads. */
function store(initial: Record<string, string> = {}): Storage {
  vi.stubGlobal('localStorage', memoryStorage(initial))
  return globalThis.localStorage
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the layout hint', () => {
  test('an empty store is the base shell, outside Focus mode', () => {
    store()

    expect(readSidebarHint().layout).toBe('left')
  })

  test('a missing, unknown, retired or hand-edited layout falls back to left', () => {
    for (const value of [
      undefined,
      null,
      '',
      'right',
      'three',
      'top',
      'bottom',
      'LEFT',
      42,
      {},
      ['focus'],
    ]) {
      expect(normalizeLayout(value), `${String(value)} is not a layout`).toBe('left')
    }

    store({ [KEY]: JSON.stringify({ width: 300, layout: 'diagonal' }) })
    expect(readSidebarHint().layout).toBe('left')
    // The rest of the record still reads, so a bad field is not a lost hint.
    expect(readSidebarHint().width).toBe(300)
  })

  test('the retired layout hints read as the base shell', () => {
    for (const layout of ['right', 'three', 'top']) {
      store({ [KEY]: JSON.stringify({ width: 300, layout }) })
      expect(readSidebarHint().layout).toBe('left')
    }
  })

  test('Focus is the only mode read back from the hint', () => {
    store({ [KEY]: JSON.stringify({ width: 300, layout: 'focus' }) })

    expect(readSidebarHint().layout).toBe('focus')
  })

  test('the focus width defaults, reads back and clamps only to its minimum', () => {
    store()
    expect(readSidebarHint().focusWidth).toBe(DEFAULT_FOCUS_WIDTH)

    store({ [KEY]: JSON.stringify({ focusWidth: 640 }) })
    expect(readSidebarHint().focusWidth).toBe(640)

    store({ [KEY]: JSON.stringify({ focusWidth: 10 }) })
    expect(readSidebarHint().focusWidth).toBe(MIN_FOCUS_WIDTH)
    store({ [KEY]: JSON.stringify({ focusWidth: 99999 }) })
    expect(readSidebarHint().focusWidth).toBe(99999)
    store({ [KEY]: JSON.stringify({ focusWidth: 'wide' }) })
    expect(readSidebarHint().focusWidth).toBe(DEFAULT_FOCUS_WIDTH)
    expect(clampFocusWidth(640.4)).toBe(640)
  })

  test('the sidebar state before Focus is a hint field that defaults to open', () => {
    store()
    expect(readSidebarHint().focusSidebarOpen).toBe(true)

    writeSidebarHint({ layout: 'focus', collapsed: true, focusSidebarOpen: false })
    expect(readSidebarHint().focusSidebarOpen).toBe(false)

    // Leaving Focus writes the restored state but keeps the remembered answer
    // until the next entry, and a hand-edited value falls back to open.
    const left = writeSidebarHint({ layout: 'left', collapsed: true })
    expect(left.focusSidebarOpen).toBe(false)
    expect(left.collapsed).toBe(true)

    store({ [KEY]: JSON.stringify({ layout: 'focus', focusSidebarOpen: 'no' }) })
    expect(readSidebarHint().focusSidebarOpen).toBe(true)
  })

  test('a focus width patch preserves the rest of the hint', () => {
    store()
    writeSidebarHint({ width: 320, layout: 'focus' })

    const next = writeSidebarHint({ focusWidth: 700 })

    expect(next.focusWidth).toBe(700)
    expect(next.width).toBe(320)
    expect(next.layout).toBe('focus')
    expect(readSidebarHint()).toEqual(next)
  })

  test('the focused pane keeps clear of the exit control and has no stored maximum', () => {
    // The exit control is a 2rem button at 0.5rem from the edge plus a 0.5rem
    // gap: the centered pane leaves the same clearance on both sides, with no
    // cap of its own on a wide canvas.
    expect(FOCUS_EXIT_CLEARANCE).toBe(48)
    expect(maxFocusWidth(950)).toBe(854)
    expect(maxFocusWidth(694)).toBe(598)
    expect(maxFocusWidth(1600)).toBe(1504)
    expect(maxFocusWidth(0)).toBe(Number.POSITIVE_INFINITY)
    expect(fitFocusWidth(720, 694)).toBe(598)
    expect(fitFocusWidth(1600, 1700)).toBe(1600)
    expect(fitFocusWidth(3000, 1600)).toBe(1504)
    expect(fitFocusWidth(400, 950)).toBe(400)
    expect(fitFocusWidth(10, 950)).toBe(MIN_FOCUS_WIDTH)
  })

  test('the width-only value an earlier build stored has no layout to read', () => {
    store({ [KEY]: JSON.stringify(340) })

    expect(readSidebarHint().width).toBe(340)
    expect(readSidebarHint().layout).toBe('left')
  })

  test('a patch of one field preserves the rest', () => {
    store()
    writeSidebarHint({ width: 320, collapsed: true, view: 'pinned' })

    const next = writeSidebarHint({ layout: 'focus' })

    expect(next).toEqual({
      width: 320,
      collapsed: true,
      tabs: ['all', 'pinned', 'search'],
      view: 'pinned',
      layout: 'focus',
      expandedFolders: [],
      focusWidth: DEFAULT_FOCUS_WIDTH,
      focusSidebarOpen: true,
    })
    expect(readSidebarHint()).toEqual(next)
  })

  test('a reset of width and expansion keeps the layout and view preferences', () => {
    store()
    writeSidebarHint({
      width: 420,
      collapsed: true,
      view: 'pinned',
      layout: 'focus',
      expandedFolders: ['folder'],
    })

    const next = writeSidebarHint({ width: 320, expandedFolders: [] })

    expect(next).toEqual({
      width: 320,
      collapsed: true,
      tabs: ['all', 'pinned', 'search'],
      view: 'pinned',
      layout: 'focus',
      expandedFolders: [],
      focusWidth: DEFAULT_FOCUS_WIDTH,
      focusSidebarOpen: true,
    })
  })

  test('a patch of another field keeps the saved layout', () => {
    store()
    writeSidebarHint({ layout: 'focus' })

    writeSidebarHint({ collapsed: true })

    expect(readSidebarHint().layout).toBe('focus')
  })

  test('a browser that denies storage falls back without throwing', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('storage denied')
      },
    })
    try {
      expect(readSidebarHint()).toEqual({
        width: 320,
        collapsed: false,
        tabs: ['all', 'pinned', 'search'],
        view: 'all',
        layout: 'left',
        expandedFolders: [],
        focusWidth: DEFAULT_FOCUS_WIDTH,
        focusSidebarOpen: true,
      })
      expect(writeSidebarHint({ width: 400 }).width).toBe(400)
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original)
      else Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })
})

// Which folders are open is view state, not structure: the tree reopens where
// the user left it, and the startup shell needs nothing from it, so it rides the
// same hint as the width instead of the workspace row.
describe('the expanded folders hint', () => {
  test('a store with no expansion opens nothing', () => {
    store()

    expect(readSidebarHint().expandedFolders).toEqual([])
  })

  test('a saved expansion is read back in order', () => {
    store({ [KEY]: JSON.stringify({ expandedFolders: ['b', 'a'] }) })

    expect(readSidebarHint().expandedFolders).toEqual(['b', 'a'])
  })

  test('the normalizer keeps folder ids once and drops anything else', () => {
    expect(normalizeExpandedFolders(undefined)).toEqual([])
    expect(normalizeExpandedFolders('a')).toEqual([])
    expect(normalizeExpandedFolders(['a', 'a', 3, null, '', 'b'])).toEqual(['a', 'b'])
  })

  test('a hand-edited expansion does not cost the rest of the record', () => {
    store({ [KEY]: JSON.stringify({ width: 300, expandedFolders: [42, 'a'] }) })

    expect(readSidebarHint().width).toBe(300)
    expect(readSidebarHint().expandedFolders).toEqual(['a'])
  })

  test('toggling a folder preserves the rest of the hint', () => {
    store()
    writeSidebarHint({ width: 320, view: 'pinned' })

    const next = writeSidebarHint({ expandedFolders: ['a', 'b'] })

    expect(next.expandedFolders).toEqual(['a', 'b'])
    expect(next.width).toBe(320)
    expect(next.view).toBe('pinned')
    expect(readSidebarHint()).toEqual(next)
  })

  test('a patch of another field keeps the expansion', () => {
    store()
    writeSidebarHint({ expandedFolders: ['a'] })

    writeSidebarHint({ collapsed: true })

    expect(readSidebarHint().expandedFolders).toEqual(['a'])
  })
})

describe('the shell columns', () => {
  test('a collapsed panel leaves one full-height canvas row', () => {
    expect(COLLAPSED_SHELL_STYLE).toBe(
      "grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);grid-template-areas:'canvas'",
    )
  })

  test('the notes panel sits first and the canvas takes the shrinkable track', () => {
    expect(shellColumns(320)).toBe('grid-template-columns:320px var(--splitter) minmax(0,1fr)')
  })
})
