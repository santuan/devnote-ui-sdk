import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// No DOM test runs in this project, so the source is the evidence: a database
// that will not open takes the whole screen, asks nothing that can be clicked
// past, and offers exactly the two ways out.
const route = readFileSync(new URL('../routes/index.tsx', import.meta.url), 'utf8')
const screen = readFileSync(new URL('./database-error.tsx', import.meta.url), 'utf8')
const english = readFileSync(new URL('../lib/i18n/en.ts', import.meta.url), 'utf8')
const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8')

/** The body of the first rule whose selector is exactly `selector`. */
function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 's').exec(css)
  expect(match, `${selector} is not in src/styles/app.css`).not.toBeNull()
  return match![1]!
}

describe('a database that will not open blocks the app', () => {
  test('the route replaces the shell instead of printing a line inside it', () => {
    expect(route).toContain("import('~/components/database-error')")
    expect(route).toMatch(/when=\{failure\(\)\}[\s\S]*<DatabaseError error=\{error\(\)\} \/>/)
    // The failure used to be a hint in the sidebar and a line in the canvas.
    expect(route).not.toContain('Could not open the local database')
    expect(route).not.toContain('props.failure')
  })

  test('the screen is an alert dialog that covers the viewport', () => {
    expect(screen).toContain('role="alertdialog"')
    expect(screen).toContain('aria-modal="true"')
    const root = block('.db-error')
    expect(root).toContain('min-height: 100dvh')
    expect(root).toContain('place-items: center')
    expect(root).toContain('padding: var(--gutter)')
  })

  test('nothing on it dismisses the failure', () => {
    // The only exits are a retry and a reset; a close control would leave the
    // user in a shell whose store never opened.
    const buttons = screen.match(/<Button[\s\S]*?>/g) ?? []
    expect(buttons).toHaveLength(2)
    expect(screen).not.toContain('DialogClose')
    expect(screen).not.toContain('onOpenChange')
  })

  test('starting over asks the next load to delete, then reloads', () => {
    // Deleting here fails: the open that just failed left its worker holding the
    // file, and OPFS refuses to remove a file that is still open.
    expect(screen).toContain('requestDatabaseReset()')
    expect(screen).not.toContain('resetNotesDatabase')
    expect(screen).toMatch(/globalThis\.location\.reload\(\)/)
    expect(screen).toContain('data-testid="db-error-reset"')
    expect(screen).toContain("t('db.reset')")
    expect(english).toContain('Delete the local database and start over')
  })

  test('the reset runs before the next load opens anything', () => {
    const db = readFileSync(new URL('../lib/notes-db.ts', import.meta.url), 'utf8')
    const init = db.slice(db.indexOf('async function init()'))
    const reset = init.indexOf('runRequestedReset(')
    const open = init.indexOf('openBrowserWASQLiteOPFSDatabase')
    expect(reset).toBeGreaterThan(-1)
    expect(open).toBeGreaterThan(reset)
    expect(init).toContain('await removeDatabaseFiles(root)')
  })

  test('the screen warns about another tab holding the database', () => {
    expect(screen).toContain("t('db.detail')")
    expect(english).toContain('Another Devnote tab holds it open')
  })

  test('the browser’s own words are shown', () => {
    expect(screen).toContain('data-testid="db-error-reason"')
    expect(screen).toContain('{String(props.error)}')
  })
})
