// Every host the extension runs on. The manifest's match patterns are built
// from this list, so it must stay free of browser APIs (WXT imports it at
// build time).
export const HOSTS = [
  'submit.biorxiv.org',
  'biorxiv-bp-dev.highwiretest.com',
  'submit.medrxiv.org',
  'medrxiv-bp-dev.highwiretest.com',
] as const;

export const TRACKING_PATHS = ['/tracking/queue*', '/tracking/view*'] as const;

export function buildMatchPatterns(hosts: readonly string[] = HOSTS): string[] {
  return hosts.flatMap((host) => TRACKING_PATHS.map((path) => `https://${host}${path}`));
}
