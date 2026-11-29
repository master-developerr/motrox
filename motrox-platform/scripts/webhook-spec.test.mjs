import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Keeps the published OpenAPI description in step with what the database and Worker really do.
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const spec = JSON.parse(read('apps/admin/public/webhooks/openapi.json'));
const migration = read('supabase/migrations/20261129000009_crm_webhooks.sql');
const worker = read('apps/api/src/webhooks.ts');

describe('published webhook description (openapi.json)', () => {
  it('is OpenAPI 3.1 and describes the three events as webhooks', () => {
    expect(spec.openapi).toBe('3.1.0');
    expect(Object.keys(spec.webhooks).sort()).toEqual(['leadCreated', 'leadStatusChanged', 'testPing']);
  });

  it('its event types are exactly the ones the database allows', () => {
    const inSpec = ['LeadCreatedEvent', 'LeadStatusChangedEvent', 'TestPingEvent'].map((n) => spec.components.schemas[n].properties.type.const).sort();
    const allowed = /event_type in \(([^)]*)\)/.exec(migration)[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1)).sort();
    expect(inSpec).toEqual(allowed);
  });

  it('uses the three standard header names, the ones the Worker sends', () => {
    const names = Object.values(spec.components.parameters).map((p) => p.name).sort();
    expect(names).toEqual(['webhook-id', 'webhook-signature', 'webhook-timestamp']);
    for (const n of names) expect(worker).toContain(`'${n}'`);
  });

  it('every lead field the database trigger sends is described', () => {
    const sent = [...migration.matchAll(/'([a-z_]+)', new\./g)].map((m) => m[1]);
    const described = Object.keys(spec.components.schemas.Lead.properties);
    for (const f of sent.filter((f) => !['landing_page', 'referrer', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'gbraid', 'wbraid', 'fbclid'].includes(f))) {
      expect(described, f).toContain(f);
    }
    for (const f of ['utm_source', 'gclid', 'fbclid', 'landing_page']) expect(Object.keys(spec.components.schemas.Attribution.properties)).toContain(f);
  });
});
