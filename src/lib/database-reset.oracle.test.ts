/**
 * Oracle: the reset a broken open asks for is a hand-off between two loads, and
 * the hand-off is the only thing standing between a user and a dead app.
 *
 * It promises three things, none of which the UI can repair afterwards:
 *
 * - A request never deletes twice: the marker is consumed before the delete, so
 *   a reload that follows cannot repeat it on a database it never asked about.
 * - A request never survives a load that could consume it, even when the delete
 *   is refused, so the next load does not silently delete something the user
 *   reopened on purpose. A store that denies writes can neither record nor
 *   consume one, which is the only way a request survives.
 * - A load with nothing requested deletes nothing; a store that denies writes
 *   never reports a request, so it can never delete either.
 *
 * The production under test is the marker (`requestDatabaseReset`,
 * `takeRequestedReset`) and the boot step that orders them
 * (`runRequestedReset`). Observations record what each load did — deleted,
 * refused, still pending — never storage keys or timestamps.
 */
import type { Observation, Verdict } from '@tanstack/oracles'
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
import { requestDatabaseReset, runRequestedReset } from './database-reset'

const LAW_ONE = 'a request deletes once, before the open, and never survives its load'
const LAW_QUIET = 'a load that asked for nothing deletes nothing'

type Op =
  | { kind: 'request' }
  | { kind: 'deny' }
  | { kind: 'load'; remove: 'ok' | 'refused' }

type History = { ops: Op[] }

/** What one load owes, from the state the history reached. */
type LoadOwed = { deleted: number; refused: boolean; pendingAfter: boolean }

const opArbitrary: fc.Arbitrary<Op> = fc.oneof(
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('request' as const) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('deny' as const) }) },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('load' as const),
      remove: fc.constantFrom('ok' as const, 'refused' as const),
    }),
  },
)

const historyArbitrary: fc.Arbitrary<History> = fc.record({
  ops: fc.array(opArbitrary, { minLength: 1, maxLength: 8 }),
})

/**
 * The model, from the history alone: a request is recorded unless the store was
 * denied, a load consumes it, deletes once when there was one, and reports the
 * refusal it was given.
 */
function owedLoads(history: History): LoadOwed[] {
  let pending = false
  let denied = false
  const loads: LoadOwed[] = []

  for (const op of history.ops) {
    if (op.kind === 'deny') {
      denied = true
      continue
    }
    if (op.kind === 'request') {
      // A denied store cannot record the request; it also cannot erase one that
      // was already there.
      if (!denied) pending = true
      continue
    }

    const requested = pending && !denied
    if (requested) pending = false
    loads.push({
      deleted: requested ? 1 : 0,
      refused: requested && op.remove === 'refused',
      pendingAfter: pending,
    })
  }

  return loads
}

/** The store the production functions write to, plus a way to deny it. */
function createStore() {
  const values = new Map<string, string>()
  let denied = false
  const stub = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (denied) throw new DOMException('denied', 'SecurityError')
      values.set(key, value)
    },
    removeItem: (key: string) => {
      if (denied) throw new DOMException('denied', 'SecurityError')
      values.delete(key)
    },
    clear: () => values.clear(),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() {
      return values.size
    },
  }
  return {
    stub,
    deny: () => {
      denied = true
    },
    pending: () => values.size > 0,
  }
}

oracleProperty<History, LoadOwed[], History>({
  id: 'database-reset',
  law: {
    statement:
      'For any sequence of reset requests, denied stores and loads, a load deletes the files at most once and only when a request was pending, the delete runs before that load opens anything, a request never survives a load that could consume it even when the delete is refused, and a store that denies writes can neither record nor consume a request, so it can never delete.',
    authority:
      'src/lib/database-reset.ts (`requestDatabaseReset`, `takeRequestedReset`, `runRequestedReset`) and src/lib/notes-db.ts `init`, which runs the reset before `openBrowserWASQLiteOPFSDatabase`. Decision of 2026-12-13: OPFS refuses to remove a file that a failed open still holds (`NoModificationAllowedError`), so the delete moved to the next load and its refusal must stop that load instead of opening the same file again.',
    limits:
      'The oracle judges the hand-off and its ordering, not OPFS, the worker, or the screen that reports the failure. `src/components/database-error.test.ts` holds the screen and its route; the e2e suite holds the open path in a real browser.',
  },
  owns: ['src/lib/database-reset.ts'],
  histories: {
    arbitrary: historyArbitrary,
    runs: 40,
    fixedSeeds: [3, 17],
    // The calibrations need a load that actually answers a request; without one
    // there is nothing for them to corrupt, and a trace with nothing to corrupt
    // would pass.
    fixed: [
      {
        name: 'a load that answers a request',
        history: { ops: [{ kind: 'request' }, { kind: 'load', remove: 'ok' }] },
      },
      {
        name: 'a load with nothing requested',
        history: { ops: [{ kind: 'request' }, { kind: 'load', remove: 'ok' }, { kind: 'load', remove: 'ok' }] },
      },
    ],
  },
  model: (history) => owedLoads(history),
  driver: async (history, observe) => {
    const store = createStore()
    Object.defineProperty(globalThis, 'sessionStorage', { value: store.stub, configurable: true })

    try {
      for (const op of history.ops) {
        if (op.kind === 'deny') {
          store.deny()
          continue
        }
        if (op.kind === 'request') {
          requestDatabaseReset()
          continue
        }

        let deleted = 0
        let refused = false
        try {
          await runRequestedReset(async () => {
            deleted += 1
            if (op.remove === 'refused') {
              throw new DOMException('in use', 'NoModificationAllowedError')
            }
          })
        } catch {
          refused = true
        }
        observe('load', { deleted, refused, pendingAfter: store.pending() })
      }
    } finally {
      Reflect.deleteProperty(globalThis, 'sessionStorage')
    }
  },
  check: (_history, observations: ReadonlyArray<Observation>, owed: LoadOwed[]): Verdict => {
    const loads = observations.filter((entry) => entry.checkpoint === 'load')
    if (loads.length !== owed.length)
      return violation('load', 'the driver ran a different number of loads than the model', LAW_ONE, {
        actual: loads.length,
        expected: owed.length,
      })

    for (const [index, entry] of loads.entries()) {
      const actual = entry.value as LoadOwed
      const expected = owed[index]!

      if (actual.deleted > 1)
        return violation(entry.checkpoint, 'one load deleted more than once', LAW_ONE, {
          actual: actual.deleted,
        })
      if (actual.deleted !== expected.deleted)
        return violation(
          entry.checkpoint,
          expected.deleted === 0
            ? 'a load deleted without a request behind it'
            : 'a pending request did not delete',
          expected.deleted === 0 ? LAW_QUIET : LAW_ONE,
          { actual: actual.deleted, expected: expected.deleted },
        )
      if (actual.refused !== expected.refused)
        return violation(entry.checkpoint, 'the refusal was not reported as it happened', LAW_ONE, {
          actual: actual.refused,
          expected: expected.refused,
        })
      if (actual.pendingAfter !== expected.pendingAfter)
        return violation(
          entry.checkpoint,
          'the request survived the load that answered it',
          LAW_ONE,
        )
    }

    return pass
  },
  calibrations: [
    {
      name: 'the request survives its load',
      law: LAW_ONE,
      difference: 'survived the load',
      history: { fixed: 'a load that answers a request' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as LoadOwed
          if (observation.checkpoint !== 'load' || !value.deleted) return observation
          return { ...observation, value: { ...value, pendingAfter: true } }
        }),
    },
    {
      name: 'a load deletes without a request',
      law: LAW_QUIET,
      difference: 'deleted without a request',
      history: { fixed: 'a load with nothing requested' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as LoadOwed
          if (observation.checkpoint !== 'load') return observation
          return { ...observation, value: { ...value, deleted: 1 } }
        }),
    },
  ],
})
