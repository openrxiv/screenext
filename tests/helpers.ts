import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Server = 'biorxiv' | 'medrxiv';
export type FixturePage = 'queue' | 'quicklist' | 'quicklist-ae' | 'view';

export const EXPECTED_COUNTS: Record<FixturePage, number> = {
  queue: 18,
  quicklist: 143,
  'quicklist-ae': 17,
  view: 1,
};

export function loadFixture(page: FixturePage, server: Server): Document {
  const html = readFileSync(join(__dirname, 'fixtures', `${page}.${server}.html`), 'utf8');
  return new DOMParser().parseFromString(html, 'text/html');
}

/** The URL each fixture was captured at, on that server's dev host. */
export function fixtureUrl(page: FixturePage, server: Server): URL {
  const prefix = server.toUpperCase();
  const base = `https://${server}-bp-dev.highwiretest.com/tracking`;
  switch (page) {
    case 'queue':
      return new URL(`${base}/queue?roleName=staff&queueName=staff_hold&size=50&group=1`);
    case 'quicklist':
      return new URL(`${base}/queue?roleName=staff&queueName=submit_in_progress&quickList=true&size=50&group=1`);
    case 'quicklist-ae':
      return new URL(`${base}/queue?roleName=ae&queueName=needs_decision_affil&quickList=true&sortBy=submitDate`);
    case 'view':
      return new URL(`${base}/view?msid=${prefix}/2017/008680&roleName=staff&queueName=staff_hold`);
  }
}

/** True if `a` comes before `b` in document order. */
export function precedes(a: Node, b: Node): boolean {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
}
