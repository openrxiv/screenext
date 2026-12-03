// Contract for manuscript stats. Nothing is known about the real API yet, so
// these types, the mock client and the HTTP adapter define it for V1.
import { isMsid } from './msid';

export interface Metric {
  key: string; // e.g. 'ai_generated_confidence'
  label: string; // e.g. 'AI-generated'
  value: number; // 0–1 for percentages
  format: 'percent' | 'number' | 'text';
}

export interface ManuscriptStats {
  msid: string;
  metrics: Metric[];
}

export interface StatsClient {
  /** Stats for the MSIDs the API knows about. Unknown MSIDs are simply absent. */
  getStats(msids: string[]): Promise<Map<string, ManuscriptStats>>;
}

/** Stable 32-bit hash so the mock returns the same numbers on every load. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function mockStatsFor(msid: string): ManuscriptStats {
  return {
    msid,
    metrics: [
      {
        key: 'ai_generated_confidence',
        label: 'AI-generated',
        value: (hash(msid) % 1000) / 1000,
        format: 'percent',
      },
    ],
  };
}

/** Deterministic stand-in for the real API. `delayMs` simulates latency in dev. */
export function createMockStatsClient({ delayMs = 0 } = {}): StatsClient {
  return {
    async getStats(msids) {
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      return new Map(msids.map((msid) => [msid, mockStatsFor(msid)]));
    },
  };
}

const FORMATS: ReadonlySet<string> = new Set(['percent', 'number', 'text']);

function isMetric(value: unknown): value is Metric {
  const m = value as Partial<Metric> | null;
  return (
    typeof m === 'object' &&
    m !== null &&
    typeof m.key === 'string' &&
    typeof m.label === 'string' &&
    typeof m.value === 'number' &&
    Number.isFinite(m.value) &&
    typeof m.format === 'string' &&
    FORMATS.has(m.format)
  );
}

/** Validate an untrusted API payload, dropping anything malformed. */
export function parseStatsResponse(body: unknown): Map<string, ManuscriptStats> {
  const results = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) throw new Error('stats response has no results array');
  const out = new Map<string, ManuscriptStats>();
  for (const item of results as Array<Partial<ManuscriptStats>>) {
    if (!item || !isMsid(item.msid ?? null) || !Array.isArray(item.metrics)) continue;
    out.set(item.msid!, { msid: item.msid!, metrics: item.metrics.filter(isMetric) });
  }
  return out;
}

/**
 * Placeholder HTTP adapter: POST {baseUrl}/stats with {"msids": [...]},
 * expecting {"results": ManuscriptStats[]}. Rewrite once the real API exists.
 */
export function createHttpStatsClient(baseUrl: string, fetchFn: typeof fetch = fetch): StatsClient {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/stats`;
  return {
    async getStats(msids) {
      const response = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msids }),
      });
      if (!response.ok) throw new Error(`stats request failed: HTTP ${response.status}`);
      return parseStatsResponse(await response.json());
    },
  };
}

export const STATS_API_URL = import.meta.env.WXT_STATS_API_URL || '';

/** The HTTP client when WXT_STATS_API_URL is set, otherwise the mock. */
export function createStatsClient(apiUrl: string = STATS_API_URL): StatsClient {
  return apiUrl ? createHttpStatsClient(apiUrl) : createMockStatsClient({ delayMs: 400 });
}
