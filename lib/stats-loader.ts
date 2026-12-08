// Content-side loading (SPEC.md → Behavior Details, SPEC-screening-api.md):
// renders cached results immediately, reads the rest in small batches as
// widgets approach the viewport, polls running checks every 5 s, and starts a
// check only when its Run button is clicked.
import type { FetchStatsResponse, GetCachedResponse, Send } from './messages';
import type { PlacedWidget } from './placement';
import type { CheckResult } from './screening-api';
import { isStale } from './stats-cache';
import {
  BATCH_DEBOUNCE_MS,
  BATCH_SIZE,
  LOOKAHEAD_VIEWPORTS,
  MAX_CONCURRENT_REQUESTS,
  POLL_GIVE_UP_MS,
  POLL_INTERVAL_MS,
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
  /** Start the check for one manuscript. Only call this from a click. */
  start(msid: string): Promise<void>;
  /** Re-read every widget that is showing "Sign in" (after a sign-in anywhere). */
  retrySignedOut(): void;
  /** Re-render every widget with its current state (e.g. after a setting change). */
  rerender(): void;
  dispose(): void;
}

/** Longest wait for a daily limit to reset before re-enabling the Run button. */
const MAX_LIMIT_WAIT_MS = 24 * 60 * 60 * 1000;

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
  /** MSIDs showing a cached result while being re-checked: no loading/error UI for these. */
  const quiet = new Set<string>();
  /** MSIDs already queued, in flight or done on this page: never read twice by the loader. */
  const requested = new Set<string>();
  const pending: string[] = [];
  /** Running checks being polled: MSID → when polling began. */
  const polling = new Map<string, number>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let inFlight = 0;
  let firstBatchSent = false;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  /** A poll request is in flight; the tick reschedules itself when it ends. */
  let ticking = false;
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

  async function fetchResults(msids: string[]): Promise<FetchStatsResponse> {
    try {
      return await send({ type: 'screenext:fetchStats', msids });
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }

  /** Show a result, and poll it if the check is still running. */
  function showResult(result: CheckResult): void {
    setState(result.msid, { kind: 'result', result });
    if (result.state === 'in_progress') startPolling(result.msid);
    else polling.delete(result.msid);
  }

  function showSignedOut(msids: string[]): void {
    for (const msid of msids) {
      polling.delete(msid);
      setState(msid, { kind: 'signedOut' });
    }
  }

  async function sendBatch(msids: string[]): Promise<void> {
    inFlight++;
    const visible = msids.filter((m) => !quiet.has(m));
    const spinner = setTimeout(() => {
      for (const m of visible) if (states.get(m)?.kind === 'placeholder') setState(m, { kind: 'loading' });
    }, SPINNER_DELAY_MS);

    const response = await fetchResults(msids);
    clearTimeout(spinner);
    inFlight--;

    if (!response.ok && response.error === 'signed_out') {
      showSignedOut(msids);
    } else {
      for (const msid of msids) {
        const result = response.ok ? response.results[msid] : undefined;
        if (result) showResult(result);
        // A failed re-check keeps showing the cached result.
        else if (!quiet.has(msid)) setState(msid, { kind: 'error' });
      }
    }
    for (const msid of msids) quiet.delete(msid);
    flush();
  }

  // --- Polling: one timer per page, so no MSID is read more than every 5 s.

  function startPolling(msid: string): void {
    if (!polling.has(msid)) polling.set(msid, now());
    if (pollTimer === undefined && !ticking && !disposed) pollTimer = setTimeout(pollTick, POLL_INTERVAL_MS);
  }

  async function pollTick(): Promise<void> {
    pollTimer = undefined;
    if (disposed) return;
    const due: string[] = [];
    for (const [msid, since] of polling) {
      if (now() - since >= POLL_GIVE_UP_MS) {
        polling.delete(msid);
        setState(msid, { kind: 'timedOut' });
      } else {
        due.push(msid);
      }
    }
    if (due.length === 0) return;

    // While ticking, startPolling() only records MSIDs; this tick schedules the next one.
    ticking = true;
    const response = await fetchResults(due);
    if (disposed) return;
    if (!response.ok && response.error === 'signed_out') {
      showSignedOut(due);
    } else if (response.ok) {
      for (const msid of due) {
        const result = response.results[msid];
        if (result && polling.has(msid)) showResult(result);
      }
    }
    // Transient failures: keep the current state and try again next tick.
    // The next tick is scheduled after this one finishes, so ticks never overlap.
    ticking = false;
    if (polling.size > 0 && pollTimer === undefined) pollTimer = setTimeout(pollTick, POLL_INTERVAL_MS);
  }

  // --- Starting a check (only from a click).

  async function start(msid: string): Promise<void> {
    if (disposed || !hosts.has(msid) || states.get(msid)?.kind === 'starting') return;
    setState(msid, { kind: 'starting' });
    let outcome;
    try {
      outcome = await send({ type: 'screenext:startCheck', msid });
    } catch {
      outcome = { kind: 'error' as const, message: "Couldn't start the check." };
    }
    if (disposed) return;
    switch (outcome.kind) {
      case 'result':
        // Polling starts fresh: the 10 minutes count from this click.
        polling.delete(msid);
        showResult(outcome.result);
        break;
      case 'signed_out':
        showSignedOut([msid]);
        break;
      case 'limited': {
        setState(msid, { kind: 'limited', resetsAt: outcome.resetsAt });
        const wait = outcome.resetsAt ? Date.parse(outcome.resetsAt) - now() : NaN;
        if (Number.isFinite(wait) && wait > 0 && wait <= MAX_LIMIT_WAIT_MS) {
          // Bring the Run button back once the limit resets.
          const timer = setTimeout(() => {
            timers.delete(timer);
            if (states.get(msid)?.kind === 'limited') setState(msid, { kind: 'result', result: { msid, state: 'not_started' } });
          }, wait);
          timers.add(timer);
        }
        break;
      }
      case 'refused':
        setState(msid, { kind: 'startError', message: outcome.message, retryable: false });
        break;
      case 'error':
        setState(msid, { kind: 'startError', message: "Couldn't start the check.", retryable: true });
        break;
    }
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
      // A cached "in progress" is shown without polling until it is re-read.
      if (entry) setState(widget.msid, { kind: 'result', result: entry.result });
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
    start,
    retrySignedOut() {
      const again = [...states].filter(([, s]) => s.kind === 'signedOut').map(([msid]) => msid);
      for (const msid of again) {
        requested.delete(msid);
        setState(msid, { kind: 'placeholder' });
        want(msid);
      }
      scheduleFlush();
    },
    rerender() {
      for (const [msid, state] of states) setState(msid, state);
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      clearTimeout(debounceTimer);
      clearTimeout(pollTimer);
      for (const t of timers) clearTimeout(t);
      polling.clear();
    },
  };
}
