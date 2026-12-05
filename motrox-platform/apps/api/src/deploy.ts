/**
 * Starts the website build for a newly published release. Runs on the Worker's two-minute timer.
 *
 * The database holds the queue: claim() hands out the newest release still waiting (once) and retires older
 * waiting ones. Two ways to start the build, chosen by the DEPLOY_PROVIDER variable (default "vercel"):
 *
 *  - "github": ask GitHub to run the "Deploy website" workflow (workflow_dispatch), which builds the site and uploads it to
 *    Hostinger. The token is a Worker secret (GITHUB_DISPATCH_TOKEN, a fine-grained token that may only run workflows in this
 *    one repository). It is never logged.
 *  - "vercel": call the Vercel project's deploy hook, whose address is a Worker secret (VERCEL_DEPLOY_HOOK_URL, never logged).
 *    Kept so the move to Hostinger can be undone by changing one variable.
 *
 * If the build cannot be started the release is marked failed with the reason, so the admin shows it and an owner can retry.
 * The build itself reports "ready" or "failed" later.
 */
export interface GithubDeploy {
  /** "owner/name" */
  repo?: string;
  /** a fine-grained token with the "Actions: write" permission on that one repository */
  token?: string;
  /** workflow file name, e.g. deploy-site.yml */
  workflow?: string;
  /** branch the workflow runs from, e.g. main */
  ref?: string;
}

export interface DeployDeps {
  /** claim_release_deploy(): the version to build, or null when nothing is waiting. */
  claim(): Promise<number | null>;
  /** set_release_deploy(version, 'failed', message) */
  markFailed(version: number, message: string): Promise<void>;
  /** "github" starts the Hostinger deploy workflow; anything else (or nothing) uses the Vercel hook. */
  provider?: string;
  hookUrl?: string;
  github?: GithubDeploy;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  log(event: Record<string, unknown>): void;
  timeoutMs?: number;
}

export type DeployResult = 'none' | 'requested' | 'failed' | 'not_configured';

const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const WORKFLOW = /^[A-Za-z0-9_.-]{1,100}\.ya?ml$/;
const REF = /^[A-Za-z0-9_./-]{1,100}$/;

/** The address and settings for the GitHub call, or null when something is missing or malformed (so nothing odd is ever put in the address). */
export function githubRequest(g: GithubDeploy | undefined, version: number): { url: string; init: RequestInit } | null {
  if (!g?.token || !g.repo || !REPO.test(g.repo)) return null;
  const workflow = g.workflow ?? 'deploy-site.yml';
  const ref = g.ref ?? 'main';
  if (!WORKFLOW.test(workflow) || !REF.test(ref) || ref.includes('..')) return null;
  return {
    url: `https://api.github.com/repos/${g.repo}/actions/workflows/${workflow}/dispatches`,
    init: {
      method: 'POST',
      headers: {
        authorization: `Bearer ${g.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'motrox-worker',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ref, inputs: { version: String(version) } }),
    },
  };
}

export async function runDeploy(deps: DeployDeps): Promise<DeployResult> {
  let version: number | null;
  try {
    version = await deps.claim();
  } catch {
    deps.log({ job: 'deploy', result: 'claim_failed' });
    return 'none';
  }
  if (version === null) return 'none';

  const useGithub = deps.provider === 'github';
  let target: { url: string; init: RequestInit } | null;
  if (useGithub) target = githubRequest(deps.github, version);
  else target = deps.hookUrl ? { url: deps.hookUrl, init: { method: 'POST' } } : null;

  if (!target) {
    const why = useGithub
      ? 'The website build is not connected yet: the GitHub connection (token and repository) is not set up.'
      : 'The website build is not connected yet: the deploy hook is not set up.';
    await deps.markFailed(version, why).catch(() => undefined);
    deps.log({ job: 'deploy', version, provider: useGithub ? 'github' : 'vercel', result: 'not_configured' });
    return 'not_configured';
  }

  const provider = useGithub ? 'github' : 'vercel';
  try {
    const res = await deps.fetch(target.url, { ...target.init, signal: AbortSignal.timeout(deps.timeoutMs ?? 10000) });
    if (res.ok) {
      deps.log({ job: 'deploy', version, provider, result: 'requested' });
      return 'requested';
    }
    await deps.markFailed(version, `The build service refused to start the build (HTTP ${res.status}).`).catch(() => undefined);
    deps.log({ job: 'deploy', version, provider, result: 'refused', status: res.status });
    return 'failed';
  } catch {
    await deps.markFailed(version, 'Could not reach the build service to start the build.').catch(() => undefined);
    deps.log({ job: 'deploy', version, provider, result: 'unreachable' });
    return 'failed';
  }
}
