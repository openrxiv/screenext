// Typed messages between the content script and the background worker.
import { browser } from 'wxt/browser';
import type { ManuscriptStats } from './stats-api';
import type { CacheEntry } from './stats-cache';

export type StatsRequest =
  | { type: 'screenext:getCached'; msids: string[] }
  | { type: 'screenext:fetchStats'; msids: string[] };

export interface GetCachedResponse {
  entries: Record<string, CacheEntry>;
}

export type FetchStatsResponse =
  | { ok: true; stats: Record<string, ManuscriptStats>; fetchedAt: number }
  | { ok: false; error: string };

export type ResponseFor<R extends StatsRequest> = R extends { type: 'screenext:getCached' }
  ? GetCachedResponse
  : FetchStatsResponse;

export function isStatsRequest(message: unknown): message is StatsRequest {
  const m = message as Partial<StatsRequest> | null;
  return (
    typeof m === 'object' &&
    m !== null &&
    (m.type === 'screenext:getCached' || m.type === 'screenext:fetchStats') &&
    Array.isArray(m.msids)
  );
}

export type Send = <R extends StatsRequest>(request: R) => Promise<ResponseFor<R>>;

export function sendToBackground<R extends StatsRequest>(request: R): Promise<ResponseFor<R>> {
  return browser.runtime.sendMessage(request) as Promise<ResponseFor<R>>;
}
