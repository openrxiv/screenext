# Plan: screenext V1

Implements [SPEC.md](../SPEC.md) (status: approved). The task list is in [todo.md](todo.md).

## Approach

The work is built in vertical slices. Each slice leaves the extension buildable and adds something that can be tested. The order is:

1. Scaffolding
2. Safe fixtures
3. Pure logic
4. Placement on real markup
5. Data path
6. Loading behaviour
7. Setting and link

The riskiest unknowns come first: the bioRxiv markup, and how to scrub personal data out of the fixtures.

## Components and dependencies

```
hosts ─┬─> content-script matches (wxt build)
       └─> pages.detectPageType
msid ──┬─> pages locators ──> placement ──> widget (placeholder)
       └─> clickthrough
stats-api (types, mock, http) ──> background handler ──> stats-cache (storage.local)
messages (typed) ─────────────┘           ▲
widget + messages + tuning ──> stats-loader (content side) ┘
settings ──> options page
         └─> widget link + storage.watch
```

The pure modules (`hosts`, `msid`, `clickthrough`, `tuning`, and the types in `stats-api`) depend on nothing. `pages` depends on the fixtures. `stats-loader` depends on `widget`, `messages` and the background handler.

## Key technical decisions

| Decision | Choice | Why |
|---|---|---|
| Dev dependencies | Pinned exactly, current as of 2026-12-02: `wxt@0.21.5`, `vitest@5.1.2`, `happy-dom@21.0.4`, `typescript@7.0.2`. Installed and run with pnpm only, never npm. | These are named in the spec. No runtime deps. |
| Messaging | A small typed wrapper over `browser.runtime.sendMessage` in `lib/messages.ts` | The spec lets us avoid `@webext-core/messaging` (adding runtime deps needs approval first). |
| Manifest matches | `defineContentScript({ matches: buildMatchPatterns(HOSTS) })` | One host list, so tests and the manifest can't drift apart. WXT evaluates this at build time. `lib/hosts.ts` must not touch browser APIs at import time. |
| Page-type detection | Pure `detectPageType(url: URL)` | Simple to unit test on all four hosts. |
| Placement | A locator per page type returns `{ msid, insert(host: HTMLElement) }[]`. One `placeWidgets(doc)` routine calls each locator. A `data-screenext-msid` marker on each widget host makes the routine idempotent. | Selectors stay in `pages.ts`, and placement logic is tested against fixtures. |
| Queue placement | Starting from `a[name=<MSID>]`, walk forward in document order to that item's first `<dd>`, and insert the widget before it. | This matches "below the links, above Status". |
| Widget rendering | Native `attachShadow` on a `<screenext-widget>` host element, with one shared stylesheet. **Decided 2026-12-02**, replacing `createShadowRootUi` (see SPEC assumption 5). | It's cheap with hundreds of widgets and testable in happy-dom. Page CSS can't target an unknown custom tag. |
| Fixtures | `scripts/make-fixtures.ts`, run with Node 24's built-in TypeScript support (`pnpm fixtures`). It reads `samples/`, which is gitignored, and writes `tests/fixtures/`. | Regenerating fixtures can be repeated, and the raw captures never need to be committed. |
| Scrubbing strategy | **Allow-list, not deny-list.** Every text node is replaced with a placeholder unless it is an MSID or one of a fixed set of UI labels (`[Full MS Info]`, `Status:`, and so on). Every attribute is removed except a structural allow-list (`name`, `class`, `id`, `type`, `value` for MSID checkboxes, and table layout attributes). `href`s are kept only for `/tracking/view?msid=…` links, rewritten to `?msid=<MSID>`. Scripts, styles, `on*` handlers and the "saved from" comment are removed. | A deny-list could easily miss a name or institution. With an allow-list, anything not explicitly kept is gone. A guard test also checks for email, ORCID and URL patterns, and for a list of known strings from the samples. |
| medRxiv fixtures | The generator writes a second copy of each fixture with the `BIORXIV` prefix swapped to `MEDRXIV`. | The spec says the markup is identical. |
| Cache | `lib/stats-cache.ts` in the background: one `storage.local.get(keys[])` per lookup, entries `{ stats, fetchedAt }`, pruning on `onStartup` and `onInstalled` | As specified. |
| Testing the loader | Inject `now()`, timers and an `IntersectionObserver` factory into `createStatsLoader` | The behaviour can be tested with fake timers and a fake observer, without a real layout engine. |

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| The scrubber removes structure the locators depend on | Locators depend only on elements and allowed attributes (`a[name]`, `dd`, `table.fullMSpulldownMain`, `input[name=msid]`, view-link `href`), never on scrubbed text. The fixture counts (18 / 143 / 1) are checked against counts taken from the raw samples during generation. |
| happy-dom has no `IntersectionObserver` and no real layout | The loader takes its observer through injection. The DOM tests check placement and states, not scrolling. Scrolling is covered in the manual smoke test. |
| Live markup differs from the dev samples | Locators skip items they can't place instead of guessing. The manual smoke test on both dev hosts is the gate before anyone uses the extension. |
| Hundreds of widgets slow the page down | Resolved by using native shadow roots. Placement is still timed on a synthetic 500-row quicklist in Task 4. |
| WXT/Vitest API differences between versions | Pin exact versions in Task 1. Check `WxtVitest` and `fakeBrowser` storage there, before building on them. |
| TypeScript 7 (the native compiler) may not yet be supported by WXT's type generation or by Vitest 5 | Task 1 checks `pnpm compile` and `pnpm build` on TS 7. If either fails, fall back to the latest 5.x/6.x release and record the reason here. **Resolved in Task 1:** both pass on TS 7.0.2. |

## Parallel vs sequential

Tasks 1 and 2 must come first, in that order. After that, **Task 3** (pure libraries) and **Task 5** (stats API, cache and background) don't depend on each other and could run in parallel. Task 4 needs Task 3. Task 6 needs Tasks 4 and 5. Task 7 needs Task 4. Task 8 comes last. Since one person is working through this, I'll do the tasks in numeric order.

## Checkpoints (stop for review)

- **After Task 2:** the extension builds and loads in Chrome, and the scrubbed fixtures are ready. You review the fixtures before they're committed.
- **After Task 4:** placeholder widgets appear in the right places on all three page types, in both the fixtures and the dev hosts.
- **After Task 8:** all success criteria are checked, ready for release.
