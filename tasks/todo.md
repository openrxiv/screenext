# Tasks: screenext V1

Spec: [SPEC.md](../SPEC.md) · Plan: [plan.md](plan.md)

Every task ends with `pnpm compile && pnpm test` passing. ⏸ marks a checkpoint where I stop for review.

- [x] **Task 1: Scaffold WXT project**: done. TS 7.0.2 works with WXT 0.21.5 and Vitest 5.1.2. The manifest has 8 matches, `options_ui`, and no `action`. Still to do: you load it unpacked in Chrome.
  - Acceptance: Exact-pinned dev dependencies are `wxt`, `typescript`, `vitest` and `happy-dom`. The scripts match the spec's Commands section, plus `fixtures`. `wxt.config.ts` targets Chrome MV3 with no `action` popup. There are stub entrypoints: a background worker, an options page with no logic yet, and a content script that matches the 8 host patterns from `lib/hosts.ts`. Vitest runs with `WxtVitest` and happy-dom. One smoke test checks that `fakeBrowser` storage works.
  - Verify: `pnpm build` produces `.output/chrome-mv3` with exactly 8 `matches` and `options_ui` in the manifest, and no popup. `pnpm test` passes. The build loads unpacked in Chrome with no errors.
  - Files: `package.json`, `wxt.config.ts`, `tsconfig.json`, `vitest.config.ts`, `entrypoints/*`, `lib/hosts.ts`

- [x] **Task 2: Scrubbed fixtures + PII guard** ⏸: done, fixtures reviewed and approved 2026-12-02. Note: happy-dom matches attribute selectors case-sensitively (`type="CHECKBOX"`), so locators filter on `.type` instead.
  - Acceptance: `pnpm fixtures` generates `tests/fixtures/{queue,quicklist,view}.{biorxiv,medrxiv}.html` from `samples/`, using allow-list scrubbing (see plan). The generator fails if a fixture's item count differs from the raw sample's (18 / 143 / 1). A guard test fails on any email, any ORCID except the placeholder, any `http(s)` URL to a non-tracking host, or any string from a small list of known names and institutions taken from the samples. That list is kept in the gitignored `samples/` folder, so the names never get committed.
  - Verify: `pnpm fixtures && pnpm test`. You review the fixture diff before it's committed.
  - Files: `scripts/make-fixtures.ts`, `tests/fixtures/*`, `tests/fixtures.test.ts`, `package.json`

- [x] **Task 3: Pure core modules**: done.
  - Acceptance: `lib/msid.ts` provides `isMsid` for both prefixes. `lib/hosts.ts` provides `HOSTS` and `buildMatchPatterns`. `lib/clickthrough.ts` provides `buildClickThroughUrl`, which keeps slashes, returns `null` for a non-MSID, and uses the env template with the spec default. `lib/pages.ts` provides `detectPageType(url)`, returning `queue`, `quicklist`, `view` or `null` on all 4 hosts. `lib/tuning.ts` holds every constant from the spec. Each module has unit tests.
  - Verify: `pnpm test`
  - Files: `lib/msid.ts`, `lib/hosts.ts`, `lib/clickthrough.ts`, `lib/pages.ts`, `lib/tuning.ts`, `tests/*.test.ts`

- [x] **Task 4: Locators, placement and placeholder widget** ⏸: done in code and tests. Rendering uses native `attachShadow`, per your decision of 2026-12-02. Placing 503 widgets on a synthetic quicklist took 79 ms in happy-dom. Checked on the dev hosts. Fix: the `ae` role's quicklist shows the MSID as plain text, not a link, so the locator now finds the MSID cell by its text. Added the `quicklist-ae` fixture (17 items).
  - Acceptance: There are locators for queue, quicklist and view in `lib/pages.ts`. `placeWidgets(doc, url)` inserts placeholder widgets: fixed height, muted "—", in a shadow root, with class prefix `screenext-`. The DOM tests confirm 18 / 143 / 1 widgets at the positions in the spec, on both the bioRxiv and medRxiv fixtures. Running placement twice adds nothing, and items that can't be placed are skipped. The content script calls `placeWidgets`, and a `MutationObserver` re-runs it.
  - Verify: `pnpm test`. In `pnpm dev`, logged in to both dev hosts, placeholders appear in the right places on all three page types and on no other pages. Placement on a synthetic 500-row quicklist is checked for performance.
  - Files: `lib/pages.ts`, `lib/widget.ts`, `entrypoints/biorxiv-tracking.content/{index.ts,style.css}`, `tests/placement.test.ts`

- [x] **Task 5: Stats API, cache and background handler**: done. The request handling is in `lib/stats-service.ts` so it can be tested. Replies use `sendResponse` + `return true`. `host_permissions` is generated from `WXT_STATS_API_URL`, and is empty when it isn't set.
  - Acceptance: `lib/stats-api.ts` defines the types from the spec. The mock client returns a deterministic `ai_generated_confidence` for each MSID. The HTTP client is used only when `WXT_STATS_API_URL` is set. `lib/messages.ts` defines typed `getCached` and `fetchStats` messages. `lib/stats-cache.ts` gets many keys in one call, sets entries, applies `STALE_AFTER`, prunes past `EXPIRE_AFTER`, and never stores errors. The background routes messages to the cache and client, writes successful results to the cache, and prunes on `onStartup` and `onInstalled`.
  - Verify: `pnpm test`, covering the cache tests from the spec and the handler via `fakeBrowser`.
  - Files: `lib/stats-api.ts`, `lib/messages.ts`, `lib/stats-cache.ts`, `entrypoints/background.ts`, `tests/stats-cache.test.ts`, `tests/background.test.ts`

- [x] **Task 6: Stats loader + widget states**: done.
  - Acceptance: `createStatsLoader` (with injected timers, `now` and observer) does the following:
    - sends one `getCached` for all MSIDs and renders the hits;
    - observes misses and stale entries with a 2-viewport `rootMargin`;
    - sends the first batch immediately, then waits 100 ms between batches, with at most 50 MSIDs per batch and at most 2 requests in flight;
    - never requests an MSID twice on one page;
    - updates stale entries quietly;
    - shows the spinner only after 300 ms;
    - limits a failed batch's error state to its own widgets.

    The widget renders the loaded metrics generically (V1: "AI-generated: 87%"). The view page fetches its one MSID immediately. The content script is wired to the loader.
  - Verify: `pnpm test` covers every loader case listed in the spec's Testing Strategy. In `pnpm dev` on the dev hosts: the first visit fills as you scroll, and a reload fills instantly with no network requests in DevTools.
  - Files: `lib/stats-loader.ts`, `lib/widget.ts`, `entrypoints/biorxiv-tracking.content/index.ts`, `tests/stats-loader.test.ts`, `tests/widget.test.ts`

- [x] **Task 7: Setting, options page and click-through link**: done. The content script delegates to `lib/app.ts`, which has an end-to-end test against the fixtures. The link appears in every widget state.
  - Acceptance: `lib/settings.ts` provides `clickThroughEnabled` (`sync`, default `false`). The options page has one labelled checkbox bound to it. Widgets show the link (new tab, `rel="noopener noreferrer"`, URL from `buildClickThroughUrl`) only while the setting is on. `storage.watch` adds and removes links in open tabs without a reload.
  - Verify: `pnpm test` covers the default being false, the link being absent or present, and the watch toggle. Manually: toggling in the options page updates an open queue tab immediately.
  - Files: `lib/settings.ts`, `lib/widget.ts`, `entrypoints/options/{index.html,main.ts}`, `entrypoints/biorxiv-tracking.content/index.ts`, `tests/settings.test.ts`

- [x] **Task 8: Release verification** ⏸: done 2026-12-03. All 11 criteria checked (evidence below).
  - Acceptance: Every spec success criterion (1–11) is checked and the evidence recorded in this file. `pnpm zip` produces a zip. `git ls-files samples` lists only `.gitkeep`. Any spec drift is written back into SPEC.md.
  - Verify: `pnpm compile && pnpm test && pnpm build && pnpm zip`, plus the manual smoke checklist on both dev hosts.
  - Files: `tasks/todo.md`, `SPEC.md` (only if needed)

## Task 8 evidence (2026-12-02)

| # | Criterion | Evidence | Status |
|---|---|---|---|
| 1 | Builds a Chrome MV3 extension that loads | `pnpm build` OK (38 KB); you loaded the Task 1–4 builds without errors | ✅ final build reloaded on the dev host (2026-12-03) |
| 2 | Exactly 8 match patterns; nothing elsewhere | manifest `matches` = 8; `tests/hosts.test.ts`, `pages.test.ts`, `app.test.ts` "does nothing on other pages"; you checked by hand at Task 4 | ✅ |
| 3 | Counts and positions on every fixture, both servers | `tests/placement.test.ts`: 18 / 143 / 17 / 1 × bioRxiv and medRxiv | ✅ |
| 4 | Shows AI-generated % from the mock, or the API when configured | `app.test.ts` (all page types), `stats-api.test.ts` (HTTP client), env build check | ✅ |
| 5 | Links off by default; toggling adds and removes them live | `settings.test.ts`, `app.test.ts` live toggle | ✅ code · ✅ live toggle confirmed on the dev host (2026-12-03) |
| 6 | No popup; setting only on the options page | manifest has no `action`; has `options_ui` | ✅ |
| 7 | API failure → error state, page intact | `stats-loader.test.ts`, `app.test.ts` | ✅ |
| 8 | Loads by visibility; each MSID once; batches ≤ 50 | `stats-loader.test.ts` | ✅ code · ✅ cache grows as you scroll on the dev host (2026-12-03; mock client, so no network requests) |
| 9 | Revisit within `STALE_AFTER` → zero requests | `app.test.ts` "renders a revisit entirely from the cache" | ✅ code · ✅ reload fills instantly from the cache on the dev host (2026-12-03) |
| 10 | No personal data in fixtures; only `.gitkeep` tracked in samples/ | `tests/fixtures.test.ts` (incl. the redacted-strings check) | ✅ · ✅ `git ls-files samples` → only `samples/.gitkeep` (2026-12-03) |
| 11 | `pnpm compile` and `pnpm test` pass | 158 tests, 14 files | ✅ |

`pnpm zip` → `.output/screenext-0.0.1-chrome.zip` (15 KB).

---

# Tasks: Screening API (SPEC-screening-api.md, approved 2026-12-08)

- [x] **Task 9: Auth module**: done 2026-12-08. 16 tests in `tests/auth.test.ts`, run against a fake server and a fake identity. Deliberately breaking the single renewal or the silent-only renewal makes them fail. Config is in `lib/screening-config.ts`. `WXT_STATS_API_URL` was removed with the placeholder client in Task 11.
  - Acceptance: `lib/auth.ts` provides PKCE sign-in, which checks `state` and swaps the code at `/oauth/token`. It stores tokens under `auth:*` (access token in session, refresh token in local). `accessToken({interactive})` reuses a valid token, refreshes otherwise, then tries a silent sign-in, then throws `SignedOutError`. It has a single renewal in flight, `api(path)` retries once on 401, and `signOut()` clears the tokens. `identity` is added to the permissions. The env vars `WXT_SCREENING_API_URL` and `WXT_SCREENING_CLIENT_ID` are added, and `host_permissions` is built from the URL.
  - Verify: `tests/auth.test.ts` with fake fetch, identity and storage covers spec criteria 3–4. `pnpm build`: the manifest has `identity` and the Screening origin.
  - Files: `lib/auth.ts`, `wxt.config.ts`, `env.d.ts`, `tests/auth.test.ts`

- [x] **Task 10: Screening client + mock** ⏸: done 2026-12-08, awaiting your review of the state mapping. 18 tests in `tests/screening-api.test.ts`, using the draft's example payloads. **Moved to Task 11:** deleting `lib/stats-api.ts`, because the cache, loader and widget still use its types until they are switched over.
  - Acceptance: `lib/screening-api.ts` provides `CheckResult`, `parseCheck`, and `createScreeningClient`. `getResults` runs a pool of 6 status calls. `startCheck(msid)` handles 202/409 → result, 429 → limited until `resets_at`, and 404/503/5xx → a message ( `check_not_started` → `not_started`; 401 after a retry → `SignedOutError`; 429, 5xx and network errors → a transient error). `report_url` is dropped when parsing. `createMockScreeningClient` covers every state, and its started or in-progress checks finish after about 3 polls. `lib/stats-api.ts` is removed.
  - Verify: unit tests using the draft's example payloads, for spec criteria 5 and 9 (start answers).
  - Files: `lib/screening-api.ts`, `lib/stats-api.ts` (deleted), `tests/screening-api.test.ts`, `tests/stats-api.test.ts` (deleted)

- [x] **Task 11: Cache, service and messages**: done 2026-12-08, together with Task 12 because their types are shared. `lib/stats-api.ts` is deleted. With no client ID the background uses the mock client plus a mock sign-in (`createMockAuth`), so the signed-out flow can be tried offline. **Change:** the 6-call limit now covers the whole worker (every tab, loading and polling), not each batch.
  - Acceptance: delete `lib/stats-api.ts` and its test (moved from Task 10). Cache entries hold a `CheckResult`; `done` is never stale; other states go stale after 5 min. The service returns `signed_out` without caching anything. The new messages are `startCheck`, `signIn`, `signOut` and `authStatus`, and a successful sign-in sets `auth:signedInAt`. The background is wired to auth and the client.
  - Verify: the updated `stats-cache` and `stats-service` tests, for spec criterion 8.
  - Files: `lib/stats-cache.ts`, `lib/stats-service.ts`, `lib/messages.ts`, `lib/tuning.ts`, `entrypoints/background.ts`

- [x] **Task 12: Widget states, Run button, polling**: done 2026-12-08. Polling is one self-rescheduling timer per page; the tests caught (and now guard against) a double-timer bug. Running checks keep polling even if scrolled out of view, until they finish or hit 10 min.
  - Acceptance:
    - The widget renders the verdict line with hover text, plus Not checked with **Run AI check**, In progress with the spinner, Taking longer than expected, the failure message with **Run again** (but not for `too_little_text`), Daily limit reached, the signed-out button, and the error state. The placeholder keeps the same layout.
    - The buttons send `startCheck`, disable on click, and come back on transient errors.
    - The loader polls in-progress MSIDs every 5 s, stops at done or failed, gives up at 10 min, and `dispose()` stops it.
    - The loader handles `signed_out`, and `app.ts` retries signed-out widgets when `auth:signedInAt` changes.
  - Verify: the `widget`, `stats-loader` and `app` tests, for spec criteria 2 (in the fixtures), 6, 7, 9 (no start without a click) and 10.
  - Files: `lib/widget.ts`, `lib/stats-loader.ts`, `lib/app.ts`, tests

- [x] **Task 13: Options page account section** ⏸: done 2026-12-08. 231 tests pass, and the manual check with the mock on the dev host passed.
  - Acceptance: shows "Signed in" or "Not signed in", with Sign in and Sign out buttons that use the new messages. The click-through checkbox is unchanged.
  - Verify: `tests/settings.test.ts` (options binding). Manually with the mock on the dev host: every widget state appears; Run AI check → In progress → verdict after about 15 s; signing in and out from the widget and from the options page both work.
  - Files: `entrypoints/options/{index.html,main.ts}`, `lib/options.ts`, tests

- [x] **Task 14: Live check and spec fold-in** ⏸: done 2026-12-08. Live sign-in, verdicts and a real Run AI check all worked on the dev host. The live check found that Sign out was undone by a silent sign-in; fixed in `e578cfa`. The API draft is unchanged (0.4). SPEC.md is now V1.2, and SPEC-screening-api.md is marked implemented.
  - Acceptance: with a real client ID (the admin has added our extension ID) and an API Screener account, a real sign-in shows real verdicts on the dev host. Run AI check on one unchecked test manuscript (this costs one real scan) and confirm it polls through to the verdict. Re-check the API draft for changes. Fold the delta into SPEC.md (V1.2) and mark it implemented.
  - Verify: `pnpm compile && pnpm test && pnpm build`, plus the manual check (spec criteria 1, 2 and 11).
  - Files: `SPEC.md`, `SPEC-screening-api.md`, `tasks/todo.md`

---

# Tasks: Batch status reads (SPEC-batch-status.md, approved 2026-12-16)

- [x] **Task 15: Batch client** ⏸: done 2026-12-16. 257 tests pass.
  - Acceptance: `getResults` sends one `POST /api/v1/check/status/batch` per 100 MSIDs, at most 2 calls in flight across all tabs, and reads the entries as in New Behavior 2–3. `BATCH_SIZE` is 100. Loading stays visibility-driven.
  - Verify: `pnpm compile && pnpm test`, for spec criteria 1–3.
  - Files: `lib/screening-api.ts`, `lib/tuning.ts`, `tests/screening-api.test.ts`, `tests/stats-loader.test.ts`

- [x] **Task 16: Live check and spec fold-in** ⏸: spec folded in 2026-12-16 (SPEC.md V1.4). The endpoint is confirmed live; the DevTools check of a quicklist is still to be done by hand.
  - Acceptance: on a dev host with a real client ID, a quicklist first visit shows `status/batch` requests in DevTools and no `check/status` requests. Polling a running check and View report still work. Fold the delta into SPEC.md (V1.4) as listed in the delta, and mark it implemented.
  - Verify: the manual check (spec criterion 4), plus `pnpm compile && pnpm test && pnpm build`.
  - Files: `SPEC.md`, `SPEC-batch-status.md`, `SPEC-screening-api.md`, `tasks/todo.md`

---

# Tasks: Tell screeners about new releases (SPEC-update-check.md, approved 2026-12-17)

- [x] **Task 17: Release checker**: done 2026-12-17. 272 tests pass; permissions are unchanged in the built manifest.
  - Acceptance: `lib/update-check.ts` parses `releases/latest` (tag, `-chrome.zip` asset, URL allow-list), compares semver, and writes the `update:*` keys. It sends `If-None-Match` and keeps state on `304` and on every failure. Concurrent triggers share one request. `UPDATE_REPO` and `UPDATE_CHECK_EVERY` (24 h) are constants. The background checks on `onStartup` and `onInstalled`, and on a new `screenext:checkForUpdate` message when the last check is stale.
  - Verify: `pnpm compile && pnpm test`, for spec criteria 1, 2 and 5.
  - Files: `lib/update-check.ts`, `lib/messages.ts`, `lib/tuning.ts`, `entrypoints/background.ts`, `tests/update-check.test.ts`

- [x] **Task 18: Toolbar badge and click**: done 2026-12-17. 277 tests pass; permissions unchanged. The badge module now owns the action's global enable/disable, replacing the startup `disable()`.
  - Acceptance: the background watches `update:latest`. While an update waits it sets the badge `↑`, sets the title, enables the action globally and opens `releaseUrl` on click. Otherwise it clears all of that and disables the action, keeping the page-icon rules working.
  - Verify: `pnpm test`, for spec criterion 3.
  - Files: `lib/update-badge.ts`, `entrypoints/background.ts`, `tests/update-badge.test.ts`

- [x] **Task 19: In-page notice**: done 2026-12-17. 285 tests pass; permissions unchanged. The tests caught a race where the first storage read could hide a newer notice; the notice and badge now drop a read that a newer change overtook.
  - Acceptance: `lib/update-notice.ts` renders one compact, fixed, shadow-DOM notice with Download and Open extensions page, and no way to dismiss it. It watches storage live and is removed on invalidation. `app.ts` sends `checkForUpdate` and mounts the notice on every tracking page. A new `screenext:openExtensionsPage` message opens `chrome://extensions/?id=<id>`.
  - Verify: `pnpm test`, for spec criterion 4.
  - Files: `lib/update-notice.ts`, `lib/app.ts`, `lib/messages.ts`, `entrypoints/background.ts`, `tests/update-notice.test.ts`

- [x] **Task 20: Live check and spec fold-in** ⏸: done 2026-12-18. spec folded in 2026-12-18 (SPEC.md V1.5, README, SPEC-page-icon.md). Repo public and v0.0.4 released (it includes the checker). GitHub's live answer parses, and a request with the ETag gets 304. In Chrome, a local 0.0.3 build that has the checker showed the badge and notice for v0.0.4, and Download fetched the zip.
  - Acceptance: spec criterion 6 passes by hand. Fold the delta into SPEC.md (V1.5) and the README as listed, note the click change in SPEC-page-icon.md, and mark the delta implemented.
  - Verify: the manual check, plus `pnpm compile && pnpm test && pnpm build`.
  - Files: `SPEC.md`, `SPEC-update-check.md`, `SPEC-page-icon.md`, `README.md`, `tasks/todo.md`
