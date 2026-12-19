import { t } from './i18n'

/**
 * The code block language metadata: the selector's list and the file extension
 * each language prints after a code block's name. It is kept apart from the
 * highlighter so opening a note without code blocks does not pull in the
 * tokenizer or its language definitions.
 */

export const PLAIN_TEXT = 'plaintext'

/** The suffix a file name takes when the language has no natural one. */
const FALLBACK_EXTENSION = 'txt'

/**
 * The code block selector: plain text first, then the registered languages.
 * Each entry also carries the extension a code block's file name shows; the
 * extension is what the info string of the fence adds after `title=`.
 */
export const CODE_LANGUAGES: ReadonlyArray<{
  value: string
  label: string
  extension: string
}> = [
  { value: PLAIN_TEXT, label: 'Plain text', extension: 'txt' },
  { value: 'c', label: 'C', extension: 'c' },
  { value: 'cpp', label: 'C++', extension: 'cpp' },
  { value: 'csharp', label: 'C#', extension: 'cs' },
  { value: 'css', label: 'CSS', extension: 'css' },
  { value: 'diff', label: 'Diff', extension: 'diff' },
  { value: 'dockerfile', label: 'Dockerfile', extension: 'dockerfile' },
  { value: 'go', label: 'Go', extension: 'go' },
  { value: 'html', label: 'HTML', extension: 'html' },
  { value: 'java', label: 'Java', extension: 'java' },
  { value: 'js', label: 'JavaScript', extension: 'js' },
  { value: 'json', label: 'JSON', extension: 'json' },
  { value: 'jsx', label: 'JSX', extension: 'jsx' },
  { value: 'markdown', label: 'Markdown', extension: 'md' },
  { value: 'php', label: 'PHP', extension: 'php' },
  { value: 'python', label: 'Python', extension: 'py' },
  { value: 'ruby', label: 'Ruby', extension: 'rb' },
  { value: 'rust', label: 'Rust', extension: 'rs' },
  { value: 'shell', label: 'Shell', extension: 'sh' },
  { value: 'sql', label: 'SQL', extension: 'sql' },
  { value: 'toml', label: 'TOML', extension: 'toml' },
  { value: 'ts', label: 'TypeScript', extension: 'ts' },
  { value: 'tsx', label: 'TSX', extension: 'tsx' },
  { value: 'yaml', label: 'YAML', extension: 'yml' },
]

/** The selector's label for a language; proper names stay as they are. */
export function languageLabel(value: string): string {
  if (value === PLAIN_TEXT) return t('code.plainText')
  return CODE_LANGUAGES.find((entry) => entry.value === value)?.label ?? value
}

/**
 * The extension a block of this language shows after its file name. A language
 * the selector does not list (an imported fence such as `bash`) still gets a
 * name, so the header never prints a dangling dot.
 */
export function languageExtension(language: unknown): string {
  if (typeof language !== 'string') return FALLBACK_EXTENSION
  const value = language.trim()
  return CODE_LANGUAGES.find((entry) => entry.value === value)?.extension ?? FALLBACK_EXTENSION
}
