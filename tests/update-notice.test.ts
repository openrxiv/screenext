import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { latestRelease, type ReleaseInfo } from '../lib/update-check';
import { NOTICE_TAG, startUpdateNotice } from '../lib/update-notice';

const release = (version: string): ReleaseInfo => ({
  version,
  releaseUrl: `https://github.com/openrxiv/screenext/releases/tag/v${version}`,
  downloadUrl: `https://github.com/openrxiv/screenext/releases/download/v${version}/screenext-${version}-chrome.zip`,
});

const notices = (doc: Document) => [...doc.querySelectorAll<HTMLElement>(NOTICE_TAG)];
const inside = (el: HTMLElement, selector: string) => el.shadowRoot!.querySelector<HTMLElement>(selector)!;

describe('update notice', () => {
  let stops: Array<() => void> = [];
  beforeEach(() => {
    fakeBrowser.reset();
    document.body.innerHTML = '<main>page</main>';
  });
  afterEach(() => {
    stops.forEach((s) => s());
    stops = [];
  });

  function start(currentVersion = '0.0.3') {
    const openExtensionsPage = vi.fn();
    stops.push(startUpdateNotice({ doc: document, currentVersion, openExtensionsPage }));
    return { openExtensionsPage };
  }

  it('shows one notice with the version, a download link and the extensions button while an update waits', async () => {
    await latestRelease.setValue(release('0.1.0'));
    const { openExtensionsPage } = start();
    await vi.waitFor(() => expect(notices(document)).toHaveLength(1));
    const [notice] = notices(document);
    expect(notice!.parentElement).toBe(document.body);
    expect(inside(notice!, '.screenext-notice-text').textContent).toContain('screenext 0.1.0 is available.');

    const download = inside(notice!, 'a.screenext-notice-download') as HTMLAnchorElement;
    expect(download.href).toBe(release('0.1.0').downloadUrl);
    expect(download.target).toBe('_blank');
    expect(download.rel).toBe('noopener noreferrer');

    inside(notice!, 'button.screenext-notice-extensions').click();
    expect(openExtensionsPage).toHaveBeenCalledTimes(1);
  });

  it('has no way to dismiss it', async () => {
    await latestRelease.setValue(release('0.1.0'));
    start();
    await vi.waitFor(() => expect(notices(document)).toHaveLength(1));
    const root = notices(document)[0]!.shadowRoot!;
    expect(root.querySelectorAll('button')).toHaveLength(1); // only Open extensions page
    expect(root.textContent).not.toMatch(/dismiss|close|×/i);
  });

  it('shows nothing when no release is stored or it is not newer', async () => {
    start();
    await latestRelease.setValue(release('0.0.3'));
    await new Promise((r) => setTimeout(r, 20));
    expect(notices(document)).toHaveLength(0);
  });

  it('appears, changes and disappears live as the stored release changes', async () => {
    start();
    await latestRelease.setValue(release('0.1.0'));
    await vi.waitFor(() => expect(notices(document)).toHaveLength(1));
    await latestRelease.setValue(release('0.2.0'));
    await vi.waitFor(() => expect(notices(document)[0]?.dataset.version).toBe('0.2.0'));
    expect(notices(document)).toHaveLength(1);
    await latestRelease.setValue(null);
    await vi.waitFor(() => expect(notices(document)).toHaveLength(0));
  });

  it('never adds a second notice when started again, and cleanup removes it', async () => {
    await latestRelease.setValue(release('0.1.0'));
    start();
    const stopSecond = startUpdateNotice({ doc: document, currentVersion: '0.0.3', openExtensionsPage: () => {} });
    await vi.waitFor(() => expect(notices(document)).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(notices(document)).toHaveLength(1);
    stopSecond();
    expect(notices(document)).toHaveLength(0);
  });

  it('leaves the page itself untouched', async () => {
    await latestRelease.setValue(release('0.1.0'));
    start();
    await vi.waitFor(() => expect(notices(document)).toHaveLength(1));
    expect(document.querySelector('main')!.outerHTML).toBe('<main>page</main>');
  });
});
