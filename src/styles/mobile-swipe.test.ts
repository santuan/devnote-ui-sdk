import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// Guards the left-edge swipe that opens the stacked drawer and its browser
// back-gesture mitigation: non-passive document touch listeners, preventDefault
// once the gesture is horizontal, `overscroll-behavior-x: none` on the shell and
// `preventEdgeSwipe` on the ui-sdk Drawer.
const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8')
const app = readFileSync(new URL('../components/notes-app.tsx', import.meta.url), 'utf8')

function shellBlock(source: string): string {
  const start = source.indexOf('\n.shell {')
  expect(start, '.shell rule is missing').toBeGreaterThan(-1)
  const end = source.indexOf('\n}', start)
  return source.slice(start, end)
}

describe('stacked left-edge swipe', () => {
  test('the shell turns off horizontal overscroll without disabling vertical scroll', () => {
    const shell = shellBlock(css)
    expect(shell).toContain('overscroll-behavior-x: none;')
    expect(shell).toContain('overflow: hidden;')
  })

  test('the gesture uses document-level non-passive touch listeners and removes them', () => {
    expect(app).toMatch(/document\.addEventListener\('touchstart',[^\n]*\{\s*passive: false,\s*capture: true\s*\}\)/)
    expect(app).toMatch(/document\.addEventListener\('touchmove',[^\n]*\{\s*passive: false,\s*capture: true\s*\}\)/)
    expect(app).toMatch(/document\.addEventListener\('touchend',[^\n]*\{\s*passive: false,\s*capture: true\s*\}\)/)
    expect(app).toMatch(/document\.addEventListener\('touchcancel',[^\n]*\{\s*passive: false,\s*capture: true\s*\}\)/)
    for (const event of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      expect(app).toContain(`document.removeEventListener('${event}'`)
    }
  })

  test('the listener only runs while stacked with the drawer closed', () => {
    expect(app).toContain('() => stacked() && !mobileSidebarOpen()')
  })

  test('preventDefault runs once the gesture is horizontal, and the release opens the drawer', () => {
    expect(app).toContain('if (result.preventDefault && event.cancelable) event.preventDefault()')
    expect(app).toContain('if (endEdgeSwipe(state).open) setMobileSidebarOpen(true)')
    expect(app).toContain('edgeSwipeIgnored(event.target)')
    expect(app).toContain('[contenteditable]')
    expect(app).toContain("overflowX === 'auto' || overflowX === 'scroll'")
  })

  test('the open drawer asks ui-sdk to prevent the iOS edge swipe', () => {
    expect(app).toMatch(/<Drawer[\s\S]{0,140}side="start"[\s\S]{0,40}preventEdgeSwipe/)
  })
})
