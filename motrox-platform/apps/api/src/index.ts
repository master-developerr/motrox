import { createClient } from '@supabase/supabase-js';
import type { CaptureRow, LeadRow, TapRow } from '@motrox/shared';
import { createApp, type Deps } from './app';
import { runDeploy } from './deploy';
import { runKeepAlive } from './keepalive';
import { sendLead, type MetaConfig } from './meta';
import { runMaintenance } from './maintenance';
import { runSheetsSync, type PendingRow, type SheetKind } from './sheets';
import { deliverBatch, type ClaimedDelivery } from './webhooks';

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SECRET_KEY: string; // Worker secret. Never in the website or admin.
  TURNSTILE_SECRET_KEY?: string; // Worker secret
  HEALTHCHECK_KEEPALIVE_URL?: string; // Worker secret: Healthchecks.io ping address for the daily keep-alive
  GITHUB_DISPATCH_TOKEN?: string; // Worker secret: fine-grained token that may only run workflows (Actions: write) in the one repository
  GITHUB_REPO?: string; // "owner/name" of the repository that holds the deploy workflow
  GITHUB_DEPLOY_WORKFLOW?: string; // workflow file, default deploy-site.yml
  GITHUB_DEPLOY_REF?: string; // branch the workflow runs from, default main
  SUPABASE_PUBLISHABLE_KEY?: string; // public key: used only to ask the database, as the signed-in person, whether they may upload
  ADMIN_ORIGINS?: string; // comma-separated exact origins of the admin, allowed to upload to the media library
  CF_VERSION_METADATA?: { id: string }; // the running Worker version, recorded for the System screen (Phase 17)
  MEDIA?: R2Bucket; // private R2 bucket for uploaded photos and videos (Phase 13)
  SHEETS_WEBHOOK_URL?: string; // Worker secret: address of the Google Apps Script that keeps the Google Sheet copy up to date. Without it (and the token) the copy is off
  SHEETS_WEBHOOK_TOKEN?: string; // Worker secret: the shared password the Apps Script checks (also stored in the script's own settings)
  META_CAPI_TOKEN?: string; // Worker secret: Meta Conversions API access token. Without it the pixel's server-side copy is not sent (the admin says so)
  CONTENT_BUILD_TOKEN?: string; // Worker secret: lets the website build report back; the same value is a GitHub Actions secret
  ALLOWED_ORIGINS: string; // comma-separated exact origins
  LEAD_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
  CAPTURE_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
}

/** The Meta pixel id and test code, remembered for a minute so an enquiry does not cost an extra database read each time. */
let metaCache: { at: number; value: MetaConfig | null } | null = null;

function buildDeps(env: Env): Deps {
  const db = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return {
    allowedOrigins: env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),

    async createLead(row: LeadRow) {
      const { data, error } = await db.rpc('create_lead', { p: row });
      if (error) throw new Error(error.code ?? 'db_error'); // message may hold details: never forwarded
      const first = Array.isArray(data) ? data[0] : data;
      if (!first) throw new Error('empty_result');
      return { reference: first.out_reference as string, inserted: first.out_inserted as boolean };
    },

    async verifyTurnstile(token, ip) {
      if (!env.TURNSTILE_SECRET_KEY || !token) return 'missing';
      const form = new FormData();
      form.append('secret', env.TURNSTILE_SECRET_KEY);
      form.append('response', token);
      if (ip) form.append('remoteip', ip);
      const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: form,
      });
      const body = (await res.json()) as { success?: boolean };
      return body.success ? 'pass' : 'fail';
    },

    async rateLimit(key) {
      if (!env.LEAD_LIMITER) return true; // not configured (local dev)
      const { success } = await env.LEAD_LIMITER.limit({ key });
      return success;
    },

    async captureRateLimit(key) {
      if (!env.CAPTURE_LIMITER) return true; // not configured (local dev)
      const { success } = await env.CAPTURE_LIMITER.limit({ key });
      return success;
    },

    async recordCapture(row: CaptureRow) {
      const { data, error } = await db.rpc('record_capture', { p: row });
      if (error) throw new Error(error.code ?? 'db_error');
      const first = Array.isArray(data) ? data[0] : data;
      return { inserted: !!first?.out_inserted, limited: !!first?.out_limited };
    },

    async recordTap(row: TapRow) {
      const { data, error } = await db.rpc('record_tap', { p: row });
      if (error) throw new Error(error.code ?? 'db_error');
      return data === true;
    },

    async checkDb() {
      const { error } = await db.from('staff').select('user_id').limit(1);
      return !error;
    },

    async getLatestRelease() {
      const { data, error } = await db.rpc('get_latest_release');
      if (error) throw new Error(error.code ?? 'db_error');
      const first = Array.isArray(data) ? data[0] : data;
      if (!first) return null;
      return { version: first.out_version as number, snapshot: first.out_snapshot, created_at: first.out_created_at as string };
    },

    async reportBuild(version, state, message) {
      const { error } = await db.rpc('set_release_deploy', { p_version: version, p_state: state, p_message: message ?? null });
      if (error) throw new Error(error.code ?? 'db_error');
    },

    buildToken: env.CONTENT_BUILD_TOKEN,

    meta: {
      lead: (event) =>
        sendLead(
          {
            token: env.META_CAPI_TOKEN,
            async config() {
              if (metaCache && Date.now() - metaCache.at < 60_000) return metaCache.value;
              const { data, error } = await db.rpc('get_tracking_config');
              if (error) throw new Error(error.code ?? 'db_error');
              const r = (Array.isArray(data) ? data[0] : data) as { out_pixel_id?: string | null; out_enabled?: boolean; out_test_event_code?: string | null } | null;
              const value: MetaConfig | null = r && r.out_enabled && r.out_pixel_id ? { pixelId: r.out_pixel_id, ...(r.out_test_event_code ? { testEventCode: r.out_test_event_code } : {}) } : null;
              metaCache = { at: Date.now(), value };
              return value;
            },
            fetch: (url, init) => fetch(url, init),
            async heartbeat(detail) {
              const { error } = await db.rpc('record_heartbeat', { p_name: 'meta_capi', p_detail: detail });
              if (error) throw new Error(error.code ?? 'db_error');
            },
            log: (e) => console.log(JSON.stringify(e)),
          },
          event,
        ),
    },

    media: env.MEDIA && env.SUPABASE_PUBLISHABLE_KEY
      ? {
          adminOrigins: (env.ADMIN_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
          async canUpload(token) {
            const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/content_can_upload`, {
              method: 'POST',
              headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY!, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
              body: '{}',
            });
            return res.ok && (await res.json()) === true;
          },
          async userId(token) {
            const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY!, Authorization: `Bearer ${token}` } });
            return res.ok ? ((await res.json()) as { id?: string }).id ?? null : null;
          },
          storage: {
            async put(key, body, contentType) {
              await env.MEDIA!.put(key, body, { httpMetadata: { contentType } });
            },
            async get(key, range) {
              const obj = await env.MEDIA!.get(key, range ? { range } : undefined);
              if (!obj) return null;
              return { body: obj.body, contentType: obj.httpMetadata?.contentType ?? 'application/octet-stream', size: obj.size, range };
            },
            async delete(key) {
              await env.MEDIA!.delete(key);
            },
          },
          async addMedia(row) {
            const { error } = await db.rpc('add_media', {
              p_id: row.id, p_kind: row.kind, p_name: row.name, p_alt: row.alt, p_width: row.width, p_height: row.height,
              p_files: row.files, p_bytes: row.bytes, p_by: row.by,
            });
            if (error) throw new Error(error.code ?? 'db_error');
          },
        }
      : undefined,

    log(event) {
      console.log(JSON.stringify(event)); // request id, route, status, outcome, latency only
    },
  };
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    return createApp(buildDeps(env)).fetch(request, env, ctx);
  },

  // Two timers (see wrangler.toml):
  //  - every 2 minutes: send queued CRM webhooks (the claim also keeps the database awake)
  //  - daily 03:17 UTC: one database read plus a Healthchecks.io ping, so a silent failure is noticed
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const deps = buildDeps(env);
    if (event.cron !== '17 3 * * *') {
      const db = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
      ctx.waitUntil(
        deliverBatch({
          async claim(limit) {
            const { data, error } = await db.rpc('claim_webhook_deliveries', { p_limit: limit });
            if (error) throw new Error(error.code ?? 'db_error');
            return (data ?? []) as ClaimedDelivery[];
          },
          async complete(id, ok, status, error) {
            await db.rpc('complete_webhook_delivery', { p_id: id, p_ok: ok, p_status: status, p_error: error });
          },
          fetch: (url, init) => fetch(url, init),
          now: () => Date.now(),
          log: (e) => console.log(JSON.stringify(e)),
        }),
      );
      // Phase 13: start the website build for a release an owner has just published
      ctx.waitUntil(
        runDeploy({
          async claim() {
            const { data, error } = await db.rpc('claim_release_deploy');
            if (error) throw new Error(error.code ?? 'db_error');
            const first = Array.isArray(data) ? data[0] : data;
            return first ? (first.out_version as number) : null;
          },
          async markFailed(version, message) {
            await db.rpc('set_release_deploy', { p_version: version, p_state: 'failed', p_message: message });
          },
          github: { repo: env.GITHUB_REPO, token: env.GITHUB_DISPATCH_TOKEN, workflow: env.GITHUB_DEPLOY_WORKFLOW, ref: env.GITHUB_DEPLOY_REF },
          fetch: (url, init) => fetch(url, init),
          log: (e) => console.log(JSON.stringify(e)),
        }),
      );
      // F-218: copy changed enquiries and unfinished entries to the Google Sheet (does nothing until the sheet's address and secret are set)
      ctx.waitUntil(
        runSheetsSync({
          url: env.SHEETS_WEBHOOK_URL,
          token: env.SHEETS_WEBHOOK_TOKEN,
          async pending(kind: SheetKind, limit: number) {
            const { data, error } = await db.rpc('sheet_sync_pending', { p_kind: kind, p_limit: limit });
            if (error) throw new Error(error.code ?? 'db_error');
            return ((data ?? []) as { out_id: number; out_changed_at: string; out_sent: boolean; out_row: Record<string, unknown> }[]).map(
              (r): PendingRow => ({ id: Number(r.out_id), changedAt: r.out_changed_at, sent: !!r.out_sent, row: r.out_row }),
            );
          },
          async advance(kind, changedAt, id, pushed) {
            const { error } = await db.rpc('sheet_sync_advance', { p_kind: kind, p_at: changedAt, p_id: id, p_pushed: pushed });
            if (error) throw new Error(error.code ?? 'db_error');
          },
          async failed(kind, code) {
            await db.rpc('sheet_sync_failed', { p_kind: kind, p_error: code });
          },
          fetch: (url, init) => fetch(url, init),
          log: (e) => console.log(JSON.stringify(e)),
        }),
      );
      return;
    }
    ctx.waitUntil(
      (async () => {
        const result = await runKeepAlive({
          checkDb: deps.checkDb,
          pingUrl: env.HEALTHCHECK_KEEPALIVE_URL,
          fetch: (url, init) => fetch(url, init),
          log: (event) => console.log(JSON.stringify(event)),
        });
        // Phase 17: record the keep-alive for the System screen, then the retention job (counts only unless an owner switched deletion on)
        const db = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
        await runMaintenance(
          {
            async heartbeat(name, detail) {
              const { error } = await db.rpc('record_heartbeat', { p_name: name, p_detail: detail });
              if (error) throw new Error(error.code ?? 'db_error');
            },
            async retention() {
              const { data, error } = await db.rpc('retention_run');
              if (error) throw new Error(error.code ?? 'db_error');
              const r = (Array.isArray(data) ? data[0] : data) as { out_removed?: boolean; out_unfinished?: number; out_enquiries?: number; out_crm_events?: number } | null;
              return { removed: !!r?.out_removed, unfinished: r?.out_unfinished ?? 0, enquiries: r?.out_enquiries ?? 0, crm_events: r?.out_crm_events ?? 0 };
            },
            version: env.CF_VERSION_METADATA?.id,
            log: (event) => console.log(JSON.stringify(event)),
          },
          result,
        );
      })(),
    );
  },
};
