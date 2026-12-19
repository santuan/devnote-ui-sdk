/**
 * Deleting the database files has to happen before anything opens them: OPFS
 * refuses to remove a file that a sync access handle still holds
 * (`NoModificationAllowedError`), and a failed open leaves its worker behind.
 *
 * So the reset a user asks for is a one-shot instruction for the next load: the
 * reload tears down the page and its workers, which releases every handle, and
 * the fresh page deletes the files before it opens anything. `sessionStorage`
 * survives the reload and belongs to this tab, so a reset never follows the user
 * into another window.
 */
const KEY = 'devnote:reset-on-load'

function storage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null
  } catch {
    // A browser that denies the store throws on the property read itself.
    return null
  }
}

/** Ask the next load to start from an empty database. False when denied. */
export function requestDatabaseReset(): boolean {
  const store = storage()
  if (!store) return false
  try {
    store.setItem(KEY, '1')
    return store.getItem(KEY) === '1'
  } catch {
    // A denied store only costs the request; the caller says so instead of
    // reloading into the same broken database.
    return false
  }
}

/** Whether this load should delete the database, consuming the request. */
export function takeRequestedReset(): boolean {
  const store = storage()
  if (!store) return false
  try {
    if (store.getItem(KEY) !== '1') return false
    store.removeItem(KEY)
    return true
  } catch {
    return false
  }
}

/**
 * The boot step, in the order it must happen: the request is consumed first, so
 * one request can never delete twice, and only then are the files removed —
 * before the load opens anything.
 *
 * A refused delete is not swallowed: OPFS refuses to remove a file that is
 * still open, so the caller must hear it and stop instead of opening the same
 * broken database again.
 */
export async function runRequestedReset(remove: () => Promise<void>): Promise<boolean> {
  if (!takeRequestedReset()) return false
  await remove()
  return true
}
