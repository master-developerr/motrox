import { useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';

export type LiveState = 'connecting' | 'live' | 'reconnecting';

/** How long to wait after the last change before reloading, so a burst of changes causes one reload. */
export const LIVE_SETTLE_MS = 400;
/** Only used while the live connection is down: a slow safety check instead of constant polling. */
export const LIVE_FALLBACK_MS = 30_000;
/** If the live connection has not opened by then, load once anyway. */
export const LIVE_FIRST_LOAD_MS = 3000;

/**
 * Reloads a screen when the database says something changed, instead of asking again every few seconds.
 *
 * While the live connection is healthy this makes **no requests at all** until a row in one of the
 * `tables` is added or changed. A change event only says "something changed"; the screen then runs its
 * own normal query, so what the staff member may see is still decided by the database rules (RLS),
 * never by the event.
 *
 * - Runs `refresh` once when the connection (re)opens, so nothing that happened while it was down is missed
 *   (this is also what loads a screen that has no first load of its own).
 * - Runs `refresh` once when the browser tab becomes visible again.
 * - If the connection is down it falls back to one check every 30 seconds (only while the tab is visible).
 */
export function useLiveRefresh(tables: string[], refresh: () => void, enabled = true): LiveState {
  const [state, setState] = useState<LiveState>('connecting');
  const latest = useRef(refresh);
  latest.current = refresh;
  const key = tables.join(',');

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const run = () => {
      if (!cancelled) latest.current();
    };
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(run, LIVE_SETTLE_MS);
    };

    let channel = supabase.channel(`live-${key}-${Math.random().toString(36).slice(2, 8)}`);
    for (const table of key.split(',')) {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, soon);
    }
    setState('connecting');
    // If the connection is slow to open, load once anyway so the screen is never left empty.
    let connected = false;
    const firstLoad = setTimeout(() => {
      if (!connected) run();
    }, LIVE_FIRST_LOAD_MS);
    channel.subscribe((status) => {
      if (cancelled) return;
      if (status === 'SUBSCRIBED') {
        connected = true;
        setState('live');
        run();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        setState('reconnecting');
      }
    });

    const onVisible = () => {
      if (document.visibilityState === 'visible') soon();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(firstLoad);
      document.removeEventListener('visibilitychange', onVisible);
      void supabase.removeChannel(channel);
    };
  }, [key, enabled]);

  // Safety net only while the connection is down.
  useEffect(() => {
    if (!enabled || state === 'live') return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') latest.current();
    }, LIVE_FALLBACK_MS);
    return () => clearInterval(t);
  }, [enabled, state]);

  return enabled ? state : 'connecting';
}
