// End to end on the fixtures: placement → messages → background service →
// cache, with the real modules and only the browser and viewport faked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { startScreenext } from '../lib/app';
import { createMockAuth } from '../lib/auth';
import type { Send } from '../lib/messages';
import { createMockScreeningClient, mockInitialState } from '../lib/screening-api';
import { createStatsCache } from '../lib/stats-cache';
import { handleStatsRequest } from '../lib/stats-service';
import { clickThroughEnabled } from '../lib/settings';
import { latestRelease } from '../lib/update-check';
import { NOTICE_TAG } from '../lib/update-notice';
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

/** The real background service with the mock client and mock sign-in. Signed in unless asked otherwise. */
async function backend({ signedIn = true } = {}) {
  const auth = createMockAuth(browser.storage.local);
  if (signedIn) await auth.signIn();
  const client = createMockScreeningClient({ auth });
  const getResults = vi.spyOn(client, 'getResults');
  const startCheck = vi.spyOn(client, 'startCheck');
  const deps = { client, auth, cache: createStatsCache(), now: Date.now, openTab: async () => {}, updates: { checkIfStale: async () => {} } };
  const send = ((request) => handleStatsRequest(request, deps)) as Send;
  return { send, getResults, startCheck, auth, deps };
}

const RESULT_STATES = ['done', 'not_started', 'in_progress', 'failed'];

const widgetsIn = (doc: Document) => [...doc.querySelectorAll<HTMLElement>(WIDGET_TAG)];
const stateOf = (w: HTMLElement) => w.shadowRoot!.querySelector('.screenext-widget')!.getAttribute('data-state');
const settle = () => new Promise((r) => setTimeout(r, 50));

describe('startScreenext', () => {
  let stops: Array<() => void> = [];
  beforeEach(() => {
    fakeBrowser.reset();
    // fakeBrowser has no getManifest; the update notice reads the running version from it.
    vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({ version: '0.0.3' } as ReturnType<typeof browser.runtime.getManifest>);
  });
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

  it.each(['queue', 'quicklist', 'quicklist-ae', 'view'] as const)('loads a result into every widget on the %s page', async (page) => {
    const { send } = await backend();
    const doc = await start(page, send);
    const widgets = widgetsIn(doc);
    expect(widgets).toHaveLength(EXPECTED_COUNTS[page]);
    for (const w of widgets) expect(RESULT_STATES).toContain(stateOf(w));
    const done = widgets.find((w) => stateOf(w) === 'done');
    if (page !== 'view') expect(done!.shadowRoot!.textContent).toMatch(/AI Check: (AI|Mixed|Human) · \d{1,3}% AI · \d{1,3}% AI-assisted/);
  });

  it('never re-reads a done verdict on a revisit', async () => {
    const { send, getResults } = await backend();
    await start('quicklist', send);
    expect(getResults.mock.calls.flat(2)).toHaveLength(EXPECTED_COUNTS.quicklist);

    getResults.mockClear();
    const doc = await start('quicklist', send); // reload
    const reread = getResults.mock.calls.flat(2);
    // Only running checks are re-read straight away; done, not started and failed come from the cache.
    expect(reread.length).toBeGreaterThan(0);
    for (const msid of reread) expect(mockInitialState(msid)).toBe('in_progress');
    expect(widgetsIn(doc).map(stateOf).filter((s) => s === 'done').length).toBeGreaterThan(50);
  });

  it('starts a check only when its button is clicked', async () => {
    const { send, startCheck } = await backend();
    const doc = await start('quicklist', send);
    expect(startCheck).not.toHaveBeenCalled();

    const widget = widgetsIn(doc).find((w) => stateOf(w) === 'not_started')!;
    widget.shadowRoot!.querySelector('button')!.click();
    await settle();
    expect(startCheck).toHaveBeenCalledTimes(1);
    expect(startCheck).toHaveBeenCalledWith(widget.getAttribute('data-screenext-msid'));
    expect(stateOf(widget)).toBe('in_progress');
  });

  it('asks a signed-out person to sign in, and fills the widgets after they do', async () => {
    const { send } = await backend({ signedIn: false });
    const doc = await start('queue', send);
    expect(widgetsIn(doc).map(stateOf).every((s) => s === 'signedOut')).toBe(true);

    widgetsIn(doc)[0]!.shadowRoot!.querySelector('button')!.click();
    await settle();
    await settle();
    for (const w of widgetsIn(doc)) expect(RESULT_STATES).toContain(stateOf(w));
  });

  it('fills signed-out widgets when the person signs in elsewhere (another tab or the options page)', async () => {
    const { send, auth } = await backend({ signedIn: false });
    const doc = await start('queue', send);
    expect(widgetsIn(doc).map(stateOf).every((s) => s === 'signedOut')).toBe(true);

    await auth.signIn();
    await settle();
    await settle();
    for (const w of widgetsIn(doc)) expect(RESULT_STATES).toContain(stateOf(w));
  });

  it('adds and removes links in an open page when the setting changes', async () => {
    const { send } = await backend();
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
    const { send } = await backend();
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
    const { send, getResults } = await backend();
    const spy = vi.fn(send);
    stops.push(await startScreenext({ doc, url: new URL('https://submit.biorxiv.org/tracking/notes'), send: spy as Send }));
    expect(widgetsIn(doc)).toHaveLength(0);
    expect(getResults).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
    expect(doc.querySelector(NOTICE_TAG)).toBeNull();
  });

  it('asks for an update check on a tracking page and shows the notice when a newer release is stored', async () => {
    await latestRelease.setValue({
      version: '9.9.9',
      releaseUrl: 'https://github.com/openrxiv/screenext/releases/tag/v9.9.9',
      downloadUrl: 'https://github.com/openrxiv/screenext/releases/download/v9.9.9/screenext-9.9.9-chrome.zip',
    });
    const { send } = await backend();
    const spy = vi.fn(send);
    const doc = loadFixture('queue', 'biorxiv');
    stops.push(await startScreenext({ doc, url: fixtureUrl('queue', 'biorxiv'), send: spy as Send, createObserver: allVisible, currentVersion: '0.0.3' }));
    await settle();
    expect(spy).toHaveBeenCalledWith({ type: 'screenext:checkForUpdate' });
    expect(doc.querySelectorAll(NOTICE_TAG)).toHaveLength(1);
    // The notice doesn't change widget placement.
    expect(widgetsIn(doc)).toHaveLength(EXPECTED_COUNTS.queue);
    stops.pop()!();
    expect(doc.querySelector(NOTICE_TAG)).toBeNull();
  });
});
