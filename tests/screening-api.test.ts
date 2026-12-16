import { describe, expect, it, vi } from 'vitest';
import { SignedOutError } from '../lib/auth';
import {
  CHECK_NAME,
  createMockScreeningClient,
  createScreeningClient,
  mockInitialState,
  parseCheck,
  type ApiFetch,
} from '../lib/screening-api';

const A = 'BIORXIV/2026/000000';
const B = 'MEDRXIV/2026/123456';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Example payloads from the Screening API draft 0.4.
const running = (msid = A) => ({
  msid,
  check_name: 'pangram',
  status: 'running',
  started_at: '2026-12-07T14:02:11Z',
  finished_at: null,
  verdict: null,
  error: null,
  report_url: 'https://openrxiv-screening.curvenote.com/report?t=REPORT_TOKEN',
  report_url_expires_at: '2026-12-07T15:02:11Z',
});
const done = (msid = A) => ({
  ...running(msid),
  status: 'done',
  finished_at: '2026-12-07T14:02:58Z',
  verdict: {
    prediction: 'Mixed',
    headline: 'Some AI-assisted writing detected',
    fraction_ai: 0.12,
    fraction_ai_assisted: 0.21,
    fraction_human: 0.67,
    words_sent: 2000,
  },
});
const failed = (code: string, message: string) => ({ ...running(), status: 'failed', error: { code, message } });
const refusal = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  json(status, { error: { code, message: `msg ${code}`, ...extra } });

const VERDICT = {
  prediction: 'Mixed',
  headline: 'Some AI-assisted writing detected',
  fractionAi: 0.12,
  fractionAiAssisted: 0.21,
  fractionHuman: 0.67,
  wordsSent: 2000,
};

describe('parseCheck', () => {
  it('maps every API state', () => {
    expect(parseCheck(done(), A)).toEqual({ msid: A, state: 'done', verdict: VERDICT });
    expect(parseCheck(running(), A)).toEqual({ msid: A, state: 'in_progress' });
    expect(parseCheck({ ...running(), status: 'loading' }, A)).toEqual({ msid: A, state: 'in_progress' });
    expect(parseCheck(failed('too_little_text', 'Too little text.'), A)).toEqual({
      msid: A,
      state: 'failed',
      failure: { code: 'too_little_text', message: 'Too little text.' },
    });
  });

  it('never keeps report_url', () => {
    expect(JSON.stringify(parseCheck(done(), A))).not.toContain('report');
    expect(JSON.stringify(parseCheck(running(), A))).not.toContain('report');
  });

  it('rejects malformed answers and answers for another manuscript', () => {
    expect(parseCheck(done(B), A)).toBeNull();
    expect(parseCheck({ ...done(), verdict: null }, A)).toBeNull();
    expect(parseCheck({ ...done(), verdict: { ...done().verdict, fraction_ai: 7 } }, A)).toBeNull();
    expect(parseCheck({ ...running(), status: 'exploded' }, A)).toBeNull();
    expect(parseCheck(null, A)).toBeNull();
  });

  it('ignores unknown fields', () => {
    expect(parseCheck({ ...done(), shiny_new_field: 1, verdict: { ...done().verdict, extra: true } }, A)).toEqual({
      msid: A,
      state: 'done',
      verdict: VERDICT,
    });
  });
});

function fakeApi(handler: (path: string, init?: RequestInit) => Response | Promise<Response>) {
  return vi.fn<ApiFetch>(async (path, init) => handler(path, init));
}

// Batch entries as draft 0.4 (9 Dec) gives them.
const notStarted = (msid: string) => ({
  msid,
  check_name: 'pangram',
  status: 'not_started',
  started_at: null,
  finished_at: null,
  verdict: null,
  error: null,
  report_url: null,
  report_url_expires_at: null,
});
const invalid = (msid: string) => ({
  ...notStarted(msid),
  status: 'invalid',
  error: { code: 'invalid_msid', message: "The msid isn't one Screening recognizes." },
});
const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `BIORXIV/2026/${String(from + i).padStart(6, '0')}`);
const sent = (init?: RequestInit) => JSON.parse(String(init?.body)) as { check_name: string; msids: string[] };
/** Answers every batch with `entry(msid)` for each MSID sent, in order. */
const batchApi = (entry: (msid: string) => unknown = done) =>
  fakeApi((_path, init) => json(200, { checks: sent(init).msids.map(entry) }));

describe('getResults', () => {
  it('posts one batch status call with check_name and the MSIDs in order', async () => {
    const api = batchApi();
    await createScreeningClient(api).getResults([A, B]);
    expect(api).toHaveBeenCalledTimes(1);
    const [path, init] = api.mock.calls[0]!;
    expect(path).toBe('/api/v1/check/status/batch');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(sent(init)).toEqual({ check_name: CHECK_NAME, msids: [A, B] });
  });

  it('splits 143 MSIDs into calls of 100 and 43, de-duplicates, and skips non-MSIDs', async () => {
    const api = batchApi();
    const msids = ids(143);
    const results = await createScreeningClient(api).getResults([...msids, msids[0]!, 'not-an-msid']);
    expect(api.mock.calls.map(([, init]) => sent(init).msids)).toEqual([msids.slice(0, 100), msids.slice(100)]);
    expect(results.size).toBe(143);
    expect(api.mock.calls.every(([path]) => path === '/api/v1/check/status/batch')).toBe(true);
  });

  it('maps entries: done, in progress, failed, not started; leaves out invalid, mismatched and malformed ones', async () => {
    const [d, r, f, n, i, m, x] = ids(7);
    const entries: Record<string, unknown> = {
      [d!]: done(d),
      [r!]: { ...running(r), status: 'loading' },
      [f!]: { ...failed('too_little_text', 'Too little text.'), msid: f },
      [n!]: notStarted(n!),
      [i!]: invalid(i!),
      [m!]: done(B), // for another manuscript
      [x!]: { ...done(x), verdict: null }, // done without a verdict
    };
    const results = await createScreeningClient(batchApi((msid) => entries[msid])).getResults(Object.keys(entries));
    expect([...results.keys()]).toEqual([d, r, f, n]);
    expect(results.get(d!)).toMatchObject({ state: 'done', verdict: VERDICT });
    expect(results.get(r!)).toEqual({ msid: r, state: 'in_progress' });
    expect(results.get(f!)).toMatchObject({ state: 'failed', failure: { code: 'too_little_text' } });
    expect(results.get(n!)).toEqual({ msid: n, state: 'not_started' });
  });

  it('matches entries by position: a not_started entry for another MSID is left out', async () => {
    const api = fakeApi(() => json(200, { checks: [notStarted(B), done(B)] }));
    const results = await createScreeningClient(api).getResults([A, B]);
    expect([...results.keys()]).toEqual([B]);
  });

  it('leaves out the whole call when checks is missing or the wrong length', async () => {
    for (const body of [{}, { checks: [done(A)] }, { checks: 'nope' }, null]) {
      const results = await createScreeningClient(fakeApi(() => json(200, body))).getResults([A, B]);
      expect(results.size).toBe(0);
    }
    const html = await createScreeningClient(fakeApi(() => new Response('<html>oops</html>', { status: 200 }))).getResults([A]);
    expect(html.size).toBe(0);
  });

  it('marks every MSID failed when the check is not available, and leaves out transient refusals', async () => {
    const off = await createScreeningClient(fakeApi(() => refusal(404, 'check_not_available'))).getResults([A, B]);
    expect([...off.values()]).toEqual([
      { msid: A, state: 'failed', failure: { code: 'check_not_available', message: 'msg check_not_available' } },
      { msid: B, state: 'failed', failure: { code: 'check_not_available', message: 'msg check_not_available' } },
    ]);
    for (const answer of [() => refusal(400, 'invalid_request'), () => refusal(429, 'too_many_requests'), () => refusal(503, 'oops')]) {
      expect((await createScreeningClient(fakeApi(answer)).getResults([A])).size).toBe(0);
    }
  });

  it('leaves out a chunk whose call fails on the network, keeping the others', async () => {
    let call = 0;
    const api = fakeApi((_path, init) => {
      if (call++ === 0) throw new TypeError('Failed to fetch');
      return json(200, { checks: sent(init).msids.map(done) });
    });
    const results = await createScreeningClient(api).getResults(ids(150));
    expect(results.size).toBe(50);
  });

  it('throws SignedOutError when auth has no token, or the API still says 401', async () => {
    await expect(
      createScreeningClient(fakeApi(() => Promise.reject(new SignedOutError()))).getResults([A]),
    ).rejects.toBeInstanceOf(SignedOutError);
    await expect(createScreeningClient(fakeApi(() => refusal(401, 'invalid_token'))).getResults([A])).rejects.toBeInstanceOf(
      SignedOutError,
    );
  });

  it('keeps at most 2 calls in flight, shared across overlapping requests (loading and polling, every tab)', async () => {
    let inFlight = 0;
    let peak = 0;
    const api = fakeApi(async (_path, init) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      return json(200, { checks: sent(init).msids.map(done) });
    });
    const client = createScreeningClient(api);
    const [a, b, c] = await Promise.all([client.getResults(ids(250)), client.getResults(ids(10, 1000)), client.getResults(ids(10, 2000))]);
    expect(a.size + b.size + c.size).toBe(270);
    expect(api).toHaveBeenCalledTimes(5);
    expect(peak).toBe(2);
  });

  it('never starts a check, and never keeps report_url', async () => {
    const api = batchApi((msid) => (msid === B ? notStarted(B) : running(msid)));
    const results = await createScreeningClient(api).getResults([A, B]);
    for (const [path] of api.mock.calls) expect(path).not.toContain('/check/new');
    expect(JSON.stringify([...results.values()])).not.toContain('report');
  });
});

describe('startCheck', () => {
  it('posts msid and check_name as JSON to check/new', async () => {
    const api = fakeApi(() => json(202, running()));
    const outcome = await createScreeningClient(api).startCheck(A);
    expect(outcome).toEqual({ kind: 'result', result: { msid: A, state: 'in_progress' } });
    const [path, init] = api.mock.calls[0]!;
    expect(path).toBe('/api/v1/check/new');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({ msid: A, check_name: 'pangram' });
    expect(String(init?.body).length).toBeLessThan(4096);
  });

  it('treats 409 already_processed as the current state', async () => {
    const api = fakeApi(() => json(409, { ...done(), code: 'already_processed' }));
    expect(await createScreeningClient(api).startCheck(A)).toEqual({ kind: 'result', result: { msid: A, state: 'done', verdict: VERDICT } });
  });

  it('maps refusals', async () => {
    const start = (res: Response) => createScreeningClient(fakeApi(() => res)).startCheck(A);
    expect(await start(refusal(429, 'daily_limit_reached', { resets_at: '2026-12-09T00:00:00Z' }))).toEqual({
      kind: 'limited',
      resetsAt: '2026-12-09T00:00:00Z',
    });
    expect(await start(refusal(404, 'manuscript_not_found'))).toEqual({
      kind: 'refused',
      code: 'manuscript_not_found',
      message: 'msg manuscript_not_found',
    });
    expect(await start(refusal(404, 'check_not_available'))).toMatchObject({ kind: 'refused', code: 'check_not_available' });
    expect(await start(refusal(503, 'archive_unavailable'))).toEqual({ kind: 'error', message: 'msg archive_unavailable' });
    expect(await start(new Response('', { status: 502 }))).toEqual({ kind: 'error', message: 'HTTP 502' });
    await expect(start(refusal(401, 'invalid_token'))).rejects.toBeInstanceOf(SignedOutError);
  });

  it('reports a network failure as a retryable error', async () => {
    const api = fakeApi(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await createScreeningClient(api).startCheck(A)).toEqual({ kind: 'error', message: "Couldn't reach Screening." });
  });

  it('refuses a non-MSID without calling the API', async () => {
    const api = fakeApi(() => json(202, running()));
    expect(await createScreeningClient(api).startCheck('nope')).toMatchObject({ kind: 'refused' });
    expect(api).not.toHaveBeenCalled();
  });
});

describe('reportUrl', () => {
  const LINK = 'https://openrxiv-screening.curvenote.com/report?t=REPORT_TOKEN';

  it('returns the fresh link from one status call, unaltered', async () => {
    const api = fakeApi(() => json(200, done()));
    expect(await createScreeningClient(api).reportUrl(A)).toBe(LINK);
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0]![0]).toBe(`/api/v1/check/status?msid=${encodeURIComponent(A)}&check_name=${CHECK_NAME}`);
  });

  it.each([
    ['another origin', 'https://evil.example/report?t=x'],
    ['plain http', 'http://openrxiv-screening.curvenote.com/report?t=x'],
    ['a javascript: URL', 'javascript:alert(1)'],
    ['not a string', 42],
  ])('rejects %s', async (_, link) => {
    const api = fakeApi(() => json(200, { ...done(), report_url: link }));
    expect(await createScreeningClient(api).reportUrl(A)).toBeNull();
  });

  it('is null for another MSID, a refusal or a network failure, and throws when signed out', async () => {
    expect(await createScreeningClient(fakeApi(() => json(200, done(B)))).reportUrl(A)).toBeNull();
    expect(await createScreeningClient(fakeApi(() => refusal(404, 'check_not_started'))).reportUrl(A)).toBeNull();
    expect(await createScreeningClient(fakeApi(() => Promise.reject(new TypeError('offline')))).reportUrl(A)).toBeNull();
    await expect(createScreeningClient(fakeApi(() => refusal(401, 'invalid_token'))).reportUrl(A)).rejects.toBeInstanceOf(SignedOutError);
    const api = fakeApi(() => json(200, done()));
    expect(await createScreeningClient(api).reportUrl('nope')).toBeNull();
    expect(api).not.toHaveBeenCalled();
  });

  it('the mock has no report', async () => {
    expect(await createMockScreeningClient().reportUrl(A)).toBeNull();
  });
});

describe('mock client', () => {
  const sample = Array.from({ length: 400 }, (_, i) => `BIORXIV/2026/${String(i).padStart(6, '0')}`);

  it('produces every state, mostly done', () => {
    const counts = { done: 0, not_started: 0, in_progress: 0, failed: 0 };
    for (const m of sample) counts[mockInitialState(m)]++;
    expect(counts.done).toBeGreaterThan(200);
    expect(counts.not_started).toBeGreaterThan(50);
    expect(counts.in_progress).toBeGreaterThan(10);
    expect(counts.failed).toBeGreaterThan(5);
  });

  it('gives valid verdicts whose fractions sum to 1', async () => {
    const results = await createMockScreeningClient().getResults(sample);
    for (const r of results.values()) {
      if (r.state !== 'done') continue;
      const v = r.verdict!;
      expect(['AI', 'Mixed', 'Human']).toContain(v.prediction);
      expect(v.fractionAi + v.fractionAiAssisted + v.fractionHuman).toBeCloseTo(1, 5);
    }
  });

  it('finishes a started check after the configured number of polls', async () => {
    const msid = sample.find((m) => mockInitialState(m) === 'not_started')!;
    const client = createMockScreeningClient({ pollsToFinish: 3 });
    expect((await client.getResults([msid])).get(msid)!.state).toBe('not_started');
    expect(await client.startCheck(msid)).toEqual({ kind: 'result', result: { msid, state: 'in_progress' } });
    const states = [];
    for (let i = 0; i < 3; i++) states.push((await client.getResults([msid])).get(msid)!.state);
    expect(states).toEqual(['in_progress', 'in_progress', 'done']);
    expect((await client.getResults([msid])).get(msid)!.state).toBe('done');
  });
});
