import type { NodeViewRendererProps } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { NodeView } from '@tiptap/pm/view'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
  createComboboxController,
} from '@ui-sdk/solid/combobox'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/solid/tooltip'
import { render } from '@solidjs/web'
import { createSignal, For, onCleanup, runWithOwner } from 'solid-js'
import { Icon } from '~/components/icon'
import {
  CODE_LANGUAGES,
  languageExtension,
  languageLabel,
  PLAIN_TEXT,
} from '~/lib/code-languages'
import { CodeBlockNode } from '~/lib/editor-extensions'
import { t } from '~/lib/i18n'

/**
 * A code block keeps its text editable and puts three controls in a header: the
 * file name's basename with the language's extension after it, a copy control,
 * and the language the highlighter reads. The node's attributes live in
 * `CodeBlockNode`, shared with the Markdown manager, so the title survives the
 * fence's info string; this extension only renders the header over that node.
 */

const COPY_FEEDBACK = 2000

export const CodeBlockWithView = CodeBlockNode.extend({
  addNodeView() {
    return (props: NodeViewRendererProps): NodeView => {
      const dom = document.createElement('div')
      dom.className = 'code-block'
      const header = document.createElement('div')
      header.className = 'code-block-header'
      // The controls are not part of the text: the editor must not read them as
      // content or type into them.
      header.contentEditable = 'false'
      // The note's context area listens for long-press and right-click bubbles.
      // A press that starts in a header control belongs to that control (the
      // title field, the language list, the copy button), so it never opens the
      // note menu over the control being used.
      const keepControlEvents = (event: Event) => event.stopPropagation()
      header.addEventListener('pointerdown', keepControlEvents)
      header.addEventListener('contextmenu', keepControlEvents)
      const pre = document.createElement('pre')
      const code = document.createElement('code')
      pre.appendChild(code)
      dom.append(header, pre)

      // ProseMirror calls `update` while it builds this view, which happens
      // inside `new Editor(...)` in the component body of `NoteEditor`. The
      // write is the mirror of the editor's own imperative state, because that
      // is the only place the current node exists, so it is declared
      // intentional instead of being pushed out of the build.
      const [node, setNode] = createSignal(props.node, { ownedWrite: true })

      const updateAttributes = (attributes: Record<string, unknown>) => {
        const position = props.getPos()
        if (typeof position !== 'number') return
        // Read the live node: the props captured at creation hold the attributes
        // from that moment, so writing them back would undo later edits.
        const current = props.editor.state.doc.nodeAt(position)
        if (!current) return
        props.editor.view.dispatch(
          props.editor.state.tr.setNodeMarkup(position, undefined, {
            ...current.attrs,
            ...attributes,
          }),
        )
      }

      const focusEditor = () => {
        props.editor.commands.focus()
      }

      // ProseMirror creates the node view from a settle/ref scope where Solid 2
      // forbids new roots; detaching the owner lets this root live on its own.
      const dispose = runWithOwner(null, () =>
        render(
          () => (
            <CodeBlockHeader
              node={node}
              updateAttributes={updateAttributes}
              focusEditor={focusEditor}
            />
          ),
          header,
        ),
      )

      return {
        dom,
        contentDOM: code,
        update: (updated: ProseMirrorNode) => {
          setNode(updated)
          return true
        },
        destroy: () => {
          dispose()
        },
        // The header owns its events and its mutations; the code below it must
        // stay the editor's, or typing stops arriving.
        stopEvent: (event) => header.contains(event.target as Node),
        ignoreMutation: (mutation) => header.contains(mutation.target as Node),
      }
    }
  },
})

type CodeBlockHeaderProps = {
  node: () => ProseMirrorNode
  updateAttributes: (attributes: Record<string, unknown>) => void
  focusEditor: () => void
}

function CodeBlockHeader(props: CodeBlockHeaderProps) {
  return (
    <>
      <CodeBlockTitle
        node={props.node}
        updateAttributes={props.updateAttributes}
        focusEditor={props.focusEditor}
      />
      <div class="code-block-actions">
        <CopyCode node={props.node} focusEditor={props.focusEditor} />
        <LanguageCombobox
          node={props.node}
          updateAttributes={props.updateAttributes}
          focusEditor={props.focusEditor}
        />
      </div>
    </>
  )
}

type CodeBlockTitleProps = {
  node: () => ProseMirrorNode
  updateAttributes: (attributes: Record<string, unknown>) => void
  focusEditor: () => void
}

function CodeBlockTitle(props: CodeBlockTitleProps) {
  // The node is the source of truth while the field is idle: an undo (or another
  // editor) rewrites it and the field follows, because the shown value is derived
  // instead of copied into a signal. While the field holds the focus the draft is
  // the user's, so no write happens per keystroke.
  const stored = () => (props.node().attrs.title as string | null) ?? ''
  const extension = () => languageExtension(props.node().attrs.language)
  const [draft, setDraft] = createSignal('', { ownedWrite: true })
  const [focused, setFocused] = createSignal(false, { ownedWrite: true })
  const shown = () => (focused() ? draft() : stored())
  let focusAfterBlur = false

  function commit() {
    const next = draft().trim()
    setDraft(next)
    if (next !== stored()) props.updateAttributes({ title: next })
  }

  return (
    <div class="code-block-title">
      <input
        class={shown() ? 'code-block-name' : 'code-block-name code-block-name-empty'}
        aria-label={t('code.fileNameAria')}
        spellcheck={false}
        autocomplete="off"
        autocapitalize="off"
        value={shown()}
        placeholder={t('code.fileNamePlaceholder')}
        onInput={(event) => setDraft(event.currentTarget.value)}
        onFocus={() => {
          // The draft starts from what the node holds, so a field left stale by a
          // previous edit never shows through the press that focuses it.
          setDraft(stored())
          setFocused(true)
        }}
        onBlur={() => {
          setFocused(false)
          commit()
          if (focusAfterBlur) {
            focusAfterBlur = false
            props.focusEditor()
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            focusAfterBlur = true
            event.currentTarget.blur()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            setDraft(stored())
            focusAfterBlur = false
            event.currentTarget.blur()
          }
        }}
      />
      <span class="code-block-extension">.{extension()}</span>
    </div>
  )
}

type CopyCodeProps = {
  node: () => ProseMirrorNode
  focusEditor: () => void
}

function CopyCode(props: CopyCodeProps) {
  const [copied, setCopied] = createSignal(false, { ownedWrite: true })
  let timer: ReturnType<typeof setTimeout> | undefined

  onCleanup(() => {
    if (timer !== undefined) clearTimeout(timer)
  })

  async function copy() {
    try {
      await navigator.clipboard.writeText(props.node().textContent)
    } catch {
      return
    }
    setCopied(true)
    // The press took the focus; the next keystroke belongs to the block again.
    props.focusEditor()
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      setCopied(false)
    }, COPY_FEEDBACK)
  }

  return (
    <>
      <span class="code-block-copy" data-copied={copied() ? '' : undefined}>
        <Tooltip
          closeOnPress={false}
          onOpenChangeComplete={(open) => {
            if (!open) setCopied(false)
          }}
        >
          <TooltipTrigger aria-label={t('code.copy')} onClick={copy}>
            <Icon name={copied() ? 'check' : 'copy'} class="code-block-copy-icon" />
          </TooltipTrigger>
          <TooltipContent>{copied() ? t('code.copied') : t('code.copy')}</TooltipContent>
        </Tooltip>
      </span>
      <span class="visually-hidden" aria-live="polite">
        {copied() ? t('code.copied') : ''}
      </span>
    </>
  )
}

type LanguageComboboxProps = {
  node: () => ProseMirrorNode
  updateAttributes: (attributes: Record<string, unknown>) => void
  focusEditor: () => void
}

function LanguageCombobox(props: LanguageComboboxProps) {
  const language = () => (props.node().attrs.language as string | null) ?? PLAIN_TEXT
  const combobox = createComboboxController<string>()
  const [query, setQuery] = createSignal('', { ownedWrite: true })
  const [button, setButton] = createSignal<HTMLButtonElement | null>(null)
  // A choice takes the focus back to the note; closing without one returns it
  // to the trigger so keyboard users can reopen the list.
  let chose = false

  return (
    <div class="code-block-language">
      <Combobox
        controller={combobox}
        value={language()}
        itemToLabel={languageLabel}
        query={query()}
        onQueryChange={setQuery}
        // Each opening starts with the full list, not the previous search.
        onOpenChange={(open) => {
          if (open) {
            chose = false
            setQuery('')
          }
        }}
        onOpenChangeComplete={(open) => {
          if (open) return
          if (chose) {
            chose = false
            return
          }
          button()?.focus()
        }}
        // The first match is what Enter chooses after a query, instead of asking
        // for an arrow key first.
        autoHighlight
        modal={false}
        presentation="auto"
        onValueChange={(value) => {
          chose = true
          // Plain text is the absence of a language: a fence without a name, not
          // ```` ```plaintext ````.
          props.updateAttributes({
            language: value === null || value === PLAIN_TEXT ? null : value,
          })
          // The control had the focus to be used; the note takes it back so the
          // next keystroke lands in the block, not nowhere.
          props.focusEditor()
        }}
      >
        <ComboboxTrigger
          ref={setButton}
          class="code-block-language-trigger"
          aria-label={t('code.languageAria')}
        >
          <span class="code-block-language-value">
            <ComboboxValue>
              {(state) => state.label || languageLabel(language())}
            </ComboboxValue>
          </span>
        </ComboboxTrigger>
        <ComboboxContent
          container={document.body}
          anchor={button()}
          class="code-block-language-menu"
        >
          <ComboboxInput
            class="code-block-language-search"
            aria-label={t('code.languageAria')}
            placeholder={t('code.languageSearch')}
            spellcheck={false}
            autocomplete="off"
            autofocus
          />
          <ComboboxEmpty>{t('code.languageEmpty')}</ComboboxEmpty>
          <ComboboxList class="code-block-language-list">
            <For each={CODE_LANGUAGES}>
              {(entry) => (
                <ComboboxItem value={entry.value} label={languageLabel(entry.value)}>
                  {languageLabel(entry.value)}
                  <ComboboxItemIndicator>
                    <Icon name="check" />
                  </ComboboxItemIndicator>
                </ComboboxItem>
              )}
            </For>
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  )
}
