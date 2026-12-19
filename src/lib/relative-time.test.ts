import { afterEach, describe, expect, test } from 'vitest'
import { setLocale } from './i18n'
import { editedTime, isoTimestamp, relativeTime } from './relative-time'

afterEach(() => setLocale('en'))

// The note list's age label. It is pure and clock-free: the caller passes "now",
// so every boundary is a fixed number and never a test that waits.
const NOW = 1_800_000_000_000
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

describe('relativeTime', () => {
  test('the first minute is “just now”, and a note from the future is too', () => {
    expect(relativeTime(NOW, NOW)).toBe('just now')
    expect(relativeTime(NOW - 59_999, NOW)).toBe('just now')
    // A clock that ran backwards must not print a negative age.
    expect(relativeTime(NOW + 5 * MINUTE, NOW)).toBe('just now')
  })

  test('minutes, hours and days each carry their own letter', () => {
    expect(relativeTime(NOW - MINUTE, NOW)).toBe('1m')
    expect(relativeTime(NOW - 12 * MINUTE, NOW)).toBe('12m')
    expect(relativeTime(NOW - (HOUR - 1), NOW)).toBe('59m')
    expect(relativeTime(NOW - HOUR, NOW)).toBe('1h')
    expect(relativeTime(NOW - 3 * HOUR, NOW)).toBe('3h')
    expect(relativeTime(NOW - (DAY - 1), NOW)).toBe('23h')
    expect(relativeTime(NOW - DAY, NOW)).toBe('1d')
    expect(relativeTime(NOW - 5 * DAY, NOW)).toBe('5d')
  })

  test('a week is the last rung before the calendar stops counting units', () => {
    expect(relativeTime(NOW - (7 * DAY - 1), NOW)).toBe('6d')
    expect(relativeTime(NOW - 7 * DAY, NOW)).toBe('1w')
    expect(relativeTime(NOW - 29 * DAY, NOW)).toBe('4w')
    expect(relativeTime(NOW - 30 * DAY, NOW)).toBe('1mo')
    expect(relativeTime(NOW - 364 * DAY, NOW)).toBe('12mo')
    expect(relativeTime(NOW - 365 * DAY, NOW)).toBe('1y')
    expect(relativeTime(NOW - 800 * DAY, NOW)).toBe('2y')
  })

  test('never prints a unit without its number', () => {
    // Every rung is a digit run plus one letter, so the row can hold a measure.
    for (const age of [MINUTE, 59 * MINUTE, HOUR, 23 * HOUR, DAY, 6 * DAY, 7 * DAY, 29 * DAY, 30 * DAY, 364 * DAY, 365 * DAY]) {
      expect(relativeTime(NOW - age, NOW)).toMatch(/^(just now|\d+(?:mo|[mhdwy]))$/)
    }
  })

  test('a timestamp that is not a number reads as now, never as NaN', () => {
    expect(relativeTime(Number.NaN, NOW)).toBe('just now')
    expect(relativeTime(Number.POSITIVE_INFINITY, NOW)).toBe('just now')
  })

  test('Spanish reads its own units and the tooltip sentence follows the locale', () => {
    setLocale('es')
    expect(relativeTime(NOW, NOW)).toBe('ahora mismo')
    expect(relativeTime(Number.NaN, NOW)).toBe('ahora mismo')
    expect(relativeTime(NOW - 12 * MINUTE, NOW)).toBe('12 min')
    expect(relativeTime(NOW - 3 * HOUR, NOW)).toBe('3 h')
    expect(relativeTime(NOW - 5 * DAY, NOW)).toBe('5 d')
    expect(relativeTime(NOW - 2 * 7 * DAY, NOW)).toBe('2 sem')
    expect(relativeTime(NOW - 30 * DAY, NOW)).toBe('1 mes')
    expect(relativeTime(NOW - 365 * DAY, NOW)).toBe('1 año')
    expect(editedTime(NOW, NOW)).toBe('Editado ahora mismo')
    expect(editedTime(NOW - 5 * MINUTE, NOW)).toBe('Editado hace 5 min')
  })
})

describe('isoTimestamp', () => {
  test('writes the moment `<time datetime>` expects', () => {
    expect(isoTimestamp(1_765_000_000_000)).toBe('2025-12-06T05:46:40.000Z')
  })

  test('an unusable timestamp writes nothing rather than “NaN”', () => {
    expect(isoTimestamp(Number.NaN)).toBe('')
  })
})

describe('editedTime in English', () => {
  test('keeps the tooltip sentence the list shipped with', () => {
    expect(editedTime(NOW, NOW)).toBe('Edited just now')
    expect(editedTime(NOW - 12 * MINUTE, NOW)).toBe('Edited 12m ago')
    expect(editedTime(NOW - 3 * HOUR, NOW)).toBe('Edited 3h ago')
  })
})
