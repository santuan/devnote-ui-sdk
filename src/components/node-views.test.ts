import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// ProseMirror builds its view inside `new Editor(...)`, which runs in the body of
// `NoteEditor` — an owned scope. It calls every node view's `update` while it
// builds that view, so the signal a node view mirrors its node into is written
// during render. Solid 2 rejects that write unless the signal declares it as
// intentional (`ownedWrite`), and the rejection is not cosmetic: it throws out of
// the editor's construction, TanStack Router reports "Error in route match" and
// the app renders no panes at all. Only a dev build throws, so the browser tests
// (which run the production preview) never see it.
const source = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

const views: ReadonlyArray<[string, string]> = [
  ['code block', source('components/code-block-view.tsx')],
  ['image', source('components/image-node-view.tsx')],
  ['vault file', source('components/vault-file-node-view.tsx')],
]
const image = source('components/image-node-view.tsx')
const vaultFile = source('components/vault-file-node-view.tsx')

describe('node view signals', () => {
  for (const [name, text] of views) {
    test(`the ${name} node view mirrors its node in an intentional write`, () => {
      expect(text).toMatch(/createSignal\(props\.node, \{ ownedWrite: true \}\)/)
    })
  }

  test('the image view blocks remote sources before any img src', () => {
    expect(image).toContain("if (kind === 'remote')")
    expect(image).toContain('setBlocked(\'remote\')')
  })

  test('the vault file embed owns its events and opens the file in a tab', () => {
    expect(vaultFile).toContain('stopEvent: () => true')
    expect(vaultFile).toContain('ignoreMutation: () => true')
    expect(vaultFile).toContain('requestOpenVaultFile')
  })
})
