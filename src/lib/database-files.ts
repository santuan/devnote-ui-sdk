/**
 * The database file and the sidecars SQLite keeps beside it. Deleting the main
 * file alone would leave a journal or a WAL that the next open replays onto the
 * new database, so they go together.
 */
export const DATABASE_FILES = [
  'devnote.sqlite',
  'devnote.sqlite-journal',
  'devnote.sqlite-wal',
  'devnote.sqlite-shm',
] as const

/**
 * Deletes the database files from the origin private file system. A missing file
 * is already deleted and is not an error; any other failure is reported, because
 * a half-deleted database would be reopened instead of reset.
 */
export async function removeDatabaseFiles(
  root: Pick<FileSystemDirectoryHandle, 'removeEntry'>,
  files: readonly string[] = DATABASE_FILES,
): Promise<void> {
  for (const name of files) {
    try {
      await root.removeEntry(name)
    } catch (error) {
      if ((error as { name?: string } | null)?.name !== 'NotFoundError') throw error
    }
  }
}
