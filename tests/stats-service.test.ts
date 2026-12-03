import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { FetchStatsResponse, GetCachedResponse } from '../lib/messages';
import { isStatsRequest } from '../lib/messages';
import { createMockStatsClient, mockStatsFor, type StatsClient } from '../lib/stats-api';
import { createStatsCache } from '../lib/stats-cache';
import { handleStatsRequest } from '../lib/stats-service';

const A = 'BIORXIV/2017/008680';
const B = 'MEDRXIV/2026/123456';

function setup(client: StatsClient = createMockStatsClient()) {
  const getStats = vi.spyOn(client, 'getStats');
  const deps = { client, cache: createStatsCache(), now: () => 5000 };
  return { deps, getStats };
}

describe('handleStatsRequest', () => {
  beforeEach(() => fakeBrowser.reset());

  it('fetches, caches and returns stats', async () => {
    const { deps, getStats } = setup();
    const res = (await handleStatsRequest({ type: 'screenext:fetchStats', msids: [A, B] }, deps)) as FetchStatsResponse;
    expect(res).toEqual({ ok: true, stats: { [A]: mockStatsFor(A), [B]: mockStatsFor(B) }, fetchedAt: 5000 });
    expect(getStats).toHaveBeenCalledWith([A, B]);

    const cached = (await handleStatsRequest({ type: 'screenext:getCached', msids: [A, B] }, deps)) as GetCachedResponse;
    expect(cached.entries[A]).toEqual({ stats: mockStatsFor(A), fetchedAt: 5000 });
    expect(Object.keys(cached.entries)).toEqual([A, B]);
  });

  it('serves cache lookups without calling the API', async () => {
    const { deps, getStats } = setup();
    const res = (await handleStatsRequest({ type: 'screenext:getCached', msids: [A] }, deps)) as GetCachedResponse;
    expect(res.entries).toEqual({});
    expect(getStats).not.toHaveBeenCalled();
  });

  it('sends only valid, de-duplicated MSIDs to the API', async () => {
    const { deps, getStats } = setup();
    await handleStatsRequest({ type: 'screenext:fetchStats', msids: [A, 'Jane Doe', A, '<script>'] }, deps);
    expect(getStats).toHaveBeenCalledWith([A]);
  });

  it('reports API failures without caching anything', async () => {
    const failing: StatsClient = { getStats: async () => Promise.reject(new Error('boom')) };
    const { deps } = setup(failing);
    const res = await handleStatsRequest({ type: 'screenext:fetchStats', msids: [A] }, deps);
    expect(res).toEqual({ ok: false, error: 'boom' });
    expect((await deps.cache.get([A])).size).toBe(0);
  });
});

describe('isStatsRequest', () => {
  it('accepts only our message shapes', () => {
    expect(isStatsRequest({ type: 'screenext:getCached', msids: [] })).toBe(true);
    expect(isStatsRequest({ type: 'screenext:fetchStats', msids: [A] })).toBe(true);
    expect(isStatsRequest({ type: 'other', msids: [] })).toBe(false);
    expect(isStatsRequest({ type: 'screenext:getCached' })).toBe(false);
    expect(isStatsRequest(null)).toBe(false);
  });
});
