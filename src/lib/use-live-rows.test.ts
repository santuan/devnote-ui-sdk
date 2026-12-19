import { createCollection, localOnlyCollectionOptions } from '@tanstack/db'
import { createRoot, flush } from 'solid-js'
import { describe, expect, test, vi } from 'vitest'

// The store recovery is a page-level singleton that reopens the SQLite store;
// here it is only the bell this hook listens for.
const { recovered } = vi.hoisted(() => ({ recovered: [] as Array<() => void> }))
vi.mock('./notes-recovery', () => ({
  onStoreRecovered: (listener: () => void) => {
    recovered.push(listener)
    return () => {
      recovered.splice(recovered.indexOf(listener), 1)
    }
  },
}))

import { useLiveRows } from './use-live-rows'

type Row = { id: string; title: string }

let nextId = 0

/**
 * A memory collection stands in for the persisted one: what matters here is the
 * live query's publication, not where the rows come from.
 */
function makeRows(rows: Row[]) {
  const collection = createCollection(
    localOnlyCollectionOptions<Row, string>({
      id: `live-rows-${nextId++}`,
      getKey: (row) => row.id,
    }),
  )
  for (const row of rows) collection.insert(row)
  return collection
}

const titles = (rows: Row[]) => rows.map((row) => row.title).sort()

describe('useLiveRows', () => {
  test('a delete of a row that was already there removes it', () => {
    // A row loaded before the subscription is the case that used to be silent:
    // the live query applied the delete, but the accessor never heard about it,
    // so the list kept the row until a reload.
    const collection = makeRows([
      { id: 'kept', title: 'Kept' },
      { id: 'doomed', title: 'Doomed' },
    ])

    const dispose = createRoot((stop) => {
      const rows = useLiveRows<Row>((q) => q.from({ row: collection }))
      expect(titles(rows())).toEqual(['Doomed', 'Kept'])

      collection.delete('doomed')
      flush()

      expect(titles(rows())).toEqual(['Kept'])
      return stop
    })
    dispose()
  })

  test('a row inserted after the subscription still shows up', () => {
    const collection = makeRows([])

    const dispose = createRoot((stop) => {
      const rows = useLiveRows<Row>((q) => q.from({ row: collection }))
      expect(rows()).toEqual([])

      collection.insert({ id: 'late', title: 'Late' })
      flush()

      expect(titles(rows())).toEqual(['Late'])
      return stop
    })
    dispose()
  })
})

describe('a reopened store', () => {
  test('builds the live query again and keeps publishing its rows', () => {
    const collection = makeRows([])

    const dispose = createRoot((stop) => {
      const rows = useLiveRows<Row>((q) => q.from({ row: collection }))
      collection.insert({ id: 'kept', title: 'Kept' })
      flush()
      expect(titles(rows())).toEqual(['Kept'])

      // The reopen ends the live query this hook built; the hook builds it
      // again over the same collection and reads the rows back.
      const reopen = recovered.at(-1)
      expect(reopen).toBeDefined()
      reopen!()
      flush()
      expect(titles(rows())).toEqual(['Kept'])

      // The rebuilt query is the one publishing now.
      collection.insert({ id: 'again', title: 'Again' })
      flush()
      expect(titles(rows())).toEqual(['Again', 'Kept'])
      return stop
    })
    dispose()
  })
})
