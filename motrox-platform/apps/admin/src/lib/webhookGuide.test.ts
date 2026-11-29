import { describe, expect, it } from 'vitest';
import {
  EVENT_TYPES,
  EXAMPLE_HEADERS,
  EXAMPLE_PAYLOAD,
  FIELDS,
  RECIPES,
  SNIPPET_MANUAL,
  SNIPPET_NODE_LIB,
  SPEC_NAME,
  SPEC_VERSION,
  TROUBLESHOOTING,
  buildAiPrompt,
} from './webhookGuide';

describe('webhook guide content', () => {
  it('the example message has exactly the three standard top-level fields', () => {
    expect(Object.keys(EXAMPLE_PAYLOAD).sort()).toEqual(['data', 'timestamp', 'type']);
    expect(EXAMPLE_PAYLOAD.data.reference).toMatch(/^MX-[0-9A-F]{8}$/);
  });

  it('shows the three standard headers and no old non-standard signature header', () => {
    for (const h of ['webhook-id:', 'webhook-timestamp:', 'webhook-signature: v1,']) expect(EXAMPLE_HEADERS).toContain(h);
    expect(EXAMPLE_HEADERS).not.toContain('X-Motrox-Signature');
  });

  it('lists the three events the Worker can send', () => {
    expect(EVENT_TYPES.map((e) => e.type)).toEqual(['lead.created', 'lead.status_changed', 'test.ping']);
  });

  it('every mapped field points into the example message', () => {
    const data = EXAMPLE_PAYLOAD.data as Record<string, unknown>;
    for (const f of FIELDS) {
      const first = f.field.split(',')[0]!.replace('data.', '').split('.')[0]!;
      expect(first in data, f.field).toBe(true);
    }
  });

  it('has recipes with steps, and a fix for every failure the Worker can record', () => {
    expect(RECIPES.map((r) => r.id)).toEqual(['zapier', 'make', 'n8n']);
    for (const r of RECIPES) expect(r.steps.length).toBeGreaterThanOrEqual(4);
    const signs = TROUBLESHOOTING.map((t) => t.sign).join(' | ');
    for (const s of ['HTTP 404', 'timeout', 'connection failed', '410', 'invalid signing secret']) expect(signs).toContain(s);
  });

  it('the code samples describe the real algorithm', () => {
    expect(SNIPPET_NODE_LIB).toContain("from 'standardwebhooks'");
    expect(SNIPPET_MANUAL).toContain('HMAC-SHA256');
    expect(SNIPPET_MANUAL).toContain('base64');
    expect(SNIPPET_MANUAL).toContain('whsec_');
  });
});

describe('AI prompts', () => {
  for (const kind of ['connect', 'developer'] as const) {
    it(`the "${kind}" prompt carries the whole spec and the safety rules`, () => {
      const p = buildAiPrompt(kind, 'https://admin.example.test');
      expect(p).toContain(`${SPEC_NAME} specification v${SPEC_VERSION}`);
      for (const s of ['webhook-id', 'webhook-timestamp', 'webhook-signature', 'lead.created', 'lead.status_changed', 'HMAC-SHA256', '15 seconds', '10 times']) {
        expect(p, s).toContain(s);
      }
      expect(p).toContain('https://admin.example.test/webhooks/openapi.json');
      expect(p).toMatch(/Never ask me to paste my (Motrox )?signing secret/);
    });

    it(`the "${kind}" prompt never contains a real secret, key or address`, () => {
      const p = buildAiPrompt(kind, 'https://admin.example.test');
      expect(p).not.toMatch(/whsec_[A-Za-z0-9+/=]{20,}/);
      expect(p).not.toMatch(/sb_secret|service_role|eyJ[A-Za-z0-9_-]{20,}/);
    });
  }

  it('the two prompts differ in purpose', () => {
    const a = buildAiPrompt('connect', 'https://x.test');
    const b = buildAiPrompt('developer', 'https://x.test');
    expect(a).toContain('non-technical');
    expect(b).toContain('RECEIVER');
    expect(a).not.toBe(b);
  });
});
