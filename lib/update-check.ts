// Checks the public repo for a newer release (SPEC-update-check.md). Only the
// background worker runs the checker; content scripts only read the stored
// result. Nothing but the request itself is sent to GitHub.
import { storage } from 'wxt/utils/storage';
import { UPDATE_CHECK_EVERY_MS, UPDATE_CHECK_TIMEOUT_MS } from './tuning';

export const UPDATE_REPO = 'openrxiv/screenext';
export const RELEASES_LATEST_URL = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
/** Release and download links are accepted only under this prefix. */
export const RELEASE_URL_PREFIX = `https://github.com/${UPDATE_REPO}/`;

export interface ReleaseInfo {
  /** Plain MAJOR.MINOR.PATCH, without a leading `v`. */
  version: string;
  releaseUrl: string;
  downloadUrl: string;
}

export const latestRelease = storage.defineItem<ReleaseInfo | null>('local:update:latest', { fallback: null });
export const releaseEtag = storage.defineItem<string | null>('local:update:etag', { fallback: null });
export const updateCheckedAt = storage.defineItem<number | null>('local:update:checkedAt', { fallback: null });

type Version = [number, number, number];

/** `v1.2.3` or `1.2.3` → [1, 2, 3]; anything else → null. */
export function parseVersion(text: unknown): Version | null {
  if (typeof text !== 'string') return null;
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Whether `candidate` is a higher version than `current`. Unparseable versions are never newer. */
export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x !== y) return x > y;
  }
  return false;
}

/** Whether a stored release is newer than the running version. */
export function isUpdateWaiting(latest: ReleaseInfo | null, currentVersion: string): latest is ReleaseInfo {
  return latest !== null && isNewer(latest.version, currentVersion);
}

function isAllowedUrl(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith(RELEASE_URL_PREFIX) && !/[\s"'<>]/.test(url);
}

/** Read GitHub's `releases/latest` answer. Returns null if anything is off. */
export function parseRelease(body: unknown): ReleaseInfo | null {
  const b = body as { tag_name?: unknown; html_url?: unknown; assets?: unknown } | null;
  if (typeof b !== 'object' || b === null) return null;
  const v = parseVersion(b.tag_name);
  if (!v || !isAllowedUrl(b.html_url)) return null;
  const assets = Array.isArray(b.assets) ? (b.assets as { name?: unknown; browser_download_url?: unknown }[]) : [];
  const zip = assets.find((a) => typeof a?.name === 'string' && a.name.endsWith('-chrome.zip'));
  const zipUrl = zip?.browser_download_url;
  if (zip && !isAllowedUrl(zipUrl)) return null;
  return { version: v.join('.'), releaseUrl: b.html_url, downloadUrl: isAllowedUrl(zipUrl) ? zipUrl : b.html_url };
}

export interface UpdateCheckerDeps {
  fetch: typeof fetch;
  now: () => number;
}

export interface UpdateChecker {
  /** Ask GitHub now. Concurrent calls share one request. Never throws. */
  check(): Promise<void>;
  /** Ask only if the last attempt is more than UPDATE_CHECK_EVERY_MS old (or there was none). */
  checkIfStale(): Promise<void>;
}

export function createUpdateChecker({ fetch, now }: UpdateCheckerDeps): UpdateChecker {
  let inflight: Promise<void> | null = null;

  async function run(): Promise<void> {
    try {
      const etag = await releaseEtag.getValue();
      const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
      if (etag) headers['If-None-Match'] = etag;
      const res = await fetch(RELEASES_LATEST_URL, {
        headers,
        credentials: 'omit',
        // Our own ETag handling; the HTTP cache would hide the 304.
        cache: 'no-store',
        signal: AbortSignal.timeout(UPDATE_CHECK_TIMEOUT_MS),
      });
      if (res.status === 304) return;
      if (!res.ok) {
        console.warn(`[screenext] update check failed: HTTP ${res.status}`);
        return;
      }
      const release = parseRelease(await res.json());
      if (!release) {
        console.warn('[screenext] update check: unexpected release answer');
        return;
      }
      await latestRelease.setValue(release);
      await releaseEtag.setValue(res.headers.get('ETag'));
    } catch (error) {
      console.warn('[screenext] update check failed', error);
    } finally {
      await updateCheckedAt.setValue(now()).catch(() => {});
    }
  }

  const check = () => {
    inflight ??= run().finally(() => {
      inflight = null;
    });
    return inflight;
  };

  return {
    check,
    async checkIfStale() {
      if (inflight) return inflight;
      const last = await updateCheckedAt.getValue();
      if (last !== null && now() - last <= UPDATE_CHECK_EVERY_MS) return;
      return check();
    },
  };
}
