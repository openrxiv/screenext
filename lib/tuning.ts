// Every timing and size constant, in one place so they can be tuned once the
// real stats API's limits are known (SPEC.md → Open Questions).
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

/** Cached stats older than this are shown, then quietly refreshed. */
export const STALE_AFTER_MS = 60 * MINUTE;
/** Cached stats older than this are deleted on startup/install. */
export const EXPIRE_AFTER_MS = 30 * DAY;
/** How far ahead of the viewport widgets start loading, in viewport heights. */
export const LOOKAHEAD_VIEWPORTS = 2;
/** Maximum MSIDs per stats request. */
export const BATCH_SIZE = 50;
/** How long to collect wanted MSIDs before sending a (non-first) batch. */
export const BATCH_DEBOUNCE_MS = 100;
/** Maximum stats requests in flight at once. */
export const MAX_CONCURRENT_REQUESTS = 2;
/** A loading indicator appears only if a request takes longer than this. */
export const SPINNER_DELAY_MS = 300;
