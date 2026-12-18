// The in-page notice for a waiting update (SPEC-update-check.md → In-page
// notice). One small box, fixed in the bottom-right corner, so the page stays
// usable. It can't be dismissed: it stays until the update is installed.
import { isUpdateWaiting, latestRelease, type ReleaseInfo } from './update-check';

export const NOTICE_TAG = 'screenext-update-notice';

const NOTICE_CSS = `
:host { all: initial; }
.screenext-notice {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 2147483000;
  box-sizing: border-box;
  max-width: 320px;
  padding: 10px 12px;
  border: 1px solid #c4d3e6;
  border-left: 4px solid #1565c0;
  border-radius: 6px;
  background: #fff;
  color: #222;
  font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
}
.screenext-notice-text { margin: 0 0 8px; }
.screenext-notice-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.screenext-notice-download, .screenext-notice-extensions {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 4px;
  font: inherit;
  font-weight: bold;
  cursor: pointer;
  text-decoration: none;
}
.screenext-notice-download { border: 1px solid #1565c0; background: #1565c0; color: #fff; }
.screenext-notice-download:hover { background: #0b3d75; border-color: #0b3d75; }
.screenext-notice-extensions { border: 1px solid #1565c0; background: #fff; color: #1565c0; }
.screenext-notice-extensions:hover { background: #eef3fa; }
.screenext-notice-download:focus-visible, .screenext-notice-extensions:focus-visible { outline: 2px solid #0b3d75; outline-offset: 2px; }
`;

export interface NoticeActions {
  /** Ask the background to open chrome://extensions (pages can't link there). */
  openExtensionsPage(): void;
}

/** Build the notice host for a release. */
export function createNotice(doc: Document, release: ReleaseInfo, actions: NoticeActions): HTMLElement {
  const host = doc.createElement(NOTICE_TAG);
  host.dataset.version = release.version;
  const shadow = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = NOTICE_CSS;

  const box = doc.createElement('div');
  box.className = 'screenext-notice';
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', 'screenext update');

  const text = doc.createElement('p');
  text.className = 'screenext-notice-text';
  const strong = doc.createElement('strong');
  strong.textContent = `screenext ${release.version} is available.`;
  text.append(strong, ' Unzip it over your screenext folder, then click Reload on the extensions page.');

  const download = doc.createElement('a');
  download.className = 'screenext-notice-download';
  download.href = release.downloadUrl;
  download.target = '_blank';
  download.rel = 'noopener noreferrer';
  download.textContent = 'Download';

  const extensions = doc.createElement('button');
  extensions.type = 'button';
  extensions.className = 'screenext-notice-extensions';
  extensions.textContent = 'Open extensions page';
  extensions.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    actions.openExtensionsPage();
  });

  const row = doc.createElement('div');
  row.className = 'screenext-notice-actions';
  row.append(download, extensions);
  box.append(text, row);
  shadow.append(style, box);
  return host;
}

export interface UpdateNoticeDeps extends NoticeActions {
  doc: Document;
  currentVersion: string;
}

/** Show the notice while an update waits, live. Returns a cleanup function that removes it. */
export function startUpdateNotice({ doc, currentVersion, openExtensionsPage }: UpdateNoticeDeps): () => void {
  let stopped = false;

  const show = (latest: ReleaseInfo | null) => {
    if (stopped) return;
    try {
      const existing = [...doc.querySelectorAll<HTMLElement>(NOTICE_TAG)];
      if (!isUpdateWaiting(latest, currentVersion)) {
        existing.forEach((el) => el.remove());
        return;
      }
      // Idempotent: keep one notice for this version, replace anything else.
      const [first, ...extra] = existing;
      extra.forEach((el) => el.remove());
      if (first?.dataset.version === latest.version && first.isConnected) return;
      first?.remove();
      doc.body.append(createNotice(doc, latest, { openExtensionsPage }));
    } catch (error) {
      // Never let the notice break the host page.
      console.warn('[screenext] update notice failed', error);
    }
  };

  // A change that arrives while the first read is pending is newer than that read.
  let changed = false;
  const unwatch = latestRelease.watch((latest) => {
    changed = true;
    show(latest);
  });
  void latestRelease.getValue().then((latest) => {
    if (!changed) show(latest);
  }, () => {});

  return () => {
    stopped = true;
    unwatch();
    doc.querySelectorAll(NOTICE_TAG).forEach((el) => el.remove());
  };
}
