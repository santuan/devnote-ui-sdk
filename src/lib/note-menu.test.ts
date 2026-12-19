import type { MenuData } from '@ui-sdk/solid/menu'
import { describe, expect, test } from 'vitest'
import { buildNoteMenu, noteMenuActions, plainTextContent } from './note-menu'

/**
 * The menu is data: a test can walk exactly the values the ui-sdk will hand
 * `onAction`, which is the only way to prove that no entry is a dead end.
 */

type Entry = { value: string; disabled: boolean; shortcut?: string }

function entries(items: MenuData): Entry[] {
  return items.flatMap((item) => {
    if (typeof item === 'string') return [{ value: item, disabled: false }]
    if (item.type === 'submenu') return entries(item.items)
    if (item.type === 'group') return entries(item.items)
    if (item.type === 'radio-group') {
      return item.items.map((entry) => ({ value: entry.value, disabled: entry.disabled === true }))
    }
    if ('value' in item) {
      return [
        {
          value: item.value,
          disabled: item.disabled === true,
          shortcut: item.shortcut,
        },
      ]
    }
    return []
  })
}

function values(items: MenuData): string[] {
  return entries(items).map((entry) => entry.value)
}

function labels(items: MenuData): string[] {
  return items.map((item) => {
    if (typeof item === 'string') return item
    if (item.type === 'submenu') return item.label
    if (item.type === 'group') return item.label ?? ''
    if (item.type === 'separator') return '---'
    return item.label
  })
}

const ready = buildNoteMenu({ canRead: true, canWrite: true })

describe('the note context menu', () => {
  test('opens with the three submenus, then the clipboard, in order', () => {
    expect(labels(ready)).toEqual([
      'Format',
      'Paragraph',
      'Insert',
      '---',
      'Paste',
      'Copy',
      'Paste as plain text',
    ])
  })

  test('every entry has an action, so nothing renders as a dead end', () => {
    for (const value of values(ready)) {
      expect(noteMenuActions[value], `${value} has no action`).toBeTypeOf('function')
    }
  })

  test('the submenus hold the basic writing actions', () => {
    expect(values(ready)).toEqual([
      'format-bold',
      'format-italic',
      'format-strike',
      'format-code',
      'format-clear',
      'paragraph-normal',
      'paragraph-heading-1',
      'paragraph-heading-2',
      'paragraph-heading-3',
      'paragraph-bullet-list',
      'paragraph-ordered-list',
      'paragraph-blockquote',
      'paragraph-code-block',
      'insert-image-file',
      'insert-vault-file',
      'insert-table',
      'insert-horizontal-rule',
      'edit-paste',
      'edit-copy',
      'edit-paste-plain',
    ])
  })

  test('the items that have an editor shortcut show it', () => {
    const shortcuts = Object.fromEntries(
      entries(ready)
        .filter((entry) => entry.shortcut !== undefined)
        .map((entry) => [entry.value, entry.shortcut]),
    )

    expect(shortcuts).toEqual({
      'format-bold': 'mod+b',
      'format-italic': 'mod+i',
      'format-strike': 'mod+shift+s',
      'format-code': 'mod+e',
      'paragraph-normal': 'mod+alt+0',
      'paragraph-heading-1': 'mod+alt+1',
      'paragraph-heading-2': 'mod+alt+2',
      'paragraph-heading-3': 'mod+alt+3',
      'paragraph-bullet-list': 'mod+shift+8',
      'paragraph-ordered-list': 'mod+shift+7',
      'paragraph-blockquote': 'mod+shift+b',
      'paragraph-code-block': 'mod+alt+c',
      'edit-paste': 'mod+v',
      'edit-copy': 'mod+c',
      'edit-paste-plain': 'mod+shift+v',
    })
  })

  test('an action without a shortcut shows no invented one', () => {
    const shortcutOf = (value: string) =>
      entries(ready).find((entry) => entry.value === value)?.shortcut

    expect(shortcutOf('format-clear')).toBeUndefined()
    expect(shortcutOf('insert-image-file')).toBeUndefined()
    expect(shortcutOf('insert-table')).toBeUndefined()
    expect(shortcutOf('insert-horizontal-rule')).toBeUndefined()
  })

  test('the clipboard entries disable when the browser cannot reach it', () => {
    const offline = new Map(
      entries(buildNoteMenu({ canRead: false, canWrite: false })).map((entry) => [
        entry.value,
        entry.disabled,
      ]),
    )

    expect(offline.get('edit-paste')).toBe(true)
    expect(offline.get('edit-copy')).toBe(true)
    expect(offline.get('edit-paste-plain')).toBe(true)
    expect(offline.get('format-bold')).toBe(false)
  })

  test('the ready menu keeps the clipboard entries enabled', () => {
    for (const entry of entries(ready)) expect(entry.disabled).toBe(false)
  })
})

describe('pasting plain text', () => {
  test('a single line lands as inline text, not as a new block', () => {
    expect(plainTextContent('hello')).toEqual([{ type: 'text', text: 'hello' }])
  })

  test('one paragraph per line, with empty lines kept as empty paragraphs', () => {
    expect(plainTextContent('one\n\ntwo')).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'one' }] },
      { type: 'paragraph' },
      { type: 'paragraph', content: [{ type: 'text', text: 'two' }] },
    ])
  })

  test('CRLF becomes the same paragraphs as LF', () => {
    expect(plainTextContent('one\r\ntwo')).toEqual(plainTextContent('one\ntwo'))
  })

  test('nothing to paste produces no content', () => {
    expect(plainTextContent('')).toEqual([])
  })
})
