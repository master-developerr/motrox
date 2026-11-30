import { describe, expect, it } from 'vitest';
import { capiStatus, metaFormProblems, parsePixelCode } from './meta';

const META_CODE = `<!-- Meta Pixel Code -->
<script>
!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '1234567890123456');
fbq('track', 'PageView');
</script>
<noscript><img height="1" width="1" style="display:none"
src="https://www.facebook.com/tr?id=1234567890123456&ev=PageView&noscript=1"
/></noscript>
<!-- End Meta Pixel Code -->`;

describe('parsePixelCode', () => {
  it('takes the Pixel ID from the base code Meta gives', () => {
    const r = parsePixelCode(META_CODE);
    expect(r.id).toBe('1234567890123456');
    expect(r.problem).toBeNull();
    expect(r.notes.join(' ')).toMatch(/Only the Pixel ID is used/);
  });
  it('accepts just the number, and a quoted or numeric init', () => {
    expect(parsePixelCode(' 1234567890123456 \n').id).toBe('1234567890123456');
    expect(parsePixelCode("fbq('init', 1234567890123456);").id).toBe('1234567890123456');
    expect(parsePixelCode('fbq("init","123456789012345")').id).toBe('123456789012345');
    expect(parsePixelCode('<img src="https://www.facebook.com/tr?id=1234567890123456&ev=PageView">').id).toBe('1234567890123456');
  });
  it('says nothing for an empty box, and explains when no id is found', () => {
    expect(parsePixelCode('  ')).toEqual({ id: null, problem: null, notes: [] });
    expect(parsePixelCode('hello world').problem).toMatch(/No Pixel ID found/);
    expect(parsePixelCode('12345').problem).toMatch(/No Pixel ID found/);
  });
  it('refuses code for two different pixels', () => {
    expect(parsePixelCode("fbq('init','1234567890123456'); fbq('init','6543210987654321');").problem).toMatch(/2 different Pixel IDs/);
  });
  it('refuses an access token: it is a secret and never goes in the admin', () => {
    const r = parsePixelCode('EAABsbCS1iHgBO' + 'x'.repeat(40));
    expect(r.id).toBeNull();
    expect(r.problem).toMatch(/access token, which is a secret/);
    expect(parsePixelCode(META_CODE + '\nEAAGm0PX4ZCpsBA' + 'y'.repeat(30)).problem).toMatch(/access token/);
  });
  it('notes scripts from other places, and takes only the id (no code can come through)', () => {
    const r = parsePixelCode(`<script src="https://evil.example/x.js"></script><script>fbq('init','1234567890123456');alert(1)</script>`);
    expect(r.id).toBe('1234567890123456');
    expect(r.notes.join(' ')).toMatch(/other places/);
    expect(JSON.stringify(r)).not.toContain('alert');
  });
});

describe('capiStatus', () => {
  const NOW = Date.parse('2026-12-01T12:00:00Z');
  const beat = (detail: object, minutesAgo = 5) => ({ last_at: new Date(NOW - minutesAgo * 60000).toISOString(), detail });
  it('before any send', () => {
    expect(capiStatus(null, NOW).level).toBe('none');
  });
  it('working, and test mode', () => {
    expect(capiStatus(beat({ ok: true, status: 200 }), NOW)).toEqual({ level: 'ok', text: 'Working: the last event reached Meta 5 minutes ago.' });
    expect(capiStatus(beat({ ok: true, status: 200, test: true }, 90), NOW)).toMatchObject({ level: 'test' });
    expect(capiStatus(beat({ ok: true, status: 200, test: true }, 90), NOW).text).toMatch(/2 hours ago/);
  });
  it('explains each kind of failure in plain words', () => {
    expect(capiStatus(beat({ ok: false, reason: 'no_token' }, 0), NOW).text).toMatch(/just now but the access token is not set/);
    expect(capiStatus(beat({ ok: false, status: 400, code: 190 }), NOW).text).toMatch(/refused the access token.*190/);
    expect(capiStatus(beat({ ok: false, status: 400, code: 100 }), NOW).text).toMatch(/HTTP 400, code 100.*same pixel/);
    expect(capiStatus(beat({ ok: false, reason: 'network' }), NOW).text).toMatch(/network problem/);
    for (const d of [{ ok: false, reason: 'no_token' }, { ok: false, status: 500 }, { ok: false, reason: 'network' }]) expect(capiStatus(beat(d), NOW).level).toBe('bad');
  });
});

describe('metaFormProblems', () => {
  it('needs an id to switch on, and a sensible test code', () => {
    expect(metaFormProblems({ id: null, enabled: true, testCode: '' })).toHaveLength(1);
    expect(metaFormProblems({ id: null, enabled: false, testCode: '' })).toEqual([]);
    expect(metaFormProblems({ id: '1234567890123456', enabled: true, testCode: 'TEST12345' })).toEqual([]);
    expect(metaFormProblems({ id: '1234567890123456', enabled: true, testCode: 'nope' })).toHaveLength(1);
  });
});
