// Persistent cache of check results in the extension's own storage.local.
// Only the background worker uses this module. Keys are `stats:<MSID>`;
// nothing else (auth keys included) is ever read or pruned here.
import { browser } from 'wxt/browser';
import type { CheckResult } from './screening-api';
import { EXPIRE_AFTER_MS, PENDING_STALE_AFTER_MS } from './tuning';

export interface CacheEntry {
  result: CheckResult;
  fetchedAt: number;
}

const PREFIX = 'stats:';
const keyFor = (msid: string) => `${PREFIX}${msid}`;
const STATES: ReadonlySet<string> = new Set(['done', 'not_started', 'in_progress', 'failed']);

/** Whether a cached result should be re-checked when its widget is wanted. */
export function isStale(entry: CacheEntry, now: number): boolean {
  switch (entry.result.state) {
    case 'done':
      return false; // a finished verdict never changes
    case 'in_progress':
      return true; // always re-check, then poll
    default:
      return now - entry.fetchedAt > PENDING_STALE_AFTER_MS;
  }
}

function isEntry(value: unknown): value is CacheEntry {
  const e = value as Partial<CacheEntry> | null;
  return (
    typeof e === 'object' &&
    e !== null &&
    typeof e.fetchedAt === 'number' &&
    typeof e.result?.msid === 'string' &&
    STATES.has(e.result.state)
  );
}

export interface StatsCache {
  /** One storage read for any number of MSIDs. Misses (and old-format entries) are absent. */
  get(msids: string[]): Promise<Map<string, CacheEntry>>;
  set(results: Iterable<CheckResult>, fetchedAt: number): Promise<void>;
  /** Delete entries that are malformed or older than EXPIRE_AFTER_MS. Returns how many were removed. */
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

    async set(results, fetchedAt) {
      const items: Record<string, CacheEntry> = {};
      for (const result of results) items[keyFor(result.msid)] = { result, fetchedAt };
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
