/**
 * Oracle: only a primary press may start a drag or run a tab command.
 *
 * A pointer press carries two facts the DOM does not keep together: the press's
 * own button and whether that pointer is the primary one, and a `click` after a
 * wheel press can report button 0 even though the press was button 1. The two
 * guards that stand between those events and a drag or close are pure; this law
 * fixes their answer for every press.
 */
import type { Observation, Verdict } from '@tanstack/oracles'
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
import { mayStartDrag } from './pointer-press'
import { primaryPress } from './tab-drag'

const LAW_PRESS = 'only a primary press starts a drag or runs a command'

type InputCase = {
  button: number
  isPrimary: boolean
  pointerType: string
  clickButton: number
  pressButton: number
}

type Outcome = { drag: boolean; click: boolean }

const inputCaseArbitrary: fc.Arbitrary<InputCase> = fc.record({
  button: fc.constantFrom(-1, 0, 1, 2),
  isPrimary: fc.boolean(),
  pointerType: fc.constantFrom('', 'mouse', 'touch', 'pen'),
  clickButton: fc.constantFrom(-1, 0, 1, 2),
  pressButton: fc.constantFrom(-1, 0, 1, 2),
})

const WHEEL_PRESS: InputCase = {
  button: 1,
  isPrimary: true,
  pointerType: 'mouse',
  clickButton: 0,
  pressButton: 1,
}

function dragAllowed(c: InputCase): boolean {
  if (c.button !== 0) return false
  return c.isPrimary || c.pointerType === 'mouse' || c.pointerType === ''
}

function clickAllowed(c: InputCase): boolean {
  return c.clickButton === 0 && c.pressButton === 0
}

oracleProperty<InputCase, true, InputCase>({
  id: 'input.primary',
  law: {
    statement:
      'For every pointer type, primary flag, press button, click button and recorded previous press button: mayStartDrag accepts exactly a button-0 press that is primary or is a mouse or carries no pointer type, and primaryPress accepts exactly a click with button 0 whose recorded press button is 0 or absent, so a wheel press can never start a drag or run a close/activate even when its click reports button 0.',
    authority:
      'src/lib/pointer-press.ts owns `mayStartDrag` (every pane tab, panel header, resize corner and splitter asks it); src/lib/tab-drag.ts owns `primaryPress`. Fixes 7429ddc (a second finger must not start a second drag), 5da8a7f (a wheel press is not a command) and 4f7e876 (judge a tab click by its press).',
    limits:
      'The oracle judges the pure guards. It does not judge the DOM event wiring or which element calls them, which `src/components/tab-drag.test.ts`, `e2e/library.spec.ts` and the source guards hold.',
  },
  owns: ['src/lib/pointer-press.ts', 'src/lib/tab-drag.ts'],
  histories: {
    arbitrary: inputCaseArbitrary,
    runs: 150,
    fixedSeeds: [3, 13],
    fixed: [
      { name: 'a wheel press over a tab', history: WHEEL_PRESS },
      {
        name: 'a second finger',
        history: {
          button: 0,
          isPrimary: false,
          pointerType: 'touch',
          clickButton: 0,
          pressButton: 0,
        },
      },
      {
        name: 'an event with no pointer type',
        history: {
          button: 0,
          isPrimary: false,
          pointerType: '',
          clickButton: 0,
          pressButton: 0,
        },
      },
    ],
  },
  resolve: (history) => history,
  model: () => true,
  driver: (c, observe) => {
    observe('guards', {
      drag: mayStartDrag({
        button: c.button,
        isPrimary: c.isPrimary,
        pointerType: c.pointerType,
      }),
      click: primaryPress({ button: c.clickButton }, c.pressButton),
    } satisfies Outcome)
  },
  check: (c, observations: ReadonlyArray<Observation>): Verdict => {
    const observation = observations.find((entry) => entry.checkpoint === 'guards')
    if (!observation) return violation('guards', 'the guards were never called', LAW_PRESS)
    const actual = observation.value as Outcome
    const expectedDrag = dragAllowed(c)
    const expectedClick = clickAllowed(c)

    if (actual.drag !== expectedDrag) {
      return violation(
        observation.checkpoint,
        expectedDrag
          ? 'the press guard refused a primary press'
          : 'the press guard accepted a press it must refuse',
        LAW_PRESS,
        { actual: actual.drag, expected: expectedDrag, case: c },
      )
    }
    if (actual.click !== expectedClick) {
      return violation(
        observation.checkpoint,
        expectedClick ? 'a primary click was refused' : 'a wheel press ran its command',
        LAW_PRESS,
        { actual: actual.click, expected: expectedClick, case: c },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: 'a wheel press starts a drag',
      law: LAW_PRESS,
      difference: 'the press guard accepted a press it must refuse',
      history: { fixed: 'a wheel press over a tab' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'guards') return observation
          const value = observation.value as Outcome
          return { ...observation, value: { ...value, drag: true } }
        }),
    },
    {
      name: 'a wheel press runs its command',
      law: LAW_PRESS,
      difference: 'a wheel press ran its command',
      history: { fixed: 'a wheel press over a tab' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (observation.checkpoint !== 'guards') return observation
          const value = observation.value as Outcome
          return { ...observation, value: { ...value, click: true } }
        }),
    },
  ],
})
