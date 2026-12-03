import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchStatsResponse, GetCachedResponse, StatsRequest } from '../lib/messages';
import type { PlacedWidget } from '../lib/placement';
import { mockStatsFor } from '../lib/stats-api';
import type { CacheEntry } from '../lib/stats-cache';
import { createStatsLoader, type StatsLoaderDeps } from '../lib/stats-loader';
import { BATCH_DEBOUNCE_MS, BATCH_SIZE, MAX_CONCURRENT_REQUESTS, SPINNER_DELAY_MS, STALE_AFTER_MS } from '../lib/tuning';
import type { WidgetState } from '../lib/widget';

const NOW = 10 * STALE_AFTER_MS;
const id = (n: number) => `BIORXIV/2026/${String(n).padStart(6, '0')}`;

/** A fetch the test resolves or rejects by hand. */
interface PendingFetch {
  msids: string[];
  resolve(ok?: boolean): void;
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

function setup({ cache = {} as Record<string, CacheEntry>, eager = false } = {}) {
  const fetches: PendingFetch[] = [];
  const renders: Array<{ msid: string; state: WidgetState }> = [];
  const send = vi.fn(async (request: StatsRequest): Promise<GetCachedResponse | FetchStatsResponse> => {
    if (request.type === 'screenext:getCached') {
      return { entries: Object.fromEntries(request.msids.filter((m) => cache[m]).map((m) => [m, cache[m]!])) };
    }
    return new Promise((done) => {
      fetches.push({
        msids: request.msids,
        resolve: (ok = true) =>
          done(
            ok
              ? { ok: true, stats: Object.fromEntries(request.msids.map((m) => [m, mockStatsFor(m)])), fetchedAt: NOW }
              : { ok: false, error: 'boom' },
          ),
      });
    });
  });
  const loader = createStatsLoader({
    send: send as unknown as StatsLoaderDeps['send'],
    render: (host, state) => renders.push({ msid: host.dataset.msid!, state }),
    now: () => NOW,
    createObserver: (cb, opts) => new FakeObserver(cb, opts),
    eager,
  });
  const widgets = (n: number, from = 1): PlacedWidget[] =>
    Array.from({ length: n }, (_, i) => {
      const host = document.createElement('div');
      host.dataset.msid = id(from + i);
      return { msid: id(from + i), host };
    });
  const fetchCalls = () => send.mock.calls.filter(([r]) => r.type === 'screenext:fetchStats').map(([r]) => r.msids);
  const lastState = (msid: string) => renders.filter((r) => r.msid === msid).at(-1)?.state;
  const statesOf = (msid: string) => renders.filter((r) => r.msid === msid).map((r) => r.state.kind);
  return { loader, send, fetches, renders, widgets, fetchCalls, lastState, statesOf };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe('stats loader', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('looks up every MSID in the cache in one message', async () => {
    const t = setup();
    await t.loader.add(t.widgets(143));
    const cacheCalls = t.send.mock.calls.filter(([r]) => r.type === 'screenext:getCached');
    expect(cacheCalls).toHaveLength(1);
    expect(cacheCalls[0]![0].msids).toHaveLength(143);
  });

  it('renders fresh cache hits without any network request', async () => {
    const cache = { [id(1)]: { stats: mockStatsFor(id(1)), fetchedAt: NOW - 1000 } };
    const t = setup({ cache });
    const ws = t.widgets(1);
    await t.loader.add(ws);
    expect(t.lastState(id(1))).toEqual({ kind: 'loaded', stats: mockStatsFor(id(1)) });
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
    const ws = t.widgets(200);
    await t.loader.add(ws);
    FakeObserver.last.intersect([ws[0]!.host]);
    t.fetches[0]!.resolve();
    await settle();

    FakeObserver.last.intersect(ws.slice(1, 80).map((w) => w.host));
    expect(t.fetchCalls()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(BATCH_DEBOUNCE_MS - 1);
    expect(t.fetchCalls()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.fetchCalls().slice(1).map((b) => b.length)).toEqual([BATCH_SIZE, 79 - BATCH_SIZE]);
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
    expect(t.statesOf(id(1))).toEqual(['placeholder', 'loaded']);
    expect(t.lastState(id(1))).toEqual({ kind: 'loaded', stats: mockStatsFor(id(1)) });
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
    expect(t.statesOf(id(1))).toEqual(['placeholder', 'loading', 'loaded']);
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
    expect(t.lastState(id(2))?.kind).toBe('loaded');
  });

  it('marks MSIDs the API did not return as errors', async () => {
    const t = setup();
    t.send.mockImplementation(async (r: StatsRequest) =>
      r.type === 'screenext:getCached' ? { entries: {} } : { ok: true, stats: {}, fetchedAt: NOW },
    );
    const ws = t.widgets(1);
    await t.loader.add(ws);
    FakeObserver.last.intersect([ws[0]!.host]);
    await settle();
    expect(t.lastState(id(1))).toEqual({ kind: 'error' });
  });

  it('shows stale cache immediately and refreshes it quietly', async () => {
    const stale = { stats: { msid: id(1), metrics: [] }, fetchedAt: NOW - STALE_AFTER_MS - 1 };
    const t = setup({ cache: { [id(1)]: stale } });
    const ws = t.widgets(1);
    await t.loader.add(ws);
    expect(t.lastState(id(1))).toEqual({ kind: 'loaded', stats: stale.stats });
    FakeObserver.last.intersect([ws[0]!.host]);
    await vi.advanceTimersByTimeAsync(SPINNER_DELAY_MS * 2);
    t.fetches[0]!.resolve();
    await settle();
    expect(t.statesOf(id(1))).toEqual(['placeholder', 'loaded', 'loaded']); // never loading
    expect(t.lastState(id(1))).toEqual({ kind: 'loaded', stats: mockStatsFor(id(1)) });
  });

  it('keeps stale stats if their refresh fails', async () => {
    const stale = { stats: mockStatsFor(id(1)), fetchedAt: 0 };
    const t = setup({ cache: { [id(1)]: stale } });
    const ws = t.widgets(1);
    await t.loader.add(ws);
    FakeObserver.last.intersect([ws[0]!.host]);
    t.fetches[0]!.resolve(false);
    await settle();
    expect(t.statesOf(id(1))).toEqual(['placeholder', 'loaded']);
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
});
