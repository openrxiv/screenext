# screenext

A Chrome extension that brings openRxiv Screening (powered by Curvenote) into the bioRxiv and medRxiv submission tracking pages. On the queue, quicklist and view pages, it adds an **AI Check** line under each manuscript. The line shows the result of the AI writing check, offers a **Run AI check** button when there's no result yet, and links to the full report. You can turn on an **Open in Curvenote** button in the extension's options.

It runs only on the `/tracking/queue` and `/tracking/view` pages of `submit.biorxiv.org`, `submit.medrxiv.org` and their dev hosts. Results are read with each screener's own Screening account, which needs the **API Screener** role.

[SPEC.md](SPEC.md) is the source of truth for behaviour, placement, caching and boundaries.

## Install (testers)

1. Download the latest zip from this repo's **Releases** page and unzip it somewhere permanent.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose the unzipped folder.
3. Open a tracking page and click **Sign in to Screening** on any manuscript.

When a new release is out, the extension tells you: the toolbar icon shows **↑**, and the tracking pages show a small notice with a **Download** link. To update, unzip the new release over the old folder, then click **Reload** on `chrome://extensions`. Builds older than 0.0.4 don't check, so update those once by hand.

## Development

Requires Node 24 and pnpm. The pnpm version is pinned in `package.json`.

```
pnpm install
pnpm dev          # Chrome with the extension loaded, reloading on change
pnpm compile      # type check
pnpm test         # unit tests (Vitest + happy-dom)
pnpm build        # .output/chrome-mv3, for Load unpacked
pnpm zip          # .output/screenext-<version>-chrome.zip
```

Configuration is read at build time from `.env`, which is gitignored:

| Variable | Purpose |
|---|---|
| `WXT_SCREENING_CLIENT_ID` | OAuth client ID from the Screening admin (not a secret). Leave it unset to use the built-in mock client, which works offline. |
| `WXT_SCREENING_API_URL` | Defaults to `https://openrxiv-screening.curvenote.com` |
| `WXT_CLICKTHROUGH_URL_TEMPLATE` | Defaults to `https://openrxiv-screening.curvenote.com/screen/{id}` |

The extension ID is pinned to `fhcdhfcefdhfehmfgechbbnbhiechnio` by the manifest key, so sign-in works for every unpacked install.

## Releasing

```
pnpm release        # patch; or release:minor / release:major
```

This bumps the version, then commits, tags and pushes. The tag starts [the release workflow](.github/workflows/release.yml), which tests and builds the zip with the `WXT_SCREENING_CLIENT_ID` Actions variable and attaches the zip to a GitHub Release.

## Layout

```
entrypoints/   content script, background worker, options page
lib/           page locators, widget, loader, cache, Screening client, auth
tests/         unit tests and scrubbed page fixtures
scripts/       fixture generator (from samples/)
SPEC*.md       spec and the delta specs folded into it
tasks/         plans and task lists
```

## Keep out of git

- `samples/`: raw page captures containing personal data. Only `samples/.gitkeep` is tracked. Fixtures are generated from it with names, emails, ORCID iDs and institutions scrubbed.
- `keys/` and `*.pem`: the extension's private signing key.
- `.env`
