import { describe, expect, test } from 'vitest'
import { DEFAULT_TABS, normalizeTabs, reorderTabs } from './panel-tabs'

describe('panel tabs', () => {
  test('the default order is the list, the pinned view and note search', () => {
    expect(DEFAULT_TABS).toEqual(['all', 'pinned', 'search'])
  })

  test('a saved order keeps the controls it knows and appends the missing ones', () => {
    expect(normalizeTabs(['pinned', 'all'])).toEqual(['pinned', 'all', 'search'])
    expect(normalizeTabs(['pinned'])).toEqual(['pinned', 'all', 'search'])
    expect(normalizeTabs(['bogus', 'pinned', 'pinned'])).toEqual(['pinned', 'all', 'search'])
  })

  test('the search action keeps its dragged place and a retired workspaces entry is dropped', () => {
    expect(normalizeTabs(['search', 'pinned', 'all'])).toEqual(['search', 'pinned', 'all'])
    expect(normalizeTabs(['all', 'pinned', 'search', 'workspaces'])).toEqual([
      'all',
      'pinned',
      'search',
    ])
    expect(normalizeTabs(['workspaces', 'pinned', 'all'])).toEqual(['pinned', 'all', 'search'])
  })

  test('anything that is not a saved order falls back to the default', () => {
    expect(normalizeTabs(undefined)).toEqual(DEFAULT_TABS)
    expect(normalizeTabs('pinned')).toEqual(DEFAULT_TABS)
    expect(normalizeTabs({ tabs: ['pinned'] })).toEqual(DEFAULT_TABS)
    expect(normalizeTabs([])).toEqual(DEFAULT_TABS)
  })

  test('a drag moves one item and leaves the rest in place', () => {
    expect(reorderTabs(['all', 'pinned'], 0, 1)).toEqual(['pinned', 'all'])
    expect(reorderTabs(['all', 'pinned'], 1, 0)).toEqual(['pinned', 'all'])
    expect(reorderTabs(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
    expect(reorderTabs(['all', 'pinned', 'search'], 2, 0)).toEqual(['search', 'all', 'pinned'])
  })

  test('an out-of-range or still drag returns the same order', () => {
    const order = ['all', 'pinned'] as const

    expect(reorderTabs(order, 1, 1)).toEqual(['all', 'pinned'])
    expect(reorderTabs(order, -1, 0)).toEqual(['all', 'pinned'])
    expect(reorderTabs(order, 0, 5)).toEqual(['all', 'pinned'])
  })

  test('reordering never mutates the array it was given', () => {
    const order = ['all', 'pinned']
    reorderTabs(order, 0, 1)
    expect(order).toEqual(['all', 'pinned'])
  })
})
