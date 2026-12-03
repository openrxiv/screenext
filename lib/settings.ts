import { storage } from 'wxt/utils/storage';

/** The one user setting. Off by default (SPEC.md → Objective). */
export const clickThroughEnabled = storage.defineItem<boolean>('sync:clickThroughEnabled', {
  fallback: false,
});
