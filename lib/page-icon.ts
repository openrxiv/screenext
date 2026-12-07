// The toolbar icon is greyed out everywhere except the pages the extension
// works on (SPEC-page-icon.md). This module is the pure part: the URL filters
// Chrome's declarativeContent rule matches against. background.ts registers them.
import { HOSTS, TRACKING_PATHS } from './hosts';

export interface PageUrlFilter {
  schemes: string[];
  hostEquals: string;
  pathPrefix: string;
}

/** One filter per host × tracking path: the same 8 pages as the content script's matches. */
export function buildPageUrlFilters(hosts: readonly string[] = HOSTS): PageUrlFilter[] {
  return hosts.flatMap((host) =>
    TRACKING_PATHS.map((path) => ({
      schemes: ['https'],
      hostEquals: host,
      // TRACKING_PATHS are match-pattern globs ("/tracking/queue*"); a path prefix is the same thing.
      pathPrefix: path.replace(/\*$/, ''),
    })),
  );
}

/** Icon files in public/action/, by pixel size. The grey one is the manifest default. */
export const ACTION_ICON_SIZES = [16, 32] as const;
export const actionIconPath = (color: 'green' | 'grey', size: number) => `action/${color}-${size}.png`;

/**
 * Decode the green icons into ImageData for declarativeContent.SetIcon, which
 * accepts only imageData in Chrome (not `path`). Runs in the service worker.
 */
export async function loadActiveIconData(getUrl: (path: string) => string): Promise<Record<number, ImageData>> {
  const entries = await Promise.all(
    ACTION_ICON_SIZES.map(async (size) => {
      const blob = await (await fetch(getUrl(actionIconPath('green', size)))).blob();
      const bitmap = await createImageBitmap(blob);
      const ctx = new OffscreenCanvas(size, size).getContext('2d');
      if (!ctx) throw new Error('no 2d context');
      ctx.drawImage(bitmap, 0, 0, size, size);
      return [size, ctx.getImageData(0, 0, size, size)] as const;
    }),
  );
  return Object.fromEntries(entries);
}
