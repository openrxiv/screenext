# Spec Delta: Tell screeners about new releases

Status: approved 2026-12-17; implemented 2026-12-17 (Tasks 17–19). Folded into [SPEC.md](SPEC.md) as V1.5 on 2026-12-18. Badge, click, notice and Open extensions page checked by hand with a stored release on 2026-12-18. The live check against GitHub (success criterion 6) passed on 2026-12-18 with v0.0.4.

## Objective

Screeners install screenext unpacked from a GitHub Release zip, and it won't be published to the Chrome Web Store. Chrome never updates an unpacked extension, so screeners keep running old builds unless something tells them a new one exists. This delta makes the extension check the public repo for a newer release and tell the screener in two places: a badge on the toolbar icon, and a notice on the tracking pages.

## Current Behavior

- [SPEC.md](SPEC.md) → Out of Scope: "Chrome Web Store publishing and auto-update". The README tells testers how to update, but nothing tells them when to.
- [SPEC-page-icon.md](SPEC-page-icon.md): the toolbar icon is disabled and grey everywhere except on tracking pages, where it is green. Clicking it does nothing.
- The extension talks only to the Screening API.

## New Behavior

### 1. Checking for a release

- **Source:** `GET https://api.github.com/repos/openrxiv/screenext/releases/latest`, with `Accept: application/vnd.github+json` and no credentials. The repo name is one constant, `UPDATE_REPO`.
  - This endpoint never returns drafts or pre-releases.
  - GitHub allows CORS on this endpoint, so the worker can fetch it **without a host permission**.
- **Reading the answer:**
  - `tag_name` with any leading `v` removed must be a plain `MAJOR.MINOR.PATCH` version. Otherwise the answer is ignored.
  - The download link is the `browser_download_url` of the first asset whose name ends in `-chrome.zip`. If there's no such asset, use `html_url`.
  - Both URLs are accepted only if they are https and start with `https://github.com/openrxiv/screenext/`. Otherwise the answer is ignored.
- **Newer means** a higher semver than `browser.runtime.getManifest().version`. An equal or lower release clears any waiting update.
- **When the worker checks:**
  - on `runtime.onStartup`;
  - on `runtime.onInstalled` (install or update), so a reload clears the notice straight away;
  - when a tracking page loads, through a new `screenext:checkForUpdate` message, but only if the last check is more than **24 h** old (`UPDATE_CHECK_EVERY`).
  - These are the only triggers, so the extension needs no `alarms` permission. A check that is already running is shared rather than started a second time.
- **Being polite to GitHub:** the worker sends the saved `ETag` as `If-None-Match`. A `304` reply keeps what is already saved and doesn't count against GitHub's limit of 60 requests per hour per IP.
- **Failures are silent:**
  - `404` (for example while the repo is private), `403` or `429` (rate-limited), 5xx and network errors keep what is already saved, update `checkedAt` and log one `console.warn`.
  - There are no retries before the next trigger, and nothing is shown to the screener.

### 2. What is stored

All of this is in `storage.local`, which survives Reload on `chrome://extensions`:

| Key | Holds |
|---|---|
| `update:latest` | `{ version, releaseUrl, downloadUrl }` of the newest release seen, or `null` |
| `update:etag` | the ETag from the last `200` |
| `update:checkedAt` | the time of the last attempt, successful or not |

"An update is waiting" means `update:latest.version` is newer than the running version. Content scripts read and watch these keys. They don't send anything to GitHub.

### 3. Toolbar badge

- While an update is waiting:
  - the badge text is `↑` (`action.setBadgeText`) with a fixed background colour;
  - the title is "screenext <version> is available. Click to download.";
  - the action is **enabled on every page**, so the badge isn't greyed out and can be clicked. The page-icon rule still makes it green on tracking pages; elsewhere it shows the grey default icon, enabled.
- Clicking the icon while an update is waiting opens `releaseUrl` in a new tab (`action.onClicked` + `tabs.create`).
  - This changes SPEC-page-icon.md's "clicking it does nothing" (approved 2026-12-17).
  - With no update waiting, clicking still does nothing.
- When no update is waiting, the badge is cleared, the title goes back to `screenext` and the action is disabled again, as in SPEC-page-icon.md.
- Only installing the update clears the badge.

### 4. In-page notice

- On queue, quicklist and view pages, while an update is waiting:
  - the content script adds **one** notice host, `<screenext-update-notice>`, at the end of `<body>`;
  - the notice uses a shadow root and `position: fixed` in the bottom-right corner, so it never shifts or covers the page's own layout.
- The notice reads: **screenext <version> is available.** Unzip it over your screenext folder, then click Reload on the extensions page. It has three controls:
  - **Download**: a link to `downloadUrl` (new tab, `rel="noopener noreferrer"`).
  - **Open extensions page**: sends `screenext:openExtensionsPage`. The background opens `chrome://extensions/?id=<runtime.id>` with `tabs.create`, because a page can't link to `chrome://` URLs.
- **The notice can't be dismissed** (decided 2026-12-17). It stays until the update is installed.
  - It is small and sits in a corner, so screeners can keep working.
  - Keep it compact: at most about 320 px wide and two lines of text, so it doesn't cover the page's own controls.
- The notice watches `update:latest`, so it appears, changes or disappears without a reload.
- It is idempotent: running injection again never adds a second notice. It is removed when the content script is invalidated.
- Like widgets, notice errors never throw into the host page.

### 5. Unchanged

Widgets, the loader, the cache, sign-in, the options page, permissions and the release workflow are unchanged. `--generate-notes` stays, and the notice doesn't show release notes.

## Success Criteria

1. **Release parsing (unit tests):**
   - `v0.1.0` and `0.1.0` both parse;
   - a non-semver tag, a non-https URL or a URL outside `github.com/openrxiv/screenext/` is ignored;
   - the `-chrome.zip` asset is preferred, with a fallback to `html_url`;
   - semver compare handles `0.0.10 > 0.0.9`, and equal or lower versions are not newer.
2. **Checker (unit tests, injected `fetch` + `fakeBrowser`):**
   - a check runs on startup and install, and from a page message only when the last check is more than 24 h old;
   - two concurrent triggers make one request;
   - `If-None-Match` is sent, and a `304` keeps `update:latest`;
   - `404`, `403`, `429`, 5xx and network errors keep what's saved, set `checkedAt` and don't throw;
   - an equal or lower release sets `update:latest` to a non-newer value, so no update is waiting.
3. **Badge (unit tests with `fakeBrowser`):**
   - waiting gives the badge, the title and a global `action.enable()`; not waiting clears all three and calls `action.disable()`;
   - a click opens `releaseUrl` only while waiting.
4. **Notice (DOM tests):**
   - it appears exactly once when an update is waiting, and never otherwise;
   - Download has the right `href`, target and `rel`;
   - it has no dismiss or close control;
   - a storage change adds or removes it live;
   - running injection again doesn't duplicate it.
5. **Manifest:** `permissions` and `host_permissions` are unchanged: no `alarms`, `notifications` or `api.github.com`.
6. **Manual, once the repo is public:**
   - install a build whose `package.json` version is lower than the latest release. Within one tracking-page load, the badge shows `↑`, the notice appears, and Download fetches the release zip;
   - Open extensions page opens screenext's entry;
   - after unzipping the new release over the folder and clicking Reload, the badge and notice are gone.
7. `pnpm compile` and `pnpm test` pass.

## Boundaries (deltas only)

- **Always:** send nothing but the request itself to GitHub: no MSIDs, tokens, settings or identifying headers beyond what the browser adds. Accept download and release URLs only from `https://github.com/openrxiv/screenext/`.
- **Never:**
  - download, unzip or install anything automatically;
  - check more than once per 24 h from page loads;
  - use `chrome.notifications`;
  - add permissions for this feature;
  - let the notice be dismissed or hidden while an update is waiting.

## Folding into SPEC.md afterwards

- **Behavior Details:** add update checking, the badge and the notice.
- **Out of Scope:** reword the entry to "Chrome Web Store publishing; automatic install of updates".
- **Boundaries:** add the "Always" and "Never" items above, and note that clicking the toolbar icon opens the release page only while an update is waiting.
- **SPEC-page-icon.md:** add a note that the click behaviour changed in this delta.
- **README:** under Install, say that the extension tells you when a new release is out.

## Decisions (2026-12-17)

- Surfaces: the toolbar badge and the in-page notice. No options-page banner and no system notifications.
- Clicking the toolbar icon opens the release page while an update is waiting.
- There is no "required update" mechanism.
- The in-page notice can't be dismissed. It's small and leaves the page usable, so it stays until the update is installed.
- Release notes stay as `--generate-notes`, and the notice doesn't show them.
