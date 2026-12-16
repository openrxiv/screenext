import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchStatsResponse, ScreenextRequest, StartCheckResponse } from '../lib/messages';
import type { PlacedWidget } from '../lib/placement';
import { mockVerdictFor, type CheckResult } from '../lib/screening-api';
import type { CacheEntry } from '../lib/stats-cache';
import { createStatsLoader, type StatsLoaderDeps } from '../lib/stats-loader';
import {
  BATCH_DEBOUNCE_MS,
  BATCH_SIZE,
  MAX_CONCURRENT_REQUESTS,
  PENDING_STALE_AFTER_MS,
  POLL_GIVE_UP_MS,
  POLL_INTERVAL_MS,
  SPINNER_DELAY_MS,
} from '../lib/tuning';
import type { WidgetState } from '../lib/widget';

const NOW = 100 * PENDING_STALE_AFTER_MS;
const id = (n: number) => `BIORXIV/2026/${String(n).padStart(6, '0')}`;
const done = (msid: string): CheckResult => ({ msid, state: 'done', verdict: mockVerdictFor(msid) });
const notStarted = (msid: string): CheckResult => ({ msid, state: 'not_started' });
const running = (msid: string): CheckResult => ({ msid, state: 'in_progress' });
const loaded = (result: CheckResult): WidgetState => ({ kind: 'result', result });

/** A fetch the test resolves by hand: ok with `done` results (or `results`), or failed. */
interface PendingFetch {
  msids: string[];
  resolve(answer?: boolean | 'signed_out' | ((msid: string) => CheckResult | undefined)): void;
}

class FakeObserver {
  static last: FakeObserver;
  observed = new Set<Element>();
  constructor(
    private callback: IntersectionObserverCallback,
    public options: IntersectionObserverInit,
  ) {
    FakeObserver.last = this;
  }
  observe(el: Element) {
    this.observed.add(el);
  }
  unobserve(el: Element) {
    this.observed.delete(el);
  }
  disconnect() {
    this.observed.clear();
  }
  /** Simulate these elements scrolling into the lookahead area (only observed ones report, as in a real observer). */
  intersect(elements: Element[]) {
    const entries = elements.filter((el) => this.observed.has(el)).map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry);
    this.callback(entries, this as unknown as IntersectionObserver);
  }
}

function setup({
  cache = {} as Record<string, CacheEntry>,
  eager = false,
  start = (msid: string): StartCheckResponse => ({ kind: 'result', result: running(msid) }),
} = {}) {
  const fetches: PendingFetch[] = [];
  const renders: Array<{ msid: string; state: WidgetState }> = [];
  let clock = NOW;
  const send = vi.fn(async (request: ScreenextRequest): Promise<unknown> => {
    if (request.type === 'screenext:getCached') {
      return { entries: Object.fromEntries(request.msids.filter((m) => cache[m]).map((m) => [m, cache[m]!])) };
    }
    if (request.type === 'screenext:startCheck') return start(request.msid);
    if (request.type !== 'screenext:fetchStats') throw new Error(`unexpected ${request.type}`);
    return new Promise<FetchStatsResponse>((settleFetch) => {
      fetches.push({
        msids: request.msids,
        resolve: (answer = true) => {
          if (answer === false) return settleFetch({ ok: false, error: 'boom' });
          if (answer === 'signed_out') return settleFetch({ ok: false, error: 'signed_out' });
          const make = answer === true ? done : answer;
          const results: Record<string, CheckResult> = {};
          for (const m of request.msids) {
            const r = make(m);
            if (r) results[m] = r;
          }
          settleFetch({ ok: true, results, fetchedAt: clock });
        },
      });
    });
  });
  const loader = createStatsLoader({
    send: send as unknown as StatsLoaderDeps['send'],
    render: (host, state) => renders.push({ msid: host.dataset.msid!, state }),
    now: () => clock,
    createObserver: (cb, opts) => new FakeObserver(cb, opts),
    eager,
  });
  const widgets = (n: number, from = 1): PlacedWidget[] =>
    Array.from({ length: n }, (_, i) => {
      const host = document.createElement('div');
      host.dataset.msid = id(from + i);
      return { msid: id(from + i), host };
    });
  const fetchCalls = () =>
    send.mock.calls.flatMap(([r]) => (r.type === 'screenext:fetchStats' ? [r.msids] : []));
  const startCalls = () => send.mock.calls.flatMap(([r]) => (r.type === 'screenext:startCheck' ? [r.msid] : []));
  const lastState = (msid: string) => renders.filter((r) => r.msid === msid).at(-1)?.state;
  const statesOf = (msid: string) =>
    renders.filter((r) => r.msid === msid).map((r) => (r.state.kind === 'result' ? r.state.result.state : r.state.kind));
  const tick = (ms: number) => {
    clock += ms;
    return vi.advanceTimersByTimeAsync(ms);
  };
  return { loader, send, fetches, renders, widgets, fetchCalls, startCalls, lastState, statesOf, tick };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe('stats loader', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('looks up every MSID in the cache in one message', async () => {
    const t = setup();
    await t.loader.add(t.widgets(143));
    const cacheCalls = t.send.mock.calls.flatMap(([r]) => (r.type === 'screenext:getCached' ? [r.msids] : []));
    expect(cacheCalls).toHaveLength(1);
    expect(cacheCalls[0]).toHaveLength(143);
  });

  it('renders fresh cache hits without any network request', async () => {
    const cache = { [id(1)]: { result: done(id(1)), fetchedAt: 0 } }; // done never goes stale
    const t = setup({ cache });
    const ws = t.widgets(1);
    await t.loader.add(ws);
    expect(t.lastState(id(1))).toEqual(loaded(done(id(1))));
    expect(FakeObserver.last.observed.size).toBe(0);
    FakeObserver.last.intersect([ws[0]!.host]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.fetchCalls()).toEqual([]);
  });

  it('observes misses with a two-viewport lookahead and requests only wanted ones', async () => {
    const t = setup();
    const ws = t.widgets(10);
    await t.loader.add(ws);
    expect(FakeObserver.last.options.rootMargin).toBe('200% 0px');
    expect(FakeObserver.last.observed.size).toBe(10);
    expect(t.fetchCalls()).toEqual([]);

    FakeObserver.last.intersect(ws.slice(0, 3).map((w) => w.host));
    expect(t.fetchCalls()).toEqual([[id(1), id(2), id(3)]]); // first batch: no debounce
    expect(FakeObserver.last.observed.size).toBe(7);
  });

  it('debounces later batches and caps their size', async () => {
    const t = setup();
    const later = BATCH_SIZE + 29; // one full batch, then a partial one
    const ws = t.widgets(later + 1);
    await t.loader.add(ws);
    FakeObserver.last.intersect([ws[0]!.host]);
    t.fetches[0]!.resolve();
    await settle();

    FakeObserver.last.intersect(ws.slice(1).map((w) => w.host));
    expect(t.fetchCalls()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(BATCH_DEBOUNCE_MS - 1);
    expect(t.fetchCalls()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.fetchCalls().slice(1).map((b) => b.length)).toEqual([BATCH_SIZE, 29]);
  });

  it(`never has more than ${MAX_CONCURRENT_REQUESTS} requests in flight`, async () => {
    const t = setup();
    const ws = t.widgets(BATCH_SIZE * 5);
    await t.loader.add(ws);
    FakeObserver.last.intersect(ws.map((w) => w.host));
    expect(t.fetchCalls()).toHaveLength(MAX_CONCURRENT_REQUESTS);
    t.fetches[0]!.resolve();
    await settle();
    expect(t.fetchCalls()).toHaveLength(MAX_CONCURRENT_REQUESTS + 1);
    t.fetches.slice(1).forEach((f) => f.resolve());
    await settle();
    t.fetches.forEach((f) => f.resolve());
    await settle();
    t.fetches.forEach((f) => f.resolve());
    await settle();
    const all = t.fetchCalls().flat();
    expect(all).toHaveLength(BATCH_SIZE * 5);
    expect(new Set(all).size).toBe(all.length);
  });

  it('never requests an MSID twice on one page', async () => {
    const t = setup();
    const ws = t.widgets(3);
    await t.loader.add(ws);
    FakeObserver.last.intersect([ws[0]!.host]);
    FakeObserver.last.intersect([ws[0]!.host, ws[1]!.host]);
    await t.loader.add(ws); // re-placement after a page mutation
    await vi.advanceTimersByTimeAsync(BATCH_DEBOUNCE_MS);
    expect(t.fetchCalls().flat()).toEqual([id(1), id(2)]);
  });

  it('renders loaded stats and shows no spinner for responses under the delay', async () => {
    const t = setup();
    const ws = t.widgets(1);
    await t.loader.add(ws);
    FakeObserver.last.intersect([ws[0]!.host]);
    await vi.advanceTimersByTimeAsync(SPINNER_DELAY_MS - 1);
    t.fetches[0]!.resolve();
    await vi.advanceTimersByTimeAsync(SPINNER_DELAY_MS);
    expect(t.statesOf(id(1))).toEqual(['placeholder', 'done']);
    expect(t.lastState(id(1))).toEqual(loaded(done(id(1))));
  });

  it('shows the spinner only after the delay', async () => {
    const t = setup();
    const ws = t.widgets(1);
    await t.loader.add(ws);
    FakeObserver.last.intersect([ws[0]!.host]);
    await vi.advanceTimersByTimeAsync(SPINNER_DELAY_MS);
    expect(t.statesOf(id(1))).toEqual(['placeholder', 'loading']);
    t.fetches[0]!.resolve();
    await settle();
    expect(t.statesOf(id(1))).toEqual(['placeholder', 'loading', 'done']);
  });

  it('puts only the failed batch into the error state', async () => {
    const t = setup();
    const ws = t.widgets(2);
    await t.loader.add(ws);
    FakeObserver.last.intersect([ws[0]!.host]);
    FakeObserver.last.intersect([ws[1]!.host]);
    await vi.advanceTimersByTimeAsync(BATCH_DEBOUNCE_MS);
    t.fetches[0]!.resolve(false);
    t.fetches[1]!.resolve(true);
    await settle();
    expect(t.lastState(id(1))).toEqual({ kind: 'error' });
    expect(t.lastState(id(2))).toEqual(loaded(done(id(2))));
  });

  it('marks MSIDs the API did not return as errors', async () => {
    const t = setup();
    const ws = t.widgets(1);
    await t.loader.add(ws);
    FakeObserver.last.intersect([ws[0]!.host]);
    t.fetches[0]!.resolve(() => undefined);
    await settle();
    expect(t.lastState(id(1))).toEqual({ kind: 'error' });
  });

  it('keeps a fresh "not checked" without re-reading it', async () => {
    const t = setup({ cache: { [id(1)]: { result: notStarted(id(1)), fetchedAt: NOW - PENDING_STALE_AFTER_MS } } });
    await t.loader.add(t.widgets(1));
    expect(t.lastState(id(1))).toEqual(loaded(notStarted(id(1))));
    expect(FakeObserver.last.observed.size).toBe(0);
  });

  it('shows a stale "not checked" immediately and re-reads it quietly', async () => {
    const stale = { result: notStarted(id(1)), fetchedAt: NOW - PENDING_STALE_AFTER_MS - 1 };
    const t = setup({ cache: { [id(1)]: stale } });
    const ws = t.widgets(1);
    await t.loader.add(ws);
    expect(t.lastState(id(1))).toEqual(loaded(stale.result));
    FakeObserver.last.intersect([ws[0]!.host]);
    await vi.advanceTimersByTimeAsync(SPINNER_DELAY_MS * 2);
    t.fetches[0]!.resolve();
    await settle();
    expect(t.statesOf(id(1))).toEqual(['placeholder', 'not_started', 'done']); // never loading
  });

  it('keeps a stale result if its re-read fails', async () => {
    const stale = { result: notStarted(id(1)), fetchedAt: 0 };
    const t = setup({ cache: { [id(1)]: stale } });
    const ws = t.widgets(1);
    await t.loader.add(ws);
    FakeObserver.last.intersect([ws[0]!.host]);
    t.fetches[0]!.resolve(false);
    await settle();
    expect(t.statesOf(id(1))).toEqual(['placeholder', 'not_started']);
  });

  it('fetches immediately without observing in eager mode (view page)', async () => {
    const t = setup({ eager: true });
    await t.loader.add(t.widgets(1));
    expect(FakeObserver.last.observed.size).toBe(0);
    expect(t.fetchCalls()).toEqual([[id(1)]]);
  });

  it('treats everything as a miss if the cache lookup fails', async () => {
    const t = setup({ eager: true });
    t.send.mockImplementationOnce(async () => Promise.reject(new Error('context invalidated')));
    await t.loader.add(t.widgets(1));
    expect(t.fetchCalls()).toEqual([[id(1)]]);
  });

  it('re-renders every widget with its current state', async () => {
    const t = setup();
    await t.loader.add(t.widgets(2));
    t.renders.length = 0;
    t.loader.rerender();
    expect(t.renders.map((r) => r.state.kind)).toEqual(['placeholder', 'placeholder']);
  });

  describe('polling', () => {
    async function runningWidget(t: ReturnType<typeof setup>) {
      const ws = t.widgets(1);
      await t.loader.add(ws);
      FakeObserver.last.intersect([ws[0]!.host]);
      t.fetches[0]!.resolve(running);
      await settle();
      return ws;
    }

    it('re-reads a cached "in progress" whenever it comes into view', async () => {
      const t = setup({ cache: { [id(1)]: { result: running(id(1)), fetchedAt: NOW } } });
      await t.loader.add(t.widgets(1));
      expect(t.lastState(id(1))).toEqual(loaded(running(id(1))));
      expect(FakeObserver.last.observed.size).toBe(1);
    });

    it('polls a running check every 5 s, never faster, and stops at done', async () => {
      const t = setup();
      await runningWidget(t);
      expect(t.fetchCalls()).toHaveLength(1);
      await t.tick(POLL_INTERVAL_MS - 1);
      expect(t.fetchCalls()).toHaveLength(1);
      await t.tick(1);
      expect(t.fetchCalls()).toHaveLength(2);

      // A slow answer delays the next tick: ticks never overlap.
      await t.tick(POLL_INTERVAL_MS * 3);
      expect(t.fetchCalls()).toHaveLength(2);
      t.fetches[1]!.resolve(running);
      await settle();
      await t.tick(POLL_INTERVAL_MS);
      expect(t.fetchCalls()).toHaveLength(3);

      t.fetches[2]!.resolve(done);
      await settle();
      await t.tick(POLL_INTERVAL_MS * 4);
      expect(t.fetchCalls()).toHaveLength(3);
      expect(t.statesOf(id(1)).at(-1)).toBe('done');
    });

    it('polls several running checks in one message per tick', async () => {
      const t = setup();
      const ws = t.widgets(3);
      await t.loader.add(ws);
      FakeObserver.last.intersect(ws.map((w) => w.host));
      t.fetches[0]!.resolve(running);
      await settle();
      await t.tick(POLL_INTERVAL_MS);
      expect(t.fetchCalls()[1]).toEqual([id(1), id(2), id(3)]);
    });

    it('stops at failed, and keeps polling through a transient error', async () => {
      const t = setup();
      await runningWidget(t);
      await t.tick(POLL_INTERVAL_MS);
      t.fetches[1]!.resolve(false);
      await settle();
      expect(t.statesOf(id(1)).at(-1)).toBe('in_progress');
      await t.tick(POLL_INTERVAL_MS);
      t.fetches[2]!.resolve((m) => ({ msid: m, state: 'failed', failure: { code: 'check_failed', message: 'x' } }));
      await settle();
      await t.tick(POLL_INTERVAL_MS * 3);
      expect(t.fetchCalls()).toHaveLength(3);
      expect(t.statesOf(id(1)).at(-1)).toBe('failed');
    });

    it('gives up after 10 minutes with "taking longer than expected"', async () => {
      const t = setup();
      await runningWidget(t);
      for (let elapsed = 0; elapsed < POLL_GIVE_UP_MS; elapsed += POLL_INTERVAL_MS) {
        await t.tick(POLL_INTERVAL_MS);
        t.fetches.at(-1)!.resolve(running);
        await settle();
      }
      expect(t.lastState(id(1))).toEqual({ kind: 'timedOut' });
      const calls = t.fetchCalls().length;
      expect(calls).toBeLessThanOrEqual(1 + POLL_GIVE_UP_MS / POLL_INTERVAL_MS);
      await t.tick(POLL_INTERVAL_MS * 5);
      expect(t.fetchCalls()).toHaveLength(calls);
    });

    it('stops polling on dispose', async () => {
      const t = setup();
      await runningWidget(t);
      t.loader.dispose();
      await t.tick(POLL_INTERVAL_MS * 5);
      expect(t.fetchCalls()).toHaveLength(1);
    });
  });

  describe('starting a check', () => {
    it('never starts a check by itself: loading, polling and revisits only read', async () => {
      const t = setup({ cache: { [id(2)]: { result: running(id(2)), fetchedAt: NOW } } });
      const ws = t.widgets(3);
      await t.loader.add(ws);
      FakeObserver.last.intersect(ws.map((w) => w.host));
      t.fetches[0]!.resolve((m) => (m === id(1) ? notStarted(m) : running(m)));
      await settle();
      await t.tick(POLL_GIVE_UP_MS + POLL_INTERVAL_MS);
      expect(t.startCalls()).toEqual([]);
    });

    it('starts on request, then polls until done', async () => {
      const t = setup();
      const ws = t.widgets(1);
      await t.loader.add(ws);
      FakeObserver.last.intersect([ws[0]!.host]);
      t.fetches[0]!.resolve(notStarted);
      await settle();

      await t.loader.start(id(1));
      expect(t.startCalls()).toEqual([id(1)]);
      expect(t.statesOf(id(1)).slice(-2)).toEqual(['starting', 'in_progress']);
      await t.tick(POLL_INTERVAL_MS);
      t.fetches[1]!.resolve(done);
      await settle();
      expect(t.statesOf(id(1)).at(-1)).toBe('done');
    });

    it('ignores a second start while one is in flight', async () => {
      let release!: () => void;
      const t = setup();
      t.send.mockImplementation(async (r: ScreenextRequest) => {
        if (r.type === 'screenext:getCached') return { entries: {} };
        if (r.type === 'screenext:startCheck') {
          await new Promise<void>((res) => (release = res));
          return { kind: 'result', result: running(r.msid) };
        }
        return new Promise(() => {});
      });
      await t.loader.add(t.widgets(1));
      const first = t.loader.start(id(1));
      await t.loader.start(id(1));
      release();
      await first;
      expect(t.startCalls()).toEqual([id(1)]);
    });

    it('shows the daily limit, and brings the button back when it resets', async () => {
      const resetsAt = new Date(NOW + 60_000).toISOString();
      const t = setup({ start: () => ({ kind: 'limited', resetsAt }) });
      await t.loader.add(t.widgets(1));
      await t.loader.start(id(1));
      expect(t.lastState(id(1))).toEqual({ kind: 'limited', resetsAt });
      await t.tick(60_000);
      expect(t.lastState(id(1))).toEqual(loaded(notStarted(id(1))));
    });

    it('maps refusals and errors to messages, retryable only for errors', async () => {
      const refused = setup({ start: () => ({ kind: 'refused', code: 'manuscript_not_found', message: 'Not found.' }) });
      await refused.loader.add(refused.widgets(1));
      await refused.loader.start(id(1));
      expect(refused.lastState(id(1))).toEqual({ kind: 'startError', message: 'Not found.', retryable: false });

      const failing = setup({ start: () => ({ kind: 'error', message: 'HTTP 503' }) });
      await failing.loader.add(failing.widgets(1));
      await failing.loader.start(id(1));
      expect(failing.lastState(id(1))).toEqual({ kind: 'startError', message: "Couldn't start the check.", retryable: true });
    });

    it('asks to sign in if the start needs it', async () => {
      const t = setup({ start: () => ({ kind: 'signed_out' }) });
      await t.loader.add(t.widgets(1));
      await t.loader.start(id(1));
      expect(t.lastState(id(1))).toEqual({ kind: 'signedOut' });
    });
  });

  describe('signed out', () => {
    it('shows "sign in" for a signed-out batch and caches nothing', async () => {
      const t = setup();
      const ws = t.widgets(2);
      await t.loader.add(ws);
      FakeObserver.last.intersect(ws.map((w) => w.host));
      t.fetches[0]!.resolve('signed_out');
      await settle();
      expect(t.lastState(id(1))).toEqual({ kind: 'signedOut' });
      expect(t.lastState(id(2))).toEqual({ kind: 'signedOut' });
    });

    it('re-reads signed-out widgets after a sign-in', async () => {
      const t = setup();
      const ws = t.widgets(2);
      await t.loader.add(ws);
      FakeObserver.last.intersect(ws.map((w) => w.host));
      t.fetches[0]!.resolve('signed_out');
      await settle();

      t.loader.retrySignedOut();
      await vi.advanceTimersByTimeAsync(BATCH_DEBOUNCE_MS);
      expect(t.fetchCalls().at(-1)).toEqual([id(1), id(2)]);
      t.fetches.at(-1)!.resolve();
      await settle();
      expect(t.statesOf(id(1)).at(-1)).toBe('done');
    });

    it('stops polling when the person is signed out', async () => {
      const t = setup();
      const ws = t.widgets(1);
      await t.loader.add(ws);
      FakeObserver.last.intersect([ws[0]!.host]);
      t.fetches[0]!.resolve(running);
      await settle();
      await t.tick(POLL_INTERVAL_MS);
      t.fetches[1]!.resolve('signed_out');
      await settle();
      await t.tick(POLL_INTERVAL_MS * 3);
      expect(t.fetchCalls()).toHaveLength(2);
      expect(t.lastState(id(1))).toEqual({ kind: 'signedOut' });
    });
  });
});
