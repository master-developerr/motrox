import { describe, expect, it } from 'vitest';
import { bundleOf, isNewer } from './newVersion';

describe('bundleOf', () => {
  it('finds the main script in the page', () => {
    expect(bundleOf('<script type="module" crossorigin src="/assets/index-yKKVW8tj.js"></script>')).toBe('/assets/index-yKKVW8tj.js');
    expect(bundleOf('<script src="/assets/index-a_b-9.js"></script><script src="/assets/other-1.js">')).toBe('/assets/index-a_b-9.js');
  });
  it('is null when there is none (development server, error page)', () => {
    expect(bundleOf('<script type="module" src="/src/main.tsx"></script>')).toBeNull();
    expect(bundleOf('')).toBeNull();
  });
});

describe('isNewer', () => {
  it('is true only when both are known and different', () => {
    expect(isNewer('/assets/index-a.js', '/assets/index-b.js')).toBe(true);
    expect(isNewer('/assets/index-a.js', '/assets/index-a.js')).toBe(false);
    expect(isNewer(null, '/assets/index-b.js')).toBe(false);
    expect(isNewer('/assets/index-a.js', null)).toBe(false);
  });
});
