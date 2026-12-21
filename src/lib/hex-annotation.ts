import type { JSONContent } from '@tiptap/core'

/**
 * The summary hex writes for a voice/screen annotation capture. It starts with
 * a bracketed header carrying the duration, target app/window and the capture
 * bundle path; the body holds cropped target and the timestamped observations.
 */
export type HexAnnotationItem = {
  text: string
  details: string[]
}

export type HexAnnotation = {
  duration: string
  app: string
  windowTitle: string
  bundlePath: string
  croppedTo: string | null
  items: HexAnnotationItem[]
}

const HEADER =
  /^\[hex-annotate\s+(\d+:\d+(?::\d+)?)\s+·\s+(.+?)\s+·\s+(.+?)\]$/u
const TARGET_WITH_TITLE = /^(.+?)\s+“(.+)”$/u
const META_LINE = /^Open contact-sheet\.webp and frames\/ in that folder/i

function cleanLine(line: string): string {
  return line.replace(/\r$/, '').trimEnd()
}

/**
 * Parses one pasted hex summary, or returns null when the text is not one.
 * The header must be the first non-empty line; the AI-facing instruction line
 * is dropped because the note already embeds the contact sheet.
 */
export function parseHexAnnotation(text: string): HexAnnotation | null {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(cleanLine)
  const first = lines.findIndex((line) => line.trim() !== '')
  if (first === -1) return null
  const header = HEADER.exec(lines[first]!.trim())
  if (!header) return null
  const target = header[2]!.trim()
  const titled = TARGET_WITH_TITLE.exec(target)
  const app = (titled ? titled[1]! : target).trim()
  const windowTitle = titled ? titled[2]!.trim() : ''
  const bundlePath = header[3]!.trim().replace(/[\\/]+$/, '')
  if (!bundlePath.toLowerCase().endsWith('.hexannotation')) return null

  let croppedTo: string | null = null
  const items: HexAnnotationItem[] = []
  let current: HexAnnotationItem | null = null
  for (const line of lines.slice(first + 1)) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    if (META_LINE.test(trimmed)) continue
    if (trimmed.startsWith('Cropped to:')) {
      croppedTo = trimmed.slice('Cropped to:'.length).trim() || null
      continue
    }
    if (trimmed.startsWith('- ')) {
      current = { text: trimmed.slice(2).trim(), details: [] }
      items.push(current)
      continue
    }
    if (current && /^\s/.test(line)) {
      current.details.push(trimmed.replace(/^-\s+/, ''))
      continue
    }
    if (current) current.details.push(trimmed)
  }
  return {
    duration: header[1]!,
    app,
    windowTitle,
    bundlePath,
    croppedTo,
    items,
  }
}

function text(value: string, bold = false): JSONContent {
  return bold
    ? { type: 'text', text: value, marks: [{ type: 'bold' }] }
    : { type: 'text', text: value }
}

/**
 * Builds the note content for one pasted annotation. The contact sheet is a
 * vault-relative image node when it was copied into the vault; without it the
 * text still lands formatted instead of throwing the paste away.
 */
export function hexAnnotationContent(
  annotation: HexAnnotation,
  imagePath: string | null,
): JSONContent[] {
  const title =
    annotation.windowTitle && annotation.windowTitle !== annotation.app
      ? `${annotation.app} · “${annotation.windowTitle}”`
      : annotation.app
  const heading: JSONContent[] = [
    text(`Hex annotation · ${annotation.duration}`, true),
    text(` — ${title}`),
  ]
  const nodes: JSONContent[] = [{ type: 'paragraph', content: heading }]
  if (imagePath) {
    nodes.push({
      type: 'image',
      attrs: { src: imagePath, alt: `Hex annotation · ${annotation.duration}` },
    })
  }
  if (annotation.croppedTo) {
    nodes.push({
      type: 'paragraph',
      content: [text(`Cropped to: ${annotation.croppedTo}`)],
    })
  }
  if (annotation.items.length > 0) {
    nodes.push({
      type: 'bulletList',
      content: annotation.items.map((item) => ({
        type: 'listItem',
        content: [
          { type: 'paragraph', content: [text(item.text)] },
          ...(item.details.length > 0
            ? [
                {
                  type: 'bulletList' as const,
                  content: item.details.map((detail) => ({
                    type: 'listItem' as const,
                    content: [{ type: 'paragraph' as const, content: [text(detail)] }],
                  })),
                },
              ]
            : []),
        ],
      })),
    })
  }
  return nodes
}

export const HEX_ANNOTATION_ERROR_EVENT = 'devnote:hex-annotation-error'

export function requestHexAnnotationError(reason: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent(HEX_ANNOTATION_ERROR_EVENT, { detail: { reason } }),
  )
}

export function hexAnnotationErrorReasonOf(event: Event): string | null {
  const detail = (event as CustomEvent<{ reason?: unknown }>).detail
  return typeof detail?.reason === 'string' && detail.reason !== '' ? detail.reason : null
}
