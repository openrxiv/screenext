// Persistent stats cache in the extension's own storage.local. Only the
// background worker uses this module.
import { browser } from 'wxt/browser';
import type { ManuscriptStats } from './stats-api';
import { EXPIRE_AFTER_MS, STALE_AFTER_MS } from './tuning';

export interface CacheEntry {
  stats: ManuscriptStats;
  fetchedAt: number;
}

const PREFIX = 'stats:';
const keyFor = (msid: string) => `${PREFIX}${msid}`;

export function isStale(entry: CacheEntry, now: number): boolean {
  return now - entry.fetchedAt > STALE_AFTER_MS;
}

function isEntry(value: unknown): value is CacheEntry {
  const e = value as Partial<CacheEntry> | null;
  return typeof e === 'object' && e !== null && typeof e.fetchedAt === 'number' && typeof e.stats?.msid === 'string';
}

export interface StatsCache {
  /** One storage read for any number of MSIDs. Misses are absent. */
  get(msids: string[]): Promise<Map<string, CacheEntry>>;
  set(stats: Iterable<ManuscriptStats>, fetchedAt: number): Promise<void>;
  /** Delete entries older than EXPIRE_AFTER_MS. Returns how many were removed. */
  prune(now: number): Promise<number>;
}

export function createStatsCache(area = browser.storage.local): StatsCache {
  return {
    async get(msids) {
      if (msids.length === 0) return new Map();
      const items = await area.get(msids.map(keyFor));
      const out = new Map<string, CacheEntry>();
      for (const msid of msids) {
        const entry = items[keyFor(msid)];
        if (isEntry(entry)) out.set(msid, entry);
      }
      return out;
    },

    async set(stats, fetchedAt) {
      const items: Record<string, CacheEntry> = {};
      for (const s of stats) items[keyFor(s.msid)] = { stats: s, fetchedAt };
      if (Object.keys(items).length > 0) await area.set(items);
    },

    async prune(now) {
      const all = await area.get(null);
      const expired = Object.entries(all)
        .filter(([key, value]) => key.startsWith(PREFIX) && (!isEntry(value) || now - value.fetchedAt > EXPIRE_AFTER_MS))
        .map(([key]) => key);
      if (expired.length > 0) await area.remove(expired);
      return expired.length;
    },
  };
}
