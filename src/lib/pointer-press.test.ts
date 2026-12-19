import { describe, expect, test } from 'vitest'
import { mayStartDrag } from './pointer-press'

describe('mayStartDrag', () => {
  test('a primary mouse press starts a drag', () => {
    expect(mayStartDrag({ button: 0, isPrimary: true, pointerType: 'mouse' })).toBe(true)
  })

  test('a primary finger or pen starts a drag', () => {
    expect(mayStartDrag({ button: 0, isPrimary: true, pointerType: 'touch' })).toBe(true)
    expect(mayStartDrag({ button: 0, isPrimary: true, pointerType: 'pen' })).toBe(true)
  })

  test('a second finger starts nothing, so two drags never share the hover state', () => {
    expect(mayStartDrag({ button: 0, isPrimary: false, pointerType: 'touch' })).toBe(false)
    expect(mayStartDrag({ button: 0, isPrimary: false, pointerType: 'pen' })).toBe(false)
  })

  test('a non-left button starts nothing', () => {
    expect(mayStartDrag({ button: 1, isPrimary: true, pointerType: 'mouse' })).toBe(false)
    expect(mayStartDrag({ button: 2, isPrimary: true, pointerType: 'mouse' })).toBe(false)
  })

  test('an event with no pointer type is trusted, as the engine reports it', () => {
    expect(mayStartDrag({ button: 0, isPrimary: false, pointerType: '' })).toBe(true)
    expect(mayStartDrag({ button: 0, isPrimary: false })).toBe(true)
  })
})
