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
