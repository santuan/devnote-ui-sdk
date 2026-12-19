import { t } from './i18n'

/**
 * How long ago a note changed, as the list prints it: the newest note reads
 * "just now", and older ones step through compact units (`12m`, `3h`, `5d`)
 * so the ages line up under the names instead of wrapping into a sentence.
 *
 * The caller passes "now", which keeps the function pure and its boundaries
 * exact: the list re-reads the ticks whenever the collection repaints.
 */
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY
const MONTH = 30 * DAY
const YEAR = 365 * DAY

type Age =
  | null
  | {
      unit: 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year'
      count: number
    }

function ageOf(updatedAt: number, now: number): Age {
  // A stamp we cannot read, or one from the future (a clock that ran backwards),
  // is not an age: it reads as the note being here now.
  if (!Number.isFinite(updatedAt)) return null
  const elapsed = Math.max(0, now - updatedAt)
  if (elapsed < MINUTE) return null
  if (elapsed < HOUR) return { unit: 'minute', count: Math.floor(elapsed / MINUTE) }
  if (elapsed < DAY) return { unit: 'hour', count: Math.floor(elapsed / HOUR) }
  if (elapsed < WEEK) return { unit: 'day', count: Math.floor(elapsed / DAY) }
  if (elapsed < MONTH) return { unit: 'week', count: Math.floor(elapsed / WEEK) }
  if (elapsed < YEAR) return { unit: 'month', count: Math.floor(elapsed / MONTH) }
  return { unit: 'year', count: Math.floor(elapsed / YEAR) }
}

export function relativeTime(updatedAt: number, now = Date.now()): string {
  const age = ageOf(updatedAt, now)
  if (age === null) return t('relative.now')
  return t(`relative.age.${age.unit}`, { count: age.count })
}

/** The note title's tooltip sentence: "Edited just now" / "Edited 12m ago". */
export function editedTime(updatedAt: number, now = Date.now()): string {
  const age = ageOf(updatedAt, now)
  if (age === null) return t('relative.editedNow')
  return t('relative.editedAgo', { age: relativeTime(updatedAt, now) })
}

/** The exact moment for `<time datetime>`, or nothing when the stamp is unusable. */
export function isoTimestamp(updatedAt: number): string {
  const date = new Date(updatedAt)
  return Number.isFinite(date.getTime()) ? date.toISOString() : ''
}
