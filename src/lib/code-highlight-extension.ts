import { Extension } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { CodeHighlightRange } from './code-highlight'

type HighlightRanges = (code: string, language: unknown) => CodeHighlightRange[]

type HighlightState = {
  ranges: HighlightRanges | null
  decorations: DecorationSet
}

type RangesMeta = { ranges: HighlightRanges }

const key = new PluginKey<HighlightState>('code-highlight')

let rangesPromise: Promise<HighlightRanges> | undefined

function loadRanges(): Promise<HighlightRanges> {
  rangesPromise ??= import('./code-highlight').then((module) => module.highlightRanges)
  return rangesPromise
}

function decorate(doc: ProseMirrorNode, ranges: HighlightRanges | null): DecorationSet {
  if (!ranges) return DecorationSet.create(doc, [])
  const decorations: Decoration[] = []
  doc.descendants((node, position) => {
    if (node.type.name !== 'codeBlock') return
    for (const range of ranges(node.textContent, node.attrs.language)) {
      decorations.push(
        Decoration.inline(position + 1 + range.start, position + 1 + range.end, {
          class: `th-${range.className}`,
        }),
      )
    }
  })
  return DecorationSet.create(doc, decorations)
}

function hasCodeBlock(doc: ProseMirrorNode): boolean {
  let found = false
  doc.descendants((node) => {
    if (node.type.name === 'codeBlock') found = true
  })
  return found
}

/**
 * View-only: the decorations colour the text the document already holds and are
 * rebuilt when it changes. Nothing reaches the stored JSON, so a highlight can
 * never change what is saved or exported.
 *
 * The tokenizer (and its language definitions) live in a separate chunk and are
 * imported the first time a document actually holds a code block. An empty note
 * never loads them. The first decoration lands when that chunk arrives; after
 * that, document changes decorate synchronously as before.
 */
export const CodeHighlight = Extension.create({
  name: 'codeHighlight',
  addProseMirrorPlugins() {
    const plugin: Plugin<HighlightState> = new Plugin({
      key,
      state: {
        init: (_config, state) => ({
          ranges: null,
          decorations: DecorationSet.create(state.doc, []),
        }),
        apply: (
          transaction: Transaction,
          previous: HighlightState,
          _old: EditorState,
          next: EditorState,
        ) => {
          const meta = transaction.getMeta(key) as RangesMeta | undefined
          if (meta?.ranges) {
            return { ranges: meta.ranges, decorations: decorate(next.doc, meta.ranges) }
          }
          if (transaction.docChanged) {
            return { ...previous, decorations: decorate(next.doc, previous.ranges) }
          }
          return previous
        },
      },
      props: {
        decorations: (state) => key.getState(state)?.decorations,
      },
      view(editorView: EditorView) {
        let alive = true
        let requested = false
        const request = (view: EditorView) => {
          if (!alive || requested || !hasCodeBlock(view.state.doc)) return
          requested = true
          void loadRanges().then((ranges) => {
            if (!alive) return
            view.dispatch(view.state.tr.setMeta(key, { ranges }))
          })
        }
        request(editorView)
        return {
          update(view, previous) {
            if (!view.state.doc.eq(previous.doc)) request(view)
          },
          destroy() {
            alive = false
          },
        }
      },
    })
    return [plugin]
  },
})
