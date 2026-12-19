import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, test } from 'vitest'

// Guards DESIGN.md › Components: only pass `data-*` attributes ui-sdk defines to
// its parts. An unknown one is silently ignored, so it reads as a setting and
// does nothing — `data-size="sm"` did exactly that.
const ROOT = new URL('../../', import.meta.url)
const SRC = new URL('src/', ROOT)
const CORE_CSS = [
  'node_modules/@ui-sdk/core/dist/web.css',
  'node_modules/@ui-sdk/core/dist/layer.css',
]
// Test hooks and the marker ui-sdk's docs recommend for elements of your own.
const ALLOWED = new Set(['data-testid', 'data-name'])

function knownDataAttributes(): Set<string> {
  const names = new Set<string>()

  for (const file of CORE_CSS) {
    const css = readFileSync(new URL(file, ROOT), 'utf8')
    for (const match of css.matchAll(/data-[a-z-]+/g)) names.add(match[0])
  }

  return names
}

function sourceFile(source: string): ts.SourceFile {
  return ts.createSourceFile('source.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
}

/** Local names bound to a `@ui-sdk/solid/*` import. */
function uiSdkParts(file: ts.SourceFile): Set<string> {
  const parts = new Set<string>()

  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const from = statement.moduleSpecifier
    if (!ts.isStringLiteral(from) || !from.text.startsWith('@ui-sdk/solid/')) continue
    const bindings = statement.importClause?.namedBindings
    if (!bindings || !ts.isNamedImports(bindings)) continue
    for (const element of bindings.elements) parts.add(element.name.text)
  }

  return parts
}

type Attribute = { line: number; element: string; attribute: string }

function dataAttributes(file: ts.SourceFile, parts: Set<string>): Array<Attribute> {
  const found: Array<Attribute> = []

  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const element = node.tagName.getText(file)
      if (parts.has(element)) {
        for (const property of node.attributes.properties) {
          if (!ts.isJsxAttribute(property)) continue
          const attribute = property.name.getText(file)
          if (!attribute.startsWith('data-')) continue
          const { line } = file.getLineAndCharacterOfPosition(property.getStart(file))
          found.push({ line: line + 1, element, attribute })
        }
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(file)
  return found
}

function unknownDataAttributes(source: string, known: Set<string>): Array<string> {
  const file = sourceFile(source)
  return dataAttributes(file, uiSdkParts(file))
    .filter((hit) => !known.has(hit.attribute) && !ALLOWED.has(hit.attribute))
    .map((hit) => `line ${hit.line} <${hit.element}> ${hit.attribute}`)
}

describe('ui-sdk data attributes', () => {
  test('passes only data attributes ui-sdk defines', () => {
    const known = knownDataAttributes()
    const files = (readdirSync(SRC, { recursive: true, encoding: 'utf8' }) as Array<string>)
      .filter((file) => file.endsWith('.tsx'))
      .sort()

    let inspected = 0
    const problems = files.flatMap((file) => {
      const source = readFileSync(new URL(file, SRC), 'utf8')
      const parsed = sourceFile(source)
      const attributes = dataAttributes(parsed, uiSdkParts(parsed))
      inspected += attributes.length
      return attributes
        .filter((hit) => !known.has(hit.attribute) && !ALLOWED.has(hit.attribute))
        .map((hit) => `${file}: line ${hit.line} <${hit.element}> ${hit.attribute}`)
    })

    // A scanner that finds no markup passes this test without proving anything.
    expect(inspected).toBeGreaterThanOrEqual(5)
    expect(problems).toEqual([])
  })

  test('the check rejects an attribute ui-sdk does not define', () => {
    const source = [
      "import { Button } from '@ui-sdk/solid/button'",
      'const example = <Button data-size="sm" data-testid="go" />',
    ].join('\n')

    expect(unknownDataAttributes(source, knownDataAttributes())).toEqual([
      'line 2 <Button> data-size',
    ])
  })
})
