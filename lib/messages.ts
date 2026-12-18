// Typed messages between the content script and the background worker.
// Content scripts never see tokens: they only get results and yes/no answers.
import { browser } from 'wxt/browser';
import type { CheckResult, StartOutcome } from './screening-api';
import type { CacheEntry } from './stats-cache';

export type ScreenextRequest =
  | { type: 'screenext:getCached'; msids: string[] }
  | { type: 'screenext:fetchStats'; msids: string[] }
  /** Only ever sent from a click on that manuscript's Run button. */
  | { type: 'screenext:startCheck'; msid: string }
  /** Only ever sent from a click on View report. The background opens the link; it never comes back here. */
  | { type: 'screenext:openReport'; msid: string }
  /** Only ever sent from a click on a Sign in button. */
  | { type: 'screenext:signIn' }
  | { type: 'screenext:signOut' }
  | { type: 'screenext:authStatus' }
  /** Sent on each tracking page load; the background asks GitHub only if its last check is over 24 h old. */
  | { type: 'screenext:checkForUpdate' }
  /** Only ever sent from a click on the update notice's Open extensions page button. */
  | { type: 'screenext:openExtensionsPage' };

export interface GetCachedResponse {
  entries: Record<string, CacheEntry>;
}

export type FetchStatsResponse =
  | { ok: true; results: Record<string, CheckResult>; fetchedAt: number }
  | { ok: false; error: 'signed_out' | (string & {}) };

export type StartCheckResponse = StartOutcome | { kind: 'signed_out' };

export type OpenReportResponse = { ok: true } | { ok: false; error: 'signed_out' | 'unavailable' };

export interface SignInResponse {
  ok: boolean;
}

export interface AuthStatusResponse {
  signedIn: boolean;
}

export interface CheckForUpdateResponse {
  ok: true;
}

export type ResponseFor<R extends ScreenextRequest> = R extends { type: 'screenext:getCached' }
  ? GetCachedResponse
  : R extends { type: 'screenext:fetchStats' }
    ? FetchStatsResponse
    : R extends { type: 'screenext:startCheck' }
      ? StartCheckResponse
      : R extends { type: 'screenext:openReport' }
        ? OpenReportResponse
        : R extends { type: 'screenext:signIn' | 'screenext:signOut' }
          ? SignInResponse
          : R extends { type: 'screenext:checkForUpdate' | 'screenext:openExtensionsPage' }
            ? CheckForUpdateResponse
            : AuthStatusResponse;

export function isScreenextRequest(message: unknown): message is ScreenextRequest {
  const m = message as Record<string, unknown> | null;
  if (typeof m !== 'object' || m === null) return false;
  switch (m.type) {
    case 'screenext:getCached':
    case 'screenext:fetchStats':
      return Array.isArray(m.msids);
    case 'screenext:startCheck':
    case 'screenext:openReport':
      return typeof m.msid === 'string';
    case 'screenext:signIn':
    case 'screenext:signOut':
    case 'screenext:authStatus':
    case 'screenext:checkForUpdate':
    case 'screenext:openExtensionsPage':
      return true;
    default:
      return false;
  }
}

export type Send = <R extends ScreenextRequest>(request: R) => Promise<ResponseFor<R>>;

export function sendToBackground<R extends ScreenextRequest>(request: R): Promise<ResponseFor<R>> {
  return browser.runtime.sendMessage(request) as Promise<ResponseFor<R>>;
}
