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
  reportUrl = async (): Promise<string | null> => REPORT,
}: Partial<ScreeningClient> = {}) {
  const client = { getResults: vi.fn(getResults), startCheck: vi.fn(startCheck), reportUrl: vi.fn(reportUrl) };
  const auth = { signIn: vi.fn(async () => 'token'), signOut: vi.fn(async () => {}), isSignedIn: vi.fn(async () => true) };
  const openTab = vi.fn(async () => {});
  const updates = { checkIfStale: vi.fn(async () => {}) };
  const deps: StatsServiceDeps = { client, cache: createStatsCache(), auth, now: () => 5000, openTab, updates };
  return { deps, client, auth, openTab, updates };
}

const REPORT = 'https://openrxiv-screening.curvenote.com/report?t=SECRET_REPORT_TOKEN';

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

  describe('openReport', () => {
    it('opens a fresh link beside the asking tab, and never returns, caches or stores it', async () => {
      const { deps, client, openTab } = setup();
      const res = await handleStatsRequest({ type: 'screenext:openReport', msid: A }, deps, { tabId: 7, index: 2 });
      expect(res).toEqual({ ok: true });
      expect(client.reportUrl).toHaveBeenCalledWith(A);
      expect(openTab).toHaveBeenCalledWith(REPORT, { tabId: 7, index: 2 });
      expect(JSON.stringify(res)).not.toContain('SECRET_REPORT_TOKEN');
      expect((await handleStatsRequest({ type: 'screenext:getCached', msids: [A] }, deps)).entries).toEqual({});
      expect(JSON.stringify(await fakeBrowser.storage.local.get(null))).not.toContain('SECRET_REPORT_TOKEN');
    });

    it('answers unavailable when there is no link, and signed_out when signed out', async () => {
      const none = setup({ reportUrl: async () => null });
      expect(await handleStatsRequest({ type: 'screenext:openReport', msid: A }, none.deps)).toEqual({ ok: false, error: 'unavailable' });
      expect(none.openTab).not.toHaveBeenCalled();
      const out = setup({ reportUrl: () => Promise.reject(new SignedOutError()) });
      expect(await handleStatsRequest({ type: 'screenext:openReport', msid: A }, out.deps)).toEqual({ ok: false, error: 'signed_out' });
    });

    it('refuses a bad MSID without calling the API', async () => {
      const { deps, client } = setup();
      expect(await handleStatsRequest({ type: 'screenext:openReport', msid: 'nope' }, deps)).toEqual({ ok: false, error: 'unavailable' });
      expect(client.reportUrl).not.toHaveBeenCalled();
    });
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

describe('checkForUpdate', () => {
  beforeEach(() => fakeBrowser.reset());

  it('asks the update checker only if stale, and answers ok', async () => {
    const { deps, updates } = setup();
    expect(await handleStatsRequest({ type: 'screenext:checkForUpdate' }, deps)).toEqual({ ok: true });
    expect(updates.checkIfStale).toHaveBeenCalledTimes(1);
  });

  it('opens screenext\'s entry on chrome://extensions beside the asking tab', async () => {
    const { deps, openTab } = setup();
    const res = await handleStatsRequest({ type: 'screenext:openExtensionsPage' }, deps, { tabId: 3, index: 1 });
    expect(res).toEqual({ ok: true });
    expect(openTab).toHaveBeenCalledWith('chrome://extensions/?id=fhcdhfcefdhfehmfgechbbnbhiechnio', { tabId: 3, index: 1 });
  });
});

describe('isScreenextRequest', () => {
  it('accepts only well-formed messages', () => {
    expect(isScreenextRequest({ type: 'screenext:getCached', msids: [] })).toBe(true);
    expect(isScreenextRequest({ type: 'screenext:fetchStats', msids: [A] })).toBe(true);
    expect(isScreenextRequest({ type: 'screenext:startCheck', msid: A })).toBe(true);
    expect(isScreenextRequest({ type: 'screenext:signIn' })).toBe(true);
    expect(isScreenextRequest({ type: 'screenext:authStatus' })).toBe(true);
    expect(isScreenextRequest({ type: 'screenext:checkForUpdate' })).toBe(true);
    expect(isScreenextRequest({ type: 'screenext:openExtensionsPage' })).toBe(true);
    expect(isScreenextRequest({ type: 'screenext:fetchStats' })).toBe(false);
    expect(isScreenextRequest({ type: 'screenext:startCheck', msids: [A] })).toBe(false);
    expect(isScreenextRequest({ type: 'screenext:openReport', msid: A })).toBe(true);
    expect(isScreenextRequest({ type: 'screenext:openReport' })).toBe(false);
    expect(isScreenextRequest({ type: 'other', msids: [] })).toBe(false);
    expect(isScreenextRequest(null)).toBe(false);
    expect(isScreenextRequest('screenext:signIn')).toBe(false);
  });
});
