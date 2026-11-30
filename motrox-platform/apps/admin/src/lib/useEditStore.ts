import { useEffect, useMemo, useState } from 'react';
import type { Store } from '../components/EditCards';
import { loadOverrides, removeOverrides, saveOverride } from './overrides';
import type { Override, OverrideMap } from './slots';

/** All saved edits, and the functions that save or remove one and keep the screen in step. */
export function useEditStore(): { store: Store | null; error: string | null } {
  const [edits, setEdits] = useState<OverrideMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadOverrides().then(setEdits).catch(() => setError('Could not load the saved edits. Reload the page.'));
  }, []);
  const store = useMemo<Store | null>(() => {
    if (!edits) return null;
    return {
      edits,
      async save(key, kind, value) {
        await saveOverride(key, kind, value);
        setEdits((prev) => new Map(prev ?? []).set(key, { key, kind, value } as Override));
      },
      async remove(keys) {
        await removeOverrides(keys);
        setEdits((prev) => {
          const m = new Map(prev ?? []);
          keys.forEach((k) => m.delete(k));
          return m;
        });
      },
    };
  }, [edits]);
  return { store, error };
}
