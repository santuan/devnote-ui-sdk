import { describe, expect, test } from 'vitest'
import { stepTab, wheelStep, WHEEL_STEP_PX } from './tab-wheel'

describe('wheelStep', () => {
  test('one notch of the wheel steps once and spends its travel', () => {
    expect(wheelStep(0, 100)).toEqual({ accum: 0, step: 1 })
  })

  test('a big notch advances exactly one tab, never two', () => {
    expect(wheelStep(0, 120)).toEqual({ accum: 0, step: 1 })
    expect(wheelStep(0, 400)).toEqual({ accum: 0, step: 1 })
  })

  test('travel below the threshold steps nothing and waits', () => {
    expect(wheelStep(0, 39)).toEqual({ accum: 39, step: 0 })
    expect(wheelStep(0, WHEEL_STEP_PX - 1)).toEqual({ accum: WHEEL_STEP_PX - 1, step: 0 })
  })

  test('two small moves add up to one step', () => {
    const first = wheelStep(0, 20)
    expect(first.step).toBe(0)
    expect(wheelStep(first.accum, 20)).toEqual({ accum: 0, step: 1 })
  })

  test('the sign drives the direction and outlives a single event', () => {
    const first = wheelStep(0, -20)
    expect(first).toEqual({ accum: -20, step: 0 })
    expect(wheelStep(first.accum, -30)).toEqual({ accum: 0, step: -1 })
  })

  test('the accumulator keeps its sign, so a reversal spends it first', () => {
    expect(wheelStep(0, 30)).toEqual({ accum: 30, step: 0 })
    expect(wheelStep(30, -20)).toEqual({ accum: 10, step: 0 })
    expect(wheelStep(30, -70)).toEqual({ accum: 0, step: -1 })
  })
})

describe('stepTab', () => {
  const notes = ['a', 'b', 'c']

  test('forward walks the strip and wraps off the last tab', () => {
    expect(stepTab(notes, 'a', 1)).toBe('b')
    expect(stepTab(notes, 'b', 1)).toBe('c')
    expect(stepTab(notes, 'c', 1)).toBe('a')
  })

  test('backward walks the strip and wraps off the first tab', () => {
    expect(stepTab(notes, 'c', -1)).toBe('b')
    expect(stepTab(notes, 'b', -1)).toBe('a')
    expect(stepTab(notes, 'a', -1)).toBe('c')
  })

  test('two tabs trade places in both directions', () => {
    expect(stepTab(['a', 'b'], 'a', 1)).toBe('b')
    expect(stepTab(['a', 'b'], 'b', 1)).toBe('a')
    expect(stepTab(['a', 'b'], 'a', -1)).toBe('b')
  })

  test('nothing to cycle: no tab, or a single one', () => {
    expect(stepTab([], null, 1)).toBeNull()
    expect(stepTab([], null, -1)).toBeNull()
    expect(stepTab(['a'], 'a', 1)).toBeNull()
    expect(stepTab(['a'], 'a', -1)).toBeNull()
  })

  test('no active tab leaves the strip as it is', () => {
    expect(stepTab(notes, null, 1)).toBeNull()
    expect(stepTab(notes, null, -1)).toBeNull()
  })

  test('an active tab that is gone falls in from the end the wheel came from', () => {
    expect(stepTab(notes, 'closed', 1)).toBe('a')
    expect(stepTab(notes, 'closed', -1)).toBe('c')
  })
})
