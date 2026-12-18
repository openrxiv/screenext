import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { createMockAuth } from '../lib/auth';
import type { Send } from '../lib/messages';
import { createMockScreeningClient } from '../lib/screening-api';
import { createStatsCache } from '../lib/stats-cache';
import { handleStatsRequest } from '../lib/stats-service';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { bindAccount, bindClickThroughCheckbox } from '../lib/options';
import { clickThroughEnabled } from '../lib/settings';
import { createWidgetHost, renderWidget } from '../lib/widget';

const MSID = 'BIORXIV/2026/770627';

describe('click-through setting', () => {
  beforeEach(() => fakeBrowser.reset());

  it('is off by default', async () => {
    expect(await clickThroughEnabled.getValue()).toBe(false);
  });

  it('is stored in sync storage', async () => {
    await clickThroughEnabled.setValue(true);
    expect(await fakeBrowser.storage.sync.get('clickThroughEnabled')).toEqual({ clickThroughEnabled: true });
  });
});

describe('widget link', () => {
  it('is absent when the setting is off, in every state', () => {
    const host = createWidgetHost(document, MSID);
    for (const state of [{ kind: 'placeholder' }, { kind: 'loading' }, { kind: 'error' }] as const) {
      renderWidget(host, state, { clickThroughEnabled: false });
      expect(host.shadowRoot!.querySelector('a')).toBeNull();
    }
  });

  it('opens the screening service for this manuscript in a new tab when on', () => {
    const host = createWidgetHost(document, MSID);
    renderWidget(host, { kind: 'error' }, { clickThroughEnabled: true });
    const link = host.shadowRoot!.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('https://openrxiv-screening.curvenote.com/screen/BIORXIV/2026/770627');
    expect(link.target).toBe('_blank');
    expect(link.rel).toBe('noopener noreferrer');
  });
});

describe('options page checkbox', () => {
  beforeEach(() => fakeBrowser.reset());

  it('starts unchecked, saves changes, and follows external changes', async () => {
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.disabled = true;
    const status = document.createElement('div');
    await bindClickThroughCheckbox(checkbox, status);
    expect(checkbox.checked).toBe(false);
    expect(checkbox.disabled).toBe(false);

    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 0));
    expect(await clickThroughEnabled.getValue()).toBe(true);
    expect(status.textContent).toBe('Saved.');

    await clickThroughEnabled.setValue(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(checkbox.checked).toBe(false);
  });
});

describe('options page account section', () => {
  beforeEach(() => fakeBrowser.reset());
  const tick = () => new Promise((r) => setTimeout(r, 0));

  function setup() {
    const auth = createMockAuth(browser.storage.local);
    const deps = { auth, client: createMockScreeningClient({ auth }), cache: createStatsCache(), now: Date.now, openTab: async () => {}, updates: { checkIfStale: async () => {} } };
    const send = vi.fn(((request) => handleStatsRequest(request, deps)) as Send);
    const el = {
      status: document.createElement('span'),
      signIn: document.createElement('button'),
      signOut: document.createElement('button'),
      message: document.createElement('p'),
    };
    return { auth, send, el };
  }

  it('shows signed out, signs in, then signs out', async () => {
    const { send, el } = setup();
    await bindAccount(el, send as unknown as Send);
    expect(el.status.textContent).toBe('Not signed in');
    expect([el.signIn.hidden, el.signOut.hidden]).toEqual([false, true]);

    el.signIn.click();
    await tick();
    await tick();
    expect(el.status.textContent).toBe('Signed in to Screening');
    expect([el.signIn.hidden, el.signOut.hidden]).toEqual([true, false]);

    el.signOut.click();
    await tick();
    await tick();
    expect(el.status.textContent).toBe('Not signed in');
    // Only yes/no messages cross to the page: no token-bearing request exists.
    expect(send.mock.calls.map(([r]) => r.type)).toEqual(
      expect.arrayContaining(['screenext:authStatus', 'screenext:signIn', 'screenext:signOut']),
    );
  });

  it('explains a sign-in that did not complete', async () => {
    const { el } = setup();
    const send = (async (r) => (r.type === 'screenext:authStatus' ? { signedIn: false } : { ok: false })) as Send;
    await bindAccount(el, send);
    el.signIn.click();
    await tick();
    await tick();
    expect(el.message.textContent).toContain("didn't complete");
    expect(el.signIn.disabled).toBe(false);
  });

  it('follows a sign-in made from a widget', async () => {
    const { auth, send, el } = setup();
    await bindAccount(el, send as unknown as Send);
    await auth.signIn();
    await tick();
    await tick();
    expect(el.status.textContent).toBe('Signed in to Screening');
  });
});
