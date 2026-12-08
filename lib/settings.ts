import { storage } from 'wxt/utils/storage';

/** The one user setting. Off by default (SPEC.md → Objective). */
export const clickThroughEnabled = storage.defineItem<boolean>('sync:clickThroughEnabled', {
  fallback: false,
});

/**
 * Set by the background worker on every successful sign-in (lib/auth.ts →
 * AUTH_KEYS.signedInAt). Content scripts watch it to retry signed-out widgets.
 * Holds only a timestamp, never a token.
 */
export const signedInAt = storage.defineItem<number | null>('local:auth:signedInAt', { fallback: null });
