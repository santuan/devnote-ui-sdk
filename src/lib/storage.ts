export type Durability = 'persisted' | 'best-effort' | 'unsupported'

/**
 * Asks the browser for durable storage. A missing API or a rejected call is
 * `unsupported`, never an error the startup has to catch: Settings › Data & Storage
 * then warns that the notes may be evicted instead of the screen failing.
 */
export async function ensurePersistentStorage(): Promise<Durability> {
  try {
    const storage = globalThis.navigator?.storage
    if (!storage?.persist || !storage.persisted) return 'unsupported'
    if (await storage.persisted()) return 'persisted'
    return (await storage.persist()) ? 'persisted' : 'best-effort'
  } catch {
    return 'unsupported'
  }
}
