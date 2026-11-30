import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forget, memo } from './memo';

describe('memo', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-01T10:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); forget('k'); });

  it('asks once and shares the answer while it is fresh', async () => {
    const load = vi.fn(async () => 'a');
    expect(await memo('k', 1000, load)).toBe('a');
    expect(await memo('k', 1000, load)).toBe('a');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('shares one answer between callers that ask at the same moment', async () => {
    const load = vi.fn(() => new Promise<string>((r) => setTimeout(() => r('a'), 50)));
    const both = Promise.all([memo('k', 1000, load), memo('k', 1000, load)]);
    await vi.advanceTimersByTimeAsync(60);
    expect(await both).toEqual(['a', 'a']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('asks again once the time is up', async () => {
    const load = vi.fn(async () => 'a');
    await memo('k', 1000, load);
    vi.setSystemTime(new Date('2026-12-01T10:00:02Z'));
    await memo('k', 1000, load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('asks again straight after forget()', async () => {
    const load = vi.fn(async () => 'a');
    await memo('k', 1000, load);
    forget('k');
    await memo('k', 1000, load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not remember a failure', async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce('ok');
    await expect(memo('k', 1000, load)).rejects.toThrow('x');
    expect(await memo('k', 1000, load)).toBe('ok');
    expect(load).toHaveBeenCalledTimes(2);
  });
});
