/**
 * Daily keep-alive. Reads one row from the database (this counts as activity, so a free Supabase
 * project is not paused for inactivity) and tells Healthchecks.io whether it worked.
 * If the ping never arrives, Healthchecks.io emails the owner. The ping URL is a Worker secret.
 */
export interface KeepAliveDeps {
  /** A real database read. Returns true when it worked. */
  checkDb(): Promise<boolean>;
  /** Healthchecks.io ping URL, or undefined when not configured yet. */
  pingUrl?: string;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  log(event: Record<string, unknown>): void;
  timeoutMs?: number;
}

export async function runKeepAlive(deps: KeepAliveDeps): Promise<'ok' | 'db_down'> {
  const timeoutMs = deps.timeoutMs ?? 8000;
  let healthy = false;
  try {
    healthy = await Promise.race([
      deps.checkDb(),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
    ]);
  } catch {
    healthy = false;
  }

  let pinged: 'sent' | 'failed' | 'not_configured' = 'not_configured';
  if (deps.pingUrl) {
    try {
      // "/fail" tells Healthchecks.io to alert immediately instead of waiting for the missed ping
      const res = await deps.fetch(healthy ? deps.pingUrl : `${deps.pingUrl.replace(/\/+$/, '')}/fail`, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs),
      });
      pinged = res.ok ? 'sent' : 'failed';
    } catch {
      pinged = 'failed';
    }
  }

  // No personal data and never the URL: it contains a secret.
  deps.log({ job: 'keepalive', db: healthy ? 'ok' : 'down', ping: pinged });
  return healthy ? 'ok' : 'db_down';
}
