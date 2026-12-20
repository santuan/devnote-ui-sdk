import type { Editor, JSONContent } from '@tiptap/core'
import type { MenuData } from '@ui-sdk/solid/menu'
import { pasteHexAnnotationFromMenu } from './hex-annotation-paste'
import { locale, t } from './i18n'
import { requestImageFileInsert, requestVaultInsert } from './vault/insert-request'

/**
 * The note body's context menu: the editor's writing actions as data, so the
 * same array is the menu the ui-sdk renders and the list a test can walk. A
 * persistent toolbar would be the other way to offer these; this keeps the note
 * surface clean and the actions where the note is.
 */

function formatMenu(): MenuData {
  return [
    { value: 'format-bold', label: t('menu.bold'), shortcut: 'mod+b' },
    { value: 'format-italic', label: t('menu.italic'), shortcut: 'mod+i' },
    { value: 'format-strike', label: t('menu.strike'), shortcut: 'mod+shift+s' },
    { value: 'format-code', label: t('menu.inlineCode'), shortcut: 'mod+e' },
    { type: 'separator' },
    { value: 'format-clear', label: t('menu.clearFormatting') },
  ]
}

function paragraphMenu(): MenuData {
  return [
    { value: 'paragraph-normal', label: t('menu.normalText'), shortcut: 'mod+alt+0' },
    { value: 'paragraph-heading-1', label: t('menu.heading1'), shortcut: 'mod+alt+1' },
    { value: 'paragraph-heading-2', label: t('menu.heading2'), shortcut: 'mod+alt+2' },
    { value: 'paragraph-heading-3', label: t('menu.heading3'), shortcut: 'mod+alt+3' },
    { type: 'separator' },
    {
      value: 'paragraph-bullet-list',
      label: t('menu.bulletList'),
      shortcut: 'mod+shift+8',
    },
    {
      value: 'paragraph-ordered-list',
      label: t('menu.orderedList'),
      shortcut: 'mod+shift+7',
    },
    { value: 'paragraph-blockquote', label: t('menu.blockquote'), shortcut: 'mod+shift+b' },
    { value: 'paragraph-code-block', label: t('menu.codeBlock'), shortcut: 'mod+alt+c' },
  ]
}

function insertMenu(): MenuData {
  return [
    { value: 'insert-image-file', label: t('menu.imageFromFile') },
    { value: 'insert-vault-file', label: t('vault.menuInsert') },
    { value: 'insert-table', label: t('menu.table') },
    { value: 'insert-horizontal-rule', label: t('menu.horizontalRule') },
  ]
}

export type ClipboardSupport = {
  /** The browser can read the clipboard, so Paste has something to read. */
  canRead: boolean
  /** The browser can write the clipboard, so Copy has a destination. */
  canWrite: boolean
}

/**
 * The clipboard entries are built from what the browser exposes, because a
 * paste whose API is missing would be an entry that silently does nothing.
 */
export function buildNoteMenu(clipboard: ClipboardSupport): MenuData {
  return [
    { type: 'submenu', label: t('menu.format'), items: formatMenu() },
    { type: 'submenu', label: t('menu.paragraph'), items: paragraphMenu() },
    { type: 'submenu', label: t('menu.insert'), items: insertMenu() },
    { type: 'separator' },
    {
      value: 'edit-paste',
      label: t('menu.paste'),
      shortcut: 'mod+v',
      disabled: !clipboard.canRead,
    },
    {
      value: 'edit-copy',
      label: t('menu.copy'),
      shortcut: 'mod+c',
      disabled: !clipboard.canWrite,
    },
    {
      value: 'edit-paste-plain',
      label: t('menu.pastePlain'),
      shortcut: 'mod+shift+v',
      disabled: !clipboard.canRead,
    },
  ]
}

/** One build per page and locale: labels follow a language switch. */
let built: MenuData | undefined
let builtLocale: string | undefined

export function noteMenuItems(): MenuData {
  const active = locale()
  if (!built || builtLocale !== active) {
    built = buildNoteMenu(detectClipboard())
    builtLocale = active
  }
  return built
}

function detectClipboard(): ClipboardSupport {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
  return {
    canRead: typeof clipboard?.readText === 'function',
    canWrite: typeof clipboard?.writeText === 'function',
  }
}

type NoteMenuAction = (editor: Editor) => void | Promise<void>

/**
 * Every value the menu can hand `onAction`. A test walks the data and fails on a
 * value with no entry here, so a dead menu item cannot ship.
 */
export const noteMenuActions: Record<string, NoteMenuAction> = {
  'format-bold': (editor) => {
    editor.chain().focus().toggleBold().run()
  },
  'format-italic': (editor) => {
    editor.chain().focus().toggleItalic().run()
  },
  'format-strike': (editor) => {
    editor.chain().focus().toggleStrike().run()
  },
  'format-code': (editor) => {
    editor.chain().focus().toggleCode().run()
  },
  'format-clear': (editor) => {
    editor.chain().focus().unsetAllMarks().clearNodes().run()
  },
  'paragraph-normal': (editor) => {
    editor.chain().focus().setParagraph().run()
  },
  'paragraph-heading-1': (editor) => {
    editor.chain().focus().toggleHeading({ level: 1 }).run()
  },
  'paragraph-heading-2': (editor) => {
    editor.chain().focus().toggleHeading({ level: 2 }).run()
  },
  'paragraph-heading-3': (editor) => {
    editor.chain().focus().toggleHeading({ level: 3 }).run()
  },
  'paragraph-bullet-list': (editor) => {
    editor.chain().focus().toggleBulletList().run()
  },
  'paragraph-ordered-list': (editor) => {
    editor.chain().focus().toggleOrderedList().run()
  },
  'paragraph-blockquote': (editor) => {
    editor.chain().focus().toggleBlockquote().run()
  },
  'paragraph-code-block': (editor) => {
    editor.chain().focus().toggleCodeBlock().run()
  },
  'insert-image-file': (editor) => {
    requestImageFileInsert(editor)
  },
  'insert-vault-file': (editor) => {
    requestVaultInsert(editor)
  },
  'insert-table': (editor) => {
    editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
  },
  'insert-horizontal-rule': (editor) => {
    editor.chain().focus().setHorizontalRule().run()
  },
  'edit-copy': (editor) => copySelection(editor),
  'edit-paste': (editor) => paste(editor, false),
  'edit-paste-plain': (editor) => paste(editor, true),
}

/**
 * Runs one menu value against the note's editor. An action that reads the
 * clipboard is asynchronous; it handles its own failure, so the menu closes
 * either way.
 */
export function runNoteMenuAction(editor: Editor | undefined, value: string): void {
  if (!editor) return
  const action = noteMenuActions[value]
  if (!action) return
  void action(editor)
}

async function copySelection(editor: Editor): Promise<void> {
  const { from, to } = editor.state.selection
  if (from === to) return
  const text = editor.state.doc.textBetween(from, to, '\n')
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    // A denied write leaves the clipboard as it was; there is nowhere to report
    // it without a status surface, and the note is untouched.
  }
}

/**
 * `Paste` prefers the clipboard's HTML, so the note keeps the structure of what
 * was copied; `Paste as plain text` never parses it. When the read is denied the
 * note is left alone and the editor takes the focus back, which is where the
 * native shortcut still works.
 */
async function paste(editor: Editor, plain: boolean): Promise<void> {
  let content: string | undefined
  try {
    if (!plain) {
      content = await readClipboardHtml()
      if (content) {
        editor.chain().focus().insertContent(content).run()
        return
      }
    }
    content = await navigator.clipboard.readText()
  } catch {
    editor.commands.focus()
    return
  }
  if (!content) return
  if (await pasteHexAnnotationFromMenu(editor, content)) return
  editor.chain().focus().insertContent(plainTextContent(content)).run()
}

async function readClipboardHtml(): Promise<string | undefined> {
  if (typeof navigator.clipboard.read !== 'function') return undefined
  try {
    for (const item of await navigator.clipboard.read()) {
      if (!item.types.includes('text/html')) continue
      const html = await (await item.getType('text/html')).text()
      if (html) return html
    }
  } catch {
    // Reading structured clipboard contents can be denied even when readText
    // works; fall through to the plain-text path instead of failing Paste.
  }
  return undefined
}

/**
 * Pasted text as document content: one paragraph per line, and a single line as
 * inline text so it lands at the caret instead of splitting its paragraph. The
 * HTML is never re-parsed here; Markdown-significant characters stay literal.
 */
export function plainTextContent(text: string): JSONContent[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines.length === 1) return lines[0] ? [{ type: 'text', text: lines[0] }] : []
  return lines.map((line) =>
    line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' },
  )
}
