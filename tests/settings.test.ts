import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { bindClickThroughCheckbox } from '../lib/options';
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
