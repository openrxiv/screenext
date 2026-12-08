// Signs a person in to Screening with OAuth 2.1 + PKCE and keeps their tokens
// (SPEC-screening-api.md → New Behavior 2). Runs only in the background
// worker: tokens never reach content scripts or pages.
//
// Modelled on the reference code in Curvenote's Screening API draft 0.4.
// Everything browser-specific is injected so it can be tested without Chrome.

/** The person isn't signed in, and getting a token would need them to act. */
export class SignedOutError extends Error {
  constructor(message = 'Not signed in to Screening') {
    super(message);
    this.name = 'SignedOutError';
  }
}

/** An OAuth error answer from /oauth/token, e.g. `invalid_grant`. */
export class TokenRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'TokenRequestError';
  }
}

export interface StorageAreaLike {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

export interface IdentityLike {
  launchWebAuthFlow(details: { url: string; interactive: boolean }): Promise<string | undefined>;
  getRedirectURL(path?: string): string;
}

export interface AuthDeps {
  baseUrl: string;
  clientId: string;
  fetch: typeof fetch;
  identity: IdentityLike;
  /** storage.session: the access token, gone when the browser closes. */
  session: StorageAreaLike;
  /** storage.local: the refresh token and the signed-in broadcast. */
  local: StorageAreaLike;
  now?: () => number;
  crypto?: Crypto;
}

/** Storage keys. All start with `auth:`, so the stats cache's `stats:` pruning never touches them. */
export const AUTH_KEYS = {
  access: 'auth:access',
  accessExpiresAt: 'auth:accessExpiresAt',
  refresh: 'auth:refresh',
  /** Set on every successful sign-in. Content scripts watch it to retry signed-out widgets. Holds no secret. */
  signedInAt: 'auth:signedInAt',
  /** Set by signOut: no silent sign-in or refresh until the person clicks Sign in again. */
  signedOut: 'auth:signedOut',
} as const;

/** Renew this long before the access token's hour is up. */
export const RENEW_MARGIN_MS = 60_000;

const REDIRECT_PATH = 'screening';

interface TokenAnswer {
  access_token: string;
  expires_in: number;
  refresh_token: string;
}

function isTokenAnswer(body: unknown): body is TokenAnswer {
  const b = body as Partial<TokenAnswer> | null;
  return (
    typeof b === 'object' &&
    b !== null &&
    typeof b.access_token === 'string' &&
    b.access_token.length > 0 &&
    typeof b.expires_in === 'number' &&
    b.expires_in > 0 &&
    typeof b.refresh_token === 'string' &&
    b.refresh_token.length > 0
  );
}

function base64url(bytes: Uint8Array): string {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface Auth {
  /** Run the sign-in flow. `interactive: false` succeeds only if no window is needed. */
  signIn(options?: { interactive?: boolean }): Promise<string>;
  /** A valid access token: the stored one, a refreshed one, or a silent sign-in. Throws SignedOutError otherwise. */
  accessToken(): Promise<string>;
  /** Call the API with the token, renewing once on 401. Throws SignedOutError if no token can be had. */
  api(path: string, init?: RequestInit): Promise<Response>;
  /** Whether a token is held (no network). */
  isSignedIn(): Promise<boolean>;
  /** Forget the person on this browser, and stay signed out until they click Sign in. */
  signOut(): Promise<void>;
}

export function createAuth({
  baseUrl,
  clientId,
  fetch: fetchFn,
  identity,
  session,
  local,
  now = Date.now,
  crypto: cryptoImpl = globalThis.crypto,
}: AuthDeps): Auth {
  const redirectUri = identity.getRedirectURL(REDIRECT_PATH);
  const random = () => base64url(cryptoImpl.getRandomValues(new Uint8Array(32)));
  const challengeOf = async (verifier: string) =>
    base64url(new Uint8Array(await cryptoImpl.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));

  async function tokenRequest(fields: Record<string, string>): Promise<TokenAnswer> {
    const response = await fetchFn(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const err = (body ?? {}) as { error?: unknown; error_description?: unknown };
      const code = typeof err.error === 'string' ? err.error : 'http_error';
      const description = typeof err.error_description === 'string' ? err.error_description : `HTTP ${response.status}`;
      throw new TokenRequestError(code, description, response.status);
    }
    if (!isTokenAnswer(body)) throw new Error('Malformed token answer');
    return body;
  }

  const signedOutOnPurpose = async () => (await local.get([AUTH_KEYS.signedOut]))[AUTH_KEYS.signedOut] === true;

  async function save(tokens: TokenAnswer, { interactive = false } = {}): Promise<string> {
    // A renewal that was already running when the person signed out must not sign them back in.
    if (!interactive && (await signedOutOnPurpose())) throw new SignedOutError();
    await session.set({
      [AUTH_KEYS.access]: tokens.access_token,
      [AUTH_KEYS.accessExpiresAt]: now() + tokens.expires_in * 1000,
    });
    await local.set({ [AUTH_KEYS.refresh]: tokens.refresh_token });
    return tokens.access_token;
  }

  async function signIn({ interactive = true } = {}): Promise<string> {
    const verifier = random();
    const state = random();
    const url = new URL('/oauth/authorize', baseUrl);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'api',
      state,
      code_challenge: await challengeOf(verifier),
      code_challenge_method: 'S256',
    }).toString();

    let answer: string | undefined;
    try {
      answer = await identity.launchWebAuthFlow({ url: url.href, interactive });
    } catch {
      // Silent sign-in needs a window, or the person closed the window.
      throw new SignedOutError();
    }
    if (!answer) throw new SignedOutError();
    const back = new URL(answer);
    if (back.searchParams.get('state') !== state) throw new Error('The sign-in answer was not for this request');
    if (back.searchParams.get('error')) throw new SignedOutError(back.searchParams.get('error') ?? undefined);
    const code = back.searchParams.get('code');
    if (!code) throw new SignedOutError();

    const access = await save(
      await tokenRequest({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
      }),
      { interactive },
    );
    if (interactive) await local.remove([AUTH_KEYS.signedOut]);
    await local.set({ [AUTH_KEYS.signedInAt]: now() });
    return access;
  }

  async function renew(): Promise<string> {
    // After a sign-out, the Screening session in the browser would sign the person straight back in.
    if (await signedOutOnPurpose()) throw new SignedOutError();
    const stored = await local.get([AUTH_KEYS.refresh]);
    const refresh = stored[AUTH_KEYS.refresh];
    if (typeof refresh === 'string' && refresh) {
      try {
        return await save(await tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId }));
      } catch (error) {
        // Anything but a refused grant (network, 5xx, rate limit) is transient: keep the token.
        if (!(error instanceof TokenRequestError && error.code === 'invalid_grant')) throw error;
        await local.remove([AUTH_KEYS.refresh]);
      }
    }
    // Never interactive here: a window must only open from something the person clicked.
    return signIn({ interactive: false });
  }

  // One renewal at a time: each refresh token works only once.
  let renewing: Promise<string> | null = null;

  async function accessToken(): Promise<string> {
    const stored = await session.get([AUTH_KEYS.access, AUTH_KEYS.accessExpiresAt]);
    const access = stored[AUTH_KEYS.access];
    const expiresAt = stored[AUTH_KEYS.accessExpiresAt];
    if (typeof access === 'string' && access && typeof expiresAt === 'number' && now() < expiresAt - RENEW_MARGIN_MS) {
      return access;
    }
    renewing ??= renew().finally(() => {
      renewing = null;
    });
    return renewing;
  }

  async function api(path: string, init: RequestInit = {}): Promise<Response> {
    const call = async () => {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${await accessToken()}`);
      return fetchFn(`${baseUrl}${path}`, { ...init, headers });
    };
    let response = await call();
    if (response.status === 401) {
      const body: unknown = await response
        .clone()
        .json()
        .catch(() => null);
      const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
      await session.remove([AUTH_KEYS.access, AUTH_KEYS.accessExpiresAt]);
      // Signed out everywhere, role removed or disconnected: the refresh token is dead too.
      if (code === 'invalid_token') await local.remove([AUTH_KEYS.refresh]);
      response = await call();
    }
    return response;
  }

  async function isSignedIn(): Promise<boolean> {
    const [s, l] = await Promise.all([session.get([AUTH_KEYS.access]), local.get([AUTH_KEYS.refresh])]);
    return Boolean(s[AUTH_KEYS.access] || l[AUTH_KEYS.refresh]);
  }

  async function signOut(): Promise<void> {
    await session.remove([AUTH_KEYS.access, AUTH_KEYS.accessExpiresAt]);
    await local.remove([AUTH_KEYS.refresh, AUTH_KEYS.signedInAt]);
    await local.set({ [AUTH_KEYS.signedOut]: true });
  }

  return { signIn, accessToken, api, isSignedIn, signOut };
}

/**
 * Offline stand-in used with the mock client (no client id configured).
 * Signing in just sets a flag, so the signed-out and sign-in UI can be tried in dev.
 */
export function createMockAuth(local: StorageAreaLike, now: () => number = Date.now): Auth {
  const FLAG = 'auth:mockSignedIn';
  const signedIn = async () => (await local.get([FLAG]))[FLAG] === true;
  return {
    async signIn() {
      await local.set({ [FLAG]: true, [AUTH_KEYS.signedInAt]: now() });
      return 'mock-token';
    },
    async accessToken() {
      if (!(await signedIn())) throw new SignedOutError();
      return 'mock-token';
    },
    async api() {
      throw new Error('The mock auth has no API');
    },
    isSignedIn: signedIn,
    async signOut() {
      await local.remove([FLAG, AUTH_KEYS.signedInAt]);
    },
  };
}
