import { beforeEach, describe, expect, it } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { mockStatsFor } from '../lib/stats-api';
import { createStatsCache, isStale } from '../lib/stats-cache';
import { EXPIRE_AFTER_MS, STALE_AFTER_MS } from '../lib/tuning';

const A = 'BIORXIV/2017/008680';
const B = 'BIORXIV/2025/039835';
const C = 'MEDRXIV/2026/123456';

describe('stats cache', () => {
  beforeEach(() => fakeBrowser.reset());

  it('round-trips entries, keyed per manuscript', async () => {
    const cache = createStatsCache();
    await cache.set([mockStatsFor(A), mockStatsFor(B)], 1000);
    const got = await cache.get([A, B, C]);
    expect([...got.keys()]).toEqual([A, B]);
    expect(got.get(A)).toEqual({ stats: mockStatsFor(A), fetchedAt: 1000 });
    expect(await browser.storage.local.get(`stats:${A}`)).toHaveProperty(`stats:${A}`);
  });

  it('returns nothing for no MSIDs and ignores malformed entries', async () => {
    const cache = createStatsCache();
    expect((await cache.get([])).size).toBe(0);
    await browser.storage.local.set({ [`stats:${A}`]: { junk: true } });
    expect((await cache.get([A])).size).toBe(0);
  });

  it('marks entries stale only after STALE_AFTER_MS', () => {
    const entry = { stats: mockStatsFor(A), fetchedAt: 0 };
    expect(isStale(entry, STALE_AFTER_MS)).toBe(false);
    expect(isStale(entry, STALE_AFTER_MS + 1)).toBe(true);
  });

  it('prunes only stats entries older than EXPIRE_AFTER_MS', async () => {
    const cache = createStatsCache();
    const now = EXPIRE_AFTER_MS + 10_000;
    await cache.set([mockStatsFor(A)], now - EXPIRE_AFTER_MS - 1); // expired
    await cache.set([mockStatsFor(B)], now - EXPIRE_AFTER_MS); // exactly at the limit: kept
    await cache.set([mockStatsFor(C)], now);
    await browser.storage.local.set({ unrelated: 1, [`stats:${'MEDRXIV/2026/000001'}`]: 'junk' });

    expect(await cache.prune(now)).toBe(2);
    expect([...(await cache.get([A, B, C])).keys()]).toEqual([B, C]);
    expect(await browser.storage.local.get('unrelated')).toEqual({ unrelated: 1 });
  });
});
