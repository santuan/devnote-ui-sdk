import { describe, expect, test } from 'vitest'
import { requestDatabaseReset, takeRequestedReset } from './database-reset'

// The reset is a hand-off between two loads, so what matters is that it survives
// one and is consumed exactly once — the delete it asks for cannot be repeated.
function withSession(run: () => void): void {
  const values = new Map<string, string>()
  const stub = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    clear: () => values.clear(),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() {
      return values.size
    },
  }
  Object.defineProperty(globalThis, 'sessionStorage', { value: stub, configurable: true })
  try {
    run()
  } finally {
    Reflect.deleteProperty(globalThis, 'sessionStorage')
  }
}

describe('the reset a broken open asks for', () => {
  test('nothing asks for a reset by default', () => {
    withSession(() => {
      expect(takeRequestedReset()).toBe(false)
    })
  })

  test('a request is taken by the next load, once', () => {
    withSession(() => {
      expect(requestDatabaseReset()).toBe(true)
      expect(takeRequestedReset()).toBe(true)
      // A second load must not delete again: the request was for that one open.
      expect(takeRequestedReset()).toBe(false)
    })
  })

  test('a browser that denies the store says so instead of pretending', () => {
    expect(requestDatabaseReset()).toBe(false)
    expect(takeRequestedReset()).toBe(false)
  })
})
