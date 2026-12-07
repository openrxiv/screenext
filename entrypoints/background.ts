import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { isStatsRequest } from '../lib/messages';
import { buildPageUrlFilters, loadActiveIconData } from '../lib/page-icon';
import { createStatsClient } from '../lib/stats-api';
import { createStatsCache } from '../lib/stats-cache';
import { handleStatsRequest } from '../lib/stats-service';

export default defineBackground(() => {
  const deps = { client: createStatsClient(), cache: createStatsCache(), now: Date.now };

  const prune = () => void deps.cache.prune(Date.now()).catch((e) => console.warn('[screenext] prune failed', e));
  browser.runtime.onStartup.addListener(prune);
  browser.runtime.onInstalled.addListener(prune);

  // Toolbar icon: light grey and disabled everywhere; enabled and green on
  // tracking pages (SPEC-page-icon.md). Rules persist, so register them on
  // install/update.
  const disableIcon = () => void browser.action.disable();
  browser.runtime.onStartup.addListener(disableIcon);
  browser.runtime.onInstalled.addListener(async () => {
    disableIcon();
    const { onPageChanged, PageStateMatcher, ShowAction, SetIcon } = browser.declarativeContent;
    const actions: unknown[] = [new ShowAction()];
    try {
      actions.push(new SetIcon({ imageData: await loadActiveIconData((p) => browser.runtime.getURL(`/${p}` as Parameters<typeof browser.runtime.getURL>[0])) }));
    } catch (e) {
      // Still enable the icon on tracking pages, just without the colour change.
      console.warn('[screenext] could not load active icon', e);
    }
    onPageChanged.removeRules(undefined, () => {
      onPageChanged.addRules([
        {
          conditions: buildPageUrlFilters().map((pageUrl) => new PageStateMatcher({ pageUrl })),
          actions,
        },
      ]);
    });
  });

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Only our own content scripts may ask for stats.
    if (sender.id !== browser.runtime.id || !isStatsRequest(message)) return false;
    // sendResponse + `return true` keeps the channel open for the async reply.
    void handleStatsRequest(message, deps).then(sendResponse);
    return true;
  });
});
