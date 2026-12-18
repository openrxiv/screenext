import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { BADGE_COLOR, BADGE_TEXT, DEFAULT_TITLE, createUpdateBadge, type ActionApi } from '../lib/update-badge';
import { latestRelease, type ReleaseInfo } from '../lib/update-check';

const RELEASE: ReleaseInfo = {
  version: '0.1.0',
  releaseUrl: 'https://github.com/openrxiv/screenext/releases/tag/v0.1.0',
  downloadUrl: 'https://github.com/openrxiv/screenext/releases/download/v0.1.0/screenext-0.1.0-chrome.zip',
};

function fakeAction() {
  return {
    enable: vi.fn(async () => {}),
    disable: vi.fn(async () => {}),
    setBadgeText: vi.fn(async (_: { text: string }) => {}),
    setBadgeBackgroundColor: vi.fn(async (_: { color: string }) => {}),
    setTitle: vi.fn(async (_: { title: string }) => {}),
  } satisfies ActionApi;
}

function setup(currentVersion = '0.0.3') {
  const action = fakeAction();
  const openTab = vi.fn(async () => {});
  const badge = createUpdateBadge({ action, currentVersion, openTab });
  return { action, openTab, badge };
}

const lastCall = <A extends unknown[]>(fn: { mock: { calls: A[] } }) => fn.mock.calls.at(-1)?.[0];

describe('update badge', () => {
  beforeEach(() => fakeBrowser.reset());

  it('shows the badge and title, and enables the icon everywhere, while an update waits', async () => {
    await latestRelease.setValue(RELEASE);
    const { action, badge } = setup();
    await badge.sync();
    expect(lastCall(action.setBadgeText)).toEqual({ text: BADGE_TEXT });
    expect(lastCall(action.setBadgeBackgroundColor)).toEqual({ color: BADGE_COLOR });
    expect(lastCall(action.setTitle)).toEqual({ title: 'screenext 0.1.0 is available. Click to download.' });
    expect(action.enable).toHaveBeenCalled();
    expect(action.disable).not.toHaveBeenCalled();
  });

  it('clears the badge and disables the icon when nothing is newer', async () => {
    for (const latest of [null, RELEASE]) {
      fakeBrowser.reset();
      await latestRelease.setValue(latest);
      const { action, badge } = setup('0.1.0');
      await badge.sync();
      expect(lastCall(action.setBadgeText)).toEqual({ text: '' });
      expect(lastCall(action.setTitle)).toEqual({ title: DEFAULT_TITLE });
      expect(action.disable).toHaveBeenCalled();
      expect(action.enable).not.toHaveBeenCalled();
    }
  });

  it('follows storage changes without a sync call', async () => {
    const { action, badge } = setup();
    await latestRelease.setValue(RELEASE);
    await vi.waitFor(() => expect(lastCall(action.setBadgeText)).toEqual({ text: BADGE_TEXT }));
    await latestRelease.setValue(null);
    await vi.waitFor(() => expect(lastCall(action.setBadgeText)).toEqual({ text: '' }));
    badge.dispose();
  });

  it('opens the release page beside the tab on click, only while an update waits', async () => {
    const { openTab, badge } = setup();
    await badge.onClicked({ id: 7, index: 2 });
    expect(openTab).not.toHaveBeenCalled();

    await latestRelease.setValue(RELEASE);
    await badge.onClicked({ id: 7, index: 2 });
    expect(openTab).toHaveBeenCalledWith(RELEASE.releaseUrl, { tabId: 7, index: 2 });
  });

  it('never throws if the action API fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await latestRelease.setValue(RELEASE);
    const { action, badge } = setup();
    action.enable.mockRejectedValueOnce(new Error('boom'));
    await expect(badge.sync()).resolves.toBeUndefined();
  });
});
