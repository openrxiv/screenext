// Client for the Screening API's AI writing check (SPEC-screening-api.md).
// Maps the API's check objects and refusals onto the few states the widget
// shows. Page loads and polls read with batch status calls (SPEC-batch-status.md).
// `report_url` is never kept: check results drop it, and reportUrl()
// hands a fresh one straight to whoever opens it. It must not be stored or logged.
import { SignedOutError, type Auth } from './auth';
import { isMsid } from './msid';
import { SCREENING_API_URL } from './screening-config';

export const CHECK_NAME = 'pangram';
/** Most MSIDs one batch status call takes (SPEC-batch-status.md). */
export const STATUS_BATCH_SIZE = 100;
/** API calls in flight at once, across every tab (SPEC-batch-status.md → New Behavior 1). */
export const MAX_CONCURRENT_CALLS = 2;

export interface Verdict {
  prediction: string; // 'AI' | 'Mixed' | 'Human' today; shown as given
  headline: string;
  fractionAi: number;
  fractionAiAssisted: number;
  fractionHuman: number;
  wordsSent: number;
}

export type CheckState = 'done' | 'not_started' | 'in_progress' | 'failed';

export interface CheckResult {
  msid: string;
  state: CheckState;
  /** Only when `done`. */
  verdict?: Verdict;
  /** Only when `failed`: the API's code and its person-readable message. */
  failure?: { code: string; message: string };
}

/** Failure codes where starting the check again can't help. */
export const UNRETRYABLE_FAILURES: ReadonlySet<string> = new Set(['too_little_text', 'check_not_available']);

export type StartOutcome =
  | { kind: 'result'; result: CheckResult }
  /** 429 daily_limit_reached. `resetsAt` is ISO 8601, or null if the API didn't say. */
  | { kind: 'limited'; resetsAt: string | null }
  /** 404 manuscript_not_found / check_not_available, 400 invalid_msid: starting again won't help. */
  | { kind: 'refused'; code: string; message: string }
  /** 503, other 5xx, network: try again later. */
  | { kind: 'error'; message: string };

export interface ScreeningClient {
  /**
   * Current state for each MSID. MSIDs that couldn't be read (transient errors,
   * malformed answers) are absent. Throws SignedOutError if the person must sign in.
   */
  getResults(msids: string[]): Promise<Map<string, CheckResult>>;
  /** Start the check for one MSID. Only ever called from a click. Throws SignedOutError. */
  startCheck(msid: string): Promise<StartOutcome>;
  /**
   * A fresh report link for one MSID, from one status call, or null if there
   * is none. Only ever called from a click on View report. Never store it.
   * Throws SignedOutError.
   */
  reportUrl(msid: string): Promise<string | null>;
}

/** Accept only an https link on the Screening origin; the link itself is opaque and never altered. */
export function safeReportUrl(value: unknown, origin: string): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === origin ? value : null;
  } catch {
    return null;
  }
}

/** The authenticated fetch from lib/auth.ts. */
export type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

const fraction = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

function parseVerdict(v: unknown): Verdict | null {
  const o = v as Record<string, unknown> | null;
  if (typeof o !== 'object' || o === null) return null;
  if (typeof o.prediction !== 'string' || !o.prediction) return null;
  if (!fraction(o.fraction_ai) || !fraction(o.fraction_ai_assisted) || !fraction(o.fraction_human)) return null;
  return {
    prediction: o.prediction,
    headline: typeof o.headline === 'string' ? o.headline : '',
    fractionAi: o.fraction_ai,
    fractionAiAssisted: o.fraction_ai_assisted,
    fractionHuman: o.fraction_human,
    wordsSent: typeof o.words_sent === 'number' ? o.words_sent : 0,
  };
}

/** Validate an untrusted check object. Returns null if it is malformed or for another MSID. */
export function parseCheck(body: unknown, msid: string): CheckResult | null {
  const o = body as Record<string, unknown> | null;
  if (typeof o !== 'object' || o === null || o.msid !== msid) return null;
  switch (o.status) {
    case 'loading':
    case 'running':
      return { msid, state: 'in_progress' };
    case 'done': {
      const verdict = parseVerdict(o.verdict);
      return verdict ? { msid, state: 'done', verdict } : null;
    }
    case 'failed': {
      const e = o.error as { code?: unknown; message?: unknown } | null;
      return {
        msid,
        state: 'failed',
        failure: {
          code: typeof e?.code === 'string' ? e.code : 'check_failed',
          message: typeof e?.message === 'string' && e.message ? e.message : 'The check could not be completed.',
        },
      };
    }
    default:
      return null;
  }
}

async function errorOf(response: Response): Promise<{ code: string; message: string; resetsAt: string | null }> {
  const body = (await response.json().catch(() => null)) as { error?: Record<string, unknown> } | null;
  const e = body?.error ?? {};
  return {
    code: typeof e.code === 'string' ? e.code : `http_${response.status}`,
    message: typeof e.message === 'string' ? e.message : `HTTP ${response.status}`,
    resetsAt: typeof e.resets_at === 'string' ? e.resets_at : null,
  };
}

/** Runs tasks with at most `limit` in flight, across every caller of this limiter. */
function createLimiter(limit: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    while (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    active++;
    try {
      return await task();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

export function createScreeningClient(
  api: ApiFetch,
  { concurrency = MAX_CONCURRENT_CALLS, origin = new URL(SCREENING_API_URL).origin } = {},
): ScreeningClient {
  // One limit for the whole worker: loading batches and polls from every tab share it.
  const limit = createLimiter(concurrency);

  /** GET check/status. Null on network failure. Throws SignedOutError. */
  async function statusCall(msid: string): Promise<Response | null> {
    const query = new URLSearchParams({ msid, check_name: CHECK_NAME });
    try {
      return await api(`/api/v1/check/status?${query}`);
    } catch (error) {
      if (error instanceof SignedOutError) throw error;
      return null; // network: transient
    }
  }

  /**
   * One POST check/status/batch for up to STATUS_BATCH_SIZE MSIDs. Entries are
   * matched by position and must echo the MSID sent. Transient failures and
   * malformed answers give an empty list. Throws SignedOutError.
   */
  async function batchStatus(msids: string[]): Promise<CheckResult[]> {
    let response: Response;
    try {
      response = await api('/api/v1/check/status/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ check_name: CHECK_NAME, msids }),
      });
    } catch (error) {
      if (error instanceof SignedOutError) throw error;
      return []; // network: transient
    }
    if (response.status === 401) throw new SignedOutError();
    if (!response.ok) {
      const { code, message } = await errorOf(response);
      // The check is off or doesn't exist: the same for every manuscript, and retrying can't help.
      if (response.status === 404 && code === 'check_not_available') {
        return msids.map((msid) => ({ msid, state: 'failed', failure: { code, message } }));
      }
      return []; // 400, 429, 5xx: nothing to show or cache
    }
    const body = (await response.json().catch(() => null)) as { checks?: unknown } | null;
    const checks = body?.checks;
    if (!Array.isArray(checks) || checks.length !== msids.length) return [];
    return msids.flatMap((msid, i): CheckResult[] => {
      const entry = checks[i] as { msid?: unknown; status?: unknown } | null;
      if (entry?.status === 'not_started') return entry.msid === msid ? [{ msid, state: 'not_started' }] : [];
      const result = parseCheck(entry, msid); // null for invalid, mismatched or malformed entries
      return result ? [result] : [];
    });
  }

  return {
    async getResults(msids) {
      const unique = [...new Set(msids)].filter(isMsid);
      const chunks: string[][] = [];
      for (let i = 0; i < unique.length; i += STATUS_BATCH_SIZE) chunks.push(unique.slice(i, i + STATUS_BATCH_SIZE));
      const results = await Promise.all(chunks.map((chunk) => limit(() => batchStatus(chunk))));
      return new Map(results.flat().map((r) => [r.msid, r]));
    },

    async startCheck(msid) {
      if (!isMsid(msid)) return { kind: 'refused', code: 'invalid_msid', message: 'Not a manuscript id.' };
      let response: Response;
      try {
        response = await api('/api/v1/check/new', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ msid, check_name: CHECK_NAME }),
        });
      } catch (error) {
        if (error instanceof SignedOutError) throw error;
        return { kind: 'error', message: "Couldn't reach Screening." };
      }
      // 202 started, 409 already_processed: both carry the current check object.
      if (response.status === 202 || response.status === 409 || response.ok) {
        const result = parseCheck(await response.json().catch(() => null), msid);
        return result ? { kind: 'result', result } : { kind: 'error', message: 'Unexpected answer from Screening.' };
      }
      if (response.status === 401) throw new SignedOutError();
      const { code, message, resetsAt } = await errorOf(response);
      if (response.status === 429 && code === 'daily_limit_reached') return { kind: 'limited', resetsAt };
      if (response.status === 404 || response.status === 400) return { kind: 'refused', code, message };
      return { kind: 'error', message };
    },

    async reportUrl(msid) {
      if (!isMsid(msid)) return null;
      const response = await limit(() => statusCall(msid));
      if (!response) return null;
      if (response.status === 401) throw new SignedOutError();
      if (!response.ok) return null;
      const body = (await response.json().catch(() => null)) as { msid?: unknown; report_url?: unknown } | null;
      return body?.msid === msid ? safeReportUrl(body.report_url, origin) : null;
    },
  };
}

// --- Mock --------------------------------------------------------------------

/** Stable 32-bit hash so the mock gives each MSID the same story on every load. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A plausible verdict for an MSID; the three fractions add up to 1. */
export function mockVerdictFor(msid: string): Verdict {
  const h = hash(msid);
  const ai = (h % 41) / 100; // 0–0.40
  const assisted = ((h >>> 8) % 31) / 100; // 0–0.30
  const human = Math.round((1 - ai - assisted) * 100) / 100;
  const prediction = ai >= 0.3 ? 'AI' : ai + assisted >= 0.2 ? 'Mixed' : 'Human';
  const headline =
    prediction === 'AI'
      ? 'Substantial AI-written text detected'
      : prediction === 'Mixed'
        ? 'Some AI-assisted writing detected'
        : 'Mostly human-written';
  return { prediction, headline, fractionAi: ai, fractionAiAssisted: assisted, fractionHuman: human, wordsSent: 2000 };
}

/** The mock's starting state for an MSID: ~60% done, 25% not started, 10% in progress, 5% failed. */
export function mockInitialState(msid: string): CheckState {
  const bucket = (hash(msid) >>> 16) % 20;
  if (bucket < 12) return 'done';
  if (bucket < 17) return 'not_started';
  if (bucket < 19) return 'in_progress';
  return 'failed';
}

/**
 * Offline stand-in for the API (used when no client id is configured). Checks
 * that are in progress, or started through it, finish after `pollsToFinish`
 * status reads. State lives in memory, so it resets when the worker restarts.
 */
export function createMockScreeningClient({
  delayMs = 0,
  pollsToFinish = 3,
  auth,
}: {
  delayMs?: number;
  pollsToFinish?: number;
  /** When given, every call needs a signed-in person, as with the real API. */
  auth?: Pick<Auth, 'accessToken'>;
} = {}): ScreeningClient {
  const running = new Map<string, number>(); // msid → status reads left
  const finished = new Set<string>();
  const wait = async () => {
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    await auth?.accessToken(); // throws SignedOutError when signed out
  };

  const resultFor = (msid: string): CheckResult => {
    if (finished.has(msid)) return { msid, state: 'done', verdict: mockVerdictFor(msid) };
    const left = running.get(msid);
    if (left !== undefined) {
      if (left <= 1) {
        running.delete(msid);
        finished.add(msid);
        return { msid, state: 'done', verdict: mockVerdictFor(msid) };
      }
      running.set(msid, left - 1);
      return { msid, state: 'in_progress' };
    }
    switch (mockInitialState(msid)) {
      case 'done':
        return { msid, state: 'done', verdict: mockVerdictFor(msid) };
      case 'not_started':
        return { msid, state: 'not_started' };
      case 'in_progress':
        running.set(msid, pollsToFinish);
        return resultFor(msid);
      case 'failed':
        // Half can be retried, half can't, so both widget variants show up in dev.
        return hash(msid) % 2
          ? { msid, state: 'failed', failure: { code: 'too_little_text', message: 'Too little text to check.' } }
          : { msid, state: 'failed', failure: { code: 'check_failed', message: 'The check could not be completed.' } };
    }
  };

  return {
    async getResults(msids) {
      await wait();
      return new Map(msids.filter(isMsid).map((msid) => [msid, resultFor(msid)]));
    },
    async startCheck(msid) {
      await wait();
      if (!finished.has(msid) && !running.has(msid)) running.set(msid, pollsToFinish);
      return { kind: 'result', result: finished.has(msid) ? resultFor(msid) : { msid, state: 'in_progress' } };
    },
    async reportUrl() {
      await wait();
      return null; // offline: there is no report page
    },
  };
}
