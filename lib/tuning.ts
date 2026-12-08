// Every timing and size constant, in one place (SPEC.md → Behavior Details,
// SPEC-screening-api.md → New Behavior).
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;

/**
 * Cached `not_started` and `failed` results older than this are shown, then
 * quietly re-checked. `done` verdicts never change, so they never go stale;
 * `in_progress` is always re-checked (and then polled).
 */
export const PENDING_STALE_AFTER_MS = 5 * MINUTE;
/** Cached results older than this are deleted on startup/install. */
export const EXPIRE_AFTER_MS = 30 * DAY;
/** How far ahead of the viewport widgets start loading, in viewport heights. */
export const LOOKAHEAD_VIEWPORTS = 2;
/** Maximum MSIDs per fetchStats message (the client fans them out, 6 calls at a time). */
export const BATCH_SIZE = 50;
/** How long to collect wanted MSIDs before sending a (non-first) batch. */
export const BATCH_DEBOUNCE_MS = 100;
/** Maximum fetchStats messages in flight per page. */
export const MAX_CONCURRENT_REQUESTS = 2;
/** A loading indicator appears only if a request takes longer than this. */
export const SPINNER_DELAY_MS = 300;
/** Running checks are polled this often, and never faster (Screening API rules). */
export const POLL_INTERVAL_MS = 5 * SECOND;
/** Polling stops after this, showing "Taking longer than expected". */
export const POLL_GIVE_UP_MS = 10 * MINUTE;
