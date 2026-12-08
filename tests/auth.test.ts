import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  AUTH_KEYS,
  createAuth,
  RENEW_MARGIN_MS,
  SignedOutError,
  type IdentityLike,
  type StorageAreaLike,
} from '../lib/auth';

const BASE = 'https://screening.test';
const CLIENT = 'client-123';
const REDIRECT = 'https://fhcdhfcefdhfehmfgechbbnbhiechnio.chromiumapp.org/screening';

function memoryArea(initial: Record<string, unknown> = {}): StorageAreaLike & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = { ...initial };
  return {
    data,
    async get(keys) {
      return Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]));
    },
    async set(items) {
      Object.assign(data, items);
    },
    async remove(keys) {
      for (const k of keys) delete data[k];
    },
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const base64url = (buf: Buffer) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A fake Screening server: /oauth/token and one API path, with switchable behaviour. */
function fakeServer() {
  let issued = 0;
  const state = {
    validRefresh: new Set<string>(),
    tokenRequests: [] as URLSearchParams[],
    apiCalls: [] as { url: string; auth: string | null }[],
    refreshAnswer: null as Response | null,
    apiAnswers: [] as Response[],
  };
  const issue = () => {
    issued++;
    const refresh = `refresh-${issued}`;
    state.validRefresh.add(refresh);
    return json(200, { access_token: `access-${issued}`, token_type: 'Bearer', expires_in: 3600, refresh_token: refresh, scope: 'api' });
  };
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === `${BASE}/oauth/token`) {
      const form = new URLSearchParams(String(init?.body));
      state.tokenRequests.push(form);
      if (form.get('grant_type') === 'authorization_code') return issue();
      if (state.refreshAnswer) return state.refreshAnswer.clone();
      const token = form.get('refresh_token') ?? '';
      if (!state.validRefresh.delete(token)) return json(400, { error: 'invalid_grant', error_description: 'used' });
      return issue();
    }
    state.apiCalls.push({ url, auth: new Headers(init?.headers).get('Authorization') });
    return state.apiAnswers.shift() ?? json(200, { ok: true });
  }) as unknown as typeof globalThis.fetch & ReturnType<typeof vi.fn>;
  return { fetch, state };
}

/** A fake chrome.identity: signs in silently only when `signedInToScreening`. */
function fakeIdentity(opts: { signedInToScreening?: boolean; interactiveResult?: 'ok' | 'closed' | 'denied' } = {}) {
  const urls: URL[] = [];
  const identity: IdentityLike & { launchWebAuthFlow: ReturnType<typeof vi.fn> } = {
    getRedirectURL: (path) => `https://fhcdhfcefdhfehmfgechbbnbhiechnio.chromiumapp.org/${path ?? ''}`,
    launchWebAuthFlow: vi.fn(async ({ url, interactive }: { url: string; interactive: boolean }) => {
      const u = new URL(url);
      urls.push(u);
      const st = u.searchParams.get('state');
      if (!interactive && !opts.signedInToScreening) throw new Error('User interaction required.');
      if (interactive && opts.interactiveResult === 'closed') throw new Error('The user did not approve access.');
      if (interactive && opts.interactiveResult === 'denied') return `${REDIRECT}?error=access_denied&state=${st}`;
      return `${REDIRECT}?code=the-code&state=${st}`;
    }),
  };
  return { identity, urls };
}

function setup({
  session = {},
  local = {},
  identity = fakeIdentity(),
  now = () => 1_000_000,
}: {
  session?: Record<string, unknown>;
  local?: Record<string, unknown>;
  identity?: ReturnType<typeof fakeIdentity>;
  now?: () => number;
} = {}) {
  const server = fakeServer();
  // Only 'refresh-old' is a refresh token the server still accepts.
  server.state.validRefresh.add('refresh-old');
  const s = memoryArea(session);
  const l = memoryArea(local);
  const auth = createAuth({ baseUrl: BASE, clientId: CLIENT, fetch: server.fetch, identity: identity.identity, session: s, local: l, now });
  return { auth, server, session: s, local: l, identity };
}

const validSession = (token = 'access-old') => ({ [AUTH_KEYS.access]: token, [AUTH_KEYS.accessExpiresAt]: 1_000_000 + 3_600_000 });

describe('signIn', () => {
  it('runs PKCE: authorize URL, verifier matches challenge, tokens stored in the right areas', async () => {
    const { auth, server, session, local, identity } = setup();
    const token = await auth.signIn({ interactive: true });

    expect(token).toBe('access-1');
    const authorize = identity.urls[0]!;
    expect(authorize.origin + authorize.pathname).toBe(`${BASE}/oauth/authorize`);
    const p = authorize.searchParams;
    expect(p.get('response_type')).toBe('code');
    expect(p.get('client_id')).toBe(CLIENT);
    expect(p.get('redirect_uri')).toBe(REDIRECT);
    expect(p.get('scope')).toBe('api');
    expect(p.get('code_challenge_method')).toBe('S256');
    expect(p.get('state')).toMatch(/^[\w-]{43}$/);

    const form = server.state.tokenRequests[0]!;
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe('the-code');
    expect(form.get('redirect_uri')).toBe(REDIRECT);
    expect(form.get('client_id')).toBe(CLIENT);
    const verifier = form.get('code_verifier')!;
    expect(base64url(createHash('sha256').update(verifier).digest())).toBe(p.get('code_challenge'));
    expect(form.has('client_secret')).toBe(false);

    expect(session.data).toEqual({ [AUTH_KEYS.access]: 'access-1', [AUTH_KEYS.accessExpiresAt]: 1_000_000 + 3_600_000 });
    expect(local.data).toEqual({ [AUTH_KEYS.refresh]: 'refresh-1', [AUTH_KEYS.signedInAt]: 1_000_000 });
  });

  it('rejects an answer whose state does not match, storing nothing', async () => {
    const identity = fakeIdentity();
    identity.identity.launchWebAuthFlow.mockResolvedValueOnce(`${REDIRECT}?code=x&state=someone-else`);
    const { auth, server, session, local } = setup({ identity });
    await expect(auth.signIn()).rejects.toThrow('not for this request');
    expect(server.state.tokenRequests).toHaveLength(0);
    expect(session.data).toEqual({});
    expect(local.data).toEqual({});
  });

  it('treats a closed window or a declined consent as signed out', async () => {
    for (const interactiveResult of ['closed', 'denied'] as const) {
      const { auth, local } = setup({ identity: fakeIdentity({ interactiveResult }) });
      await expect(auth.signIn()).rejects.toBeInstanceOf(SignedOutError);
      expect(local.data).toEqual({});
    }
  });
});

describe('accessToken', () => {
  it('returns a stored token that is not near expiry, with no network', async () => {
    const { auth, server } = setup({ session: validSession() });
    expect(await auth.accessToken()).toBe('access-old');
    expect(server.fetch).not.toHaveBeenCalled();
  });

  it('refreshes within the renew margin, and the new refresh token replaces the old', async () => {
    const { auth, server, local } = setup({
      session: { [AUTH_KEYS.access]: 'access-old', [AUTH_KEYS.accessExpiresAt]: 1_000_000 + RENEW_MARGIN_MS - 1 },
      local: { [AUTH_KEYS.refresh]: 'refresh-old' },
    });
    expect(await auth.accessToken()).toBe('access-1');
    const form = server.state.tokenRequests[0]!;
    expect(Object.fromEntries(form)).toEqual({ grant_type: 'refresh_token', refresh_token: 'refresh-old', client_id: CLIENT });
    expect(local.data[AUTH_KEYS.refresh]).toBe('refresh-1');
  });

  it('shares one refresh between concurrent callers', async () => {
    const { auth, server } = setup({ local: { [AUTH_KEYS.refresh]: 'refresh-old' } });
    const tokens = await Promise.all([auth.accessToken(), auth.accessToken(), auth.accessToken()]);
    expect(tokens).toEqual(['access-1', 'access-1', 'access-1']);
    expect(server.state.tokenRequests).toHaveLength(1);
  });

  it('on invalid_grant drops the refresh token and signs in silently', async () => {
    const identity = fakeIdentity({ signedInToScreening: true });
    const { auth, local, identity: id } = setup({ local: { [AUTH_KEYS.refresh]: 'refresh-revoked' }, identity });
    expect(await auth.accessToken()).toBe('access-1');
    expect(id.identity.launchWebAuthFlow).toHaveBeenCalledWith(expect.objectContaining({ interactive: false }));
    expect(local.data[AUTH_KEYS.refresh]).toBe('refresh-1');
  });

  it('is signed out when the refresh is refused and a silent sign-in needs a window; never opens one', async () => {
    const { auth, local, identity } = setup({ local: { [AUTH_KEYS.refresh]: 'refresh-revoked' } });
    await expect(auth.accessToken()).rejects.toBeInstanceOf(SignedOutError);
    expect(identity.identity.launchWebAuthFlow).toHaveBeenCalledTimes(1);
    expect(identity.identity.launchWebAuthFlow).toHaveBeenCalledWith(expect.objectContaining({ interactive: false }));
    expect(local.data[AUTH_KEYS.refresh]).toBeUndefined();
  });

  it('with no tokens at all, tries silently and then reports signed out', async () => {
    const { auth, identity } = setup();
    await expect(auth.accessToken()).rejects.toBeInstanceOf(SignedOutError);
    expect(identity.identity.launchWebAuthFlow).toHaveBeenCalledWith(expect.objectContaining({ interactive: false }));
  });

  it('keeps the refresh token on a transient failure', async () => {
    const { auth, server, local } = setup({ local: { [AUTH_KEYS.refresh]: 'refresh-old' } });
    server.state.refreshAnswer = json(503, { error: 'temporarily_unavailable' });
    await expect(auth.accessToken()).rejects.not.toBeInstanceOf(SignedOutError);
    expect(local.data[AUTH_KEYS.refresh]).toBe('refresh-old');
  });

  it('lets a new call renew after a failed renewal', async () => {
    const { auth, server } = setup({ local: { [AUTH_KEYS.refresh]: 'refresh-old' } });
    server.state.refreshAnswer = json(503, {});
    await expect(auth.accessToken()).rejects.toThrow();
    server.state.refreshAnswer = null;
    expect(await auth.accessToken()).toBe('access-1');
  });
});

describe('api', () => {
  it('sends the token only in the Authorization header', async () => {
    const { auth, server } = setup({ session: validSession() });
    await auth.api('/api/v1/check/status?msid=X');
    expect(server.state.apiCalls).toEqual([{ url: `${BASE}/api/v1/check/status?msid=X`, auth: 'Bearer access-old' }]);
  });

  it('on 401 token_expired renews and repeats the call once', async () => {
    const { auth, server, local } = setup({ session: validSession(), local: { [AUTH_KEYS.refresh]: 'refresh-old' } });
    server.state.apiAnswers.push(json(401, { error: { code: 'token_expired', message: '' } }));
    const res = await auth.api('/x');
    expect(res.status).toBe(200);
    expect(server.state.apiCalls.map((c) => c.auth)).toEqual(['Bearer access-old', 'Bearer access-1']);
    expect(local.data[AUTH_KEYS.refresh]).toBe('refresh-1');
  });

  it('on 401 invalid_token forgets both tokens and is signed out without a silent session', async () => {
    const { auth, server, session, local } = setup({ session: validSession(), local: { [AUTH_KEYS.refresh]: 'refresh-old' } });
    server.state.apiAnswers.push(json(401, { error: { code: 'invalid_token', message: '' } }));
    await expect(auth.api('/x')).rejects.toBeInstanceOf(SignedOutError);
    expect(session.data).toEqual({});
    expect(local.data[AUTH_KEYS.refresh]).toBeUndefined();
    expect(server.state.tokenRequests).toHaveLength(0);
  });

  it('returns the second 401 rather than looping', async () => {
    const { auth, server } = setup({ session: validSession(), local: { [AUTH_KEYS.refresh]: 'refresh-old' } });
    server.state.apiAnswers.push(json(401, { error: { code: 'token_expired' } }), json(401, { error: { code: 'token_expired' } }));
    const res = await auth.api('/x');
    expect(res.status).toBe(401);
    expect(server.state.apiCalls).toHaveLength(2);
  });
});

describe('isSignedIn / signOut', () => {
  it('reports whether any token is held, and signOut clears every auth key', async () => {
    const { auth, session, local } = setup({ session: validSession(), local: { [AUTH_KEYS.refresh]: 'refresh-old', [AUTH_KEYS.signedInAt]: 1, other: 'kept' } });
    expect(await auth.isSignedIn()).toBe(true);
    await auth.signOut();
    expect(await auth.isSignedIn()).toBe(false);
    expect(session.data).toEqual({});
    expect(local.data).toEqual({ other: 'kept', [AUTH_KEYS.signedOut]: true });
  });

  it('after signOut, never signs back in silently, even with a live Screening session', async () => {
    const identity = fakeIdentity({ signedInToScreening: true });
    const { auth, local } = setup({ session: validSession(), local: { [AUTH_KEYS.refresh]: 'refresh-old' }, identity });
    await auth.signOut();
    await expect(auth.accessToken()).rejects.toBeInstanceOf(SignedOutError);
    expect(identity.identity.launchWebAuthFlow).not.toHaveBeenCalled();
    expect(local.data[AUTH_KEYS.signedInAt]).toBeUndefined();
  });

  it('a click on Sign in after signOut signs in and allows silent renewal again', async () => {
    const identity = fakeIdentity({ signedInToScreening: true });
    const { auth, local, session } = setup({ identity });
    await auth.signOut();
    expect(await auth.signIn({ interactive: true })).toBe('access-1');
    expect(local.data[AUTH_KEYS.signedOut]).toBeUndefined();
    // The refresh token is refused later: a silent sign-in may now repair it.
    await session.remove([AUTH_KEYS.access]);
    local.data[AUTH_KEYS.refresh] = 'refresh-revoked';
    expect(await auth.accessToken()).toBe('access-2');
  });

  it('discards a refresh that finishes after signOut', async () => {
    const { auth, server, session, local } = setup({ local: { [AUTH_KEYS.refresh]: 'refresh-old' } });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const realFetch = server.fetch.getMockImplementation() as typeof fetch;
    server.fetch.mockImplementationOnce(async (input: RequestInfo | URL, init?: RequestInit) => {
      await gate;
      return realFetch(input, init);
    });
    const pending = auth.accessToken();
    await auth.signOut();
    release();
    await expect(pending).rejects.toBeInstanceOf(SignedOutError);
    expect(session.data).toEqual({});
    expect(local.data[AUTH_KEYS.refresh]).toBeUndefined();
  });
});
