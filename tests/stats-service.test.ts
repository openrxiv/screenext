import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { SignedOutError } from '../lib/auth';
import { isScreenextRequest } from '../lib/messages';
import { mockVerdictFor, type CheckResult, type ScreeningClient, type StartOutcome } from '../lib/screening-api';
import { createStatsCache } from '../lib/stats-cache';
import { handleStatsRequest, type StatsServiceDeps } from '../lib/stats-service';

const A = 'BIORXIV/2017/008680';
const B = 'MEDRXIV/2026/123456';
const done = (msid: string): CheckResult => ({ msid, state: 'done', verdict: mockVerdictFor(msid) });

function setup({
  getResults = async (msids: string[]) => new Map(msids.map((m) => [m, done(m)])),
  startCheck = async (msid: string): Promise<StartOutcome> => ({ kind: 'result', result: { msid, state: 'in_progress' } }),
}: Partial<ScreeningClient> = {}) {
  const client = { getResults: vi.fn(getResults), startCheck: vi.fn(startCheck) };
  const auth = { signIn: vi.fn(async () => 'token'), signOut: vi.fn(async () => {}), isSignedIn: vi.fn(async () => true) };
  const deps: StatsServiceDeps = { client, cache: createStatsCache(), auth, now: () => 5000 };
  return { deps, client, auth };
}

describe('handleStatsRequest', () => {
  beforeEach(() => fakeBrowser.reset());

  it('fetches, caches and returns results', async () => {
    const { deps, client } = setup();
    const res = await handleStatsRequest({ type: 'screenext:fetchStats', msids: [A, B] }, deps);
    expect(res).toEqual({ ok: true, results: { [A]: done(A), [B]: done(B) }, fetchedAt: 5000 });
    expect(client.getResults).toHaveBeenCalledWith([A, B]);

    const cached = await handleStatsRequest({ type: 'screenext:getCached', msids: [A, B] }, deps);
    expect(cached.entries[A]).toEqual({ result: done(A), fetchedAt: 5000 });
    expect(Object.keys(cached.entries)).toEqual([A, B]);
  });

  it('only sends valid, de-duplicated MSIDs to the API', async () => {
    const { deps, client } = setup();
    await handleStatsRequest({ type: 'screenext:fetchStats', msids: [A, A, 'javascript:alert(1)', 'BIORXIV/1/2'] }, deps);
    expect(client.getResults).toHaveBeenCalledWith([A]);
  });

  it('reports signed out, and caches nothing', async () => {
    const { deps } = setup({ getResults: () => Promise.reject(new SignedOutError()) });
    expect(await handleStatsRequest({ type: 'screenext:fetchStats', msids: [A] }, deps)).toEqual({ ok: false, error: 'signed_out' });
    expect((await handleStatsRequest({ type: 'screenext:getCached', msids: [A] }, deps)).entries).toEqual({});
  });

  it('reports other failures without caching', async () => {
    const { deps } = setup({ getResults: () => Promise.reject(new Error('network down')) });
    expect(await handleStatsRequest({ type: 'screenext:fetchStats', msids: [A] }, deps)).toEqual({ ok: false, error: 'network down' });
    expect((await handleStatsRequest({ type: 'screenext:getCached', msids: [A] }, deps)).entries).toEqual({});
  });

  describe('startCheck', () => {
    it('starts one check and caches its state', async () => {
      const { deps, client } = setup();
      expect(await handleStatsRequest({ type: 'screenext:startCheck', msid: A }, deps)).toEqual({
        kind: 'result',
        result: { msid: A, state: 'in_progress' },
      });
      expect(client.startCheck).toHaveBeenCalledWith(A);
      const cached = await handleStatsRequest({ type: 'screenext:getCached', msids: [A] }, deps);
      expect(cached.entries[A]!.result.state).toBe('in_progress');
    });

    it('passes refusals through and maps signed out', async () => {
      const limited = setup({ startCheck: async () => ({ kind: 'limited', resetsAt: null }) });
      expect(await handleStatsRequest({ type: 'screenext:startCheck', msid: A }, limited.deps)).toEqual({ kind: 'limited', resetsAt: null });
      const out = setup({ startCheck: () => Promise.reject(new SignedOutError()) });
      expect(await handleStatsRequest({ type: 'screenext:startCheck', msid: A }, out.deps)).toEqual({ kind: 'signed_out' });
    });

    it('refuses a non-MSID without calling the API', async () => {
      const { deps, client } = setup();
      expect(await handleStatsRequest({ type: 'screenext:startCheck', msid: 'x' }, deps)).toMatchObject({ kind: 'refused' });
      expect(client.startCheck).not.toHaveBeenCalled();
    });
  });

  describe('auth messages', () => {
    it('signs in interactively and reports success or failure without tokens', async () => {
      const { deps, auth } = setup();
      expect(await handleStatsRequest({ type: 'screenext:signIn' }, deps)).toEqual({ ok: true });
      expect(auth.signIn).toHaveBeenCalledWith({ interactive: true });
      auth.signIn.mockRejectedValueOnce(new SignedOutError());
      expect(await handleStatsRequest({ type: 'screenext:signIn' }, deps)).toEqual({ ok: false });
    });

    it('signs out and reports status', async () => {
      const { deps, auth } = setup();
      expect(await handleStatsRequest({ type: 'screenext:authStatus' }, deps)).toEqual({ signedIn: true });
      expect(await handleStatsRequest({ type: 'screenext:signOut' }, deps)).toEqual({ ok: true });
      expect(auth.signOut).toHaveBeenCalled();
    });
  });
});

describe('isScreenextRequest', () => {
  it('accepts only well-formed messages', () => {
    expect(isScreenextRequest({ type: 'screenext:getCached', msids: [] })).toBe(true);
    expect(isScreenextRequest({ type: 'screenext:fetchStats', msids: [A] })).toBe(true);
    expect(isScreenextRequest({ type: 'screenext:startCheck', msid: A })).toBe(true);
    expect(isScreenextRequest({ type: 'screenext:signIn' })).toBe(true);
    expect(isScreenextRequest({ type: 'screenext:authStatus' })).toBe(true);
    expect(isScreenextRequest({ type: 'screenext:fetchStats' })).toBe(false);
    expect(isScreenextRequest({ type: 'screenext:startCheck', msids: [A] })).toBe(false);
    expect(isScreenextRequest({ type: 'other', msids: [] })).toBe(false);
    expect(isScreenextRequest(null)).toBe(false);
    expect(isScreenextRequest('screenext:signIn')).toBe(false);
  });
});
