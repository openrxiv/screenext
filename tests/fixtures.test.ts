// Guards against personal data leaking into committed fixtures.
// See scripts/make-fixtures.ts for how fixtures are scrubbed.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HOSTS } from '../lib/hosts';
import { isMsid } from '../lib/msid';

const FIXTURE_DIR = join(__dirname, 'fixtures');
const DENYLIST_FILE = join(__dirname, '..', 'samples', 'redacted-strings.txt');

const fixtures = readdirSync(FIXTURE_DIR)
  .filter((f) => f.endsWith('.html'))
  .map((name) => ({ name, html: readFileSync(join(FIXTURE_DIR, name), 'utf8') }));

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

function attributeValues(doc: Document): Set<string> {
  const values = new Set<string>();
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of el.attributes) values.add(attr.value.trim());
  });
  return values;
}

describe('fixtures', () => {
  it('exist for every page and server', () => {
    expect(fixtures.map((f) => f.name).sort()).toEqual([
      'queue.biorxiv.html',
      'queue.medrxiv.html',
      'quicklist-ae.biorxiv.html',
      'quicklist-ae.medrxiv.html',
      'quicklist.biorxiv.html',
      'quicklist.medrxiv.html',
      'view.biorxiv.html',
      'view.medrxiv.html',
    ]);
  });

  describe.each(fixtures)('$name', ({ html }) => {
    it('contains no email addresses', () => {
      expect(html).not.toMatch(/[\w.%+-]+@[\w-]+(\.[\w-]+)+/);
    });

    it('contains no ORCID iDs', () => {
      expect(html).not.toMatch(/\b\d{4}-\d{4}-\d{4}-\d{3}[\dX]\b/);
    });

    it('links only to tracking view pages on known hosts', () => {
      for (const url of html.match(/https?:\/\/[^\s"'<>]+/g) ?? []) {
        const parsed = new URL(url.replaceAll('&amp;', '&'));
        expect(HOSTS as readonly string[]).toContain(parsed.host);
        expect(parsed.pathname).toBe('/tracking/view');
        expect(isMsid(parsed.searchParams.get('msid'))).toBe(true);
      }
    });

    it('contains no scripts, styles, event handlers or comments', () => {
      const doc = parse(html);
      expect(doc.querySelectorAll('script, style, link, meta, iframe')).toHaveLength(0);
      expect(html).not.toContain('<!--');
      doc.querySelectorAll('*').forEach((el) => {
        for (const attr of el.attributes) expect(attr.name).not.toMatch(/^on/);
      });
    });
  });

  // The denylist lives in gitignored samples/, so this only runs where the
  // raw captures exist (i.e. wherever fixtures are regenerated).
  it.skipIf(!existsSync(DENYLIST_FILE))('contain none of the strings redacted from samples', () => {
    const denylist = readFileSync(DENYLIST_FILE, 'utf8').split('\n').filter(Boolean);
    expect(denylist.length).toBeGreaterThan(0);
    for (const { name, html } of fixtures) {
      // Substring match on text; exact match on attribute values, which are
      // structural only (class/id names would otherwise false-alarm on
      // generic words like "title").
      const doc = parse(html);
      const text = doc.documentElement.textContent ?? '';
      const attrs = attributeValues(doc);
      const leaked = denylist.filter((s) => text.includes(s) || attrs.has(s));
      expect(leaked, `${name} leaks redacted strings`).toEqual([]);
    }
  });
});
