import { describe, expect, test } from 'vitest'
import { pendingLeaderKeys, type LeaderRegistration } from './leader-hint'

const LEADER = 'Mod+Space'

function sequence(
  hotkey: readonly string[],
  matchedStepCount: number,
  status: 'active' | 'suspended' | 'disabled' = 'active',
): LeaderRegistration {
  return { kind: 'sequence', status, hotkey, matchedStepCount }
}

describe('pending leader keys', () => {
  test('idle sequences and chords leave nothing to show', () => {
    expect(pendingLeaderKeys([])).toBeNull()
    expect(pendingLeaderKeys([{ kind: 'chord' }])).toBeNull()
    expect(pendingLeaderKeys([sequence([LEADER, 'n'], 0)])).toBeNull()
  })

  test('a sequence waiting for its next key reports the steps matched so far', () => {
    expect(pendingLeaderKeys([sequence([LEADER, 'n'], 1)])).toEqual([LEADER])
    expect(pendingLeaderKeys([sequence([LEADER, 'g', 'g'], 2)])).toEqual([LEADER, 'g'])
  })

  test('every command shares the leader, so the pending prefix is reported once', () => {
    const keys = pendingLeaderKeys([
      sequence([LEADER, 'n'], 1),
      sequence([LEADER, 'w'], 1),
      sequence([LEADER, 's'], 1),
    ])

    expect(keys).toEqual([LEADER])
  })

  test('the deepest attempt describes what is on its way', () => {
    const keys = pendingLeaderKeys([
      sequence([LEADER, 'n'], 1),
      sequence([LEADER, 'g', 'g'], 2),
    ])

    expect(keys).toEqual([LEADER, 'g'])
  })

  test('a suspended or disabled sequence cannot be pending', () => {
    expect(pendingLeaderKeys([sequence([LEADER, 'n'], 1, 'suspended')])).toBeNull()
    expect(pendingLeaderKeys([sequence([LEADER, 'n'], 1, 'disabled')])).toBeNull()
  })

  test('a completed step count is idle, never a pending prefix', () => {
    expect(pendingLeaderKeys([sequence([LEADER], 1)])).toBeNull()
    expect(pendingLeaderKeys([sequence([LEADER, 'n'], 2)])).toBeNull()
  })
})
