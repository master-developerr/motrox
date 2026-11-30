import { describe, expect, it } from 'vitest';
import { runMaintenance, type MaintenanceDeps, type RetentionResult } from './maintenance';

function setup(over: Partial<MaintenanceDeps> = {}) {
  const calls: string[] = [];
  const logs: Record<string, unknown>[] = [];
  const result: RetentionResult = { removed: false, unfinished: 3, enquiries: 1, crm_events: 7 };
  const deps: MaintenanceDeps = {
    async heartbeat(name, detail) { calls.push(`heartbeat:${name}:${JSON.stringify(detail)}`); },
    async retention() { calls.push('retention'); return result; },
    version: 'v-123',
    log: (e) => logs.push(e),
    ...over,
  };
  return { deps, calls, logs };
}

describe('daily maintenance', () => {
  it('records the keep-alive with the Worker version, then runs the retention job', async () => {
    const { deps, calls, logs } = setup();
    await runMaintenance(deps, 'ok');
    expect(calls).toEqual(['heartbeat:keepalive:{"version":"v-123"}', 'retention']);
    expect(logs).toEqual([{ job: 'retention', result: 'counted_only', unfinished: 3, enquiries: 1, crm_events: 7 }]);
  });

  it('says so when data was really removed', async () => {
    const { deps, logs } = setup({ async retention() { return { removed: true, unfinished: 2, enquiries: 0, crm_events: 5 }; } });
    await runMaintenance(deps, 'ok');
    expect(logs[0]).toMatchObject({ job: 'retention', result: 'removed', unfinished: 2, crm_events: 5 });
  });

  it('does nothing to the database when it is down, and records no false heartbeat', async () => {
    const { deps, calls, logs } = setup();
    await runMaintenance(deps, 'db_down');
    expect(calls).toEqual([]);
    expect(logs).toEqual([{ job: 'heartbeat', result: 'skipped_db_down' }, { job: 'retention', result: 'skipped_db_down' }]);
  });

  it('a failing heartbeat does not stop the retention job, and neither can throw', async () => {
    const { deps, calls, logs } = setup({ async heartbeat() { throw new Error('boom'); } });
    await expect(runMaintenance(deps, 'ok')).resolves.toBeUndefined();
    expect(calls).toEqual(['retention']);
    expect(logs[0]).toEqual({ job: 'heartbeat', result: 'failed' });
  });

  it('a failing retention job is logged without its error text and does not throw', async () => {
    const { deps, logs } = setup({ async retention() { throw new Error('secret detail 971500000001'); } });
    await expect(runMaintenance(deps, 'ok')).resolves.toBeUndefined();
    expect(logs).toContainEqual({ job: 'retention', result: 'failed' });
    expect(JSON.stringify(logs)).not.toContain('971500000001');
  });

  it('works without a version id', async () => {
    const { deps, calls } = setup({ version: undefined });
    await runMaintenance(deps, 'ok');
    expect(calls[0]).toBe('heartbeat:keepalive:{"version":null}');
  });
});
