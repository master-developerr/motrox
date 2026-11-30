import { describe, expect, it, vi } from 'vitest';
import { runDeploy, type DeployDeps } from './deploy';

const HOOK = 'https://api.vercel.com/v1/integrations/deploy/prj_secret/hookSecret123';

function setup(over: Partial<DeployDeps> = {}) {
  const logs: Record<string, unknown>[] = [];
  const markFailed = vi.fn(async () => {});
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{}', { status: 201 }));
  const deps: DeployDeps = {
    claim: async () => 7,
    markFailed,
    hookUrl: HOOK,
    fetch: fetchMock as unknown as DeployDeps['fetch'],
    log: (e) => logs.push(e),
    ...over,
  };
  return { deps, markFailed, fetchMock, logs };
}

describe('runDeploy', () => {
  it('does nothing when no release is waiting', async () => {
    const { deps, fetchMock, markFailed } = setup({ claim: async () => null });
    expect(await runDeploy(deps)).toBe('none');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(markFailed).not.toHaveBeenCalled();
  });

  it('starts the build by calling the deploy hook', async () => {
    const { deps, fetchMock, markFailed } = setup();
    expect(await runDeploy(deps)).toBe('requested');
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]![0]).toBe(HOOK);
    expect((fetchMock.mock.calls[0]![1] as RequestInit).method).toBe('POST');
    expect(markFailed).not.toHaveBeenCalled();
  });

  it('marks the release failed, with a reason an owner can read, when no hook is set', async () => {
    const { deps, markFailed, fetchMock } = setup({ hookUrl: undefined });
    expect(await runDeploy(deps)).toBe('not_configured');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(markFailed).toHaveBeenCalledWith(7, expect.stringContaining('not connected'));
  });

  it('marks the release failed when the build service refuses', async () => {
    const { deps, markFailed } = setup({ fetch: (async () => new Response('no', { status: 404 })) as unknown as DeployDeps['fetch'] });
    expect(await runDeploy(deps)).toBe('failed');
    expect(markFailed).toHaveBeenCalledWith(7, expect.stringContaining('HTTP 404'));
  });

  it('marks the release failed when the build service cannot be reached', async () => {
    const { deps, markFailed } = setup({ fetch: (async () => { throw new Error('network'); }) as unknown as DeployDeps['fetch'] });
    expect(await runDeploy(deps)).toBe('failed');
    expect(markFailed).toHaveBeenCalledWith(7, expect.stringContaining('Could not reach'));
  });

  it('survives the database failing while claiming or reporting', async () => {
    const claimFails = setup({ claim: async () => { throw new Error('db'); } });
    expect(await runDeploy(claimFails.deps)).toBe('none');
    const reportFails = setup({ hookUrl: undefined, markFailed: async () => { throw new Error('db'); } });
    expect(await runDeploy(reportFails.deps)).toBe('not_configured');
  });

  it('never logs the hook address (it contains a secret)', async () => {
    for (const over of [{}, { hookUrl: undefined }, { fetch: (async () => new Response('', { status: 500 })) as unknown as DeployDeps['fetch'] }]) {
      const { deps, logs } = setup(over);
      await runDeploy(deps);
      expect(JSON.stringify(logs)).not.toContain('hookSecret123');
      expect(JSON.stringify(logs)).not.toContain('prj_secret');
    }
  });
});
