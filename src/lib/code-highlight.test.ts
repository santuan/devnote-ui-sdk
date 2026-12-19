import { describe, expect, test } from 'vitest'
import { highlightRanges, MAX_HIGHLIGHT_LENGTH } from './code-highlight'
import { CODE_LANGUAGES, languageExtension, PLAIN_TEXT } from './code-languages'

/**
 * The ranges are offsets into the block's own text, so the first law is that
 * they map back to the source they claim to colour: a token that points one
 * character off paints the wrong word.
 */

const slices = (code: string, language: string) =>
  highlightRanges(code, language).map((range) => ({
    text: code.slice(range.start, range.end),
    className: range.className,
  }))

describe('code highlight ranges', () => {
  test('a keyword and a number come back as their own spans', () => {
    const tokens = slices('const answer = 42', 'ts')
    expect(tokens).toContainEqual({ text: 'const', className: 'keyword' })
    expect(tokens).toContainEqual({ text: '42', className: 'number' })
  })

  test('every range stays inside the text and never overlaps the next one', () => {
    const code = 'export function sum(a: number, b: number) {\n  return a + b\n}'
    const ranges = highlightRanges(code, 'ts')

    expect(ranges.length).toBeGreaterThan(0)
    let previousEnd = 0
    for (const range of ranges) {
      expect(range.start).toBeGreaterThanOrEqual(previousEnd)
      expect(range.end).toBeGreaterThan(range.start)
      expect(range.end).toBeLessThanOrEqual(code.length)
      previousEnd = range.end
    }
  })

  test('an alias highlights as its language, so `bash` is shell', () => {
    expect(slices('echo $HOME', 'bash')).toContainEqual({
      text: '$HOME',
      className: 'variable',
    })
  })

  test('an unregistered language is plain text, not an error', () => {
    expect(highlightRanges('some words', 'brainfuck')).toEqual([])
  })

  test('a missing language leaves the block untouched', () => {
    expect(highlightRanges('const a = 1', null)).toEqual([])
    expect(highlightRanges('const a = 1', undefined)).toEqual([])
    expect(highlightRanges('const a = 1', '')).toEqual([])
  })

  test('plain text is not a language to highlight', () => {
    expect(highlightRanges('any words', PLAIN_TEXT)).toEqual([])
  })

  test('an empty block has nothing to paint', () => {
    expect(highlightRanges('', 'ts')).toEqual([])
  })

  test('a block longer than the work cap tokenizes only the prefix', () => {
    const long = 'const a = 1\n'.repeat(Math.ceil(MAX_HIGHLIGHT_LENGTH / 12) + 50)
    const ranges = highlightRanges(long, 'ts')

    expect(long.length).toBeGreaterThan(MAX_HIGHLIGHT_LENGTH)
    expect(ranges.length).toBeGreaterThan(0)
    for (const range of ranges) {
      expect(range.end).toBeLessThanOrEqual(MAX_HIGHLIGHT_LENGTH)
    }
  })

  test('a pathological heredoc line stops at the cap', () => {
    const code = '<<A '.repeat(MAX_HIGHLIGHT_LENGTH / 4 + 100)
    const ranges = highlightRanges(code, 'shell')
    expect(ranges.every((range) => range.end <= MAX_HIGHLIGHT_LENGTH)).toBe(true)
  })
})

describe('the code block language list', () => {
  test('starts with plain text and has no duplicates', () => {
    expect(CODE_LANGUAGES[0]).toEqual({
      value: PLAIN_TEXT,
      label: 'Plain text',
      extension: 'txt',
    })
    const values = CODE_LANGUAGES.map((language) => language.value)
    expect(new Set(values).size).toBe(values.length)
  })

  test('every listed language has a non-empty extension', () => {
    for (const language of CODE_LANGUAGES) {
      expect(language.extension, language.value).toBeTruthy()
      expect(language.extension, language.value).not.toContain('.')
    }
  })

  test('the helper returns every listed language’s own extension', () => {
    for (const language of CODE_LANGUAGES) {
      expect(languageExtension(language.value), language.value).toBe(language.extension)
    }
  })

  test('the extension is the one the selector lists for the language', () => {
    const expected = {
      plaintext: 'txt',
      ts: 'ts',
      js: 'js',
      python: 'py',
      shell: 'sh',
      csharp: 'cs',
      yaml: 'yml',
      markdown: 'md',
      dockerfile: 'dockerfile',
    }
    for (const [value, extension] of Object.entries(expected)) {
      expect(languageExtension(value), value).toBe(extension)
    }
  })

  test('an unlisted or missing language falls back to txt', () => {
    expect(languageExtension('brainfuck')).toBe('txt')
    expect(languageExtension('bash')).toBe('txt')
    expect(languageExtension(null)).toBe('txt')
    expect(languageExtension(undefined)).toBe('txt')
    expect(languageExtension('')).toBe('txt')
    expect(languageExtension('   ')).toBe('txt')
  })
})
