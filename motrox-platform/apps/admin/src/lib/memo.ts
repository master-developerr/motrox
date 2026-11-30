/**
 * Remembers the answer to a database question for a short time, so opening several editor screens one after another
 * asks the database once instead of every time (this keeps the free plan's data allowance for real work).
 * - Asking again while the first question is still running shares that answer.
 * - A failed question is forgotten at once, so the next try asks again.
 * - Anything that changes the data calls forget(), so a screen never shows what it just changed as it was before.
 */
const entries = new Map<string, { at: number; value: Promise<unknown> }>();

export function memo<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = entries.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>;
  const entry = { at: Date.now(), value: load() as Promise<unknown> };
  entries.set(key, entry);
  entry.value.catch(() => {
    if (entries.get(key) === entry) entries.delete(key);
  });
  return entry.value as Promise<T>;
}

export function forget(key: string): void {
  entries.delete(key);
}

/** How long a remembered answer is used. Short on purpose: another person's edit shows within this time at most. */
export const MEMO_TTL_MS = 20_000;
