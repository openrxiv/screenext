// Builds committed test fixtures from the raw page captures in samples/
// (gitignored). Scrubbing is allow-list based: any text, attribute or link
// not explicitly kept is removed, so personal data can't slip through.
//
// Outputs:
//   tests/fixtures/<page>.biorxiv.html, tests/fixtures/<page>.medrxiv.html
//   samples/redacted-strings.txt  (gitignored; read by the guard test)
//
// Run: pnpm fixtures
import { readFileSync, writeFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { isMsid } from '../lib/msid.ts';

const PAGES = [
  { page: 'queue', file: 'samples/queue/queue_sample.html', expected: 18 },
  { page: 'quicklist', file: 'samples/quicklist/quicklist_sample.html', expected: 143 },
  // Quicklist as seen by the "ae" role: the MSID is plain text, not a link.
  { page: 'quicklist-ae', file: 'samples/quicklist-ae/quicklist-ae_sample.html', expected: 17 },
  { page: 'view', file: 'samples/view/view_sample.html', expected: 1 },
] as const;

const DEV_HOST = 'biorxiv-bp-dev.highwiretest.com';
const PLACEHOLDER = 'Redacted';

// UI labels that are safe to keep and useful for reading fixtures/tests.
const KEPT_LABELS = new Set(
  [
    '[Full MS Info]', '[Abstract]', '[Create a Note]', '[Top of queue]',
    'Status:', 'Archiving Status:', 'jump to', 'edit', 'file management', 'Select for Q',
  ].map((s) => s.toLowerCase()),
);

const REMOVED_ELEMENTS = 'script, style, link, noscript, iframe, object, embed, meta, title, base';

// Structural attributes only. Everything else is removed.
const KEPT_ATTRIBUTES = new Set([
  'class', 'id', 'colspan', 'rowspan', 'align', 'valign', 'width', 'height',
  'cellpadding', 'cellspacing', 'border', 'type',
]);

const NODE_TEXT = 3;
const NODE_COMMENT = 8;

function keepText(text: string): boolean {
  const t = text.trim();
  if (t === '' || /^[\s[\]()|,;:.\-–—•·]*$/.test(t)) return true;
  return isMsid(t) || KEPT_LABELS.has(t.toLowerCase());
}

function rewriteHref(href: string): string | null {
  const match = /\/tracking\/view\?msid=([A-Z]+\/\d{4}\/\d{6})/.exec(href);
  if (match && isMsid(match[1])) return `https://${DEV_HOST}/tracking/view?msid=${match[1]}`;
  return null;
}

function scrubAttributes(el: Element): void {
  const tag = el.tagName.toLowerCase();
  for (const { name, value } of [...el.attributes]) {
    const keep =
      KEPT_ATTRIBUTES.has(name) ||
      (name === 'name' && tag === 'a' && isMsid(value)) ||
      (name === 'name' && tag === 'input' && value === 'msid') ||
      (name === 'value' && tag === 'input' && isMsid(value));
    if (keep) continue;
    el.removeAttribute(name);
    if (name === 'href') {
      const href = rewriteHref(value);
      if (href) el.setAttribute('href', href);
    }
  }
}

function countItems(page: string, doc: Document): number {
  switch (page) {
    case 'queue':
      return [...doc.querySelectorAll('a[name]')].filter((a) => isMsid(a.getAttribute('name'))).length;
    case 'quicklist':
    case 'quicklist-ae':
      // Filter on the .type property: the page uses type="CHECKBOX", and
      // happy-dom (unlike Chrome) matches attribute selectors case-sensitively.
      return [...doc.querySelectorAll<HTMLInputElement>('input[name=msid]')].filter(
        (i) => i.type === 'checkbox' && isMsid(i.value),
      ).length;
    default:
      return doc.querySelectorAll('table.fullMSpulldownMain').length;
  }
}

function scrub(doc: Document, redacted: Set<string>): void {
  doc.querySelectorAll(REMOVED_ELEMENTS).forEach((el) => el.remove());

  const textAndComments: Node[] = [];
  const walk = (node: Node): void => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === NODE_TEXT || child.nodeType === NODE_COMMENT) textAndComments.push(child);
      else walk(child);
    }
  };
  walk(doc);
  for (const node of textAndComments) {
    if (node.nodeType === NODE_COMMENT) {
      node.parentNode?.removeChild(node);
    } else if (!keepText(node.textContent ?? '')) {
      const original = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (original.length >= 4) redacted.add(original);
      node.textContent = PLACEHOLDER;
    }
  }

  doc.querySelectorAll('*').forEach(scrubAttributes);
}

function toMedrxiv(html: string): string {
  return html.replaceAll('BIORXIV/', 'MEDRXIV/').replaceAll('biorxiv-bp-dev.', 'medrxiv-bp-dev.');
}

const window = new Window();
const redacted = new Set<string>();

for (const { page, file, expected } of PAGES) {
  const raw = new window.DOMParser().parseFromString(readFileSync(file, 'utf8'), 'text/html') as unknown as Document;
  const before = countItems(page, raw);
  scrub(raw, redacted);
  const after = countItems(page, raw);
  if (before !== expected || after !== expected) {
    throw new Error(`${page}: expected ${expected} items, raw had ${before}, scrubbed has ${after}`);
  }
  const html = `<!doctype html>\n${raw.documentElement.outerHTML}\n`;
  writeFileSync(`tests/fixtures/${page}.biorxiv.html`, html);
  writeFileSync(`tests/fixtures/${page}.medrxiv.html`, toMedrxiv(html));
  console.log(`${page}: ${after} items, ${(html.length / 1024).toFixed(0)} KB`);
}

// Strings that also appear in kept labels/placeholder would false-alarm the guard.
const denylist = [...redacted]
  .filter((s) => !s.includes(PLACEHOLDER) && ![...KEPT_LABELS].some((l) => l.includes(s.toLowerCase())))
  .sort();
writeFileSync('samples/redacted-strings.txt', denylist.join('\n') + '\n');
console.log(`redacted ${denylist.length} distinct strings -> samples/redacted-strings.txt`);
await window.happyDOM.close();
