# Spec Delta: Batch status reads

Status: implemented (2026-12-16). Folded into [SPEC.md](SPEC.md) as V1.4. The batch endpoint is live, so there is no fallback to single status calls.

Source: Curvenote's *Screening API*, still labelled draft 0.4 but re-dated 9 December 2026, in `samples/screening-api.html` (gitignored). The new version adds `POST /api/v1/check/status/batch`, which answers our feedback items 1 and 2 (SPEC-screening-api.md → Feedback).

## Objective

Read where every manuscript on a page stands with one batch call per 100 MSIDs, instead of one `GET check/status` per MSID. This follows the API's new rule: "make one batch status call for the page, not a status call per manuscript". A 143-row quicklist goes from up to 143 calls on a first visit to 2.

## Current Behavior

See [SPEC.md](SPEC.md) → Behavior Details 4 (Batching) and Open Questions 1–2:
- The loader sends batches of up to 50 MSIDs as widgets come within 2 viewports of the screen, with 2 messages in flight per page.
- In the worker, `ScreeningClient.getResults` fans each batch out to one status call per MSID, at most 6 in flight across all tabs.
- `404 check_not_started` maps to Not checked. Polls go through the same path.

## What the API gives us (new)

| | `POST /api/v1/check/status/batch` |
|---|---|
| Body | `{"check_name": "pangram", "msids": [...]}`: 1 to 100 msids, body at most 8 KiB. Ours are 19 characters each, so 100 come to about 2.5 KiB. |
| Answer | `200 {"checks": [...]}`: one entry per msid, in the order sent |
| Entry | Exactly the check object `status` returns (`loading`/`running`/`done`/`failed`, with a fresh `report_url`), or `not_started` (every other field null), or `invalid` (`error.code: invalid_msid`) |
| Refusals | `400 invalid_request`, `401 token_expired`/`invalid_token`, `404 check_not_available` (for the whole call) |
| Cost | Starts nothing, fetches nothing new, uses none of the daily limit. Meant for every page load. |

## New Behavior

1. **The client reads in batches.**
   - `getResults(msids)` drops invalid and duplicate MSIDs, splits the rest into chunks of **100**, and makes one `POST check/status/batch` per chunk. At most **2 batch calls** are in flight across all tabs, down from 6 status calls.
   - The `ScreeningClient` interface doesn't change, so the stats service, cache, loader messages and widget are untouched by this item.
2. **Reading entries.**
   - Each entry is matched to the MSID sent at the same position, and is used only if its `msid` equals what we sent. We only send canonical MSIDs, which Screening echoes unchanged.
   - `loading`/`running`/`done`/`failed` are parsed by the existing `parseCheck`. `not_started` becomes Not checked. `invalid`, a mismatched entry or a malformed entry are left out of the map, as transient misses are now.
   - If `checks` is missing or the wrong length, the whole chunk is treated as a transient failure: nothing is cached and those widgets show "Stats unavailable".
   - `report_url` in entries is ignored and never kept, as now.
3. **Refusals.**
   - `401` → signed out, as now.
   - `404 check_not_available` → every MSID in the chunk is `failed` with that code, which can't be retried. That matches what a single status call gives now.
   - `400`, `429`, 5xx or no answer → the chunk is left out (transient, not cached).
4. **Polling uses the same path.** Each 5-second tick already sends one `fetchStats` with every MSID that is due. It now becomes one batch call instead of one call per running check. The interval and the 10-minute limit don't change.
5. **Loading stays visibility-driven** (decided 2026-12-16).
   - Some queues hold thousands of manuscripts, so the loader still reads only widgets within the lookahead (2 viewports) of the screen.
   - The loader's messages grow from 50 to **100** MSIDs (`BATCH_SIZE`), so each message is exactly one batch call.
   - The debounce, the 2 messages in flight per page, cache hits first, the de-dup within a page and the spinner delay don't change.
6. **Unchanged:**
   - `check/new` (start a check), still only from a click;
   - View report, still one `GET check/status` for that MSID on click, so the link is the freshest;
   - the cache rules, sign-in and the mock. The mock's `getResults` already takes a list.

## Success Criteria

1. **Client unit tests (injected `api`):**
   - 143 MSIDs → exactly 2 `POST /api/v1/check/status/batch` calls (100 + 43), each with `check_name: "pangram"` and the MSIDs in order, and no `GET check/status`;
   - duplicates and non-MSIDs are never sent;
   - entries map as in New Behavior 2, including `not_started`, `invalid` (left out), a position or msid mismatch (left out), and a wrong-length `checks` (chunk left out);
   - `404 check_not_available` gives `failed` for the whole chunk, `401` throws `SignedOutError`, and `400`/`429`/5xx/network failures leave the chunk out;
   - never more than 2 batch calls in flight;
   - no `report_url` appears in any result.
2. **Loader tests:** the existing visibility tests pass with messages of at most 100, cache hits are never requested, and a poll tick with 3 running checks sends one message.
3. **Unchanged:** `check/new` is called only from clicks (the existing tests still pass), the View report tests pass, and `pnpm compile` and `pnpm test` pass.
4. **Manual (dev host, real client ID):** a quicklist first visit shows one or two `status/batch` requests in DevTools and no `check/status` requests. A revisit within 5 minutes with only `done` rows makes none.

## Boundaries (deltas only)

- **Always:** one batch call per page chunk, never a status call per manuscript, except View report's single call on click.
- **Never:** send more than 100 MSIDs in one batch, or anything but canonical MSIDs and the check name; keep or log `report_url` from batch entries.

## Folding into SPEC.md afterwards

- **Behavior Details 4:** describe batch calls, in messages of up to 100.
- **Rejected alternatives:** fetching everything on load is still rejected, now because queues can hold thousands of manuscripts.
- **Success criterion 8:** batches of at most 100.
- **Open Questions 1–2:** remove.
- **SPEC-screening-api.md → Feedback 1–2:** mark as answered.
- **Assumption 3:** the API source date becomes 9 December.

## Decisions

1. **Loading:** keep visibility-driven loading, because queues can hold thousands of manuscripts. Only the batch size grows, to 100.
2. **Fallback:** none. The batch endpoint is live on `openrxiv-screening.curvenote.com` (confirmed 2026-12-16).
