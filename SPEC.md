# Spec: screenext — V1.5

Status: approved. V1.2 folded in [SPEC-screening-api.md](SPEC-screening-api.md) (the real Screening API), implemented 2026-12-08. V1.3 (2026-12-09) is a design pass: the AI Check row sits at the end of each manuscript's status list, Open in Curvenote is a button, and finished checks get a View report link. V1.4 (2026-12-16) folds in [SPEC-batch-status.md](SPEC-batch-status.md): page loads and polls read status with batch calls of up to 100 MSIDs. V1.5 (2026-12-18) folds in [SPEC-update-check.md](SPEC-update-check.md): the extension tells screeners when a newer GitHub release is out.

## Objective

screenext is a Chrome extension for openRxiv screeners who work in the bioRxiv and medRxiv submission tracking systems. The two sites are identical apart from domain and branding. It provides temporary interoperability between those systems and the next-generation Curvenote screening system. It adds a small widget next to each manuscript shown on the tracking pages listed below. Each widget:

1. Shows the result of the **AI writing check** (run by Pangram) for its manuscript, read from openRxiv Screening with the screener's own Screening account, for example "**AI Check:** Mixed · 12% AI · 21% AI-assisted", styled like the page's own status lines. If the manuscript hasn't been checked, the widget offers a **Run AI check** button. (V1.0 and V1.1 showed a single mock "AI-generated: NN%" stat.)
2. Can optionally show a **click-through link** to the openRxiv Curvenote screening service:
   `https://openrxiv-screening.curvenote.com/screen/{MSID}`
   (for example, `https://openrxiv-screening.curvenote.com/screen/BIORXIV/2026/111111`).

The extension does nothing on any other page. It has one user setting, **"Enable click-through to screening service"**. The setting is **off by default**, and no link is rendered while it is off. The setting is only on the extension's **options page**, which also has the **Screening account** section (signed in or not, with Sign in and Sign out). There is no toolbar popup, so you reach it through `chrome://extensions` → screenext → Details → Extension options. The toolbar icon does nothing when clicked, unless a newer release is waiting (see Behavior Details → Updates). It is green on the tracking pages and light grey everywhere else, so you can see where the extension is working ([SPEC-page-icon.md](SPEC-page-icon.md), V1.1). This is deliberate, so the setting isn't easy to stumble on while the UX for the Curvenote screening experience is being developed with a few initial openRxiv testers.

### User stories

- On the **queue page**, a screener sees a widget for every manuscript in the queue. The widget gives them enough information to act on the manuscript quickly, often by moving it to another queue or making a decision.
- On the **quicklist** (a queue page with `quickList=true`), a screener sees a widget in every table row.
- On the **view page**, a screener sees a widget for the manuscript they are viewing.
- A screener who isn't signed in sees **"Sign in to Screening"** on each widget. One click opens Screening's sign-in window, and afterwards every widget in every open tab fills in without a reload. They need a Screening account with the **API Screener** role.
- A screener who sees **"Not checked"** can click **Run AI check** on that manuscript. The widget shows the check in progress and then the verdict, without a reload. A check is only ever started by that click, because each one costs a scan and counts against a daily limit.
- A screener who has turned on click-through can follow any widget's link to that manuscript in the screening service, to see a more comprehensive view. A screener who hasn't turned it on never sees the link.
- A screener running an older build sees a **↑** badge on the toolbar icon and a small notice in the corner of the tracking pages, with a link to download the new release and a button that opens the extensions page. The notice stays until they install it.
- *Future (not V1):* once the UX has been worked out, click-through will be on by default for every screener, and most screening will happen in the Curvenote system.

### Hosts

The extension runs on the tracking pages of these four hosts and nowhere else:

| Server | Production | Dev |
|---|---|---|
| bioRxiv | `submit.biorxiv.org` | `biorxiv-bp-dev.highwiretest.com` |
| medRxiv | `submit.medrxiv.org` | `medrxiv-bp-dev.highwiretest.com` |

All four hosts are included in every build. Hosts are listed once, in `lib/hosts.ts`, and the manifest's `matches` is generated from that list.

### Manuscript ID (MSID)

Format: `{SERVER}/YYYY/NNNNNN`, where SERVER is `BIORXIV` or `MEDRXIV`, for example `BIORXIV/2017/008680`. It is validated with `/^(BIORXIV|MEDRXIV)\/\d{4}\/\d{6}$/`. Anything that doesn't match is skipped and gets no widget. The page's host and the MSID's server prefix don't have to agree; the widget uses whatever MSID the page shows.

### Pages and widget placement

Placement was worked out from the saved bioRxiv pages in `samples/`. The medRxiv pages are assumed to use the same markup. `<host>` is any host from the table above.

| Page | URL match | Item locator (MSID source) | Widget position | Count in sample |
|---|---|---|---|---|
| **Queue** | `https://<host>/tracking/queue*`, without `quickList=true` | `a[name]` whose name is an MSID (`<a name="BIORXIV/2017/008680">`) | At the end of that item's status list: after its last `<dd>` with text, stepping over empty `<dd>`s and the page's unclosed `<font>`s, so it follows Archiving Status or any line after it (e.g. Ingest RefID). The AI Check row is indented to line up with the status labels, measured from the page's layout | 18 |
| **Quicklist** | `https://<host>/tracking/queue*` with `quickList=true` | `input[name=msid]` with `.type === 'checkbox'`. The widget goes in the same row's cell whose text starts with the MSID. Staff see the MSID as a `/tracking/view` link; the `ae` role sees plain text followed by tags such as "AIMR". | Inside that cell, at the end (below the MSID) | 143 (staff), 17 (ae) |
| **View** | `https://<host>/tracking/view*` | `msid` URL param, checked against the page | Appended to the first `<p>` after `table.fullMSpulldownMain`, which holds every status line, so it ends the list whichever lines the manuscript has. Unindented like the page's lines. Fallback: after `table.fullMSpulldownMain` (the Jump to / Edit / File Management dropdowns), before **Status:** | 1 |

Role variants: the `ae` role has no queue page. Its view page was confirmed by hand on 2026-12-02 to work with the locator above. Its quicklist differs from staff's, as noted in the table.

The page type comes from the URL: the path, plus `quickList=true` for the quicklist. Each page type has a locator in `lib/pages.ts`. Locators rely only on structure and MSIDs, never on other visible text, so they work whichever lines a manuscript has. If the preferred spot is missing, a locator uses its fixed fallback; if that is missing too, the item is skipped quietly. The extension never guesses where to put a widget.

**Layout:** the widget is two lines. First, "**AI Check:**" in bold followed by the result, a message or a button, in the page's font (`verdana`, `small`). Second, when click-through is on, a solid blue **Open in Curvenote ↗** button aligned fully left (not indented).

## Assumptions

1. The pages are server-rendered. A `MutationObserver` also re-runs injection if the page adds items in place, and injection is idempotent, so this is cheap.
2. Only MSIDs (and the screener's own token) are sent to Screening. Titles, author names and other page data never leave the page.
3. The API is Curvenote's *Screening API*, draft 0.4 (re-dated 9 December 2026, adding batch status). Its paths and fields may still change. The `ScreeningClient` interface in `lib/screening-api.ts` takes a list of MSIDs, so the rest of the extension doesn't depend on how statuses are read.
4. The background service worker makes every API call and holds every token, so the host page's CORS/CSP doesn't apply and the page never sees a credential.
5. Each widget is a `<screenext-widget>` host element with a native `attachShadow({ mode: 'open' })` shadow root, so page CSS and widget CSS can't affect each other. Every widget uses the same small stylesheet. WXT's `createShadowRootUi` was rejected because it re-fetches the CSS and builds an isolated document for each widget, which is too costly with hundreds of widgets, and it needs a content-script context to unit test. (Decided 2026-12-02.)
6. The MSID goes into the click-through URL as-is, with its slashes kept. It is safe to do this because it is validated against the MSID regex first, instead of being URL-encoded.

## Tech Stack

- **WXT** (0.21.x), building **Chrome MV3 only** for V1. Using WXT keeps the option of adding Firefox and Edge later.
- **TypeScript** (strict). Plain DOM, with no UI framework.
- **pnpm** (`pnpm@12.26.0`, already pinned).
- **Vitest** with WXT's `WxtVitest` plugin and `fakeBrowser`. **happy-dom** for DOM tests.

## Commands

```
Install:      pnpm install
Dev:          pnpm dev             # launches Chrome with the extension loaded
Build:        pnpm build           # .output/chrome-mv3
Package:      pnpm zip
Type check:   pnpm compile         # tsc --noEmit
Test:         pnpm test            # vitest run
Test (watch): pnpm test:watch
Release:      pnpm release         # or release:minor / release:major; bumps, tags and pushes
```

**Releases:** pushing a `v*` tag runs `.github/workflows/release.yml`. It checks that the tag matches `package.json`'s version and that the `WXT_SCREENING_CLIENT_ID` Actions variable is set (so a mock build is never released), runs `pnpm compile` and `pnpm test`, then attaches the `pnpm zip` output to a GitHub Release. Testers unzip it and use **Load unpacked**; Chrome won't install an off-store `.crx` on Mac or Windows.

## Configuration

These are build-time env vars, read by WXT/Vite from `.env`:

| Var | Purpose | V1 default |
|---|---|---|
| `WXT_SCREENING_API_URL` | Screening API base URL. `host_permissions` is built from it. | `https://openrxiv-screening.curvenote.com` |
| `WXT_SCREENING_CLIENT_ID` | OAuth client ID from the Screening admin. Not a secret. | unset, which means the built-in mock (with a pretend sign-in) is used |
| `WXT_CLICKTHROUGH_URL_TEMPLATE` | Click-through URL. `{id}` is replaced with the MSID | `https://openrxiv-screening.curvenote.com/screen/{id}` |

**Admin setup (outside the repo):** the Screening admin registers extension ID `fhcdhfcefdhfehmfgechbbnbhiechnio` on our API client, and gives each tester the API Screener role. Done for the first live test on 2026-12-08.

**Extension ID:** the manifest's `key` fixes the ID at `fhcdhfcefdhfehmfgechbbnbhiechnio` for every unpacked install. Curvenote uses it to identify the extension. The public key and the ID are in `lib/extension-id.ts`, and a test checks that they match. The private key is `keys/screenext.pem`: gitignored, never committed, and only needed to sign a `.crx`. If the extension is ever published to the Chrome Web Store, the store assigns its own ID. Copy the store's public key into `lib/extension-id.ts` and tell Curvenote the new ID.

## Project Structure

```
entrypoints/
  background.ts              → Service worker: holds tokens, routes messages to the cache, client and auth (real or mock); registers the toolbar-icon rule
  biorxiv-tracking.content/
    index.ts                 → Content script (matches the two tracking URLs only)
  options/
    index.html, main.ts      → Options page: the click-through toggle and the Screening account section
lib/
  app.ts                     → Wires placement, loader, setting and MutationObserver for one page
  placement.ts               → Idempotent placement pass over the page's locators
  options.ts                 → Binds the options-page checkbox and account section
  hosts.ts                   → The four hosts + match-pattern builder
  msid.ts                    → MSID regex + isMsid()
  pages.ts                   → detectPageType(url) + locators for queue / quicklist / view
  widget.ts                  → Widget host + shadow root, shared styles, renders every state and its buttons
  auth.ts                    → OAuth 2.1 + PKCE sign-in, token storage and renewal; mock auth
  screening-config.ts        → API base URL and client ID from the env
  screening-api.ts           → ScreeningClient: check/status/batch, check/status (View report) and check/new, state mapping, shared 2-call limit; mock client
  stats-loader.ts            → Content side: visibility-driven batching, page-level de-dup, polling, Run clicks
  stats-cache.ts             → Background side: storage.local get/set, per-state staleness, 30-day pruning
  stats-service.ts           → Background side: handles every message type (testable without the entrypoint)
  tuning.ts                  → All timing/size constants in one place
  clickthrough.ts            → buildClickThroughUrl(msid, template)
  settings.ts                → clickThroughEnabled and signedInAt storage items
  messages.ts                → Typed content-script ↔ background messages
  extension-id.ts            → Manifest public key + the extension ID it pins
  page-icon.ts               → Toolbar-icon URL filters (from hosts.ts) + green icon ImageData
  update-check.ts            → Background: asks GitHub for the latest release, stores it; version compare
  update-badge.ts            → Background: the ↑ badge, title, global enable/disable and click while an update waits
  update-notice.ts           → Content side: the fixed corner notice while an update waits
public/
  icon/                      → Extension icons (green "S"), 16–128 px
  action/                    → Toolbar icons: grey (default) and green (tracking pages), 16 + 32 px
scripts/
  make-fixtures.ts           → `pnpm fixtures`: builds scrubbed fixtures from samples/
tests/
  fixtures/                  → Scrubbed copies of the sample pages (bioRxiv + medRxiv variants)
  *.test.ts
samples/                     → Raw saved pages; contents gitignored, folder kept via .gitkeep
wxt.config.ts
SPEC.md                      → This spec; SPEC-*.md are the delta specs folded into it
```

## Code Style

Small pure functions live in `lib/`. The WXT entrypoints stay thin. Use named exports, and default exports only where WXT requires them. Every bioRxiv selector lives in `lib/pages.ts`.

```ts
// lib/settings.ts
export const clickThroughEnabled = storage.defineItem<boolean>(
  'sync:clickThroughEnabled',
  { fallback: false },
);

// lib/clickthrough.ts
export function buildClickThroughUrl(msid: string, template: string): string | null {
  if (!isMsid(msid)) return null;
  return template.replaceAll('{id}', msid);
}

// lib/screening-api.ts — the few states the widget shows
export type CheckState = 'done' | 'not_started' | 'in_progress' | 'failed';
export interface CheckResult {
  msid: string;
  state: CheckState;
  verdict?: Verdict;                          // only when done
  failure?: { code: string; message: string }; // only when failed
}
export interface ScreeningClient {
  getResults(msids: string[]): Promise<Map<string, CheckResult>>; // throws SignedOutError
  startCheck(msid: string): Promise<StartOutcome>;               // only ever from a click
}
```

Naming: functions and variables in `camelCase`, types in `PascalCase`, file names in kebab-case. No `any`. Widget classes are prefixed `screenext-`.

## Behavior Details

- **Loading goal:** users should rarely see a widget being filled in. Revisits, reloads and back/forward navigation should show stats immediately. Two mechanisms work together:

- **Persistent cache (all pages):** stats are cached across sessions in the extension's own `chrome.storage.local`.
  - **Where:** the cache lives in the extension's storage, not the page's `localStorage`, so bioRxiv/medRxiv scripts can't read it and the host site can't clear it. Only the background worker reads or writes it, in `lib/stats-cache.ts`. The content script never touches storage directly.
  - **Shape:** one key per manuscript, `stats:<MSID>` → `{ result: CheckResult, fetchedAt: number }`. Each entry is a few hundred bytes, so the default 10 MB quota holds tens of thousands of manuscripts. No `unlimitedStorage` permission is needed. `report_url` is never stored.
  - **Staleness by state:** a cached entry is always shown immediately.
    - `done`: a verdict never changes, so it is **never re-read**.
    - `not_started` and `failed`: re-read quietly when wanted, once older than **5 minutes** (`PENDING_STALE_AFTER`).
    - `in_progress`: always re-read when wanted, then polled.
    - A re-read updates the widget in place without a visible loading state.
  - **Expiry:** on browser startup and on install or update, the background deletes entries older than **30 days** (`EXPIRE_AFTER`). Nothing else ever evicts entries.
  - **Errors and signed-out answers are not persisted.** A failed fetch shows the error state for this page only, and the next page load tries again.
  - **Tokens are separate:** they live under `auth:*` keys (access token in `storage.session`, refresh token in `storage.local`), which the `stats:*` pruning never touches.
  - **Privacy:** only MSIDs and their returned results are stored, on the screener's own machine. They're removed when the extension is uninstalled.

- **Page load sequence (queue and quicklist):**
  1. **Insert every widget at once** as a fixed-height placeholder. This is cheap and involves no network, and it means the page never shifts while scrolling.
  2. **One cache lookup for every MSID on the page:** the content script sends all MSIDs to the background in a single `getCached` message, which does one `storage.local.get` with all the keys. Every hit renders straight away. On a revisited queue that is usually every widget, before the user starts scrolling.
  3. **Misses and stale entries are loaded by visibility.** An `IntersectionObserver` with a generous `rootMargin` of **2 viewport heights** marks widgets as wanted well before they scroll into view. Widgets in or near the first screen are requested right away, with no debounce.
  4. **Batching:** after the first request, wanted MSIDs are collected for 100 ms and sent to the background as one message of at most **100** MSIDs, with at most 2 messages in flight per page. Each message becomes one `POST /api/v1/check/status/batch` (1–100 MSIDs, answered by position), with at most **2 calls in flight across all tabs** (one limiter in the background worker). Each entry is used only if it echoes the MSID sent at its position; `not_started` maps to Not checked, `invalid` and malformed entries are left out, and a malformed answer leaves out the whole call. Poll ticks use the same path. Successful results are written to the persistent cache as well as rendered.
  5. **Page-level de-duplication:** within a page, an MSID that is already loaded or in flight is never requested again.
  6. **View page:** a single MSID. A cache hit renders immediately, and a miss is fetched immediately.

- **No flash of loading UI:** the placeholder and loading states look the same, showing the metric labels with a muted "—". A subtle loading indicator appears only if a request takes longer than **300 ms**. A widget that fills from the cache or a fast response never shows a spinner.

  Rejected alternatives: fetching everything right after load. Batch reads make each call cheap, but queues can hold thousands of manuscripts, so loading stays visibility-driven. Inserting widgets lazily makes the page jump as rows grow. The page's `localStorage` belongs to the bioRxiv origin and its scripts can read it. IndexedDB is more machinery than a key-value cache needs. All the numbers (`PENDING_STALE_AFTER`, `EXPIRE_AFTER`, lookahead, batch size, debounce, concurrency, spinner delay, poll interval and give-up time) are constants in `lib/tuning.ts`.
- **Widget states:** widget errors never throw into the host page, and every state keeps the same one-line layout.
  - Every state starts with the bold label "AI Check:". There is no "Screening" brand.
  - **Placeholder / loading:** "AI Check: —".
  - **Done:** "AI Check: Mixed · 12% AI · 21% AI-assisted", with the API's headline as hover text on the result.
  - **Not checked:** "Not checked" + **Run AI check**.
  - **In progress:** "Check in progress" with a spinner.
  - **Failed:** the API's message + **Run again**, except for `too_little_text` and `check_not_available`, where retrying can't help.
  - **Signed out:** **Sign in to Screening**.
  - **Starting:** "Starting check". **Daily limit:** "Today's limit on new checks has been reached" until `resets_at`, then Run AI check returns. **Couldn't start:** a message + **Try again**.
  - **Timed out:** "Taking longer than expected. Reload later to see the result."
  - **Error:** "Stats unavailable".
  - Button clicks never reach the host page's handlers, and each click sends one request.
- **View report:** a finished check shows **View report ↗** after the percentages. It is a link-styled button, not a link: no report URL is ever in the page. A click asks the background, which makes one `check/status` call (not a scan) for a fresh `report_url`, accepts it only if it is https on the Screening origin, and opens it in a new tab next to the screener's tab (`tabs.create`, no extra permission). The URL is never cached, stored, logged or sent to the content script, as the API asks, so there is nothing to expire. If there's no link, or the person is signed out, the button says so for a few seconds and then comes back.
- **Starting a check:** `POST /api/v1/check/new` is called only from a click on that manuscript's Run AI check / Run again / Try again button. `202` and `409` lead to polling; `429` shows the daily limit; `404`/`400` show the API's message; anything else offers Try again.
- **Polling:** a check that is in progress (whether we started it or someone else did) is read with `check/status` every **5 s**, never faster, using one timer per page; ticks never overlap. Polling stops at `done` or `failed`, after **10 minutes** (Timed out), or when the page closes.
- **Sign-in:** OAuth 2.1 with PKCE through `chrome.identity.launchWebAuthFlow`, redirecting to `https://<extension id>.chromiumapp.org/screening`. No client secret. The sign-in window opens only from a click (a widget's Sign in button or the options page). Renewal happens in one place, one at a time: refresh token first, then a silent sign-in. On `401` the call is retried once after renewal. Signing in anywhere refills signed-out widgets in every open tab (`auth:signedInAt` is watched; it holds no secret).
- **Sign-out:** clears both tokens and sets `auth:signedOut`, which blocks silent sign-in and refresh until the person clicks Sign in. Without it, the browser's Screening session would sign them straight back in. Sign-out is local: the API has no revoke endpoint, so a refresh token already issued simply expires within a day.
- **Live setting:** `storage.watch` adds or removes links in open tabs without a reload.
- **Idempotent:** running injection again never duplicates a widget for the same MSID in the same place.
- **Link:** opens in a new tab, with `rel="noopener noreferrer"`.
- **No interference:** existing bioRxiv elements, forms and handlers are never modified. The extension only inserts its own widget hosts and, while an update waits, one notice host.
- **Updates** ([SPEC-update-check.md](SPEC-update-check.md)): the extension is installed unpacked from GitHub Release zips and never updates itself, so it tells screeners when a newer release is out.
  - **Check:** the background asks `GET https://api.github.com/repos/openrxiv/screenext/releases/latest` (no credentials, no host permission: GitHub allows CORS) on browser startup, on install or reload, and from tracking page loads when the last attempt is over **24 h** old. It sends the saved ETag, so a `304` costs nothing against GitHub's rate limit. Concurrent triggers share one request. Every failure (including `404` while the repo is private) keeps what is saved, counts as the day's attempt and logs one warning.
  - **Release:** the tag must be plain semver (a leading `v` is dropped). The download link is the `-chrome.zip` asset, falling back to the release page. Both links must start with `https://github.com/openrxiv/screenext/`. The result is stored as `update:latest` in `storage.local`; "an update is waiting" means its version is higher than the manifest's.
  - **Badge:** while an update waits, the toolbar icon shows **↑**, its title names the version, it is enabled on every page, and a click opens that release's page beside the current tab. Otherwise the badge is cleared and the icon is disabled again (green on tracking pages only). The badge module owns the icon's global enable/disable.
  - **Notice:** while an update waits, tracking pages show one fixed notice in the bottom-right corner (shadow DOM, at most 320 px wide): "screenext <version> is available. Unzip it over your screenext folder, then click Reload on the extensions page.", with **Download** (new tab, `rel="noopener noreferrer"`) and **Open extensions page** (the background opens `chrome://extensions/?id=<extension id>`). It can't be dismissed. It follows storage live and is removed when the content script is invalidated.
  - A storage read that a newer change has overtaken is dropped, in both the badge and the notice.

## Testing Strategy

- **Fixtures:** built from `samples/` by trimming and then scrubbing. Every person name, email address, ORCID iD and institution (for example "Berkeley") is replaced with an obvious placeholder (`Author One`, `author1@example.org`, `0000-0000-0000-0001`, `Example University`). Before any fixture is committed, a test fails if a fixture contains an email pattern or an ORCID pattern other than the placeholder ones. The fixtures include medRxiv variants, made by switching the host and the MSID prefix.
- **Unit tests:** `isMsid` (both prefixes), the host list and match patterns, `buildClickThroughUrl` (keeps slashes, rejects non-MSIDs), `detectPageType` (queue / quicklist / view / none, on all four hosts), verdict formatting, the settings default `false`, and the background message handler (with `fakeBrowser`), including signed-out answers never being cached.
- **Auth (injected `fetch`, identity and storage):** PKCE round trip; tokens stored in the right areas; one shared renewal; refresh before silent sign-in; a silent renewal never opens a window; `invalid_grant` and `401 invalid_token` drop the refresh token; transient failures keep it; after sign-out no silent sign-in or in-flight refresh signs the person back in.
- **Screening client (fake API):** every state mapping, every start answer, `report_url` dropped from results and returned only by `reportUrl()` (https, Screening origin), batch reads (chunks of 100, entries matched by position), and the 2-call limit shared across calls.
- **DOM tests against fixtures from `samples/`:**
  - queue: 18 widgets, each placed after its item's link list and before its first Status `<dd>`;
  - quicklist: 143 widgets, each in the MSID cell after the link;
  - view: 1 widget, placed after `table.fullMSpulldownMain` and before Status;
  - running injection twice adds no widgets; the link is absent when the setting is off and present when it is on; placeholder, loading and error states render.
- **Stats loader (unit tests, using fake timers and a fake IntersectionObserver):** cache hits render without a network request; only wanted misses or stale entries are requested; the first batch is sent without waiting; later batches respect the size cap and the debounce delay; concurrency never goes above the limit; an MSID is never requested twice on one page; a failed batch puts only its own widgets into the error state; no loading indicator appears for responses faster than 300 ms; in-progress checks are polled every 5 s and no faster, stop at done/failed, time out at 10 min, and stop on `dispose()`; loading, polling and revisits never start a check.
- **Stats cache (unit tests with `fakeBrowser` storage):** an entry round-trips through set and get; one lookup returns hits for many keys; the fresh/stale rule for each state; pruning removes only entries older than `EXPIRE_AFTER`; errors are never written.
- **Updates (injected `fetch`, `fakeBrowser`):** semver parsing and compare (`0.0.10 > 0.0.9`); the `-chrome.zip` asset and its fallback; links outside the repo rejected; ETag sent and `304` keeping the saved release; every failure keeping what is saved; one request for concurrent triggers; the 24 h page-load limit; the badge on and off and its click; the notice appearing once, following storage live, having no dismiss control and leaving the page untouched.
- **Manual smoke test:** with the unpacked build loaded in Chrome and logged in to each dev host, visit all three page types, toggle the option, and confirm nothing appears on other pages of those hosts.
- **Not covered:** automated E2E against the live site, because it needs an authenticated session.
- Every module in `lib/` has tests. No numeric coverage threshold.

## Boundaries

- **Always:** run `pnpm compile && pnpm test` before committing; keep selectors in `lib/pages.ts`; send only MSIDs (and the screener's token) to external services, and nothing but the request itself to GitHub; keep the click-through default `false`; keep tokens in the background worker; renew tokens from one place.
- **Ask first:** new runtime dependencies; extra permissions or match patterns; changing the storage key or area; adding a toolbar popup or any other way to reach the setting; publishing to the Chrome Web Store.
- **Never:** run on other URLs; read or send manuscript content, author data or credentials; modify or submit bioRxiv/medRxiv forms in V1; commit real API keys, unscrubbed page captures, or anything under `samples/` except `.gitkeep`; commit `keys/` or `*.pem`; ship a client secret or use `POST /api/v1/auth`; call `check/new` except from a click on that manuscript's button; poll faster than every 5 s; store, log or forward `report_url`; open the sign-in window except from a click; download or install updates automatically; ask GitHub more than once a day from page loads; let the update notice be dismissed while an update waits; use `chrome.notifications`.

## Success Criteria

1. `pnpm build` produces a Chrome MV3 extension that loads without errors.
2. The content script's matches are exactly `https://<host>/tracking/queue*` and `https://<host>/tracking/view*` for each of the four hosts (8 patterns). Nothing is injected on any other URL.
3. Widget counts and positions match the placement table on every fixture (queue 18, quicklist 143, `ae` quicklist 17, view 1), and on their medRxiv variants.
4. Each widget shows its manuscript's AI writing check in the formats under Behavior Details → Widget states: from the real API when `WXT_SCREENING_CLIENT_ID` is set, otherwise from the mock.
5. On a fresh install there are no links. Turning the option on adds a link on every widget to `https://openrxiv-screening.curvenote.com/screen/<MSID>`. Turning it off removes them from open tabs without a reload.
6. The extension has no toolbar popup, and clicking its icon does nothing unless an update is waiting, when it opens that release's page. The setting can only be reached from the options page. The icon is green on the 8 tracking pages and light grey elsewhere. The only permissions are `storage`, `declarativeContent` and `identity`, and `host_permissions` is the Screening origin only.
7. If the API fails, the affected widgets show the error state and the host page keeps working.
8. On a first visit to a queue or quicklist page, stats are requested only for widgets within the lookahead of the first viewport. Scrolling to the bottom eventually requests each MSID exactly once, in batches of at most 100, each one `check/status/batch` call. Loading and polling never call `GET check/status`; only View report does, once per click.
9. On a reload or revisit, every widget renders from the cache immediately. `done` manuscripts make **zero** calls at any age under 30 days; `not_started` and `failed` are re-read quietly after 5 minutes; `in_progress` is re-read and polled.
10. Committed fixtures contain no real names, emails, ORCID iDs or institutions, and git tracks nothing under `samples/` except `.gitkeep`.
11. `pnpm compile` and `pnpm test` pass.
12. **Sign-in:** a signed-out widget shows "Sign in to Screening"; clicking it opens Screening's sign-in window, and afterwards widgets in every open tab fill in without a reload. Signing out on the options page stays signed out. Verified on a dev host with a real client ID on 2026-12-08.
13. **Starting checks:** `check/new` is called only from a click on that manuscript's button. Run AI check goes through Check in progress to a verdict, polling every 5 s. Verified with a real scan on 2026-12-08.
14. Tokens never reach content scripts or `stats:*` entries. `report_url` is never stored, logged or sent to a content script; View report opens a fresh one from the background.
15. **Updates:** with a stored release newer than the running version, the toolbar icon shows ↑ and opens that release's page on click, and each tracking page shows one notice whose Download link fetches the release zip. Installing the release clears both. No permission is added for this. Checked by hand with a stored release on 2026-12-18. Against the public repo on 2026-12-18, the v0.0.4 release parses as newer than 0.0.3, its download link is the `-chrome.zip` asset, a repeat request with the ETag gets `304`, and GitHub answers with `Access-Control-Allow-Origin: *`. In Chrome on 2026-12-18, a 0.0.3 build that has the checker showed the badge and notice for v0.0.4, and Download fetched the zip.

## Out of Scope (Deferred)

- **Prefilling bioRxiv fields from URL params:** likely V2. It writes to the host page, so it needs its own spec.
- **Other Screening checks:** only the AI writing check (`pangram`) is shown. Others would need their own display.
- **Firefox, Edge and Safari builds:** WXT makes these a config change later.
- **Chrome Web Store publishing; automatic install of updates.** The extension only tells screeners about a new release (Behavior Details → Updates).
- **Click-through on by default:** this will happen once the Curvenote screening UX is ready for all screeners. It's a change to the default value and needs its own small delta spec.
- **Cache controls:** there's no "clear cache" button and no per-user TTL setting. Reinstalling the extension clears the cache.
- **Automated E2E against the live site.**

## Open Questions

1. **Loading constants.** Still to revisit against the real API's latency: batch size 100, debounce 100 ms, 2 messages per page and 2 calls in flight, a 2-viewport lookahead and a 300 ms spinner delay.
2. **New manuscript versions.** A `done` verdict is cached for 30 days. If Screening ever re-checks a manuscript after a new version, the cache rule for `done` needs revisiting.
