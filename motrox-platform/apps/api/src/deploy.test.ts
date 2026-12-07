import { describe, expect, it, vi } from 'vitest';
import { githubRequest, runDeploy, type DeployDeps } from './deploy';

const TOKEN = 'github_pat_SECRETTOKEN123';
const GH = { repo: 'master-developerr/motrox', token: TOKEN, workflow: 'deploy-site.yml', ref: 'main' };

function setup(over: Partial<DeployDeps> = {}) {
  const logs: Record<string, unknown>[] = [];
  const markFailed = vi.fn(async () => {});
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 }));
  const deps: DeployDeps = {
    claim: async () => 7,
    markFailed,
    github: GH,
    fetch: fetchMock as unknown as DeployDeps['fetch'],
    log: (e) => logs.push(e),
    ...over,
  };
  return { deps, markFailed, fetchMock, logs };
}

describe('runDeploy (GitHub, which builds the website and uploads it to Hostinger)', () => {
  it('does nothing when no release is waiting', async () => {
    const { deps, fetchMock, markFailed } = setup({ claim: async () => null });
    expect(await runDeploy(deps)).toBe('none');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(markFailed).not.toHaveBeenCalled();
  });

  it('asks GitHub to run the deploy workflow', async () => {
    const { deps, fetchMock, markFailed } = setup();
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
    const { deps, fetchMock } = setup({ github: { ...GH, workflow: 'other.yml', ref: 'release/1' } });
    await runDeploy(deps);
    expect(fetchMock.mock.calls[0]![0]).toContain('/workflows/other.yml/dispatches');
    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string).ref).toBe('release/1');
  });

  it('marks the release failed, in plain words, when the token or repository is missing', async () => {
    for (const bad of [{ ...GH, token: undefined }, { ...GH, repo: undefined }, undefined]) {
      const { deps, markFailed, fetchMock } = setup({ github: bad });
      expect(await runDeploy(deps)).toBe('not_configured');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(markFailed).toHaveBeenCalledWith(7, expect.stringContaining('GitHub connection'));
    }
  });

  it('refuses a repository, workflow or branch that is not a plain name, so nothing odd is put in the address', async () => {
    for (const bad of [{ ...GH, repo: 'a/b/../../c' }, { ...GH, repo: 'no-slash' }, { ...GH, repo: 'a/b?x=1' }, { ...GH, workflow: '../x.yml' }, { ...GH, workflow: 'x.sh' }, { ...GH, ref: 'main"; drop' }, { ...GH, ref: 'a/../b' }]) {
      const { deps, fetchMock } = setup({ github: bad });
      expect(await runDeploy(deps)).toBe('not_configured');
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it('marks the release failed when GitHub refuses or cannot be reached', async () => {
    const refused = setup({ fetch: (async () => new Response('no', { status: 403 })) as unknown as DeployDeps['fetch'] });
    expect(await runDeploy(refused.deps)).toBe('failed');
    expect(refused.markFailed).toHaveBeenCalledWith(7, expect.stringContaining('HTTP 403'));
    const down = setup({ fetch: (async () => { throw new Error('network'); }) as unknown as DeployDeps['fetch'] });
    expect(await runDeploy(down.deps)).toBe('failed');
    expect(down.markFailed).toHaveBeenCalledWith(7, expect.stringContaining('Could not reach'));
  });

  it('survives the database failing while claiming or reporting', async () => {
    const claimFails = setup({ claim: async () => { throw new Error('db'); } });
    expect(await runDeploy(claimFails.deps)).toBe('none');
    const reportFails = setup({ github: undefined, markFailed: async () => { throw new Error('db'); } });
    expect(await runDeploy(reportFails.deps)).toBe('not_configured');
  });

  it('never logs the token', async () => {
    for (const over of [{}, { github: { ...GH, repo: undefined } }, { fetch: (async () => new Response('', { status: 500 })) as unknown as DeployDeps['fetch'] }, { fetch: (async () => { throw new Error(TOKEN); }) as unknown as DeployDeps['fetch'] }]) {
      const { deps, logs, markFailed } = setup(over);
      await runDeploy(deps);
      expect(JSON.stringify(logs)).not.toContain('SECRETTOKEN');
      expect(JSON.stringify(markFailed.mock.calls)).not.toContain('SECRETTOKEN');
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
