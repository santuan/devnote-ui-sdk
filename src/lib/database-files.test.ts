import { describe, expect, test } from 'vitest'
import { DATABASE_FILES, removeDatabaseFiles } from './database-files'

type Root = Parameters<typeof removeDatabaseFiles>[0]

/** A fake OPFS root that records the removals and can refuse one. */
function fakeRoot(refuse?: { name: string }) {
  const removed: string[] = []
  const root: Root = {
    removeEntry(name: string) {
      if (refuse?.name === name) {
        return Promise.reject(
          Object.assign(new Error(`could not remove ${name}`), { name: refuse.name }),
        )
      }
      if (name.startsWith('devnote.sqlite')) {
        removed.push(name)
        return Promise.resolve()
      }
      return Promise.reject(
        Object.assign(new Error(`${name} is not there`), { name: 'NotFoundError' }),
      )
    },
  }
  return { root, removed }
}

describe('removing the database files', () => {
  test('deletes the database and every sidecar', async () => {
    const { root, removed } = fakeRoot()

    await removeDatabaseFiles(root)

    expect(removed).toEqual([...DATABASE_FILES])
    // The journal and the WAL go with the main file: leaving one behind would
    // replay old writes onto the new database.
    expect(DATABASE_FILES).toHaveLength(4)
  })

  test('a missing file is already deleted and does not fail the reset', async () => {
    const { root } = fakeRoot()
    let calls = 0
    const counting: Root = {
      async removeEntry(name: string) {
        calls += 1
        return root.removeEntry(name)
      },
    }

    await expect(removeDatabaseFiles(counting)).resolves.toBeUndefined()
    expect(calls).toBe(DATABASE_FILES.length)
  })

  test('any other failure stops the reset instead of leaving half a database', async () => {
    const { root, removed } = fakeRoot({ name: 'devnote.sqlite-wal' })

    await expect(removeDatabaseFiles(root)).rejects.toThrow('could not remove devnote.sqlite-wal')
    // The earlier files went first, so the caller must not reopen and keep using
    // what is left.
    expect(removed).toEqual(['devnote.sqlite', 'devnote.sqlite-journal'])
  })
})
