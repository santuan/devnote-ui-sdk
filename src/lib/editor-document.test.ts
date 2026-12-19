import { describe, expect, test } from 'vitest'
import {
  documentToMarkdown,
  editorExtensions,
  emptyDocument,
  markdownToDocument,
  normalizeBody,
} from './editor-document'

describe('markdown and documents', () => {
  test('markdown parses into a document and serializes back', () => {
    const source = '# Título\n\n**negrita**, `código` y una lista:\n\n- uno\n- dos'
    const document = markdownToDocument(source)
    expect(document.type).toBe('doc')
    expect(documentToMarkdown(document)).toBe(source)
  })

  test('an empty markdown body becomes an empty paragraph', () => {
    expect(markdownToDocument('   ')).toEqual(emptyDocument())
    expect(documentToMarkdown(emptyDocument())).toBe('')
  })

  test('code blocks survive the round trip', () => {
    const source = '```ts\nconst a = 1\n```'
    const document = markdownToDocument(source)
    expect(documentToMarkdown(document)).toBe(source)
  })

  test('images round trip through markdown', () => {
    const source = '![Hola](https://x/y.png)'
    expect(documentToMarkdown(markdownToDocument(source))).toBe(source)
  })

  test('a vault-relative image round trips through markdown', () => {
    const source = '![Photo](assets/photo.png)'
    const document = markdownToDocument(source)
    expect(document.content?.[0]).toMatchObject({
      type: 'image',
      attrs: { src: 'assets/photo.png', alt: 'Photo' },
    })
    expect(documentToMarkdown(document)).toBe(source)
  })

  test('vault video and PDF embeds parse from ![[path]] and render back', () => {
    const source = '![[clips/demo.mp4]]\n\n![[docs/manual.pdf]]'
    const document = markdownToDocument(source)
    expect(document.content).toEqual([
      expect.objectContaining({
        type: 'vaultFile',
        attrs: expect.objectContaining({ path: 'clips/demo.mp4', kind: 'video' }),
      }),
      expect.objectContaining({
        type: 'vaultFile',
        attrs: expect.objectContaining({ path: 'docs/manual.pdf', kind: 'pdf' }),
      }),
    ])
    expect(documentToMarkdown(document)).toBe(source)
  })

  test('an embed of an unsupported or unsafe path stays text', () => {
    const document = markdownToDocument('![[notes/a.md]]')
    expect(JSON.stringify(document)).not.toContain('"vaultFile"')
    const unsafe = markdownToDocument('![[../secret.mp4]]')
    expect(JSON.stringify(unsafe)).not.toContain('"vaultFile"')
  })

  test('vault embeds survive a mixed document round trip', () => {
    const source = 'Intro\n\n![[docs/manual.pdf]]\n\nOutro'
    expect(documentToMarkdown(markdownToDocument(source))).toBe(source)
  })

  test('an image width is dropped on export, because Markdown cannot express it', () => {
    const document = {
      type: 'doc',
      content: [
        { type: 'image', attrs: { src: 'https://x/y.png', alt: 'Hola', width: 50 } },
      ],
    }
    expect(documentToMarkdown(document)).toBe('![Hola](https://x/y.png)')
  })

  test('a legacy string body becomes a document', () => {
    const document = normalizeBody('texto **viejo**')
    expect(document.type).toBe('doc')
    expect(documentToMarkdown(document)).toBe('texto **viejo**')
  })

  test('a valid document passes through untouched', () => {
    const document = markdownToDocument('hola')
    expect(normalizeBody(document)).toBe(document)
  })

  test('garbage falls back to an empty document', () => {
    expect(normalizeBody(null)).toEqual(emptyDocument())
    expect(normalizeBody({ type: 'paragraph' })).toEqual(emptyDocument())
  })

  test('empty documents are independent objects', () => {
    const first = emptyDocument()
    first.content![0]!.content = [{ type: 'text', text: 'mutated' }]
    expect(emptyDocument().content![0]!.content).toBeUndefined()
  })
})

describe('editor extensions', () => {
  test('the table supports column resizing', () => {
    const table = editorExtensions.find((extension) => extension.name === 'table') as
      | { options?: { resizable?: boolean } }
      | undefined

    expect(table?.options?.resizable).toBe(true)
  })

  test('links do not navigate on click', () => {
    const starterKit = editorExtensions.find(
      (extension) => extension.name === 'starterKit',
    ) as { options?: { link?: { openOnClick?: boolean } } } | undefined

    expect(starterKit?.options?.link?.openOnClick).toBe(false)
  })

  test('the StarterKit child link extension receives openOnClick false', () => {
    const starterKit = editorExtensions.find(
      (extension) => extension.name === 'starterKit',
    ) as { config?: { addExtensions?: () => Array<{ name?: string; options?: { openOnClick?: boolean } }> } } | undefined
    const link = (starterKit?.config?.addExtensions?.call(starterKit) ?? []).find(
      (extension) => extension.name === 'link',
    )

    expect(link?.options?.openOnClick).toBe(false)
  })

  test('links keep their mark and round-trip', () => {
    const source = '[a](https://x)'
    const document = markdownToDocument(source)
    const paragraph = document.content?.[0]
    const text = paragraph?.content?.[0]

    expect(text?.text).toBe('a')
    expect(text?.marks).toContainEqual(
      expect.objectContaining({
        type: 'link',
        attrs: expect.objectContaining({ href: 'https://x' }),
      }),
    )
    expect(documentToMarkdown(document)).toBe(source)
  })
})
