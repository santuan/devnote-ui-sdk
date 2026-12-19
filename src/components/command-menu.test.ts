import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// No DOM test renders the palette, so the composition is checked where it is
// declared: the dialog draws the only frame and the Command inside gives its own
// up, the same way the scroll area already does.
const component = readFileSync(new URL('./command-menu.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8')

function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 's').exec(css)
  expect(match, `${selector} is not in src/styles/app.css`).not.toBeNull()
  return match![1]!
}

describe('the command menu is one surface', () => {
  test('the dialog draws the frame and the command gives its own up', () => {
    expect(component).toContain('class="command-palette"')
    expect(block('.command-palette')).toContain('border: 0')
    expect(block('.command-palette')).toContain('background: none')
  })

  test('the flattening reaches the primitive by its class, never by data-slot', () => {
    expect(css).not.toMatch(/\[data-slot='command'\]\s*\{[^}]*border:\s*0/s)
    expect(css).not.toMatch(/\[data-slot='command'\]\s*\{[^}]*background:\s*none/s)
  })
})
