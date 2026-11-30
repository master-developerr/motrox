import { forget, memo, MEMO_TTL_MS } from './memo';
import { supabase } from './supabase';
import { manifestFileName, type MediaEntry, type Override, type OverrideKind, type OverrideMap, type PageIndexEntry, type PageManifest, type SharedManifest } from './slots';

const PAGE_SIZE = 1000; // the database returns at most 1000 rows per request

/** All saved edits (the draft), remembered for a few seconds and forgotten whenever one is saved or reset. Each caller gets its own copy. */
export async function loadOverrides(): Promise<OverrideMap> {
  return new Map(await memo('overrides', MEMO_TTL_MS, fetchOverrides));
}

/** Pages through the results so none are missed. */
async function fetchOverrides(): Promise<OverrideMap> {
  const map: OverrideMap = new Map();
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('content_overrides')
      .select('key, kind, value, updated_at, updated_by')
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error('Could not load the saved edits.');
    for (const row of (data ?? []) as Override[]) map.set(row.key, row);
    if (!data || data.length < PAGE_SIZE) break;
  }
  return map;
}

export async function saveOverride(key: string, kind: OverrideKind, value: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.from('content_overrides').upsert({ key, kind, value }, { onConflict: 'key' });
  forget('overrides');
  if (error) throw new Error(/too_many_edits/.test(error.message) ? 'There are too many saved edits. Reset some before adding more.' : 'Could not save. Check the text and try again.');
}

export async function removeOverrides(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const { error } = await supabase.from('content_overrides').delete().in('key', keys);
  forget('overrides');
  if (error) throw new Error('Could not reset. Try again.');
}

const cache = new Map<string, Promise<unknown>>();
function loadJson<T>(name: string): Promise<T> {
  let p = cache.get(name) as Promise<T> | undefined;
  if (!p) {
    p = fetch(`/slots/${name}`).then((r) => {
      if (!r.ok) throw new Error(`Could not load ${name}`);
      return r.json() as Promise<T>;
    });
    p.catch(() => cache.delete(name));
    cache.set(name, p);
  }
  return p;
}

export const loadPageIndex = () => loadJson<PageIndexEntry[]>('index.json');
export const loadMedia = () => loadJson<MediaEntry[]>('media.json');
export const loadShared = () => loadJson<SharedManifest>('shared.json');
export const loadPage = (page: string) => loadJson<PageManifest>(manifestFileName(page));
