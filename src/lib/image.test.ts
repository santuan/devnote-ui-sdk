import { describe, expect, test } from 'vitest'
import {
  clampImageWidth,
  MAX_IMAGE_WIDTH,
  MIN_IMAGE_WIDTH,
  normalizeImageAlign,
} from './image'

describe('image width', () => {
  test('defaults to full width when absent or invalid', () => {
    expect(clampImageWidth(null)).toBe(MAX_IMAGE_WIDTH)
    expect(clampImageWidth(undefined)).toBe(MAX_IMAGE_WIDTH)
    expect(clampImageWidth(Number.NaN)).toBe(MAX_IMAGE_WIDTH)
  })

  test('keeps stored widths inside the supported range', () => {
    expect(clampImageWidth(50)).toBe(50)
    expect(clampImageWidth(0)).toBe(MIN_IMAGE_WIDTH)
    expect(clampImageWidth(25)).toBe(25)
    expect(clampImageWidth(150)).toBe(MAX_IMAGE_WIDTH)
    expect(clampImageWidth(42.6)).toBe(43)
  })
})

describe('image alignment', () => {
  test('reads the stored alignment and falls back to left', () => {
    expect(normalizeImageAlign('left')).toBe('left')
    expect(normalizeImageAlign('center')).toBe('center')
    expect(normalizeImageAlign('right')).toBe('right')
    expect(normalizeImageAlign(null)).toBe('left')
    expect(normalizeImageAlign(undefined)).toBe('left')
    expect(normalizeImageAlign('justify')).toBe('left')
  })
})
