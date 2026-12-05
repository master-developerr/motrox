import { describe, expect, it, vi } from 'vitest';
import { githubRequest, runDeploy, type DeployDeps } from './deploy';

const HOOK = 'https://api.vercel.com/v1/integrations/deploy/prj_secret/hookSecret123';
const TOKEN = 'github_pat_SECRETTOKEN123';
const GH = { repo: 'master-developerr/motrox', token: TOKEN, workflow: 'deploy-site.yml', ref: 'main' };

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

describe('runDeploy with the GitHub provider (Hostinger)', () => {
  const github = (over: Partial<DeployDeps> = {}) => setup({ provider: 'github', github: GH, hookUrl: HOOK, fetch: (async () => new Response(null, { status: 204 })) as unknown as DeployDeps['fetch'], ...over });

  it('asks GitHub to run the deploy workflow, and does not touch the Vercel hook', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 }));
    const { deps, markFailed } = github({ fetch: fetchMock as unknown as DeployDeps['fetch'] });
    expect(await runDeploy(deps)).toBe('requested');
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.github.com/repos/master-developerr/motrox/actions/workflows/deploy-site.yml/dispatches');
    expect(init!.method).toBe('POST');
    const headers = init!.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(headers['user-agent']).toBe('motrox-worker');
    expect(JSON.parse(init!.body as string)).toEqual({ ref: 'main', inputs: { version: '7' } });
    expect(markFailed).not.toHaveBeenCalled();
  });

  it('uses the workflow file and branch it is told to', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 }));
    const { deps } = github({ fetch: fetchMock as unknown as DeployDeps['fetch'], github: { ...GH, workflow: 'other.yml', ref: 'release/1' } });
    await runDeploy(deps);
    expect(fetchMock.mock.calls[0]![0]).toContain('/workflows/other.yml/dispatches');
    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string).ref).toBe('release/1');
  });

  it('marks the release failed, in plain words, when the token or repository is missing', async () => {
    for (const bad of [{ ...GH, token: undefined }, { ...GH, repo: undefined }, undefined]) {
      const { deps, markFailed, fetchMock } = github({ github: bad });
      expect(await runDeploy(deps)).toBe('not_configured');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(markFailed).toHaveBeenCalledWith(7, expect.stringContaining('GitHub connection'));
    }
  });

  it('refuses a repository, workflow or branch that is not a plain name, so nothing odd is put in the address', async () => {
    for (const bad of [{ ...GH, repo: 'a/b/../../c' }, { ...GH, repo: 'no-slash' }, { ...GH, repo: 'a/b?x=1' }, { ...GH, workflow: '../x.yml' }, { ...GH, workflow: 'x.sh' }, { ...GH, ref: 'main"; drop' }, { ...GH, ref: 'a/../b' }]) {
      const { deps, fetchMock } = github({ github: bad });
      expect(await runDeploy(deps)).toBe('not_configured');
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it('marks the release failed when GitHub refuses or cannot be reached', async () => {
    const refused = github({ fetch: (async () => new Response('no', { status: 403 })) as unknown as DeployDeps['fetch'] });
    expect(await runDeploy(refused.deps)).toBe('failed');
    expect(refused.markFailed).toHaveBeenCalledWith(7, expect.stringContaining('HTTP 403'));
    const down = github({ fetch: (async () => { throw new Error('network'); }) as unknown as DeployDeps['fetch'] });
    expect(await runDeploy(down.deps)).toBe('failed');
    expect(down.markFailed).toHaveBeenCalledWith(7, expect.stringContaining('Could not reach'));
  });

  it('never logs the token', async () => {
    for (const over of [{}, { github: { ...GH, repo: undefined } }, { fetch: (async () => new Response('', { status: 500 })) as unknown as DeployDeps['fetch'] }, { fetch: (async () => { throw new Error(TOKEN); }) as unknown as DeployDeps['fetch'] }]) {
      const { deps, logs, markFailed } = github(over);
      await runDeploy(deps);
      expect(JSON.stringify(logs)).not.toContain('SECRETTOKEN');
      expect(JSON.stringify(markFailed.mock.calls)).not.toContain('SECRETTOKEN');
    }
  });

  it('switching back to Vercel is one setting: any other provider uses the hook', async () => {
    for (const provider of [undefined, '', 'vercel', 'GitHub ']) {
      const { deps, fetchMock } = setup({ provider, github: GH });
      expect(await runDeploy(deps)).toBe('requested');
      expect(fetchMock.mock.calls[0]![0]).toBe(HOOK);
    }
  });
});

describe('githubRequest', () => {
  it('has sensible defaults for the workflow and branch', () => {
    const r = githubRequest({ repo: 'a/b', token: 't' }, 3)!;
    expect(r.url).toBe('https://api.github.com/repos/a/b/actions/workflows/deploy-site.yml/dispatches');
    expect(JSON.parse(r.init.body as string).ref).toBe('main');
  });
});
