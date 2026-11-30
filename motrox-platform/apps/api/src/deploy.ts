/**
 * Starts the website build for a newly published release. Runs on the Worker's two-minute timer.
 *
 * The database holds the queue: claim() hands out the newest release still waiting (once) and retires older
 * waiting ones. This asks Vercel to build by calling the project's deploy hook, whose address is a Worker secret
 * (VERCEL_DEPLOY_HOOK_URL, never logged). If the build cannot be started the release is marked failed with the
 * reason, so the admin shows it and an owner can retry. The build itself reports "ready" or "failed" later.
 */
export interface DeployDeps {
  /** claim_release_deploy(): the version to build, or null when nothing is waiting. */
  claim(): Promise<number | null>;
  /** set_release_deploy(version, 'failed', message) */
  markFailed(version: number, message: string): Promise<void>;
  hookUrl?: string;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  log(event: Record<string, unknown>): void;
  timeoutMs?: number;
}

export type DeployResult = 'none' | 'requested' | 'failed' | 'not_configured';

export async function runDeploy(deps: DeployDeps): Promise<DeployResult> {
  let version: number | null;
  try {
    version = await deps.claim();
  } catch {
    deps.log({ job: 'deploy', result: 'claim_failed' });
    return 'none';
  }
  if (version === null) return 'none';

  if (!deps.hookUrl) {
    await deps.markFailed(version, 'The website build is not connected yet: the deploy hook is not set up.').catch(() => undefined);
    deps.log({ job: 'deploy', version, result: 'not_configured' });
    return 'not_configured';
  }

  try {
    const res = await deps.fetch(deps.hookUrl, { method: 'POST', signal: AbortSignal.timeout(deps.timeoutMs ?? 10000) });
    if (res.ok) {
      deps.log({ job: 'deploy', version, result: 'requested' });
      return 'requested';
    }
    await deps.markFailed(version, `The build service refused to start the build (HTTP ${res.status}).`).catch(() => undefined);
    deps.log({ job: 'deploy', version, result: 'refused', status: res.status });
    return 'failed';
  } catch {
    await deps.markFailed(version, 'Could not reach the build service to start the build.').catch(() => undefined);
    deps.log({ job: 'deploy', version, result: 'unreachable' });
    return 'failed';
  }
}
