import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// Guards DESIGN.md › Motion and the frame budget: motion comes from the token
// scale, never a parallel curve or a raw duration, and only properties the
// compositor can draw are animated.
const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8')
// Comments name the rules; only declarations can break them.
const code = css.replace(/\/\*[\s\S]*?\*\//g, '')

const DURATION_TOKENS = ['--duration-press', '--duration-quick', '--duration-ui', '--duration-overlay']
const EASE_TOKENS = ['--ease', '--ease-out', '--ease-in-out', '--ease-drawer']

/** The body of the first rule whose selector is exactly `selector`. */
function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 's').exec(code)
  expect(match, `${selector} is not in src/styles/app.css`).not.toBeNull()
  return match![1]!
}

function animatedProperties(transition: string): string[] {
  return transition
    .split(',')
    .map((part) => part.trim().split(/\s+/)[0]!)
    .filter(Boolean)
}

describe('motion tokens', () => {
  test('defines the whole scale', () => {
    for (const token of [...DURATION_TOKENS, ...EASE_TOKENS]) expect(code).toContain(`${token}:`)
  })

  test('writes no duration or curve outside the token definitions', () => {
    expect(code.match(/\d+ms/g) ?? []).toHaveLength(DURATION_TOKENS.length)
    expect(code.match(/cubic-bezier\(/g) ?? []).toHaveLength(EASE_TOKENS.length)
  })

  test('never uses ease-in, which delays the frame people watch', () => {
    expect(code).not.toMatch(/ease-in(?![-\w])/)
  })

  test('never transitions every property', () => {
    expect(code).not.toMatch(/transition:\s*all\b/)
  })
})

describe('dialog motion', () => {
  // Both dialogs are one language: the confirmation repeats the settings
  // dialog's declarations, and this holds them to the same scale.
  const DIALOGS = ["[data-slot='dialog-content']", "[data-slot='alert-dialog-content']"]

  test('animates only compositor properties, in the documented order', () => {
    for (const dialog of DIALOGS) {
      const transition = /transition:\s*([^;]+);/s.exec(block(dialog))![1]!

      expect(animatedProperties(transition), dialog).toEqual(['opacity', 'scale'])
    }
  })

  test('starts from a visible shape, never from scale(0)', () => {
    for (const dialog of DIALOGS) {
      const scale = /scale:\s*([^;]+);/.exec(
        block(`${dialog}:is([data-starting-style], [data-ending-style])`),
      )![1]

      expect(Number(scale), dialog).toBeGreaterThanOrEqual(0.9)
    }
  })

  test('exits faster than it enters', () => {
    for (const dialog of DIALOGS) {
      const exit = block(`${dialog}[data-ending-style]`)

      expect(exit, dialog).toMatch(/transition-duration:\s*var\(--duration-quick\)/)
    }
  })

  test('keeps the fade and drops the movement when motion is reduced', () => {
    expect(code).toMatch(/@media \(prefers-reduced-motion: reduce\)/)
    expect(code).toMatch(/scale:\s*1;/)
  })
})
