// Background-side request handling, separated from the entrypoint so it can
// be unit tested with a fake client, cache, auth and clock.
import { SignedOutError, type Auth } from './auth';
import type { ResponseFor, ScreenextRequest } from './messages';
import { isMsid } from './msid';
import type { ScreeningClient } from './screening-api';
import type { StatsCache } from './stats-cache';

export interface StatsServiceDeps {
  client: ScreeningClient;
  cache: StatsCache;
  auth: Pick<Auth, 'signIn' | 'signOut' | 'isSignedIn'>;
  now: () => number;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function handleStatsRequest<R extends ScreenextRequest>(
  request: R,
  deps: StatsServiceDeps,
): Promise<ResponseFor<R>> {
  return (await handle(request, deps)) as ResponseFor<R>;
}

async function handle(request: ScreenextRequest, { client, cache, auth, now }: StatsServiceDeps) {
  switch (request.type) {
    case 'screenext:getCached':
    case 'screenext:fetchStats': {
      // Only well-formed MSIDs are ever looked up or sent to the API.
      const msids = [...new Set(request.msids.filter((m) => isMsid(m)))];
      if (request.type === 'screenext:getCached') return { entries: Object.fromEntries(await cache.get(msids)) };
      try {
        const results = await client.getResults(msids);
        const fetchedAt = now();
        await cache.set(results.values(), fetchedAt);
        return { ok: true, results: Object.fromEntries(results), fetchedAt };
      } catch (error) {
        // Nothing is cached for a signed-out or failed request.
        return { ok: false, error: error instanceof SignedOutError ? 'signed_out' : message(error) };
      }
    }

    case 'screenext:startCheck': {
      if (!isMsid(request.msid)) return { kind: 'refused', code: 'invalid_msid', message: 'Not a manuscript id.' };
      try {
        const outcome = await client.startCheck(request.msid);
        if (outcome.kind === 'result') await cache.set([outcome.result], now());
        return outcome;
      } catch (error) {
        if (error instanceof SignedOutError) return { kind: 'signed_out' };
        return { kind: 'error', message: message(error) };
      }
    }

    case 'screenext:signIn':
      try {
        await auth.signIn({ interactive: true });
        return { ok: true };
      } catch {
        // Closed window, declined, or no API Screener role: still signed out.
        return { ok: false };
      }

    case 'screenext:signOut':
      await auth.signOut();
      return { ok: true };

    case 'screenext:authStatus':
      return { signedIn: await auth.isSignedIn() };
  }
}
