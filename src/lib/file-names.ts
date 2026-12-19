/**
 * File-name rules shared by folder names and exported/created note file names,
 * so a name that is legal here survives the zip interchange and Windows.
 */

/**
 * Windows reserves these device names with or without an extension (`con.md` is
 * still the console), and a file or folder created with one fails there.
 */
const RESERVED_DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])$/i

/** Reports whether `name` (stem before the first dot) is a Windows device name. */
export function isReservedDeviceName(name: string): boolean {
  const stem = name.split('.')[0] ?? ''
  return RESERVED_DEVICE_NAME.test(stem)
}

/** Longest folder name accepted; a conservative cap below every platform's component limit. */
export const MAX_FOLDER_NAME_LENGTH = 120
