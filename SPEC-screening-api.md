# Spec Delta: Real Screening API (AI writing check)

Status: implemented (2026-12-08). Folded into [SPEC.md](SPEC.md) as V1.2 after a live check on a dev host with a real client ID, including one real scan. The draft was re-checked on 2026-12-08 and is unchanged (0.4).

Source: Curvenote's *Screening API*, draft 0.4 (8 December 2026), in `samples/screening-api.html` (gitignored). The draft can still change. Re-check it before building.

## Objective

Replace the mock stats with the real result of the AI writing check (run by Pangram), read from openRxiv Screening. Each person signs in with their own Screening account. The widget shows the check's verdict next to each manuscript, and says clearly when a manuscript hasn't been checked or the person isn't signed in.

## Current Behavior

See [SPEC.md](SPEC.md) → Behavior Details and Configuration:
- The stats come from a placeholder HTTP contract (`POST {WXT_STATS_API_URL}/stats` with `{msids}`) or the built-in mock. The widget shows "AI-generated: NN%".
- There are no credentials.
- Every result is cached for 1 h, then refreshed quietly.
- Batches of up to 50 MSIDs, 2 requests at a time.

## What the API gives us

| Need | API (draft 0.4) |
|---|---|
| Sign-in | OAuth 2.1 code flow with PKCE via `chrome.identity.launchWebAuthFlow`. Redirect to `https://<extension id>.chromiumapp.org/…`. No secret. A one-hour access token, plus a refresh token that lasts a day and can be used once. The person needs the **API Screener** role. |
| Result | `GET /api/v1/check/status?msid=…&check_name=pangram`, **one MSID per call**. `404 check_not_started` if no check has been run. |
| Verdict | `prediction` (`AI` / `Mixed` / `Human`), `headline`, `fraction_ai`, `fraction_ai_assisted`, `fraction_human`, `words_sent`. Once a check is `done` its verdict never changes. |
| States | `loading`, `running`, `done`, `failed` (`error.code`, e.g. `too_little_text`) |
| Report | `report_url`: one hour, no sign-in, contains unpublished text, must never be stored or logged |
| Starting a check | `POST /api/v1/check/new` costs a scan and counts against a daily limit. `409` if one already exists. |
| Polling | `check/status` every 5 s or slower until `done`/`failed`. Stop after 10 min. |

## New Behavior

1. **Status first, then a button to start.**
   - The extension first reads `check/status` for the papers in view.
   - If a paper has no result (`check_not_started`), its widget shows a **"Run AI check"** button. Clicking it calls `POST /api/v1/check/new` for that one MSID, then polls (item 7).
   - **A check is started only by a click on that button, never automatically.** Each start costs a scan and counts against the daily limit.
   - Answers to the start call:
     - `202`: started; poll.
     - `409 already_processed`: someone else started it; use the state in the answer.
     - `429 daily_limit_reached`: "Daily limit reached". The button stays disabled until `resets_at`.
     - `404 manuscript_not_found` / `check_not_available`: show the API's message.
     - `503 archive_unavailable`, 5xx or no answer: "Couldn't start, try again", and the button comes back.
   - A `failed` check shows its message, plus a "Run again" button, unless the code is `too_little_text`, since retrying can't change that.
2. **Sign-in.**
   - Each person signs in once with their Screening email code, in Chrome's sign-in window.
   - The worker keeps the access token in `storage.session` and the refresh token in `storage.local` under `auth:*` keys. The stats cache's pruning only touches `stats:*` keys, so it never deletes the refresh token.
   - Renewal goes through one place, one request at a time: refresh first, then a silent `launchWebAuthFlow({interactive: false})`, and only then is the person asked to sign in.
   - Tokens never leave the background worker.
3. **Where people sign in.**
   - **Signed out:** each widget shows "Sign in to Screening". Clicking it asks the worker to open the sign-in window. The click is the user action the API asks for.
   - **Options page:** gets an account line ("Signed in" / "Not signed in") with Sign in and Sign out buttons, next to the click-through checkbox.
   - Signing in anywhere reloads the signed-out widgets in every open tab.
4. **What the widget shows.**
   - **Done:** **"AI writing: Mixed · 12% AI · 21% AI-assisted"**, with the `headline` as hover text.
   - **Not checked** (`check_not_started`): "Not checked", with a **Run AI check** button.
   - **`loading` / `running`:** "Check in progress" with the spinner. After 10 minutes of polling: "Taking longer than expected".
   - **`failed`:** the API's short message, e.g. "Too little text", with a **Run again** button where retrying can help.
   - **Signed out:** "Sign in to Screening".
   - **API or network error:** "Stats unavailable", as now.
   - The placeholder keeps the same layout, so nothing shifts when results arrive.
5. **One call per MSID.**
   - The loader still batches by visibility, but the client fans each batch out to one status call per MSID, with up to **6 calls in flight** (was 2 batched requests).
   - The client still takes a list of MSIDs, so if Curvenote adds a batch status read, only one file changes.
6. **Cache.**
   - `done` verdicts never change, so they are cached and **never refreshed**. They expire after 30 days to bound storage, as now.
   - `not_started` and `failed` are cached but go stale after **5 minutes**. They show at once and are refreshed quietly when visible.
   - `loading` and `running` are cached so a revisit shows them at once, but they are always polled again when visible.
   - Signed-out answers and errors are never cached.
   - `report_url` is never stored.
7. **Polling, as the API asks.**
   - Any paper in view whose check is `loading` or `running` is polled with `check/status`. That covers checks we started and ones someone else started.
   - Polling is every **5 seconds**, never faster, and stops at `done` or `failed`.
   - After **10 minutes**, polling stops and the widget shows "Taking longer than expected". The check carries on in Screening, and the next visit picks it up.
   - Each poll tick sends one `fetchStats` for every MSID due, which the client fans out (item 5).
   - Polling stops when the page is closed or the content script is unloaded.
8. **Click-through link unchanged.** It still goes to `/screen/{MSID}` (the screener's own sign-in view). `report_url` isn't used in this version.
9. **Mock kept.** With no client ID configured, the extension uses a mock client that returns realistic check objects in every state. Development and tests stay offline.

## Configuration changes

| Var | Purpose | Default |
|---|---|---|
| `WXT_SCREENING_API_URL` (replaces `WXT_STATS_API_URL`) | API base URL. `host_permissions` is built from it. | `https://openrxiv-screening.curvenote.com` |
| `WXT_SCREENING_CLIENT_ID` | OAuth client ID from the Screening admin. Not a secret. | unset, which means the mock is used |

**Admin setup (outside the repo):**
- Add extension ID `fhcdhfcefdhfehmfgechbbnbhiechnio` to our API client.
- Give each tester the API Screener role.

## Success Criteria

1. **Permissions:** exactly `storage`, `declarativeContent` and `identity`. `host_permissions` is the Screening origin only.
2. **Sign-in:** a signed-out widget shows "Sign in to Screening". Clicking it opens Screening's sign-in window. After signing in, widgets in every open tab load without a page reload.
3. **Renewal (auth unit tests with injected `fetch`, identity and storage):**
   - an expired access token is refreshed once, and the call is repeated once;
   - two calls that need renewal at the same time share one refresh;
   - `invalid_grant` falls back to a silent sign-in, then to signed out;
   - `401 invalid_token` clears the tokens.
4. **Tokens stay private:** tokens are never sent to content scripts, written to `stats:*` entries, or logged. `report_url` is never stored.
5. **State mapping (client unit tests):** `done` → verdict, `check_not_started` → Not checked, `loading`/`running` → In progress, `failed` → message. 401, 429, 5xx and network errors → error, not cached.
6. **Display:** the widget renders "AI writing: Mixed · 12% AI · 21% AI-assisted", with the headline on hover. Each state has the label from New Behavior 4.
7. **Load:** a first visit to a 143-row quicklist makes at most 6 status calls at a time, only for visible rows plus the lookahead.
8. **Cache:** a revisit makes zero calls for `done` manuscripts at any age under 30 days. `not_started` and `failed` are re-checked after 5 minutes; `loading`/`running` are polled whenever visible.
9. **Starting checks:**
   - `/api/v1/check/new` is called only from a click on Run AI check or Run again, for exactly that MSID. Tests cover that loading, polling and revisits never call it.
   - 202 and 409 lead to polling. 429 disables the button until `resets_at`. Other errors show a message.
10. **Polling (loader tests with fake timers):**
    - in-progress MSIDs are polled every 5 s and no faster;
    - polling stops at `done` or `failed`;
    - after 10 min the widget shows "Taking longer than expected" and polling stops;
    - `dispose()` stops all polling.
11. **Unchanged:** placement, the click-through setting, the toolbar icon, the extension ID, and pages other than the 8 tracking pages.
12. `pnpm compile` and `pnpm test` pass, and the extension is checked manually on a dev host with a real client ID and an API Screener account.

## Boundaries (deltas only)

- **Approved with this change (2026-12-08):** the new `identity` permission, which the sign-in flow needs.
- **Always:** keep tokens in the background worker only; renew from one place; treat tokens and report links as opaque.
- **Never:** ship a client secret or use `POST /api/v1/auth`; call `check/new` except from a click on that manuscript's button; poll faster than every 5 s; store, log or forward `report_url`; send anything but MSIDs and tokens to Screening.

## Feedback for Curvenote (their open questions)

1. **Batch status read** of up to 50 MSIDs in one call. *Answered in the 9 December draft (`check/status/batch`, up to 100); see SPEC-batch-status.md.* A 143-row quicklist would otherwise mean 143 calls on a first visit.
2. Answer **`200` with `status: "not_started"`** instead of `404 check_not_started`. It's a normal state for us, and it would fit a batch answer. *Answered: batch entries use `status: "not_started"`.*
3. Chrome only for now. Each person being invited and given the API Screener role is fine for our few testers.
4. The verdict is enough for the widget. Please keep `/screen/{MSID}` stable for signed-in screeners.
5. **A token revoke endpoint** (e.g. RFC 7009 `/oauth/revoke`). Sign-out is local today, so a refresh token already issued stays valid until it expires within a day. Also, a silent `launchWebAuthFlow` succeeds while the browser's Screening session is live, so the extension had to add its own "signed out on purpose" flag.

## Out of Scope (Deferred)

- Opening `report_url` ("View full report").
