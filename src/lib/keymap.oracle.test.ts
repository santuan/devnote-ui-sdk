/**
 * Oracle: what this app saves as a keymap is what it reads back.
 *
 * A preset is a user's layout, and the store is the only copy of it. The model
 * promises two things no UI can repair afterwards: a keymap that was written
 * comes back identical, and a store the app cannot read — cleared, hand-edited,
 * from a version it does not know — becomes the shipped keymap instead of an
 * empty or half-read one. `normalizeKeymap` is the only gate between the two, so
 * every shape it accepts must survive the round trip.
 *
 * The history is arbitrary JSON, because that is what a browser hands back: the
 * app never wrote most of these values, and a crash or a stale build did.
 */
import { oracleProperty, differs, pass, violation, type Observation, type Verdict } from '@tanstack/oracles'
import fc from 'fast-check'
import { normalizeKeymap, type Keymap } from './keymap'
import { readKeymap, writeKeymap } from './keymap-storage'

const LAW = 'a saved keymap reads back as it was saved'

type History = unknown
type Plan = { saved: Keymap }

/** A stand-in store: the test runs in node, where a browser store does not exist. */
function withStore(run: () => void): void {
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
  Object.defineProperty(globalThis, 'localStorage', { value: stub, configurable: true })
  try {
    run()
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

oracleProperty<History, Keymap, Plan>({
  id: 'keymap',
  law: {
    statement:
      'For every value the store can hold, reading it back gives the keymap that was written, and a value no version of the app wrote reads as the shipped keymap: one active preset, the default leader, and every command on the keys it ships with.',
    authority:
      'src/lib/keymap.ts `normalizeKeymap` and `defaultKeymap`, src/lib/keymap-storage.ts `readKeymap`/`writeKeymap`. Decision of 2026-12-13 (this session): a preset is a complete keymap, so a store that cannot be read is replaced whole rather than merged.',
    limits:
      'The oracle judges the store round trip. It does not judge whether the engine registers the keys, which `src/lib/keymap.test.ts` and `e2e/keymap.spec.ts` check.',
  },
  owns: ['src/lib/keymap.ts', 'src/lib/keymap-storage.ts'],
  histories: {
    arbitrary: fc.oneof(
      // What a browser holds: anything at all, including values no build wrote.
      fc.jsonValue(),
      // A keymap-shaped value, so the accepted shapes are walked too.
      fc.record({
        version: fc.constantFrom(0, 1, 2),
        active: fc.string(),
        presets: fc.array(
          fc.record({
            id: fc.string({ minLength: 1 }),
            name: fc.string(),
            leader: fc.constantFrom('Mod+Space', 'Alt+Space', 'Ctl', 'n', ''),
            bindings: fc.dictionary(
              fc.constantFrom('note.new', 'palette.open', 'gone.command'),
              fc.jsonValue(),
            ),
          }),
          { maxLength: 3 },
        ),
      }),
    ),
    runs: 30,
    fixedSeeds: [7],
  },
  resolve: (history) => ({ saved: normalizeKeymap(history) }),
  model: (plan) => plan.saved,
  driver: (plan, observe) => {
    withStore(() => {
      writeKeymap(plan.saved)
      observe('read', readKeymap())
    })
  },
  check: (_plan, observations, expected): Verdict => {
    const [read] = observations
    if (!read) return violation('read', 'the store was never read', LAW)
    return differs('read', LAW, read.value, expected, 'the keymap did not come back as it was saved') ?? pass
  },
  calibrations: [
    {
      name: 'the store drops a leader',
      law: LAW,
      difference: 'did not come back as it was saved',
      corrupt: (trace: ReadonlyArray<Observation>) =>
        trace.map((observation) => {
          const value = observation.value as Keymap
          return {
            ...observation,
            value: { ...value, presets: value.presets.map((preset) => ({ ...preset, leader: 'Mod+' })) },
          }
        }),
    },
  ],
})
