// End to end on the fixtures: placement → messages → background service →
// cache, with the real modules and only the browser and viewport faked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { startScreenext } from '../lib/app';
import type { Send } from '../lib/messages';
import { createMockStatsClient } from '../lib/stats-api';
import { createStatsCache } from '../lib/stats-cache';
import { handleStatsRequest } from '../lib/stats-service';
import { clickThroughEnabled } from '../lib/settings';
import { WIDGET_TAG } from '../lib/widget';
import { EXPECTED_COUNTS, fixtureUrl, loadFixture, type FixturePage } from './helpers';

/** Every observed widget is "in view" immediately. */
const allVisible = (cb: IntersectionObserverCallback) => {
  const observer = {
    observe: (target: Element) => queueMicrotask(() => cb([{ target, isIntersecting: true } as IntersectionObserverEntry], observer as never)),
    unobserve: () => {},
    disconnect: () => {},
  };
  return observer;
};

function backend() {
  const client = createMockStatsClient();
  const getStats = vi.spyOn(client, 'getStats');
  const deps = { client, cache: createStatsCache(), now: Date.now };
  const send = ((request) => handleStatsRequest(request, deps)) as Send;
  return { send, getStats };
}

const widgetsIn = (doc: Document) => [...doc.querySelectorAll<HTMLElement>(WIDGET_TAG)];
const stateOf = (w: HTMLElement) => w.shadowRoot!.querySelector('.screenext-widget')!.getAttribute('data-state');
const settle = () => new Promise((r) => setTimeout(r, 50));

describe('startScreenext', () => {
  let stops: Array<() => void> = [];
  beforeEach(() => fakeBrowser.reset());
  afterEach(() => {
    stops.forEach((stop) => stop());
    stops = [];
  });

  async function start(page: FixturePage, send: Send) {
    const doc = loadFixture(page, 'biorxiv');
    stops.push(await startScreenext({ doc, url: fixtureUrl(page, 'biorxiv'), send, createObserver: allVisible }));
    await settle();
    return doc;
  }

  it.each(['queue', 'quicklist', 'quicklist-ae', 'view'] as const)('loads stats into every widget on the %s page', async (page) => {
    const { send } = backend();
    const doc = await start(page, send);
    const widgets = widgetsIn(doc);
    expect(widgets).toHaveLength(EXPECTED_COUNTS[page]);
    expect(widgets.map(stateOf).every((s) => s === 'loaded')).toBe(true);
    expect(widgets[0]!.shadowRoot!.textContent).toMatch(/AI-generated: \d{1,3}%/);
  });

  it('renders a revisit entirely from the cache, with zero API requests', async () => {
    const { send, getStats } = backend();
    await start('queue', send);
    expect(getStats.mock.calls.flat(2)).toHaveLength(18);

    getStats.mockClear();
    const doc = await start('queue', send); // reload
    expect(getStats).not.toHaveBeenCalled();
    expect(widgetsIn(doc).map(stateOf).every((s) => s === 'loaded')).toBe(true);
  });

  it('adds and removes links in an open page when the setting changes', async () => {
    const { send } = backend();
    const doc = await start('queue', send);
    const links = () => widgetsIn(doc).filter((w) => w.shadowRoot!.querySelector('a.screenext-link'));
    expect(links()).toHaveLength(0);

    await clickThroughEnabled.setValue(true);
    await settle();
    expect(links()).toHaveLength(18);

    await clickThroughEnabled.setValue(false);
    await settle();
    expect(links()).toHaveLength(0);
  });

  it('shows links from the first render when the setting is already on', async () => {
    await clickThroughEnabled.setValue(true);
    const { send } = backend();
    const doc = await start('view', send);
    expect(widgetsIn(doc)[0]!.shadowRoot!.querySelector('a.screenext-link')).not.toBeNull();
  });

  it('shows the error state when the API fails, leaving the page intact', async () => {
    const failing = (async (r) =>
      r.type === 'screenext:getCached' ? { entries: {} } : { ok: false, error: 'down' }) as Send;
    const doc = await start('quicklist', failing);
    expect(widgetsIn(doc).map(stateOf).every((s) => s === 'error')).toBe(true);
    expect(doc.querySelectorAll('input[name=msid]').length).toBeGreaterThan(0);
  });

  it('does nothing on other pages', async () => {
    const doc = loadFixture('queue', 'biorxiv');
    const { send, getStats } = backend();
    stops.push(await startScreenext({ doc, url: new URL('https://submit.biorxiv.org/tracking/notes'), send }));
    expect(widgetsIn(doc)).toHaveLength(0);
    expect(getStats).not.toHaveBeenCalled();
  });
});
