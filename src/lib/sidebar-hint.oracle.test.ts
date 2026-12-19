/**
 * Oracle: the focused pane of Focus mode fits the canvas and clears the exit
 * control.
 *
 * Focus mode centers one pane between two equal gutters and keeps a fixed exit
 * control in the window's top-right corner. The width the hint stores is what
 * the startup shell paints before the database opens, so the saved pixel value
 * and the measured canvas have to agree on one rendered width: a hand-edited or
 * older hint may carry any number, a canvas may be narrower than the stored
 * pane, and the rendered width must still be a whole number at or above the
 * pane's minimum, no wider than the canvas leaves after reserving the exit
 * control on both sides, and equal to the saved width whenever the saved width
 * fits.
 *
 * Observations record the three widths the view asks for — the rendered width
 * (`fitFocusWidth`), the stored one (`clampFocusWidth`) and the canvas bound
 * (`maxFocusWidth`) — plus the rendered widths of the same saved width moved two
 * steps down and up, which is what the monotonic rule needs. The model derives
 * the expectation from the rule alone: "the rendered width is the stored width
 * capped by what the canvas leaves with the 48px control on each side".
 */
import { oracleProperty, pass, violation, type Observation, type Verdict } from '@tanstack/oracles'
import fc from 'fast-check'
import {
  DEFAULT_FOCUS_WIDTH,
  FOCUS_EXIT_CLEARANCE,
  MIN_FOCUS_WIDTH,
  clampFocusWidth,
  fitFocusWidth,
  maxFocusWidth,
} from './sidebar-hint'

const LAW = 'the focused pane renders at or above its minimum and clear of the exit control'

/** A number the store or the view could carry, with the non-finite ones coded for replay. */
type InputCode = 'nan' | 'pos-inf' | 'neg-inf'
type Input = number | InputCode

const NON_FINITE: Record<InputCode, number> = {
  nan: Number.NaN,
  'pos-inf': Number.POSITIVE_INFINITY,
  'neg-inf': Number.NEGATIVE_INFINITY,
}

/**
 * A saved width or a measured canvas: whole pixels from -500 to 2400, which
 * covers the pane band on both sides and a viewport past the band's maximum,
 * plus the non-finite numbers a hand-edited store or a cancelled measurement
 * can deliver. A negative width is not a pane size but it is a legal stored
 * value, and the band raises it like any other.
 */
const numberArbitrary: fc.Arbitrary<Input> = fc.oneof(
  fc.integer({ min: -500, max: 2400 }),
  fc.constantFrom<InputCode>('nan', 'pos-inf', 'neg-inf'),
)

type FocusHistory = { width: Input; canvas: Input }
type FocusCase = { width: number; canvas: number }
type FocusWidths = {
  fit: number
  narrower: number
  wider: number
  clamped: number
  max: number
}

const STEP = 1000

/** The width the store may keep: whole pixels at or above the minimum, default when unreadable. */
function storedWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_FOCUS_WIDTH
  return Math.max(MIN_FOCUS_WIDTH, Math.round(width))
}

/** What the canvas leaves the centered pane once both sides reserve the exit control. */
function canvasBound(canvasWidth: number): number {
  if (!Number.isFinite(canvasWidth) || canvasWidth <= 0) return Number.POSITIVE_INFINITY
  const room = Math.floor(canvasWidth - FOCUS_EXIT_CLEARANCE * 2)
  return Math.max(MIN_FOCUS_WIDTH, room)
}

/** The rendered width: the stored one, capped by the canvas. */
function renderedWidth(c: FocusCase): FocusWidths {
  const clamped = storedWidth(c.width)
  const max = canvasBound(c.canvas)
  return {
    fit: Math.min(clamped, max),
    narrower: Math.min(storedWidth(c.width - STEP), max),
    wider: Math.min(storedWidth(c.width + STEP), max),
    clamped,
    max,
  }
}

function decode(history: FocusHistory): FocusCase {
  return {
    width: typeof history.width === 'number' ? history.width : NON_FINITE[history.width],
    canvas: typeof history.canvas === 'number' ? history.canvas : NON_FINITE[history.canvas],
  }
}

function isThrown(value: unknown): value is { threw: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { threw?: unknown }).threw === 'string'
  )
}

function thrown(error: unknown): { threw: string } {
  return { threw: error instanceof Error ? error.message : String(error) }
}

oracleProperty<FocusHistory, FocusWidths, FocusCase>({
  id: 'sidebar-hint.focus-fit',
  law: {
    statement:
      'For every saved focus width and measured canvas, drawn from finite numbers, NaN and both infinities: the stored width is the saved width rounded up to the pane minimum (320), with the default width when the saved width is not finite; there is no stored maximum; the canvas bound is the largest whole width the canvas leaves after reserving the exit control on both sides, at least the pane minimum, and unbounded when the canvas is unmeasured; the rendered width is the stored width capped by that bound; every rendered and stored width is a whole number at or above the minimum, the rendered pane never runs under the exit control when the canvas leaves room for the pane, a stored width that fits the canvas is rendered unchanged, and a wider saved width never renders narrower.',
    authority:
      'AGENTS.md "Focus mode" and DESIGN.md "The shell has one base layout and Focus mode": `FOCUS_EXIT_CLEARANCE` (48px: 2rem button + 0.5rem edge offset + 0.5rem gap) reserves the same band on both sides, so `fitFocusWidth`/`maxFocusWidth` cap the rendered width only against the measured canvas and both drag and keyboard clamp to it; it never lets the pane extend under `.focus-exit`. The 2026-12-16 user request removed the stored 1200px maximum: "Saquemosle el max width que tiene el pane en modo focus. Solo quiero el minimo espacio necesario para que no pise la x de cerrar modo focus". The minimum band (320, default 720) stays. src/lib/sidebar-hint.ts owns clampFocusWidth, maxFocusWidth and fitFocusWidth; src/routes/index.tsx and src/components/note-panes.tsx call them.',
    limits:
      'The oracle judges the pure width arithmetic the hint and the shell share. It does not judge the DOM measurement that reports the canvas, the CSS that centers the pane, the fixed exit control\'s own placement, or the persistence of the hint in localStorage.',
  },
  owns: ['src/lib/sidebar-hint.ts'],
  histories: {
    arbitrary: fc.record({ width: numberArbitrary, canvas: numberArbitrary }),
    runs: 200,
    fixedSeeds: [37],
    states: ['kept', 'capped-by-canvas', 'no-canvas', 'width-not-a-number', 'canvas-too-narrow'],
    bases: 1,
    constructed: [
      {
        name: 'a-width-that-fits',
        enters: ['kept'],
        build: () => ({ width: 720, canvas: 1200 }),
      },
      {
        name: 'a-width-the-canvas-caps',
        enters: ['capped-by-canvas'],
        build: () => ({ width: 1200, canvas: 950 }),
      },
      {
        name: 'a-canvas-nobody-measured',
        enters: ['no-canvas', 'kept'],
        build: () => ({ width: 720, canvas: 0 }),
      },
      {
        name: 'a-width-that-is-not-a-number',
        enters: ['width-not-a-number', 'kept'],
        build: () => ({ width: 'nan', canvas: 1200 }),
      },
      {
        name: 'a-canvas-narrower-than-the-pane',
        enters: ['canvas-too-narrow'],
        build: () => ({ width: 720, canvas: 300 }),
      },
    ],
    fixed: [
      {
        name: 'the-default-width-on-a-laptop',
        history: { width: DEFAULT_FOCUS_WIDTH, canvas: 950 },
      },
      {
        name: 'a-stored-width-past-the-old-cap',
        history: { width: 2000, canvas: 2400 },
      },
    ],
  },
  resolve: decode,
  model: renderedWidth,
  reached: (c) => {
    const states: string[] = []
    const clamped = storedWidth(c.width)
    const max = canvasBound(c.canvas)
    if (!Number.isFinite(c.width)) states.push('width-not-a-number')
    if (!Number.isFinite(c.canvas) || c.canvas <= 0) states.push('no-canvas')
    if (Number.isFinite(c.canvas) && c.canvas > 0 && c.canvas - FOCUS_EXIT_CLEARANCE * 2 < MIN_FOCUS_WIDTH) {
      states.push('canvas-too-narrow')
    }
    if (clamped <= max) states.push('kept')
    if (clamped > max) states.push('capped-by-canvas')
    return states
  },
  driver: (c, observe) => {
    try {
      observe('widths', {
        fit: fitFocusWidth(c.width, c.canvas),
        narrower: fitFocusWidth(c.width - STEP, c.canvas),
        wider: fitFocusWidth(c.width + STEP, c.canvas),
        clamped: clampFocusWidth(c.width),
        max: maxFocusWidth(c.canvas),
      } satisfies FocusWidths)
    } catch (error) {
      observe('widths', thrown(error))
    }
  },
  check: (c, observations: ReadonlyArray<Observation>, expected): Verdict => {
    const observation = observations[0]!
    if (isThrown(observation.value))
      return violation(
        observation.checkpoint,
        `production threw: ${observation.value.threw}`,
        LAW,
      )
    const view = observation.value as FocusWidths
    const { fit, narrower, wider, clamped, max } = view

    const finiteWidths = [fit, narrower, wider, clamped]
    if (
      finiteWidths.some((width) => !Number.isInteger(width)) ||
      (max !== Number.POSITIVE_INFINITY && !Number.isInteger(max))
    )
      return violation(observation.checkpoint, 'a width is not a whole number of pixels', LAW, {
        actual: view,
      })
    if (
      finiteWidths.some((width) => width < MIN_FOCUS_WIDTH) ||
      max < MIN_FOCUS_WIDTH
    )
      return violation(
        observation.checkpoint,
        'a width is below the focused pane minimum',
        LAW,
        { actual: view, minimum: MIN_FOCUS_WIDTH },
      )
    if (fit > max)
      return violation(
        observation.checkpoint,
        'the rendered width runs under the exit control',
        LAW,
        { actual: fit, bound: max },
      )
    if (fit !== Math.min(clamped, max))
      return violation(
        observation.checkpoint,
        'the rendered width is not the stored width inside the canvas bound',
        LAW,
        { actual: fit, expected: Math.min(clamped, max) },
      )

    const measured = Number.isFinite(c.canvas) && c.canvas > 0
    if (measured && c.canvas - FOCUS_EXIT_CLEARANCE * 2 >= MIN_FOCUS_WIDTH) {
      if (fit + FOCUS_EXIT_CLEARANCE * 2 > c.canvas)
        return violation(
          observation.checkpoint,
          'the rendered pane keeps no clearance from the exit control',
          LAW,
          { actual: fit, canvas: c.canvas, clearance: FOCUS_EXIT_CLEARANCE },
        )
    }
    if (measured && clamped + FOCUS_EXIT_CLEARANCE * 2 <= c.canvas && fit !== clamped)
      return violation(
        observation.checkpoint,
        'a stored width that fits the canvas was not kept',
        LAW,
        { actual: fit, expected: clamped },
      )

    if (clamped !== expected.clamped)
      return violation(
        observation.checkpoint,
        'the stored width is not the saved width rounded up to the minimum',
        LAW,
        { actual: clamped, expected: expected.clamped },
      )
    if (max !== expected.max)
      return violation(
        observation.checkpoint,
        'the canvas bound is not what the canvas leaves',
        LAW,
        { actual: max, expected: expected.max },
      )
    if (narrower > fit || fit > wider)
      return violation(
        observation.checkpoint,
        'a wider saved width rendered narrower',
        LAW,
        { actual: { narrower, fit, wider } },
      )

    return pass
  },
  calibrations: [
    {
      name: 'the pane runs under the exit control',
      law: LAW,
      difference: 'the rendered width runs under the exit control',
      history: { constructed: 'a-width-the-canvas-caps' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const view = observation.value as FocusWidths
          return {
            checkpoint: observation.checkpoint,
            value: { ...view, fit: view.max + 10 },
          }
        }),
    },
    {
      name: 'the stored width ignores the pane minimum',
      law: LAW,
      difference: 'the stored width is not the saved width rounded up to the minimum',
      history: { constructed: 'a-width-that-fits' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const view = observation.value as FocusWidths
          return {
            checkpoint: observation.checkpoint,
            value: { ...view, clamped: view.clamped + 100, fit: view.clamped + 100 },
          }
        }),
    },
    {
      name: 'the canvas bound forgets the exit control',
      law: LAW,
      difference: 'the canvas bound is not what the canvas leaves',
      history: { constructed: 'a-width-that-fits' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const view = observation.value as FocusWidths
          return {
            checkpoint: observation.checkpoint,
            value: { ...view, max: 1200 },
          }
        }),
    },
    {
      name: 'a wider saved width renders narrower',
      law: LAW,
      difference: 'a wider saved width rendered narrower',
      history: { constructed: 'a-width-that-fits' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const view = observation.value as FocusWidths
          return {
            checkpoint: observation.checkpoint,
            value: { ...view, wider: view.fit - 10 },
          }
        }),
    },
    {
      name: 'the pane ignores its minimum',
      law: LAW,
      difference: 'a width is below the focused pane minimum',
      history: { constructed: 'a-width-that-fits' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const view = observation.value as FocusWidths
          return {
            checkpoint: observation.checkpoint,
            value: { ...view, fit: MIN_FOCUS_WIDTH - 10 },
          }
        }),
    },
  ],
})
