# Spec Delta: Toolbar icon lit only on tracking pages

Status: implemented (2026-12-07). Folded into SPEC.md as V1.1.

## Objective

Make it clear when screenext is working. The toolbar icon should be in full colour only on the pages the extension works on, and greyed out everywhere else. This is MV3's replacement for the old `page_action`.

## Current Behavior

[SPEC.md](SPEC.md) → Objective and success criterion 6: the manifest has no `action`. Chrome shows a generic icon that looks the same on every site.

## New Behavior

- The manifest declares an `action` with a title but **no popup**. Clicking the icon does nothing. The setting is still reachable only from the options page.
- On install and update, the background worker:
  - turns the action off globally;
  - registers one `declarativeContent` rule: `ShowAction` when the page URL is https, its host is in `HOSTS`, and its path starts with `/tracking/queue` or `/tracking/view`.

  The same `disable()` runs on browser startup.
- The rule's URL filters are built from `HOSTS` and `TRACKING_PATHS` (`lib/page-icon.ts`), so they can't drift from the content script's matches.
- Chrome doesn't let an extension hide its icon. Pinning is the user's choice, so "inactive" means greyed out.
- **Icons**, requested 2026-12-07: a rounded square with a white "S".
  - On tracking pages the icon is green (`#2e7d32`), set by the same rule's `SetIcon` action. Chrome accepts only `imageData` there, so the worker decodes `public/action/green-{16,32}.png` at install.
  - Everywhere else it is light grey (`#e3e3e3`), from `public/action/grey-{16,32}.png`, the manifest's `default_icon`. Chrome dims disabled icons further.
  - `public/icon/{16,32,48,128}.png` (green) is the extension icon on `chrome://extensions`.
  - If the green image fails to load, the rule still enables the icon on tracking pages, just without the colour change.

## Success Criteria

1. The manifest has `action` without `default_popup`, and `permissions` is exactly `['storage', 'declarativeContent']`. `declarativeContent` adds no install warning.
2. `buildPageUrlFilters()` covers exactly the 8 pages in `buildMatchPatterns()` (`tests/page-icon.test.ts`).
3. Manual check, with the icon pinned: it is green on a queue, quicklist or view page on a dev host, and light grey on other pages of that host and on other sites. Clicking it does nothing. Confirmed on the dev host on 2026-12-03 (enabled and greyed out) and 2026-12-07 (colours).
4. Unchanged: everything else in SPEC.md, including no popup and the setting being reachable only from the options page.

## Boundaries

- Adds the `declarativeContent` permission, approved 2026-12-03. Every other boundary is inherited from SPEC.md.
- Clicking the icon must not open the options page or anything else, unless this is decided later.

## Later change

[SPEC-update-check.md](SPEC-update-check.md) (2026-12-17): while a newer release is waiting, the icon is enabled on every page, shows a ↑ badge, and a click opens that release's page. With no update waiting, everything above still holds.
