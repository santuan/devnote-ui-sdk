import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// Guards DESIGN.md › Surfaces and › Components:
//   Surfaces   - the app is square; a pill is the only rounded shape; the scrim
//                is pinned dark because ui-sdk's default is invisible here.
//   Components - ui-sdk primitives keep their default appearance.
const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8')
const app = readFileSync(new URL('../components/notes-app.tsx', import.meta.url), 'utf8')

const PILL = /var\(\s*--radius-(?:pill|row)\s*\)/
const SQUARE = new Set(['0', 'inherit'])
const UI_SDK_PART = /\[data-slot=/
// A primitive's resting look belongs to ui-sdk.
const RESTING = new Set([
  'background',
  'border-color',
  'border-radius',
  'box-shadow',
  'color',
  'font-weight',
])
// Motion belongs to the popup state hooks ui-sdk documents, never to the resting
// element: that is how a component ends up animating while it sits idle.
const MOTION = new Set(['opacity', 'rotate', 'scale', 'transform', 'translate'])
const POPUP_STATE = /\[data-(?:starting|ending)-style\]/

type Declaration = { line: number; selector: string; property: string; value: string }

function declarations(source: string): Array<Declaration> {
  const found: Array<Declaration> = []
  let selector = ''

  source.split('\n').forEach((text, index) => {
    const trimmed = text.trim()
    if (trimmed.endsWith('{')) {
      selector = trimmed.slice(0, -1).trim()
      return
    }
    const match = /^([a-z-]+):\s*([^;]+);?$/.exec(trimmed)
    if (!match) return
    found.push({ line: index + 1, selector, property: match[1]!, value: match[2]!.trim() })
  })

  return found
}

function describe_({ line, selector, value }: Declaration): string {
  return `line ${line} (${selector}): ${value}`
}

/** Everything that is neither square nor a pill. */
function roundedCorners(source: string): Array<string> {
  return declarations(source)
    .filter((item) => item.property === 'border-radius')
    .filter((item) => !SQUARE.has(item.value) && !PILL.test(item.value))
    .map(describe_)
}

/** The `--ui-*` variables this app pins over ui-sdk's own defaults. */
function pinned(source: string): Map<string, string> {
  const found = declarations(source).filter(
    (item) => item.selector === ':root' && item.property.startsWith('--ui-'),
  )
  return new Map(found.map((item) => [item.property, item.value]))
}

/** Appearance or motion set on a ui-sdk part where it does not belong. */
function restyledParts(source: string): Array<string> {
  return declarations(source)
    .filter((item) => UI_SDK_PART.test(item.selector))
    .filter((item) => {
      if (RESTING.has(item.property)) return true
      if (MOTION.has(item.property)) return !POPUP_STATE.test(item.selector)
      return false
    })
    .map((item) => `line ${item.line} (${item.selector}): ${item.property}: ${item.value}`)
}

describe('surfaces', () => {
  test('pins --ui-radius to the square default', () => {
    const base = /--ui-radius:\s*([^;]+);/.exec(css)

    expect(base, '--ui-radius is not pinned in src/styles/app.css').not.toBeNull()
    expect(base![1]!.trim()).toBe('0')
  })

  test('declares no rounded corner', () => {
    expect(roundedCorners(css)).toEqual([])
  })

  test('the corner check rejects a radius and accepts the radius tokens', () => {
    expect(roundedCorners('.card {\n  border-radius: 8px;\n}')).toEqual([
      'line 2 (.card): 8px',
    ])
    // Deriving a pill from a 0 base computes to 0px: a silent no-op.
    expect(
      roundedCorners('.chip {\n  border-radius: calc(var(--ui-radius) * 999);\n}'),
    ).toEqual(['line 2 (.chip): calc(var(--ui-radius) * 999)'])
    expect(roundedCorners('.pill {\n  border-radius: var(--radius-pill);\n}')).toEqual([])
    expect(roundedCorners('.row {\n  border-radius: var(--radius-row);\n}')).toEqual([])
  })

  test('pins the modal scrim, which ui-sdk leaves invisible here', () => {
    const overlay = pinned(css).get('--ui-overlay')

    expect(overlay, '--ui-overlay is not pinned in src/styles/app.css').toBeTruthy()
    // ui-sdk's default is white at 70% in light mode: invisible over a white surface.
    expect(overlay).not.toContain('oklch(1 0 0')
  })

  test('the scrim check rejects the ui-sdk default', () => {
    const source = [
      ':root {',
      '  --ui-overlay: light-dark(oklch(1 0 0 / 0.7), oklch(0 0 0 / 0.7));',
      '}',
    ].join('\n')

    expect(pinned(source).get('--ui-overlay')).toContain('oklch(1 0 0')
  })
})

describe('text selection', () => {
  test('paints the primary accent behind selected text', () => {
    const selection = rule(css, '::selection')

    expect(selection.get('background')).toBe('var(--accent)')
    expect(selection.get('color')).toBe('var(--surface)')
  })
})

// The notes panel's status line is secondary text, not a card: it wears no
// frame, no fill, no rule above it and no shape at all. The store's own word is
// the state, and the count keeps one measure, so a note appearing does not shift
// the line.
const STATUS = '.panel-status'
const COUNT = '.panel-status-count'
const STATUS_FRAME = new Set([
  'background',
  'background-color',
  'border',
  'border-block',
  'border-bottom',
  'border-color',
  'border-inline',
  'border-radius',
  'border-top',
  'border-width',
  'box-shadow',
  'outline',
  'padding',
])

/** Frame properties the status line spends on itself. */
function framedStatus(source: string): Array<string> {
  return declarations(source)
    .filter((item) => item.selector === STATUS)
    .filter((item) => STATUS_FRAME.has(item.property))
    .map(describe_)
}

/** One selector's declarations, for a rule whose value is the whole point. */
function rule(source: string, selector: string): Map<string, string> {
  return new Map(
    declarations(source)
      .filter((item) => item.selector === selector)
      .map((item) => [item.property, item.value]),
  )
}

/** The status line's markup, attributes included. */
function statusLine(source: string): string {
  const marker = source.indexOf('data-testid="status"')
  expect(marker, 'the panel has no status line').toBeGreaterThan(-1)
  const open = source.lastIndexOf('<p', marker)
  const close = source.indexOf('</p>', marker)
  expect(close, 'the status line is unterminated').toBeGreaterThan(marker)
  return source.slice(open, close + 4)
}

describe('the notes panel status line', () => {
  test('wears no frame and no fill', () => {
    expect(framedStatus(css)).toEqual([])
  })

  test('the frame check rejects a rule or a box around the line', () => {
    const boxed = '.panel-status {\n  border-bottom: 1px solid var(--line);\n}'

    expect(framedStatus(boxed)).toEqual(['line 2 (.panel-status): 1px solid var(--line)'])
  })

  test('the count holds one measure as the number changes', () => {
    expect(rule(css, COUNT).get('font-variant-numeric')).toBe('tabular-nums')
  })

  test('reads its state from the store’s word and its meaning in a sentence', () => {
    const line = statusLine(app)

    expect(line).toContain('data-state={')
    expect(line, 'the line is the panel’s secondary text').toContain('class="hint panel-status"')
    expect(line, 'the state word is the visible answer').toContain(
      '<span class="panel-status-word">{statusWord(collectionStatus())}</span>',
    )
    expect(line, 'the count reads “1 note” as well as “5 notes”').toContain(
      "t('panel.noteUnit', { count: noteCount() })",
    )
    expect(line, 'the state is explained, not only named').toContain('visually-hidden')
  })

  test('spends no shape on the state', () => {
    expect(app, 'the status mark came back').not.toContain('panel-status-mark')
    expect(css, 'the status mark came back').not.toContain('.panel-status-mark')
  })

  test('the word takes the warning colour when the store refuses', () => {
    const refusing =
      ".panel-status:is([data-state='error'], [data-state='crashed']) .panel-status-word"

    expect(rule(css, refusing).get('color')).toBe('var(--warning)')
    // Ready spends no colour: the word is the line's own muted text, no green.
    expect(rule(css, ".panel-status[data-state='ready'] .panel-status-word").size).toBe(0)
  })

  test('the count node stays the bare number the tests read', () => {
    expect(statusLine(app)).toMatch(/>\{noteCount\(\)\}<\/span>/)
  })
})

// No row wears a frame, so a pinned note shows its state on the control that
// changed, never by redrawing the container it sits in.
const PIN_GLYPH = '.note[data-pinned] .note-pin'
const FRAME = new Set(['background', 'border', 'border-color', 'box-shadow', 'outline'])

/** Frame properties a pinned selector sets anywhere but on the glyph itself. */
function framedPinned(source: string): Array<string> {
  return declarations(source)
    .filter((item) => item.selector.includes('[data-pinned]') && item.selector !== PIN_GLYPH)
    .filter((item) => FRAME.has(item.property))
    .map(describe_)
}

function paintsGlyph(source: string): boolean {
  return declarations(source).some(
    (item) => item.selector === PIN_GLYPH && item.property === 'fill',
  )
}

describe('pinned notes', () => {
  test('paint the pin, not the row frame', () => {
    expect(framedPinned(css)).toEqual([])
    expect(paintsGlyph(css), `${PIN_GLYPH} must fill`).toBe(true)
  })

  test('the pin check rejects a border on the pinned row', () => {
    const source = '.note[data-pinned] {\n  border-color: red;\n}'

    expect(framedPinned(source)).toEqual(['line 2 (.note[data-pinned]): red'])
    expect(paintsGlyph(source)).toBe(false)
  })
})

// A row is the list's unit: quiet text on the panel's gutter, separated by
// spacing and a state surface, never a box around each note.
const NOTE = '.note'
const ROW = '.note-row'
const ROW_FRAME = new Set([
  'background',
  'border',
  'border-block',
  'border-color',
  'border-inline',
  'border-width',
  'box-shadow',
  'outline',
])

/** Frame properties the list spends on a note's resting look. */
function framedRow(source: string): Array<string> {
  return declarations(source)
    .filter((item) => item.selector === NOTE || item.selector === ROW)
    .filter((item) => ROW_FRAME.has(item.property))
    .map(describe_)
}

/** The body of every media block with exactly this header. */
function mediaBlocks(source: string, header: string): Array<string> {
  const bodies: Array<string> = []
  let start = source.indexOf(header)

  while (start !== -1) {
    const open = source.indexOf('{', start)
    let depth = 0
    for (let at = open; at < source.length; at += 1) {
      if (source[at] === '{') depth += 1
      else if (source[at] === '}') {
        depth -= 1
        if (depth === 0) {
          bodies.push(source.slice(open, at + 1))
          break
        }
      }
    }
    start = source.indexOf(header, start + 1)
  }

  return bodies
}

/** The body of every `@media (hover: hover) and (pointer: fine)` block. */
function hoverBlocks(source: string): string {
  return mediaBlocks(source, '@media (hover: hover) and (pointer: fine) {').join('\n')
}

/** Frame properties a state selector spends on the row, which is text only. */
function framedStates(source: string): Array<string> {
  return declarations(source)
    .filter((item) => item.selector.startsWith(`${NOTE}[data-state`))
    // The active note's selected surface is a state fill, not a frame.
    .filter((item) => ROW_FRAME.has(item.property) && item.property !== 'background')
    .map(describe_)
}

describe('the note list', () => {
  test('a row is quiet text, never a box', () => {
    expect(framedRow(css)).toEqual([])
  })

  test('the row check rejects a frame around a note', () => {
    expect(framedRow('.note {\n  border: 1px solid var(--line);\n}')).toEqual([
      'line 2 (.note): 1px solid var(--line)',
    ])
  })

  test('the pointer gets a surface instead, and only where a pointer hovers', () => {
    expect(hoverBlocks(css)).toContain('.note-row:hover')
    expect(rule(css, '.note-row:hover').get('background')).toContain('var(--ink)')
    expect(rule(css, '.note-row:active').get('background')).toContain('var(--ink)')
    // Ungated, the surface would stick after a tap and read as the current row.
    expect(hoverBlocks('.note-row:hover {\n  background: var(--ink);\n}')).not.toContain(
      '.note-row:hover',
    )
  })

  test('the title holds the free width and truncates instead of crowding the controls', () => {
    const copy = rule(css, '.note-copy')
    const title = rule(css, '.note-title')

    expect(copy.get('flex'), 'the name takes what the controls leave').toBe('1')
    expect(copy.get('min-width')).toBe('0')
    expect(title.get('width')).toBe('100%')
    expect(title.get('min-width')).toBe('0')
    expect(title.get('height'), 'the tooltip trigger height leaked in').toBe('auto')
    expect(title.get('overflow')).toBe('hidden')
    expect(title.get('text-overflow')).toBe('ellipsis')
    expect(title.get('white-space')).toBe('nowrap')
  })

  test('the age is the title tooltip, not a second line of the row', () => {
    expect(app, 'the age came back into the row').not.toContain('class="note-time"')
    expect(css, 'the age came back into the row').not.toContain('.note-time')
    // The age opens beside the row, past its controls, so it never covers the
    // name it belongs to: the row is the anchor and the side is the right one.
    expect(app).toMatch(/<TooltipContent\s+anchor=\{row\(\)\}\s+side="right">/)
    expect(app).toMatch(/<time\s+datetime=\{isoTimestamp\(note\(\)\.updatedAt\)\}/)
    expect(app).toContain('editedTime(note().updatedAt)')
  })

  test('a primary click on the row opens the note, except on its controls', () => {
    expect(app).toContain("closest('.note-actions, .note-title, .note-rename')")
    expect(app).toContain('workspace.open(note().id)')
    expect(app).toContain("if (event.button !== 0) return")
    expect(rule(css, '.note-row').get('cursor')).toBe('pointer')
  })

  test('open and active read on the text and the active row keeps one surface', () => {
    expect(app, 'a mark in the row came back').not.toContain('note-state')
    expect(css, 'a mark in the row came back').not.toContain('.note-state')

    // A closed note is secondary text; a note any pane holds is ink; the active
    // pane's note takes a weight step and the selected row surface.
    expect(rule(css, '.note-title').get('color')).toBe('var(--muted)')
    expect(rule(css, ".note[data-state='open'] .note-title").get('color')).toBe('var(--ink)')
    expect(rule(css, ".note[data-state='active'] .note-title").get('color')).toBe('var(--ink)')
    expect(rule(css, ".note[data-state='active'] .note-title").get('font-weight')).toBe('600')
    expect(rule(css, ".note[data-state='active'] .note-row").get('background')).toContain(
      'var(--ink)',
    )
  })

  test('the state never turns back into a box', () => {
    expect(framedStates(css)).toEqual([])
    expect(
      framedStates(".note[data-state='active'] {\n  border: 1px solid var(--ink);\n}"),
    ).toEqual(["line 2 (.note[data-state='active']): 1px solid var(--ink)"])
  })

  test('the row reads its state from the workspace and its age from the module', () => {
    expect(app).toContain("import { editedTime, isoTimestamp } from '~/lib/relative-time'")
    expect(app).toContain('workspace.current()?.panes')
    expect(app).toMatch(/rowState\(note\(\)\.id\)/)
    expect(app).toContain('editedTime(note().updatedAt)')
    expect(app, 'the age stays out of the component').not.toMatch(/Math\.floor\(/)
  })

  test('keeps the hooks the browser specs locate', () => {
    expect(app).toContain('class="note"')
    expect(app).toContain('data-testid="note-context"')
    expect(app).toContain('data-testid="note-title"')
    expect(app).toContain('data-testid="note-rename"')
  })
})

// The row's actions are quiet until the row is asked: small borderless glyphs
// that rest invisible and off the pointer's targets, then reveal on a fine
// pointer's hover or when keyboard focus lands inside the row.
const ACTIONS = '.note-actions'
const ACTION = '.note-action'
const ACTIONS_REVEAL = '.note-row:focus-within .note-actions'
const ACTIONS_HOVER = '.note-row:hover .note-actions'

function noteActionsMarkup(source: string): string {
  const start = source.indexOf('class="note-actions"')
  expect(start, 'the note row lost its actions').toBeGreaterThan(-1)
  const end = source.indexOf('</MenuContextTrigger>', start)
  expect(end, 'the note actions are unterminated').toBeGreaterThan(start)
  return source.slice(start, end)
}

describe('the note row actions', () => {
  test('stay hidden until the row is hovered or focused within', () => {
    const actions = rule(css, ACTIONS)

    expect(actions.get('opacity')).toBe('0')
    expect(actions.get('transition')).toContain(
      'opacity var(--duration-quick) var(--ease)',
    )
    expect(rule(css, ACTIONS_REVEAL).get('opacity')).toBe('1')
    expect(rule(css, ACTIONS_HOVER).get('opacity')).toBe('1')
    expect(hoverBlocks(css)).toContain(ACTIONS_HOVER)
  })

  test('the hover reveal check rejects an ungated hover', () => {
    const ungated = '.note-row:hover .note-actions {\n  opacity: 1;\n}'

    expect(hoverBlocks(ungated)).not.toContain(ACTIONS_HOVER)
  })

  test('stay out of the hit test on touch, where there is no hover to reveal them', () => {
    const touch = mediaBlocks(css, '@media (hover: none), (pointer: coarse) {').join('\n')

    expect(touch).toContain(ACTIONS)
    expect(rule(touch, ACTIONS).get('pointer-events')).toBe('none')
  })

  test('are small borderless icon controls, not 32px boxes', () => {
    const action = rule(css, ACTION)

    expect(action.get('width')).toBe('1.5rem')
    expect(action.get('height')).toBe('1.5rem')
    expect(action.get('padding')).toBe('0')
    expect(action.get('border')).toBe('0')
    expect(action.get('background')).toBe('none')
    expect(rule(css, '.note-action svg').get('width')).toBe('0.875rem')
    expect(rule(css, '.note-action svg').get('height')).toBe('0.875rem')
  })

  test('keep the pin state and both tooltips on hand-rolled buttons', () => {
    const actions = noteActionsMarkup(app)

    expect(actions).toContain('<button')
    expect(actions).toContain('class="note-action"')
    expect(actions).toContain('aria-pressed={note().pinned ?')
    expect(actions).toContain("t('note.pinLabel'")
    expect(actions).toContain("t('note.deleteLabel'")
    expect(actions).toContain("note().pinned ? t('note.unpinHint') : t('note.pinHint')")
    expect(actions).toContain('<TooltipContent>{t(\'note.deleteHint\')}</TooltipContent>')
    expect(actions).toContain('<Icon name="pushpin" class="note-pin" />')
    expect(actions).toContain('<Icon name="trash" />')
    expect(actions).not.toContain('<Toggle')
    expect(actions).not.toContain('<Button')
  })
})

// A folder is a note row one level in: the same quiet text, the same ink hover
// surface, and its depth carried by the row itself so nesting only adds padding.
const FOLDER = '.folder'
const FOLDER_ROW = '.folder-row'

/** Frame properties a folder's resting look spends, which is none of them. */
function framedFolder(source: string): Array<string> {
  return declarations(source)
    .filter((item) => item.selector === FOLDER || item.selector === FOLDER_ROW)
    .filter((item) => ROW_FRAME.has(item.property))
    .map(describe_)
}

describe('the folder list', () => {
  test('a folder row is as quiet as a note: no frame and no fill', () => {
    expect(framedFolder(css)).toEqual([])
  })

  test('the folder check rejects a frame around a folder', () => {
    expect(framedFolder('.folder-row {\n  border: 1px solid var(--line);\n}')).toEqual([
      'line 2 (.folder-row): 1px solid var(--line)',
    ])
  })

  test('the pointer gets the same ink surface, and only where a pointer hovers', () => {
    expect(hoverBlocks(css)).toContain('.folder-row:hover')
    expect(rule(css, '.folder-row:hover').get('background')).toContain('var(--ink)')
    expect(rule(css, '.folder-row:active').get('background')).toContain('var(--ink)')
    // Ungated, the surface would stick after a tap and read as the current row.
    expect(hoverBlocks('.folder-row:hover {\n  background: var(--ink);\n}')).not.toContain(
      '.folder-row:hover',
    )
  })

  test('a folder is indented by the depth its own row sets', () => {
    expect(rule(css, '.folder-row').get('padding-inline-start')).toContain('var(--depth')
    expect(app).toContain('style={depthStyle(')
  })

  test('folder and note rows share one height, one depth step and one guide', () => {
    const noteRow = rule(css, '.note-row')
    const folderRow = rule(css, '.folder-row')
    const guides =
      /\.note-row::before,\n\.folder-row::before \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''

    // The row height includes the note's 1.5rem action controls, so a folder
    // takes the same minimum and keeps the tree's rhythm.
    expect(folderRow.get('min-height')).toBe('2.25rem')
    expect(noteRow.get('min-height')).toBe('2.25rem')
    // The step is the disclosure width plus its gap, so a child note starts on
    // its folder's name and a folder toggle on the note text at its depth.
    expect(noteRow.get('padding-inline-start')).toContain('1.25rem')
    expect(folderRow.get('padding-inline-start')).toContain('1.25rem')
    // Nested rows draw one vertical guide per ancestor at the disclosure centre,
    // covering the list gap so the line reads continuous.
    expect(guides).toContain('repeating-linear-gradient')
    expect(guides).toContain('var(--depth, 0) - 1')
    expect(guides).toContain('1.25rem')
    expect(guides).toContain('inset-block: -1px')
    // The tree rows own the soft selection surface; no row declares a raw radius.
    expect(noteRow.get('border-radius')).toBe('var(--radius-row)')
    expect(folderRow.get('border-radius')).toBe('var(--radius-row)')
  })

  test('a folder row moves on the motion tokens', () => {
    const transition = rule(css, '.folder-row').get('transition')

    expect(transition).toContain('var(--duration-quick)')
    expect(transition).toContain('var(--ease)')
  })
})

// A drag is a state, never the row's resting look: the row in the hand travels,
// and the target wears the drop marks the panes already use. Nothing here may
// turn a quiet row into a box.
describe('a dragged row', () => {
  test('travels by its own transform, never by a layout property', () => {
    const dragging = rule(css, '.notes [data-dragging]')

    expect(dragging.get('will-change')).toBe('transform')
    expect(dragging.get('top')).toBeUndefined()
    expect(dragging.get('left')).toBeUndefined()
    expect(dragging.get('transition')).toBeUndefined()
  })

  test('the folder that would take it is the one frame a row may wear, and it is dashed', () => {
    const drop = rule(css, '.notes [data-drop] .folder-row')

    expect(drop.get('outline')).toContain('dashed')
    expect(drop.get('outline')).toContain('var(--accent)')
    // Only a marked row draws a frame: the resting rows stay frameless.
    expect(framedRow(css)).toEqual([])
    expect(framedFolder(css)).toEqual([])
  })

  test('the gap it would land in is one accent line on the row’s own edge', () => {
    const line = rule(css, '.notes [data-insert]::before')

    expect(line.get('height')).toBe('2px')
    expect(line.get('background')).toBe('var(--accent)')
    expect(rule(css, ".notes [data-insert='before']::before").get('top')).toBe('-1px')
    expect(rule(css, ".notes [data-insert='after']::before").get('bottom')).toBe('-1px')
  })
})

describe('components', () => {  test('leaves ui-sdk primitives with their default appearance', () => {
    expect(restyledParts(css)).toEqual([])
  })

  test('the part check rejects appearance and resting motion', () => {
    expect(restyledParts('[data-slot="button"] {\n  transform: scale(0.97);\n}')).toEqual([
      'line 2 ([data-slot="button"]): transform: scale(0.97)',
    ])
    expect(restyledParts('[data-slot="button"] {\n  color: red;\n}')).toEqual([
      'line 2 ([data-slot="button"]): color: red',
    ])
  })

  test('the part check allows motion on a popup state hook', () => {
    const source = [
      "[data-slot='dialog-content']:is([data-starting-style], [data-ending-style]) {",
      '  opacity: 0;',
      '  scale: 0.96;',
      '}',
    ].join('\n')

    expect(restyledParts(source)).toEqual([])
  })
})

// The syntax hues are the highlighter's own scale, but the plane a block sits on
// and the ink its plain text reads at are UI colours: they belong to the app's
// tokens, not to the package's GitHub theme.
const THEME_SURFACE = /--th-(?:background|token):/

/** The package's own surface and foreground smuggled back in as theme keys. */
function themedSurface(source: string): boolean {
  return THEME_SURFACE.test(source)
}

describe('the code block', () => {
  test('paints its own surface and its text with the app tokens', () => {
    expect(rule(css, '.code-block').get('background')).toBe('var(--surface)')
    expect(rule(css, '.code-block').get('color')).toBe('var(--ink)')
    expect(rule(css, '.th-token').get('color')).toBe('var(--ink)')
  })

  test('the sticky header paints the same surface, so code cannot show through it', () => {
    expect(rule(css, '.code-block-header').get('background')).toBe('var(--surface)')
  })

  test('keeps no parallel surface or foreground in the highlighter theme', () => {
    expect(themedSurface(css)).toBe(false)
  })

  test('the theme check rejects the package’s own surface keys', () => {
    expect(themedSurface(':root {\n  --th-background: #ffffff;\n}')).toBe(true)
    expect(themedSurface(':root {\n  --th-keyword: #cf222e;\n}')).toBe(false)
  })

  test('the code sits on the block’s plane, not on ui-sdk’s code chip', () => {
    // ui-sdk paints a bare `code` as an inline chip: a muted fill and its own
    // padding. Inside a block the code is the block's text, so the block's own
    // surface shows and the text starts on the frame's inset.
    const code = rule(css, '.code-block code')

    expect(code.get('background')).toBe('none')
    expect(code.get('padding')).toBe('0')
  })
})

describe('the table', () => {
  test('resizes columns through a handle in the app accent', () => {
    const handle = rule(css, '.ProseMirror .column-resize-handle')
    const cell = rule(css, '.ProseMirror td')

    expect(cell.get('position')).toBe('relative')
    expect(handle.get('position')).toBe('absolute')
    expect(handle.get('background')).toBe('var(--accent)')
    expect(handle.get('pointer-events')).toBe('none')
    expect(rule(css, '.ProseMirror.resize-cursor').get('cursor')).toBe('col-resize')
  })

  test('a hidden cell selection keeps the text ink', () => {
    expect(rule(css, '.ProseMirror-hideselection *::selection').get('color')).toBe('var(--ink)')
  })
})
