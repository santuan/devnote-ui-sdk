import type { JSONContent } from '@tiptap/core'
import { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { createEffect, onCleanup, onSettled, runWithOwner, untrack } from 'solid-js'
import { withNodeViews } from '~/lib/editor-extensions'
import { HexAnnotationPaste } from '~/lib/hex-annotation-paste'
import type { Note } from '~/lib/notes-db'
import { CodeBlockWithView } from './code-block-view'
import { ImageWithNodeView } from './image-node-view'
import { VaultFileWithNodeView } from './vault-file-node-view'

const SAVE_DELAY = 200
// A touch long press may end its pointer before the browser dispatches
// contextmenu; that window still belongs to the native menu.
const TOUCH_CONTEXT_WINDOW_MS = 1000


type NoteEditorProps = {
  note: () => Note | undefined
  onChange: (document: JSONContent) => void
  onReady?: (editor: Editor | undefined) => void
  /** Take the focus when it mounts; an inactive tab must not steal it. */
  focus?: boolean
}

export function NoteEditor(props: NoteEditorProps) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending = false

  // Solid 2 forbids creating roots (and Tiptap node views create them) inside a
  // ref callback, an effect or the settle phase. The component body is the one
  // allowed scope, so the editor is built here over a detached host that the
  // ref only attaches to the page.
  const host = document.createElement('div')
  host.className = 'editor-surface'

  // The editor is built once and owns its own document: these two reads are the
  // mount-time snapshot, not a subscription. `untrack` says so to the dev
  // diagnostics.
  const note = untrack(() => props.note())
  const focusOnMount = untrack(() => props.focus === true)
  const editor = note
    ? new Editor({
        element: host,
        extensions: [
          ...withNodeViews({
            codeBlock: CodeBlockWithView,
            image: ImageWithNodeView,
            vaultFile: VaultFileWithNodeView,
          }),
          HexAnnotationPaste,
        ],
        content: note.body,
        onUpdate: schedule,
      })
    : undefined

  // The body this editor last saved (or started from). A row update matching it
  // is the echo of our own write and must never reset the editor; a different
  // row body (a vault rescan after an external edit or a relinked reference) is
  // adopted only when there are no unsaved local edits to clobber.
  let lastSavedJson = editor ? JSON.stringify(editor.getJSON()) : null
  createEffect(
    () => props.note()?.body,
    (body) => {
      if (!editor || !body) return
      const incoming = JSON.stringify(body)
      if (incoming === lastSavedJson) return
      const current = JSON.stringify(editor.getJSON())
      if (current === incoming || current !== lastSavedJson) return
      editor.commands.setContent(body, { emitUpdate: false })
      lastSavedJson = incoming
    },
  )

  function flush() {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (!pending) return
    pending = false
    // Serializing the document belongs at save time, not on every keystroke.
    const document = editor?.getJSON()
    if (!document) return
    lastSavedJson = JSON.stringify(document)
    // The timer inherits this component's owner; writing the collection from
    // inside it is a reactive write in an owned scope, which Solid 2 rejects.
    runWithOwner(null, () => props.onChange(document))
  }

  function schedule() {
    pending = true
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(flush, SAVE_DELAY)
  }

  // A touch press selects words and opens the browser's own menu; the caret
  // handler below must leave that selection alone.
  let touchPressAt = -Infinity
  function trackTouch(event: PointerEvent) {
    if (event.type !== 'pointerdown') return
    touchPressAt =
      event.pointerType === 'touch' || event.pointerType === 'pen'
        ? performance.now()
        : -Infinity
  }

  /**
   * The note body's menu opens at the pointer, so the caret has to follow it:
   * otherwise Bold would format wherever the last click left the selection. A
   * right-click inside the current selection keeps it, because that is what
   * Copy and the marks read. Touch is the browser's own menu, never ours.
   */
  function placeCaret(event: MouseEvent) {
    if (!editor) return
    const pointerType = (event as PointerEvent).pointerType
    if (
      pointerType === 'touch' ||
      pointerType === 'pen' ||
      performance.now() - touchPressAt < TOUCH_CONTEXT_WINDOW_MS
    ) {
      return
    }
    const at = editor.view.posAtCoords({ left: event.clientX, top: event.clientY })
    if (!at) return
    const { from, to } = editor.view.state.selection
    if (from !== to && at.pos >= from && at.pos <= to) return
    const resolved = editor.view.state.doc.resolve(at.pos)
    editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.near(resolved)))
  }

  if (editor) {
    host.addEventListener('contextmenu', placeCaret)
    host.addEventListener('pointerdown', trackTouch, true)
  }

  // The parent keeps this editor in a map the header actions address, so the
  // write belongs to the mount phase: doing it in the body is a write during
  // render, which the reactivity diagnostics reject when the component is
  // re-run by a hot update.
  onSettled(() => props.onReady?.(editor))

  onCleanup(() => {
    flush()
    host.removeEventListener('contextmenu', placeCaret)
    host.removeEventListener('pointerdown', trackTouch, true)
    props.onReady?.(undefined)
    editor?.destroy()
    host.remove()
  })

  return (
    <div
      class="editor-shell"
      ref={(shell) => {
        shell.appendChild(host)
        if (focusOnMount) editor?.commands.focus('end')
      }}
    />
  )
}
