import { createHighlighter } from '@tanstack/highlight/core'
import { c } from '@tanstack/highlight/languages/c'
import { cpp } from '@tanstack/highlight/languages/cpp'
import { csharp } from '@tanstack/highlight/languages/csharp'
import { css } from '@tanstack/highlight/languages/css'
import { diff } from '@tanstack/highlight/languages/diff'
import { dockerfile } from '@tanstack/highlight/languages/dockerfile'
import { go } from '@tanstack/highlight/languages/go'
import { html } from '@tanstack/highlight/languages/html'
import { java } from '@tanstack/highlight/languages/java'
import { js } from '@tanstack/highlight/languages/js'
import { json } from '@tanstack/highlight/languages/json'
import { jsx } from '@tanstack/highlight/languages/jsx'
import { markdown } from '@tanstack/highlight/languages/markdown'
import { php } from '@tanstack/highlight/languages/php'
import { python } from '@tanstack/highlight/languages/python'
import { ruby } from '@tanstack/highlight/languages/ruby'
import { rust } from '@tanstack/highlight/languages/rust'
import { shell } from '@tanstack/highlight/languages/shell'
import { sql } from '@tanstack/highlight/languages/sql'
import { toml } from '@tanstack/highlight/languages/toml'
import { ts } from '@tanstack/highlight/languages/ts'
import { tsx } from '@tanstack/highlight/languages/tsx'
import { yaml } from '@tanstack/highlight/languages/yaml'
import { PLAIN_TEXT } from './code-languages'

/**
 * Code blocks are highlighted with TanStack Highlight: a synchronous scanner of
 * registered languages that returns tokens in source order. It is not Shiki, and
 * it does not try to be: no TextMate grammars, no async initialization, a few
 * kilobytes instead of a megabyte. What a note needs is colour for common
 * snippets, and that is what it trades for the weight.
 *
 * Only the languages a note can plausibly hold are registered: every definition
 * is an explicit import, so this list is also the selector's list. This module
 * is loaded on demand by the highlight extension, so a note without code blocks
 * never pulls these definitions into the editor chunk.
 */

const LANGUAGES = [
  c,
  cpp,
  csharp,
  css,
  diff,
  dockerfile,
  go,
  html,
  java,
  js,
  json,
  jsx,
  markdown,
  php,
  python,
  ruby,
  rust,
  shell,
  sql,
  toml,
  ts,
  tsx,
  yaml,
] as const

let highlighter: ReturnType<typeof createHighlighter> | undefined

function tokenizer(): ReturnType<typeof createHighlighter> {
  highlighter ??= createHighlighter({ languages: LANGUAGES })
  return highlighter
}

/** One coloured span of the block's text, in document offsets from its start. */
export type CodeHighlightRange = {
  start: number
  end: number
  className: string
}

/**
 * The tokenizer is a synchronous scanner, and a hostile block (for example a
 * shell line with many heredocs, or arbitrarily long input) can make it do
 * quadratic work on the main thread. A block longer than this is tokenized
 * only up to the cap; the rest of its text renders plain, so opening a note can
 * never freeze the editor on a pathological code block.
 */
export const MAX_HIGHLIGHT_LENGTH = 8_000

/**
 * The block's text as ranges. Tokens carry their value, not their offset, and
 * the source is preserved exactly, so accumulating lengths is the mapping. A
 * language that is missing or unregistered comes back as escaped plaintext with
 * no classes, which is what an unhighlighted block is.
 */
export function highlightRanges(code: string, language: unknown): CodeHighlightRange[] {
  if (typeof language !== 'string') return []
  const name = language.trim()
  if (!name || name === PLAIN_TEXT) return []
  const source = code.length > MAX_HIGHLIGHT_LENGTH ? code.slice(0, MAX_HIGHLIGHT_LENGTH) : code

  const ranges: CodeHighlightRange[] = []
  let offset = 0
  for (const token of tokenizer().tokenize(source, { lang: name }).tokens) {
    const start = offset
    offset += token.value.length
    if (!token.className || start === offset) continue
    ranges.push({ start, end: offset, className: token.className })
  }
  return ranges
}
