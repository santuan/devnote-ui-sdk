import { afterEach, describe, expect, test, vi } from 'vitest'
import type { VaultEntry } from './paths'
import { startVaultWatcher, vaultEntriesSignature } from './watch'

function entry(path: string, mtime = 1, size = 10): VaultEntry {
  return { path, name: path.split('/').at(-1)!, kind: 'file', mtime, size }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('vault entry signatures', () => {
  test('order does not matter but kind, path, mtime and size do', () => {
    const a = entry('a.png', 1, 10)
    const b = entry('b.png', 2, 20)
    expect(vaultEntriesSignature([b, a])).toBe(vaultEntriesSignature([a, b]))
    expect(vaultEntriesSignature([a])).not.toBe(vaultEntriesSignature([entry('a.png', 1, 11)]))
    expect(vaultEntriesSignature([a])).not.toBe(vaultEntriesSignature([entry('b.png', 1, 10)]))
  })
})

describe('polling watcher', () => {
  test('notifies once when the listed entries change and stops after stop()', async () => {
    vi.useFakeTimers()
    let entries = [entry('a.png')]
    const onChange = vi.fn()
    const watcher = startVaultWatcher({
      backend: { list: async () => entries },
      intervalMs: 100,
      initialSignature: vaultEntriesSignature(entries),
      onChange,
    })

    await vi.advanceTimersByTimeAsync(150)
    expect(onChange).not.toHaveBeenCalled()

    entries = [entry('renamed.png')]
    await vi.advanceTimersByTimeAsync(150)
    expect(onChange).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(250)
    expect(onChange).toHaveBeenCalledTimes(1)

    watcher.stop()
    entries = [entry('another.png')]
    await vi.advanceTimersByTimeAsync(400)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  test('trigger() checks before the next interval and coalesces bursts', async () => {
    vi.useFakeTimers()
    let entries = [entry('a.png')]
    const onChange = vi.fn()
    const watcher = startVaultWatcher({
      backend: { list: async () => entries },
      intervalMs: 60_000,
      initialSignature: vaultEntriesSignature(entries),
      onChange,
    })

    entries = [entry('b.png')]
    watcher.trigger()
    watcher.trigger()
    watcher.trigger()
    await vi.advanceTimersByTimeAsync(120)
    expect(onChange).toHaveBeenCalledTimes(1)
    watcher.stop()
  })
})
