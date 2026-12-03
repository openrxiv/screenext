// Background-side request handling, separated from the entrypoint so it can
// be unit tested with a fake client, cache and clock.
import type { FetchStatsResponse, GetCachedResponse, StatsRequest } from './messages';
import { isMsid } from './msid';
import type { StatsClient } from './stats-api';
import type { StatsCache } from './stats-cache';

export interface StatsServiceDeps {
  client: StatsClient;
  cache: StatsCache;
  now: () => number;
}

export async function handleStatsRequest(
  request: StatsRequest,
  { client, cache, now }: StatsServiceDeps,
): Promise<GetCachedResponse | FetchStatsResponse> {
  // Only well-formed MSIDs are ever looked up or sent to the API.
  const msids = [...new Set(request.msids.filter((m) => isMsid(m)))];

  if (request.type === 'screenext:getCached') {
    return { entries: Object.fromEntries(await cache.get(msids)) };
  }

  try {
    const stats = await client.getStats(msids);
    const fetchedAt = now();
    await cache.set(stats.values(), fetchedAt);
    return { ok: true, stats: Object.fromEntries(stats), fetchedAt };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
