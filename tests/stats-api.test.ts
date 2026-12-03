import { describe, expect, it, vi } from 'vitest';
import {
  createHttpStatsClient,
  createMockStatsClient,
  createStatsClient,
  mockStatsFor,
  parseStatsResponse,
} from '../lib/stats-api';

const A = 'BIORXIV/2017/008680';
const B = 'MEDRXIV/2026/123456';

describe('mock stats client', () => {
  it('returns one deterministic AI-generated percentage per MSID', async () => {
    const stats = await createMockStatsClient().getStats([A, B]);
    expect([...stats.keys()]).toEqual([A, B]);
    const metric = stats.get(A)!.metrics[0]!;
    expect(metric).toMatchObject({ key: 'ai_generated_confidence', label: 'AI-generated', format: 'percent' });
    expect(metric.value).toBeGreaterThanOrEqual(0);
    expect(metric.value).toBeLessThan(1);
    expect(mockStatsFor(A)).toEqual(stats.get(A));
  });

  it('is the default when no API URL is configured', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    void createStatsClient('').getStats([A]);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('parseStatsResponse', () => {
  it('keeps valid entries and drops malformed ones', () => {
    const parsed = parseStatsResponse({
      results: [
        mockStatsFor(A),
        { msid: 'not-an-msid', metrics: [] },
        { msid: B, metrics: [{ key: 'k', label: 'L', value: 'high', format: 'percent' }, mockStatsFor(B).metrics[0]] },
        null,
      ],
    });
    expect([...parsed.keys()]).toEqual([A, B]);
    expect(parsed.get(B)!.metrics).toEqual(mockStatsFor(B).metrics);
  });

  it('rejects a body without a results array', () => {
    expect(() => parseStatsResponse({})).toThrow();
    expect(() => parseStatsResponse(null)).toThrow();
  });
});

describe('HTTP stats client', () => {
  it('POSTs only the MSIDs to {base}/stats and parses the reply', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => Response.json({ results: [mockStatsFor(A)] }));
    const stats = await createHttpStatsClient('https://api.test/v1/', fetchFn).getStats([A]);
    expect(fetchFn).toHaveBeenCalledOnce();
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://api.test/v1/stats');
    expect(init!.method).toBe('POST');
    expect(JSON.parse(init!.body as string)).toEqual({ msids: [A] });
    expect(stats.get(A)).toEqual(mockStatsFor(A));
  });

  it('throws on an HTTP error', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response('nope', { status: 503 }));
    await expect(createHttpStatsClient('https://api.test', fetchFn).getStats([A])).rejects.toThrow('503');
  });
});
