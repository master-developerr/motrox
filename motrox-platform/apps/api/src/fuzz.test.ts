import { describe, expect, it } from 'vitest';
import type { CaptureRow, LeadRow } from '@motrox/shared';
import { createApp, type Deps } from './app';

/**
 * Fuzz test for the one rule that matters most (blueprint section 14):
 * the server must accept everything the website form accepts. The browser only requires a
 * non-empty name and a phone with at least 7 digits (see check() in assets/js/site.js).
 * Anything the browser lets through must be stored, never rejected, or a real customer
 * is lost after they have already been sent to WhatsApp.
 *
 * Inputs are generated from a fixed seed, so a failure is reproducible.
 */

const ORIGIN = 'https://www.motroxauto.ae';

// small deterministic random generator (mulberry32)
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const POOLS = [
  'abcdefghijklmnopqrstuvwxyz',
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  '0123456789',
  ' \t 　',
  '+-().,/\\_#@!?:;"\'`<>[]{}|~^%&*=$',
  'éèüöäßñçøåÆŒ',
  'محمد أحمد عبد الله',
  '张伟王芳李娜',
  'שלום',
  '😀🚗🔧🛞🇦🇪',
  '​‍﻿‮',
  "'; drop table leads; --",
  '<script>alert(1)</script>',
];

function str(r: () => number, maxLen: number): string {
  const len = Math.floor(r() * r() * maxLen);
  let out = '';
  for (let i = 0; i < len; i++) {
    const pool = POOLS[Math.floor(r() * POOLS.length)]!;
    const chars = [...pool];
    out += chars[Math.floor(r() * chars.length)];
  }
  return out;
}

const UUID = (r: () => number) => {
  const h = (n: number) => Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join('');
  return `${h(8)}-${h(4)}-4${h(3)}-8${h(3)}-${h(12)}`;
};

/** What the browser's own check allows (assets/js/site.js check()). */
const browserAccepts = (name: string, phone: string, email: string) =>
  name.trim() !== '' &&
  phone.trim() !== '' &&
  phone.replace(/\D/g, '').length >= 7 &&
  (email === '' || /^\S+@\S+\.\S+$/.test(email));

function setup() {
  const leads: LeadRow[] = [];
  const caps: CaptureRow[] = [];
  const deps: Deps = {
    allowedOrigins: [ORIGIN],
    getLatestRelease: async () => null,
    reportBuild: async () => {},
    createLead: async (row) => {
      // the same two rules the database enforces on `leads`
      if (row.name.length < 1 || row.name.length > 150) throw new Error('23514');
      if (row.phone.replace(/\D/g, '').length < 7) throw new Error('23514');
      if (row.phone.length > 40) throw new Error('23514');
      leads.push(row);
      return { reference: row.client_reference, inserted: true };
    },
    verifyTurnstile: async () => 'missing',
    rateLimit: async () => true,
    captureRateLimit: async () => true,
    recordCapture: async (row) => {
      if (!row.phone && !row.email) throw new Error('23514'); // table rule: a way to reach the person
      caps.push(row);
      return { inserted: true, limited: false };
    },
    recordTap: async () => true,
    checkDb: async () => true,
    log: () => {},
    dbTimeoutMs: 500,
  };
  return { app: createApp(deps), leads, caps };
}

const post = (app: ReturnType<typeof createApp>, path: string, payload: unknown) =>
  app.request(path, {
    method: 'POST',
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
    headers: { Origin: ORIGIN, 'Content-Type': 'text/plain;charset=UTF-8' },
  });

describe('fuzz: everything the form accepts is stored', () => {
  it('2000 random enquiries the browser would send: all stored, none rejected', async () => {
    const r = rng(20261129);
    const { app, leads } = setup();
    let sent = 0;
    for (let i = 0; i < 2000; i++) {
      // a name and a phone the browser accepts, with random extras
      let name = str(r, 400) || 'A';
      let phone = str(r, 60);
      // make sure the phone has at least 7 ASCII digits somewhere, as the browser requires
      if (phone.replace(/\D/g, '').length < 7) phone += ' ' + String(Math.floor(r() * 9e9) + 1e9);
      const email = r() < 0.7 ? '' : r() < 0.5 ? `${str(r, 8).replace(/\s/g, '') || 'a'}@${str(r, 6).replace(/\s/g, '') || 'b'}.co` : str(r, 30);
      if (!browserAccepts(name, phone, email)) continue;
      // a browser caps these with maxlength, but the server must not depend on that
      if (r() < 0.5) {
        name = name.slice(0, 150);
        phone = phone.slice(0, 40);
        if (!browserAccepts(name, phone, email)) continue;
      }
      const payload = {
        name,
        phone,
        email,
        car: str(r, 200),
        service: str(r, 150),
        message: str(r, 5000),
        contact_pref: ['WhatsApp', 'Call', 'Email', '', 'Pigeon'][Math.floor(r() * 5)],
        page: str(r, 250),
        form_variant: ['inline', 'dialog', undefined, 'other'][Math.floor(r() * 4)],
        attribution: r() < 0.2 ? 'broken' : { utm_source: str(r, 300), gclid: str(r, 300), landing_page: str(r, 700), referrer: str(r, 700) },
        'bot-field': '',
        idempotency_key: UUID(r),
      };
      const res = await post(app, '/api/v1/leads', payload);
      sent++;
      if (res.status !== 201) {
        throw new Error(`rejected an enquiry the browser accepts (status ${res.status}) for ${JSON.stringify({ name, phone, email }).slice(0, 300)}`);
      }
    }
    expect(sent).toBeGreaterThan(1000);
    expect(leads).toHaveLength(sent);
    // nothing stored breaks the length rules of the database
    for (const l of leads) {
      expect(l.name.length).toBeLessThanOrEqual(150);
      expect(l.phone.length).toBeLessThanOrEqual(40);
    }
  }, 30000); // 2000 requests: fine alone, slow when the whole suite shares the CPU

  it('a phone whose digits all sit past the length limit is still stored (not lost)', async () => {
    const { app, leads } = setup();
    // 45 letters then 7 digits: the browser accepts it (7 digits) if maxlength were bypassed or absent
    const phone = 'p'.repeat(45) + '1234567';
    const res = await post(app, '/api/v1/leads', { name: 'Edge', phone, idempotency_key: UUID(rng(1)) });
    expect(res.status).toBe(201);
    expect(leads[0]!.phone.replace(/\D/g, '').length).toBeGreaterThanOrEqual(7);
  });

  it('1000 random live-capture entries: stored when reachable, politely ignored otherwise, never an error', async () => {
    const r = rng(777);
    const { app, caps } = setup();
    let ignored = 0;
    for (let i = 0; i < 1000; i++) {
      const payload: Record<string, unknown> = { idempotency_key: UUID(r) };
      if (r() < 0.6) payload.phone = str(r, 50) + (r() < 0.6 ? ' ' + String(Math.floor(r() * 9e9) + 1e9) : '');
      if (r() < 0.4) payload.email = r() < 0.5 ? `${str(r, 8).replace(/\s/g, '') || 'a'}@x.co` : str(r, 40);
      if (r() < 0.5) payload.name = str(r, 300);
      if (r() < 0.3) payload.message = str(r, 5000);
      const res = await post(app, '/api/v1/captures', payload);
      expect([200, 201, 202]).toContain(res.status);
      if (res.status === 202) ignored++;
    }
    expect(ignored).toBeGreaterThan(0);
    expect(caps.length).toBeGreaterThan(0);
    for (const c of caps) expect(!!c.phone || !!c.email).toBe(true);
  });

  it('garbage bodies never crash the API (always a clean 4xx, never a 5xx)', async () => {
    const r = rng(42);
    const { app } = setup();
    const bodies: string[] = ['', ' ', 'null', '[]', '0', '"text"', '{', '{"a":', '\u0000', '{"name":1,"phone":2}', '{"idempotency_key":"nope"}'];
    for (let i = 0; i < 300; i++) bodies.push(str(r, 400));
    for (const b of bodies) {
      for (const path of ['/api/v1/leads', '/api/v1/captures']) {
        const res = await post(app, path, b);
        expect(res.status, `${path} with ${JSON.stringify(b).slice(0, 60)}`).toBeLessThan(500);
        expect(res.status).toBeGreaterThanOrEqual(400);
        const json = (await res.json()) as { ok: boolean };
        expect(json.ok).toBe(false);
      }
    }
  });
});
