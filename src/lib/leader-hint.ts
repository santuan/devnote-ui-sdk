/**
 * The part of a hotkey registration the leader hint reads. `HotkeyRegistrationView`
 * from the engine satisfies it, and the tests can stand in small ones.
 */
export type LeaderRegistration =
  | { kind: 'chord' }
  | {
      kind: 'sequence'
      status: 'active' | 'suspended' | 'disabled'
      hotkey: readonly string[]
      matchedStepCount: number
    }

/**
 * The keys a leader sequence has matched so far, or `null` when no sequence is
 * in flight. Every leader binding is a sequence that begins with the leader, so
 * they all advance on the first press; the deepest attempt is the one that says
 * what the user has typed. The engine reports a completed sequence as idle, so
 * a pending prefix is always short of the whole sequence.
 */
export function pendingLeaderKeys(
  registrations: readonly LeaderRegistration[],
): readonly string[] | null {
  let deepest: { hotkey: readonly string[]; steps: number } | null = null

  for (const registration of registrations) {
    if (registration.kind !== 'sequence' || registration.status !== 'active') continue
    const { hotkey, matchedStepCount: steps } = registration
    if (steps <= 0 || steps >= hotkey.length) continue
    if (deepest === null || steps > deepest.steps) deepest = { hotkey, steps }
  }

  return deepest === null ? null : deepest.hotkey.slice(0, deepest.steps)
}
