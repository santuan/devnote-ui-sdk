import { describe, expect, test } from 'vitest'
import { isReservedDeviceName, MAX_FOLDER_NAME_LENGTH } from './file-names'

describe('reserved device names', () => {
  test('recognises every Windows reserved device name, case-insensitively, with or without extension', () => {
    for (const name of ['CON', 'con', 'Prn', 'AUX', 'NUL', 'COM1', 'com9', 'LPT1', 'lpt9', 'nul.txt', 'con.md']) {
      expect(isReservedDeviceName(name), name).toBe(true)
    }
  })

  test('leaves lookalike names alone', () => {
    for (const name of ['console', 'COM0', 'COM10', 'LPT', 'null', 'con-', 'aux1']) {
      expect(isReservedDeviceName(name), name).toBe(false)
    }
  })

  test('the folder name cap is a positive limit', () => {
    expect(MAX_FOLDER_NAME_LENGTH).toBeGreaterThan(0)
  })
})
