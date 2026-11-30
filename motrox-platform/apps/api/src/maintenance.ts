/**
 * Daily maintenance (Phase 17), run right after the keep-alive:
 *  1. record that the keep-alive worked (and which Worker version ran), so the System screen can show it;
 *  2. run the retention job. It removes old data only if an owner has switched deletion on; otherwise it only counts
 *     what it would remove and records the counts.
 * Each step is separate: one failing never stops the other, and neither can fail the timer. Nothing here logs a
 * name, phone number or message: only counts.
 */
export interface RetentionResult {
  removed: boolean;
  unfinished: number;
  enquiries: number;
  crm_events: number;
}

export interface MaintenanceDeps {
  heartbeat(name: 'keepalive', detail: Record<string, unknown>): Promise<void>;
  retention(): Promise<RetentionResult>;
  /** the running Worker version id, when Cloudflare provides it */
  version?: string;
  log(event: Record<string, unknown>): void;
}

export async function runMaintenance(deps: MaintenanceDeps, keepAlive: 'ok' | 'db_down'): Promise<void> {
  if (keepAlive === 'ok') {
    try {
      await deps.heartbeat('keepalive', { version: deps.version ?? null });
    } catch {
      deps.log({ job: 'heartbeat', result: 'failed' });
    }
  } else {
    deps.log({ job: 'heartbeat', result: 'skipped_db_down' });
  }

  if (keepAlive !== 'ok') {
    deps.log({ job: 'retention', result: 'skipped_db_down' });
    return;
  }
  try {
    const r = await deps.retention();
    deps.log({ job: 'retention', result: r.removed ? 'removed' : 'counted_only', unfinished: r.unfinished, enquiries: r.enquiries, crm_events: r.crm_events });
  } catch {
    deps.log({ job: 'retention', result: 'failed' });
  }
}
