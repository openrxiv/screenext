import { beforeEach, describe, expect, it } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { mockVerdictFor, type CheckResult } from '../lib/screening-api';
import { createStatsCache, isStale } from '../lib/stats-cache';
import { AUTH_KEYS } from '../lib/auth';
import { EXPIRE_AFTER_MS, PENDING_STALE_AFTER_MS } from '../lib/tuning';

const A = 'BIORXIV/2017/008680';
const B = 'BIORXIV/2025/039835';
const C = 'MEDRXIV/2026/123456';
const done = (msid: string): CheckResult => ({ msid, state: 'done', verdict: mockVerdictFor(msid) });

describe('stats cache', () => {
  beforeEach(() => fakeBrowser.reset());

  it('round-trips entries, keyed per manuscript', async () => {
    const cache = createStatsCache();
    await cache.set([done(A), done(B)], 1000);
    const got = await cache.get([A, B, C]);
    expect([...got.keys()]).toEqual([A, B]);
    expect(got.get(A)).toEqual({ result: done(A), fetchedAt: 1000 });
    expect(await browser.storage.local.get(`stats:${A}`)).toHaveProperty(`stats:${A}`);
  });

  it('returns nothing for no MSIDs and ignores malformed entries', async () => {
    const cache = createStatsCache();
    expect((await cache.get([])).size).toBe(0);
    await browser.storage.local.set({ [`stats:${A}`]: { junk: true } });
    expect((await cache.get([A])).size).toBe(0);
    // An entry from the old placeholder format is ignored too.
    await browser.storage.local.set({ [`stats:${A}`]: { stats: { msid: A, metrics: [] }, fetchedAt: 1 } });
    expect((await cache.get([A])).size).toBe(0);
  });

  it('never re-checks a done verdict, always re-checks in progress, and re-checks the rest after 5 min', () => {
    const at = (result: CheckResult) => ({ result, fetchedAt: 0 });
    expect(isStale(at(done(A)), EXPIRE_AFTER_MS)).toBe(false);
    expect(isStale(at({ msid: A, state: 'in_progress' }), 0)).toBe(true);
    for (const result of [
      { msid: A, state: 'not_started' },
      { msid: A, state: 'failed', failure: { code: 'check_failed', message: 'x' } },
    ] as CheckResult[]) {
      expect(isStale(at(result), PENDING_STALE_AFTER_MS)).toBe(false);
      expect(isStale(at(result), PENDING_STALE_AFTER_MS + 1)).toBe(true);
    }
  });

  it('prunes only stats entries older than EXPIRE_AFTER_MS', async () => {
    const cache = createStatsCache();
    const now = EXPIRE_AFTER_MS + 10_000;
    await cache.set([done(A)], now - EXPIRE_AFTER_MS - 1); // expired
    await cache.set([done(B)], now - EXPIRE_AFTER_MS); // exactly at the limit: kept
    await cache.set([done(C)], now);
    await browser.storage.local.set({
      unrelated: 1,
      [AUTH_KEYS.refresh]: 'refresh-token',
      [`stats:${'MEDRXIV/2026/000001'}`]: 'junk',
    });

    expect(await cache.prune(now)).toBe(2);
    expect([...(await cache.get([A, B, C])).keys()]).toEqual([B, C]);
    expect(await browser.storage.local.get(['unrelated', AUTH_KEYS.refresh])).toEqual({
      unrelated: 1,
      [AUTH_KEYS.refresh]: 'refresh-token',
    });
  });
});
