# Spec: screenext — V1.1

Status: approved

## Objective

screenext is a Chrome extension for openRxiv screeners who work in the bioRxiv and medRxiv submission tracking systems. The two sites are identical apart from domain and branding. It provides temporary interoperability between those systems and the next-generation Curvenote screening system. It adds a small widget next to each manuscript shown on the tracking pages listed below. Each widget:

1. Shows **stats** for its manuscript, fetched from an external API. In V1 the only stat is the **% confidence that the paper was AI-generated**. The widget is built to show more stats later.
2. Can optionally show a **click-through link** to the openRxiv Curvenote screening service:
   `https://openrxiv-screening.curvenote.com/screen/{MSID}`
   (for example, `https://openrxiv-screening.curvenote.com/screen/BIORXIV/2026/111111`).

The extension does nothing on any other page. It has one user setting, **"Enable click-through to screening service"**. The setting is **off by default**, and no link is rendered while it is off. The setting is only on the extension's **options page**. There is no toolbar popup, so you reach it through `chrome://extensions` → screenext → Details → Extension options. The toolbar icon does nothing when clicked. It is green on the tracking pages and light grey everywhere else, so you can see where the extension is working ([SPEC-page-icon.md](SPEC-page-icon.md), V1.1). This is deliberate, so the setting isn't easy to stumble on while the UX for the Curvenote screening experience is being developed with a few initial openRxiv testers.

### User stories

- On the **queue page**, a screener sees a widget for every manuscript in the queue. The widget gives them enough information to act on the manuscript quickly, often by moving it to another queue or making a decision.
- On the **quicklist** (a queue page with `quickList=true`), a screener sees a widget in every table row.
- On the **view page**, a screener sees a widget for the manuscript they are viewing.
- A screener who has turned on click-through can follow any widget's link to that manuscript in the screening service, to see a more comprehensive view. A screener who hasn't turned it on never sees the link.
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
| **Queue** | `https://<host>/tracking/queue*`, without `quickList=true` | `a[name]` whose name is an MSID (`<a name="BIORXIV/2017/008680">`) | New row after that item's link list (`[Full MS Info]` … `[Create a Note]` … `[Top of queue]`), before its first `<dd>` (**Status:**) | 18 |
| **Quicklist** | `https://<host>/tracking/queue*` with `quickList=true` | `input[name=msid]` with `.type === 'checkbox'`. The widget goes in the same row's cell whose text starts with the MSID. Staff see the MSID as a `/tracking/view` link; the `ae` role sees plain text followed by tags such as "AIMR". | Inside that cell, at the end (below the MSID) | 143 (staff), 17 (ae) |
| **View** | `https://<host>/tracking/view*` | `msid` URL param, checked against the page | New row after `table.fullMSpulldownMain` (the Jump to / Edit / File Management dropdowns), before **Status:** | 1 |

Role variants: the `ae` role has no queue page. Its view page was confirmed by hand on 2026-12-02 to work with the locator above. Its quicklist differs from staff's, as noted in the table.

The page type comes from the URL: the path, plus `quickList=true` for the quicklist. Each page type has a locator in `lib/pages.ts`. If a locator finds no anchor for an item, that item is skipped quietly. The extension never guesses where to put a widget.

## Assumptions

1. The pages are server-rendered. A `MutationObserver` also re-runs injection if the page adds items in place, and injection is idempotent, so this is cheap.
2. Only MSIDs are sent to the external API. Titles, author names and other page data never leave the page.
3. Nothing is known about the stats API yet. In V1 the `StatsClient` interface and the mock define the contract: send a batch of MSIDs, get back stats for each. The HTTP client is a thin adapter that will be rewritten once the real API exists.
4. The background service worker makes the API calls, so the host page's CORS/CSP doesn't apply.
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
```

## Configuration

These are build-time env vars, read by WXT/Vite from `.env`:

| Var | Purpose | V1 default |
|---|---|---|
| `WXT_STATS_API_URL` | Base URL of the stats API | unset, which means the built-in mock is used |
| `WXT_CLICKTHROUGH_URL_TEMPLATE` | Click-through URL. `{id}` is replaced with the MSID | `https://openrxiv-screening.curvenote.com/screen/{id}` |

**Extension ID:** the manifest's `key` fixes the ID at `fhcdhfcefdhfehmfgechbbnbhiechnio` for every unpacked install. Curvenote uses it to identify the extension. The public key and the ID are in `lib/extension-id.ts`, and a test checks that they match. The private key is `keys/screenext.pem`: gitignored, never committed, and only needed to sign a `.crx`. If the extension is ever published to the Chrome Web Store, the store assigns its own ID. Copy the store's public key into `lib/extension-id.ts` and tell Curvenote the new ID.

## Project Structure

```
entrypoints/
  background.ts              → Service worker: handles stats requests, calls API or mock; registers the toolbar-icon rule
  biorxiv-tracking.content/
    index.ts                 → Content script (matches the two tracking URLs only)
  options/
    index.html, main.ts      → Options page: the one click-through toggle
lib/
  app.ts                     → Wires placement, loader, setting and MutationObserver for one page
  placement.ts               → Idempotent placement pass over the page's locators
  options.ts                 → Binds the options-page checkbox to the setting
  hosts.ts                   → The four hosts + match-pattern builder
  msid.ts                    → MSID regex + isMsid()
  pages.ts                   → detectPageType(url) + locators for queue / quicklist / view
  widget.ts                  → Widget host + shadow root, shared styles, renders (msid, state, clickThroughEnabled)
  stats-api.ts               → StatsClient interface, HTTP client, mock client
  stats-loader.ts            → Content side: visibility-driven batching queue, page-level de-dup
  stats-cache.ts             → Background side: storage.local get/set, staleness, 30-day pruning
  stats-service.ts           → Background side: handles getCached/fetchStats (testable without the entrypoint)
  tuning.ts                  → All timing/size constants in one place
  clickthrough.ts            → buildClickThroughUrl(msid, template)
  settings.ts                → clickThroughEnabled storage item
  messages.ts                → Typed content-script ↔ background messages
  extension-id.ts            → Manifest public key + the extension ID it pins
  page-icon.ts               → Toolbar-icon URL filters (from hosts.ts) + green icon ImageData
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
SPEC.md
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

// lib/stats-api.ts — extensible: V1 ships one metric, the widget renders any list
export interface Metric {
  key: string;            // e.g. 'ai_generated_confidence'
  label: string;          // e.g. 'AI-generated'
  value: number;          // 0–1 for percentages
  format: 'percent' | 'number' | 'text';
}
export interface ManuscriptStats { msid: string; metrics: Metric[] }
export interface StatsClient {
  getStats(msids: string[]): Promise<Map<string, ManuscriptStats>>;
}
```

Naming: functions and variables in `camelCase`, types in `PascalCase`, file names in kebab-case. No `any`. Widget classes are prefixed `screenext-`.

## Behavior Details

- **Loading goal:** users should rarely see a widget being filled in. Revisits, reloads and back/forward navigation should show stats immediately. Two mechanisms work together:

- **Persistent cache (all pages):** stats are cached across sessions in the extension's own `chrome.storage.local`.
  - **Where:** the cache lives in the extension's storage, not the page's `localStorage`, so bioRxiv/medRxiv scripts can't read it and the host site can't clear it. Only the background worker reads or writes it, in `lib/stats-cache.ts`. The content script never touches storage directly.
  - **Shape:** one key per manuscript, `stats:<MSID>` → `{ stats: ManuscriptStats, fetchedAt: number }`. Each entry is about 200 bytes, so the default 10 MB quota holds about 50,000 manuscripts. No `unlimitedStorage` permission is needed.
  - **Stale-while-revalidate:** a cached entry is always shown immediately. If it is older than **1 hour** (`STALE_AFTER`), it is fetched again in the background when its widget becomes wanted, and the widget updates in place without a visible loading state.
  - **Expiry:** on browser startup and on install or update, the background deletes entries older than **30 days** (`EXPIRE_AFTER`). Nothing else ever evicts entries.
  - **Errors are not persisted.** A failed fetch shows the error state for this page only, and the next page load tries again.
  - **Privacy:** only MSIDs and their returned stats are stored, on the screener's own machine. They're removed when the extension is uninstalled.

- **Page load sequence (queue and quicklist):**
  1. **Insert every widget at once** as a fixed-height placeholder. This is cheap and involves no network, and it means the page never shifts while scrolling.
  2. **One cache lookup for every MSID on the page:** the content script sends all MSIDs to the background in a single `getCached` message, which does one `storage.local.get` with all the keys. Every hit renders straight away. On a revisited queue that is usually every widget, before the user starts scrolling.
  3. **Misses and stale entries are loaded by visibility.** An `IntersectionObserver` with a generous `rootMargin` of **2 viewport heights** marks widgets as wanted well before they scroll into view. Widgets in or near the first screen are requested right away, with no debounce.
  4. **Batching:** after the first request, wanted MSIDs are collected for 100 ms and sent as one request of at most 50 MSIDs, with at most 2 requests in flight. Successful results are written to the persistent cache as well as rendered.
  5. **Page-level de-duplication:** within a page, an MSID that is already loaded or in flight is never requested again.
  6. **View page:** a single MSID. A cache hit renders immediately, and a miss is fetched immediately.

- **No flash of loading UI:** the placeholder and loading states look the same, showing the metric labels with a muted "—". A subtle loading indicator appears only if a request takes longer than **300 ms**. A widget that fills from the cache or a fast response never shows a spinner.

  Rejected alternatives: fetching everything in chunks right after load spends API calls on rows nobody looks at. Inserting widgets lazily makes the page jump as rows grow. The page's `localStorage` belongs to the bioRxiv origin and its scripts can read it. IndexedDB is more machinery than a key-value cache needs. All the numbers (`STALE_AFTER`, `EXPIRE_AFTER`, lookahead, batch size, debounce, concurrency, spinner delay) are constants in one module.
- **Widget states:** placeholder (not yet requested), loading, loaded (the metrics list, V1 showing "AI-generated: 87%"), and error ("stats unavailable"). Widget errors never throw into the host page.
- **Extensible display:** the widget renders whatever `metrics` array it gets. Adding a stat changes the API or mock data, not the widget code.
- **Live setting:** `storage.watch` adds or removes links in open tabs without a reload.
- **Idempotent:** running injection again never duplicates a widget for the same MSID in the same place.
- **Link:** opens in a new tab, with `rel="noopener noreferrer"`.
- **No interference:** existing bioRxiv elements, forms and handlers are never modified. The extension only inserts its own widget hosts.

## Testing Strategy

- **Fixtures:** built from `samples/` by trimming and then scrubbing. Every person name, email address, ORCID iD and institution (for example "Berkeley") is replaced with an obvious placeholder (`Author One`, `author1@example.org`, `0000-0000-0000-0001`, `Example University`). Before any fixture is committed, a test fails if a fixture contains an email pattern or an ORCID pattern other than the placeholder ones. The fixtures include medRxiv variants, made by switching the host and the MSID prefix.
- **Unit tests:** `isMsid` (both prefixes), the host list and match patterns, `buildClickThroughUrl` (keeps slashes, rejects non-MSIDs), `detectPageType` (queue / quicklist / view / none, on all four hosts), metric formatting, the settings default `false`, and the background message handler (with `fakeBrowser`).
- **DOM tests against fixtures from `samples/`:**
  - queue: 18 widgets, each placed after its item's link list and before its first Status `<dd>`;
  - quicklist: 143 widgets, each in the MSID cell after the link;
  - view: 1 widget, placed after `table.fullMSpulldownMain` and before Status;
  - running injection twice adds no widgets; the link is absent when the setting is off and present when it is on; placeholder, loading and error states render.
- **Stats loader (unit tests, using fake timers and a fake IntersectionObserver):** cache hits render without a network request; only wanted misses or stale entries are requested; the first batch is sent without waiting; later batches respect the size cap and the debounce delay; concurrency never goes above the limit; an MSID is never requested twice on one page; a failed batch puts only its own widgets into the error state; no loading indicator appears for responses faster than 300 ms.
- **Stats cache (unit tests with `fakeBrowser` storage):** an entry round-trips through set and get; one lookup returns hits for many keys; the fresh/stale boundary is at `STALE_AFTER`; pruning removes only entries older than `EXPIRE_AFTER`; errors are never written.
- **Manual smoke test:** with the unpacked build loaded in Chrome and logged in to each dev host, visit all three page types, toggle the option, and confirm nothing appears on other pages of those hosts.
- **Not covered:** automated E2E against the live site, because it needs an authenticated session.
- Every module in `lib/` has tests. No numeric coverage threshold.

## Boundaries

- **Always:** run `pnpm compile && pnpm test` before committing; keep selectors in `lib/pages.ts`; send only MSIDs to external services; keep the click-through default `false`.
- **Ask first:** new runtime dependencies; extra permissions or match patterns; changing the storage key or area; adding a toolbar popup or any other way to reach the setting; publishing to the Chrome Web Store.
- **Never:** run on other URLs; read or send manuscript content, author data or credentials; modify or submit bioRxiv/medRxiv forms in V1; commit real API keys, unscrubbed page captures, or anything under `samples/` except `.gitkeep`.

## Success Criteria

1. `pnpm build` produces a Chrome MV3 extension that loads without errors.
2. The content script's matches are exactly `https://<host>/tracking/queue*` and `https://<host>/tracking/view*` for each of the four hosts (8 patterns). Nothing is injected on any other URL.
3. Widget counts and positions match the placement table on every fixture (queue 18, quicklist 143, `ae` quicklist 17, view 1), and on their medRxiv variants.
4. Each widget shows its manuscript's AI-generated confidence as a percentage, from the mock, or from the real API when `WXT_STATS_API_URL` is set.
5. On a fresh install there are no links. Turning the option on adds a link on every widget to `https://openrxiv-screening.curvenote.com/screen/<MSID>`. Turning it off removes them from open tabs without a reload.
6. The extension has no toolbar popup, and clicking its icon does nothing. The setting can only be reached from the options page. The icon is green on the 8 tracking pages and light grey elsewhere. The only permissions are `storage` and `declarativeContent`.
7. If the API fails, the affected widgets show the error state and the host page keeps working.
8. On a first visit to a queue or quicklist page, stats are requested only for widgets within the lookahead of the first viewport. Scrolling to the bottom eventually requests each MSID exactly once, in batches of at most 50.
9. On a reload or revisit within `STALE_AFTER`, every widget renders from the cache with **zero** network requests. After `STALE_AFTER`, widgets still render immediately from the cache and refresh quietly as they become visible.
10. Committed fixtures contain no real names, emails, ORCID iDs or institutions, and git tracks nothing under `samples/` except `.gitkeep`.
11. `pnpm compile` and `pnpm test` pass.

## Out of Scope (Deferred)

- **Prefilling bioRxiv fields from URL params:** likely V2. It writes to the host page, so it needs its own spec.
- **Stats beyond AI-generated confidence:** the data model already supports them; they'll be added when the API provides them.
- **The real stats API and its authentication:** V1 uses the mock until the endpoint exists.
- **Firefox, Edge and Safari builds:** WXT makes these a config change later.
- **Chrome Web Store publishing and auto-update.**
- **Click-through on by default:** this will happen once the Curvenote screening UX is ready for all screeners. It's a change to the default value and needs its own small delta spec.
- **Cache controls:** there's no "clear cache" button and no per-user TTL setting. Reinstalling the extension clears the cache.
- **Automated E2E against the live site.**

## Open Questions

1. **Loading constants.** These are guesses to revisit once the real API's rate limits and latency are known: batch size 50, debounce 100 ms, 2 concurrent requests, a 2-viewport lookahead and a 300 ms spinner delay.
2. **How fresh do stats need to be?** `STALE_AFTER` = 1 hour assumes the AI-generated score for a manuscript rarely changes, for example only when a new version is uploaded. If scores can change within minutes, or never change once computed, this number should move to match.
