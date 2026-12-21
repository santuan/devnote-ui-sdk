import { describe, expect, test } from 'vitest'
import { documentToMarkdown } from './editor-document'
import { hexAnnotationContent, parseHexAnnotation } from './hex-annotation'

const SAMPLE = `[hex-annotate 0:15 · Brave Browser “Mar Chiquita | Mar Chiquita - Brave” · C:\\Users\\stn\\AppData\\Local\\hex\\annotations\\1797735625225-b027c096fbd1b32b20540f8229d7ba72.hexannotation]
Open contact-sheet.webp and frames/ in that folder before changing anything: the marks and words only make sense on the images, which can show more than the text does.
Cropped to: Brave Browser
- #1 (0:08) “En mobile, sacarle este fade blanco a transparente.”
  ① circled region x 0.40–0.47, y 0.35–0.84
`

describe('hex annotation summary parsing', () => {
  test('reads the header, crop line and timestamped observations', () => {
    const parsed = parseHexAnnotation(SAMPLE)
    expect(parsed).toEqual({
      duration: '0:15',
      app: 'Brave Browser',
      windowTitle: 'Mar Chiquita | Mar Chiquita - Brave',
      bundlePath:
        'C:\\Users\\stn\\AppData\\Local\\hex\\annotations\\1797735625225-b027c096fbd1b32b20540f8229d7ba72.hexannotation',
      croppedTo: 'Brave Browser',
      items: [
        {
          text: '#1 (0:08) “En mobile, sacarle este fade blanco a transparente.”',
          details: ['① circled region x 0.40–0.47, y 0.35–0.84'],
        },
      ],
    })
  })

  test('a capture whose target equals the app omits the quoted window title', () => {
    const parsed = parseHexAnnotation(`[hex-annotate 0:13 · Devnote · C:\\Users\\stn\\AppData\\Local\\hex\\annotations\\1797820007646-120f21dc78d2e8afd5dc8d5387c0874e.hexannotation]
Open contact-sheet.webp and frames/ in that folder before changing anything: the marks and words only make sense on the images, which can show more than the text does.
Cropped to: the activity in Devnote
- #1 (0:09) “Que estos botones sean justify between.”
  ① circled region x 0.42–0.59, y 0.39–0.66
  ② drew a line from x 0.50, y 0.43 to x 0.50, y 0.48`)
    expect(parsed).toMatchObject({
      duration: '0:13',
      app: 'Devnote',
      windowTitle: '',
      bundlePath:
        'C:\\Users\\stn\\AppData\\Local\\hex\\annotations\\1797820007646-120f21dc78d2e8afd5dc8d5387c0874e.hexannotation',
      croppedTo: 'the activity in Devnote',
    })
    expect(parsed!.items).toHaveLength(1)
    expect(parsed!.items[0]!.details).toHaveLength(2)
    const content = hexAnnotationContent(parsed!, 'assets/contact-sheet.webp')
    expect(content[0]!.content?.map((node) => node.text)).toEqual([
      'Hex annotation · 0:13',
      ' — Devnote',
    ])
  })

  test('ignores leading blank lines and rejects plain text or another folder type', () => {
    expect(parseHexAnnotation(`\n\n${SAMPLE}`)?.duration).toBe('0:15')
    expect(parseHexAnnotation('just a note')).toBeNull()
    expect(parseHexAnnotation('[hex-annotate 0:15 · App “Title” · C:\\tmp\\dir]')).toBeNull()
    expect(parseHexAnnotation('')).toBeNull()
  })

  test('formats the paste as heading, image, crop and nested bullet list', () => {
    const parsed = parseHexAnnotation(SAMPLE)!
    const content = hexAnnotationContent(parsed, 'assets/contact-sheet.webp')
    expect(content[0]).toMatchObject({ type: 'paragraph' })
    expect(content[0]!.content?.map((node) => node.text)).toEqual([
      'Hex annotation · 0:15',
      ' — Brave Browser · “Mar Chiquita | Mar Chiquita - Brave”',
    ])
    expect(content[1]).toMatchObject({
      type: 'image',
      attrs: {
        src: 'assets/contact-sheet.webp',
        alt: 'Hex annotation · 0:15',
      },
    })
    expect(content[2]).toMatchObject({
      type: 'paragraph',
      content: [{ text: 'Cropped to: Brave Browser' }],
    })
    expect(content[3]).toMatchObject({
      type: 'bulletList',
      content: [
        {
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [{ text: '#1 (0:08) “En mobile, sacarle este fade blanco a transparente.”' }],
            },
            {
              type: 'bulletList',
              content: [
                {
                  type: 'listItem',
                  content: [
                    {
                      type: 'paragraph',
                      content: [{ text: '① circled region x 0.40–0.47, y 0.35–0.84' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    })
  })

  test('the generated nodes serialize through the shared Markdown manager', () => {
    const parsed = parseHexAnnotation(SAMPLE)!
    const markdown = documentToMarkdown({
      type: 'doc',
      content: hexAnnotationContent(parsed, 'assets/contact-sheet.webp'),
    })
    expect(markdown).toContain('![Hex annotation · 0:15](assets/contact-sheet.webp)')
    expect(markdown).toContain('- #1 (0:08)')
    expect(markdown).toContain('  - ① circled region')
    expect(markdown).not.toContain('Open contact-sheet.webp')
  })

  test('without an imported image the formatted text still lands', () => {
    const parsed = parseHexAnnotation(SAMPLE)!
    const content = hexAnnotationContent(parsed, null)
    expect(content.some((node) => node.type === 'image')).toBe(false)
    expect(content[1]).toMatchObject({ type: 'paragraph' })
  })
})
