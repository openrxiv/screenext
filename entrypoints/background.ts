import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { isStatsRequest } from '../lib/messages';
import { createStatsClient } from '../lib/stats-api';
import { createStatsCache } from '../lib/stats-cache';
import { handleStatsRequest } from '../lib/stats-service';

export default defineBackground(() => {
  const deps = { client: createStatsClient(), cache: createStatsCache(), now: Date.now };

  const prune = () => void deps.cache.prune(Date.now()).catch((e) => console.warn('[screenext] prune failed', e));
  browser.runtime.onStartup.addListener(prune);
  browser.runtime.onInstalled.addListener(prune);

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Only our own content scripts may ask for stats.
    if (sender.id !== browser.runtime.id || !isStatsRequest(message)) return false;
    // sendResponse + `return true` keeps the channel open for the async reply.
    void handleStatsRequest(message, deps).then(sendResponse);
    return true;
  });
});
