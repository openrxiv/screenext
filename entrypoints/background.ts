import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { createAuth, createMockAuth } from '../lib/auth';
import { isScreenextRequest } from '../lib/messages';
import { buildPageUrlFilters, loadActiveIconData } from '../lib/page-icon';
import { createMockScreeningClient, createScreeningClient } from '../lib/screening-api';
import { SCREENING_API_URL, SCREENING_CLIENT_ID } from '../lib/screening-config';
import { createStatsCache } from '../lib/stats-cache';
import { handleStatsRequest, type Opener, type StatsServiceDeps } from '../lib/stats-service';
import { createUpdateBadge } from '../lib/update-badge';
import { createUpdateChecker, type UpdateChecker } from '../lib/update-check';

/** Open a report next to the screener's tab. tabs.create needs no permission. The URL is never logged. */
async function openTab(url: string, opener?: Opener): Promise<void> {
  await browser.tabs.create({
    url,
    active: true,
    openerTabId: opener?.tabId,
    index: opener?.index === undefined ? undefined : opener.index + 1,
  });
}

/** The real API when a client id is configured; otherwise an offline mock with a mock sign-in. */
function createDeps(updates: UpdateChecker): StatsServiceDeps {
  const local = browser.storage.local;
  if (!SCREENING_CLIENT_ID) {
    const auth = createMockAuth(local);
    return { auth, client: createMockScreeningClient({ delayMs: 400, auth }), cache: createStatsCache(), now: Date.now, openTab, updates };
  }
  const auth = createAuth({
    baseUrl: SCREENING_API_URL,
    clientId: SCREENING_CLIENT_ID,
    fetch: (input, init) => fetch(input, init),
    identity: browser.identity,
    session: browser.storage.session,
    local,
  });
  return {
    auth,
    client: createScreeningClient(auth.api, { origin: new URL(SCREENING_API_URL).origin }),
    cache: createStatsCache(),
    now: Date.now,
    openTab,
    updates,
  };
}

export default defineBackground(() => {
  const updates = createUpdateChecker({ fetch: (input, init) => fetch(input, init), now: Date.now });
  const deps = createDeps(updates);

  const prune = () => void deps.cache.prune(Date.now()).catch((e) => console.warn('[screenext] prune failed', e));
  browser.runtime.onStartup.addListener(prune);
  browser.runtime.onInstalled.addListener(prune);

  // Look for a newer release on GitHub (SPEC-update-check.md). Page loads ask
  // through screenext:checkForUpdate, at most once a day.
  const checkForUpdate = () => void updates.check();
  browser.runtime.onStartup.addListener(checkForUpdate);
  browser.runtime.onInstalled.addListener(checkForUpdate);

  // Toolbar icon: light grey and disabled everywhere; enabled and green on
  // tracking pages (SPEC-page-icon.md). Rules persist, so register them on
  // install/update. While a newer release waits, the badge module enables the
  // icon everywhere and shows ↑ (SPEC-update-check.md); it owns enable/disable.
  const badge = createUpdateBadge({
    action: browser.action,
    currentVersion: browser.runtime.getManifest().version,
    openTab,
  });
  const syncBadge = () => void badge.sync();
  browser.action.onClicked.addListener((tab) => void badge.onClicked(tab));
  browser.runtime.onStartup.addListener(syncBadge);
  browser.runtime.onInstalled.addListener(async () => {
    syncBadge();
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
    // Only our own content scripts and options page may ask.
    if (sender.id !== browser.runtime.id || !isScreenextRequest(message)) return false;
    // sendResponse + `return true` keeps the channel open for the async reply.
    void handleStatsRequest(message, deps, { tabId: sender.tab?.id, index: sender.tab?.index }).then(sendResponse);
    return true;
  });
});
