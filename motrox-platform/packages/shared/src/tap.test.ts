import { describe, expect, it } from 'vitest';
import { tapInput, toTapRow } from './lead';

describe('tapInput', () => {
  it('accepts a phone or WhatsApp tap', () => {
    expect(tapInput.safeParse({ kind: 'phone', location: 'mobile_bar', page: 'index.html' }).success).toBe(true);
    expect(tapInput.safeParse({ kind: 'whatsapp' }).success).toBe(true);
  });

  it('refuses any other kind', () => {
    expect(tapInput.safeParse({ kind: 'email' }).success).toBe(false);
    expect(tapInput.safeParse({}).success).toBe(false);
  });

  it('never fails on bad attribution: it is dropped instead', () => {
    const r = tapInput.safeParse({ kind: 'phone', attribution: 'nonsense' });
    expect(r.success).toBe(true);
  });
});

describe('toTapRow', () => {
  const input = tapInput.parse({
    kind: 'phone',
    location: ' footer ',
    page: 'services/major-service.html',
    attribution: { gclid: 'abc123', utm_campaign: 'c1', landing_page: '/?gclid=abc123' },
  });

  it('adds the IP address and country from the server and keeps the tap details', () => {
    const row = toTapRow(input, { ip: '203.0.113.9', country: 'AE', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148' });
    expect(row).toMatchObject({
      kind: 'phone', location: 'footer', page: 'services/major-service.html', device: 'mobile',
      gclid: 'abc123', utm_campaign: 'c1', ip_address: '203.0.113.9', country: 'AE',
    });
  });

  it('calls a desktop browser a desktop and does not keep the user agent', () => {
    const row = toTapRow(input, { ip: '203.0.113.9', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120' });
    expect(row.device).toBe('desktop');
    expect(JSON.stringify(row)).not.toContain('Mozilla');
  });

  it('leaves out anything that is empty or missing', () => {
    const row = toTapRow(tapInput.parse({ kind: 'whatsapp' }), {});
    expect(row).toEqual({ kind: 'whatsapp', device: 'desktop' });
  });
});
