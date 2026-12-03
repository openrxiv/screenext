// Content-side loading: renders cached stats immediately, then fetches
// misses and stale entries in small batches as their widgets approach the
// viewport (SPEC.md → Behavior Details).
import type { FetchStatsResponse, GetCachedResponse, Send } from './messages';
import type { PlacedWidget } from './placement';
import type { ManuscriptStats } from './stats-api';
import { isStale } from './stats-cache';
import {
  BATCH_DEBOUNCE_MS,
  BATCH_SIZE,
  LOOKAHEAD_VIEWPORTS,
  MAX_CONCURRENT_REQUESTS,
  SPINNER_DELAY_MS,
} from './tuning';
import type { WidgetState } from './widget';

type ObserverLike = Pick<IntersectionObserver, 'observe' | 'unobserve' | 'disconnect'>;

export interface StatsLoaderDeps {
  send: Send;
  render: (host: HTMLElement, state: WidgetState) => void;
  now?: () => number;
  createObserver?: (callback: IntersectionObserverCallback, options: IntersectionObserverInit) => ObserverLike;
  /** Fetch everything immediately instead of waiting for visibility (view page). */
  eager?: boolean;
}

export interface StatsLoader {
  /** Start loading for newly placed widgets. Safe to call repeatedly. */
  add(widgets: PlacedWidget[]): Promise<void>;
  /** Re-render every widget with its current state (e.g. after a setting change). */
  rerender(): void;
  dispose(): void;
}

export function createStatsLoader({
  send,
  render,
  now = Date.now,
  createObserver = (cb, opts) => new IntersectionObserver(cb, opts),
  eager = false,
}: StatsLoaderDeps): StatsLoader {
  const hosts = new Map<string, HTMLElement>();
  const msidOf = new Map<Element, string>();
  const states = new Map<string, WidgetState>();
  /** MSIDs showing cached data while being refreshed: no loading/error UI for these. */
  const quiet = new Set<string>();
  /** MSIDs already queued, in flight or done on this page: never requested twice. */
  const requested = new Set<string>();
  const pending: string[] = [];
  let inFlight = 0;
  let firstBatchSent = false;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const setState = (msid: string, state: WidgetState) => {
    states.set(msid, state);
    const host = hosts.get(msid);
    if (host && !disposed) render(host, state);
  };

  const observer = createObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        const msid = msidOf.get(entry.target);
        if (msid) want(msid);
      }
      scheduleFlush();
    },
    // Percent rootMargin is relative to the viewport: N viewports above and below.
    { rootMargin: `${LOOKAHEAD_VIEWPORTS * 100}% 0px` },
  );

  function want(msid: string): void {
    if (requested.has(msid)) return;
    requested.add(msid);
    pending.push(msid);
  }

  function scheduleFlush(): void {
    if (pending.length === 0) return;
    clearTimeout(debounceTimer);
    // The first batch goes out at once, so the first screen fills fast.
    if (!firstBatchSent) flush();
    else debounceTimer = setTimeout(flush, BATCH_DEBOUNCE_MS);
  }

  function flush(): void {
    while (!disposed && pending.length > 0 && inFlight < MAX_CONCURRENT_REQUESTS) {
      firstBatchSent = true;
      void sendBatch(pending.splice(0, BATCH_SIZE));
    }
  }

  async function sendBatch(msids: string[]): Promise<void> {
    inFlight++;
    const visible = msids.filter((m) => !quiet.has(m));
    const spinner = setTimeout(() => {
      for (const m of visible) if (states.get(m)?.kind === 'placeholder') setState(m, { kind: 'loading' });
    }, SPINNER_DELAY_MS);

    let response: FetchStatsResponse;
    try {
      response = await send({ type: 'screenext:fetchStats', msids });
    } catch (error) {
      response = { ok: false, error: String(error) };
    }
    clearTimeout(spinner);
    inFlight--;

    for (const msid of msids) {
      const stats: ManuscriptStats | undefined = response.ok ? response.stats[msid] : undefined;
      if (stats) setState(msid, { kind: 'loaded', stats });
      // A failed refresh keeps showing the cached stats.
      else if (!quiet.has(msid)) setState(msid, { kind: 'error' });
      quiet.delete(msid);
    }
    flush();
  }

  async function add(widgets: PlacedWidget[]): Promise<void> {
    const fresh = widgets.filter((w) => !hosts.has(w.msid));
    if (fresh.length === 0 || disposed) return;
    for (const { msid, host } of fresh) {
      hosts.set(msid, host);
      msidOf.set(host, msid);
      setState(msid, { kind: 'placeholder' });
    }

    let entries: GetCachedResponse['entries'] = {};
    try {
      entries = (await send({ type: 'screenext:getCached', msids: fresh.map((w) => w.msid) })).entries ?? {};
    } catch {
      // No cache available (e.g. extension reloaded): treat everything as a miss.
    }

    const toLoad: PlacedWidget[] = [];
    for (const widget of fresh) {
      const entry = entries[widget.msid];
      if (entry) setState(widget.msid, { kind: 'loaded', stats: entry.stats });
      if (!entry || isStale(entry, now())) {
        if (entry) quiet.add(widget.msid);
        toLoad.push(widget);
      }
    }

    if (eager) {
      toLoad.forEach((w) => want(w.msid));
      scheduleFlush();
    } else {
      toLoad.forEach((w) => observer.observe(w.host));
    }
  }

  return {
    add,
    rerender() {
      for (const [msid, state] of states) setState(msid, state);
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      clearTimeout(debounceTimer);
    },
  };
}
