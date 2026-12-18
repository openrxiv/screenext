import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { UPDATE_CHECK_EVERY_MS } from '../lib/tuning';
import {
  RELEASES_LATEST_URL,
  createUpdateChecker,
  isNewer,
  isUpdateWaiting,
  latestRelease,
  parseRelease,
  parseVersion,
  releaseEtag,
  updateCheckedAt,
} from '../lib/update-check';

const BASE = 'https://github.com/openrxiv/screenext';

function release(tag = 'v0.1.0', assets: { name: string; browser_download_url: string }[] = [zip(tag)]) {
  return { tag_name: tag, html_url: `${BASE}/releases/tag/${tag}`, assets };
}
function zip(tag: string) {
  const v = tag.replace(/^v/, '');
  return { name: `screenext-${v}-chrome.zip`, browser_download_url: `${BASE}/releases/download/${tag}/screenext-${v}-chrome.zip` };
}
const json = (body: unknown, etag = '"abc"') =>
  new Response(JSON.stringify(body), { status: 200, headers: { ETag: etag, 'Content-Type': 'application/json' } });

describe('versions', () => {
  it('parses plain and v-prefixed semver only', () => {
    expect(parseVersion('v0.1.0')).toEqual([0, 1, 0]);
    expect(parseVersion('0.1.0')).toEqual([0, 1, 0]);
    for (const bad of ['0.1', 'v0.1.0-beta.1', 'latest', '', ' 0.1.0', 1, null]) expect(parseVersion(bad)).toBeNull();
  });

  it('compares numerically, and equal or lower is not newer', () => {
    expect(isNewer('0.0.10', '0.0.9')).toBe(true);
    expect(isNewer('0.1.0', '0.0.99')).toBe(true);
    expect(isNewer('1.0.0', '0.9.9')).toBe(true);
    expect(isNewer('0.0.3', '0.0.3')).toBe(false);
    expect(isNewer('0.0.2', '0.0.3')).toBe(false);
    expect(isNewer('junk', '0.0.3')).toBe(false);
  });

  it('says an update is waiting only for a newer stored release', () => {
    const r = parseRelease(release('v0.1.0'))!;
    expect(isUpdateWaiting(r, '0.0.3')).toBe(true);
    expect(isUpdateWaiting(r, '0.1.0')).toBe(false);
    expect(isUpdateWaiting(null, '0.0.3')).toBe(false);
  });
});

describe('parseRelease', () => {
  it('reads the version, release page and chrome zip', () => {
    expect(parseRelease(release('v0.1.0'))).toEqual({
      version: '0.1.0',
      releaseUrl: `${BASE}/releases/tag/v0.1.0`,
      downloadUrl: `${BASE}/releases/download/v0.1.0/screenext-0.1.0-chrome.zip`,
    });
  });

  it('prefers the -chrome.zip asset and falls back to the release page', () => {
    const other = { name: 'notes.txt', browser_download_url: `${BASE}/releases/download/v0.1.0/notes.txt` };
    expect(parseRelease(release('v0.1.0', [other, zip('v0.1.0')]))?.downloadUrl).toMatch(/-chrome\.zip$/);
    expect(parseRelease(release('v0.1.0', [other]))?.downloadUrl).toBe(`${BASE}/releases/tag/v0.1.0`);
    expect(parseRelease({ ...release(), assets: undefined })?.downloadUrl).toBe(`${BASE}/releases/tag/v0.1.0`);
  });

  it('ignores bad tags and links outside the repo', () => {
    expect(parseRelease(release('nightly'))).toBeNull();
    expect(parseRelease({ ...release(), html_url: 'http://github.com/openrxiv/screenext/releases/tag/v0.1.0' })).toBeNull();
    expect(parseRelease({ ...release(), html_url: 'https://github.com/someone/screenext/releases/tag/v0.1.0' })).toBeNull();
    expect(parseRelease({ ...release(), html_url: 'https://github.com/openrxiv/screenext-evil/x' })).toBeNull();
    expect(
      parseRelease(release('v0.1.0', [{ name: 'screenext-0.1.0-chrome.zip', browser_download_url: 'https://evil.example/x.zip' }])),
    ).toBeNull();
    expect(parseRelease(null)).toBeNull();
    expect(parseRelease('v0.1.0')).toBeNull();
  });
});

describe('update checker', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  function setup(respond: () => Promise<Response> | Response, start = 1_000_000) {
    let clock = start;
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => respond());
    const checker = createUpdateChecker({ fetch: fetch as typeof globalThis.fetch, now: () => clock });
    return { checker, fetch, advance: (ms: number) => (clock += ms), now: () => clock };
  }

  it('saves a release, its ETag and the time, sending no credentials', async () => {
    const { checker, fetch, now } = setup(() => json(release('v0.1.0')));
    await checker.check();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(RELEASES_LATEST_URL);
    expect(init?.credentials).toBe('omit');
    expect(init?.headers).toEqual({ Accept: 'application/vnd.github+json' });
    expect(await latestRelease.getValue()).toMatchObject({ version: '0.1.0' });
    expect(await releaseEtag.getValue()).toBe('"abc"');
    expect(await updateCheckedAt.getValue()).toBe(now());
  });

  it('sends the saved ETag, and a 304 keeps the saved release', async () => {
    const saved = parseRelease(release('v0.1.0'))!;
    await latestRelease.setValue(saved);
    await releaseEtag.setValue('"abc"');
    const { checker, fetch } = setup(() => new Response(null, { status: 304 }));
    await checker.check();
    expect((fetch.mock.calls[0]![1]?.headers as Record<string, string>)['If-None-Match']).toBe('"abc"');
    expect(await latestRelease.getValue()).toEqual(saved);
    expect(await releaseEtag.getValue()).toBe('"abc"');
  });

  it('keeps what is saved on refusals, network errors and odd answers, without throwing', async () => {
    const saved = parseRelease(release('v0.1.0'))!;
    const answers: (() => Promise<Response> | Response)[] = [
      () => new Response('', { status: 404 }),
      () => new Response('', { status: 403 }),
      () => new Response('', { status: 429 }),
      () => new Response('', { status: 503 }),
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => json({ tag_name: 'nightly' }),
      () => new Response('not json', { status: 200 }),
    ];
    for (const respond of answers) {
      fakeBrowser.reset();
      await latestRelease.setValue(saved);
      await releaseEtag.setValue('"abc"');
      const { checker, now } = setup(respond);
      await expect(checker.check()).resolves.toBeUndefined();
      expect(await latestRelease.getValue()).toEqual(saved);
      expect(await releaseEtag.getValue()).toBe('"abc"');
      expect(await updateCheckedAt.getValue()).toBe(now());
    }
  });

  it('replaces a waiting release with an equal or lower one, so nothing is waiting', async () => {
    await latestRelease.setValue(parseRelease(release('v0.2.0'))!);
    const { checker } = setup(() => json(release('v0.0.3')));
    await checker.check();
    expect(isUpdateWaiting(await latestRelease.getValue(), '0.0.3')).toBe(false);
  });

  it('shares one request between concurrent checks', async () => {
    let resolve!: (r: Response) => void;
    const { checker, fetch } = setup(() => new Promise<Response>((r) => (resolve = r)));
    const a = checker.check();
    const b = checker.checkIfStale();
    const c = checker.check();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    resolve(json(release()));
    await Promise.all([a, b, c]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('asks from a page load only when the last attempt is over 24 h old', async () => {
    const { checker, fetch, advance } = setup(() => json(release()));
    await checker.checkIfStale(); // never checked
    expect(fetch).toHaveBeenCalledTimes(1);
    advance(UPDATE_CHECK_EVERY_MS);
    await checker.checkIfStale();
    expect(fetch).toHaveBeenCalledTimes(1);
    advance(1);
    await checker.checkIfStale();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('counts a failed attempt as a check, so failures do not retry on every page load', async () => {
    const { checker, fetch, advance } = setup(() => new Response('', { status: 404 }));
    await checker.checkIfStale();
    advance(60_000);
    await checker.checkIfStale();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('always asks on check(), the startup and install trigger', async () => {
    const { checker, fetch } = setup(() => json(release()));
    await checker.check();
    await checker.check();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
