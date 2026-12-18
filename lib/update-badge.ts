// The toolbar badge for a waiting update (SPEC-update-check.md → Toolbar badge).
// It owns the action's global enabled state: disabled when nothing is waiting
// (SPEC-page-icon.md's rule still enables it on tracking pages), enabled
// everywhere while an update waits, so the badge isn't greyed out and can be clicked.
import { isUpdateWaiting, latestRelease, type ReleaseInfo } from './update-check';

export const DEFAULT_TITLE = 'screenext';
export const BADGE_TEXT = '↑';
export const BADGE_COLOR = '#1565c0';

/** The parts of chrome.action this module uses. */
export interface ActionApi {
  enable(): Promise<void>;
  disable(): Promise<void>;
  setBadgeText(details: { text: string }): Promise<void>;
  setBadgeBackgroundColor(details: { color: string }): Promise<void>;
  setTitle(details: { title: string }): Promise<void>;
}

/** Bring the badge, title and enabled state in line with the stored release. */
export async function syncBadge(action: ActionApi, latest: ReleaseInfo | null, currentVersion: string): Promise<void> {
  if (isUpdateWaiting(latest, currentVersion)) {
    await Promise.all([
      action.setBadgeBackgroundColor({ color: BADGE_COLOR }),
      action.setBadgeText({ text: BADGE_TEXT }),
      action.setTitle({ title: `screenext ${latest.version} is available. Click to download.` }),
      action.enable(),
    ]);
  } else {
    await Promise.all([action.setBadgeText({ text: '' }), action.setTitle({ title: DEFAULT_TITLE }), action.disable()]);
  }
}

export interface UpdateBadgeDeps {
  action: ActionApi;
  currentVersion: string;
  openTab: (url: string, opener?: { tabId?: number; index?: number }) => Promise<void>;
}

export interface UpdateBadge {
  /** Re-apply the badge from storage. Call on startup and install, when Chrome resets the action. */
  sync(): Promise<void>;
  /** The action's click handler: opens the release page only while an update waits. */
  onClicked(tab?: { id?: number; index?: number }): Promise<void>;
  /** Stop watching storage. */
  dispose(): void;
}

export function createUpdateBadge({ action, currentVersion, openTab }: UpdateBadgeDeps): UpdateBadge {
  const apply = (latest: ReleaseInfo | null) =>
    syncBadge(action, latest, currentVersion).catch((e) => console.warn('[screenext] badge update failed', e));
  // Counts changes, so a read that a newer change overtook is dropped.
  let changes = 0;
  const unwatch = latestRelease.watch((latest) => {
    changes++;
    void apply(latest);
  });
  return {
    async sync() {
      const before = changes;
      const latest = await latestRelease.getValue();
      if (changes === before) await apply(latest);
    },
    async onClicked(tab) {
      const latest = await latestRelease.getValue();
      if (!isUpdateWaiting(latest, currentVersion)) return; // clicking still does nothing otherwise
      await openTab(latest.releaseUrl, { tabId: tab?.id, index: tab?.index });
    },
    dispose: unwatch,
  };
}
