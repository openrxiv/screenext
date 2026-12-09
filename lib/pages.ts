// Page detection and every bioRxiv/medRxiv selector live here. Locators
// depend only on elements, structural attributes and MSIDs, never on other
// visible text, so they work whichever lines a manuscript has and on the
// scrubbed fixtures. A locator never guesses: if the preferred spot is
// missing it falls back to a fixed one, and an item with neither is skipped.
import { HOSTS } from './hosts';
import { isMsid } from './msid';
import { INDENT_PROPERTY } from './widget';

export type PageType = 'queue' | 'quicklist' | 'view';

/** Which tracking page a URL is, or null if the extension shouldn't run. */
export function detectPageType(url: URL): PageType | null {
  if (url.protocol !== 'https:' || !(HOSTS as readonly string[]).includes(url.host)) return null;
  switch (url.pathname) {
    case '/tracking/queue':
      return url.searchParams.get('quickList') === 'true' ? 'quicklist' : 'queue';
    case '/tracking/view':
      return 'view';
    default:
      return null;
  }
}

export interface WidgetSlot {
  msid: string;
  insert(host: HTMLElement): void;
}


/**
 * Queue: each item starts at <a name="MSID">, followed by its link list and
 * then its status list of <dd> lines (Status, Date Received, …, Archiving
 * Status, sometimes Ingest RefID). The widget goes after the last line of
 * that list, with its row lined up with the lines' labels.
 */
function queueSlots(doc: Document): WidgetSlot[] {
  const anchors = [...doc.querySelectorAll('a[name]')].filter((a) => isMsid(a.getAttribute('name')));
  const slots: WidgetSlot[] = [];
  anchors.forEach((anchor, i) => {
    const nextAnchor = anchors[i + 1] ?? null;
    const first = firstElementAfter(doc, anchor, (el) => el.tagName === 'DD', nextAnchor);
    if (!first?.parentNode) return;
    const last = lastStatusLine(doc, first, nextAnchor);
    slots.push({
      msid: anchor.getAttribute('name')!,
      insert: (host) => {
        last.after(host);
        host.style.setProperty(INDENT_PROPERTY, textIndent(last, host));
      },
    });
  });
  return slots;
}

const hasText = (el: Element) => (el.textContent ?? '').trim() !== '';

/**
 * From the first status <dd>, step over the rest of the list: <dd>s with
 * text, empty <dd>s, and the <font>s the page wraps some lines in without
 * closing them. Anything else (the <br> after the list) ends it.
 */
function lastStatusLine(doc: Document, first: Element, stop: Element | null): Element {
  const walker = doc.createTreeWalker(doc.body ?? doc.documentElement, NodeFilter.SHOW_ELEMENT);
  let last = first;
  walker.currentNode = lastDescendant(first);
  let node: Node | null;
  while ((node = walker.nextNode()) && node !== stop) {
    const el = node as Element;
    if (el.tagName === 'FONT') continue;
    if (el.tagName !== 'DD') break;
    if (hasText(el)) last = el;
    walker.currentNode = lastDescendant(el);
  }
  return last;
}

/**
 * How far right of the host the status line's text starts, as laid out on
 * screen, so "AI Check:" lines up with "Status:" whatever the page's CSS.
 * Falls back to the <dd>'s computed margin when there's no layout (tests).
 */
function textIndent(line: Element, host: HTMLElement): string {
  const doc = line.ownerDocument;
  const label = line.querySelector('strong, b') ?? line;
  const textLeft = label.getBoundingClientRect().left;
  const hostLeft = host.getBoundingClientRect().left;
  if (textLeft > 0 || hostLeft > 0) return `${Math.max(0, Math.round(textLeft - hostLeft))}px`;
  const margin = doc.defaultView?.getComputedStyle(line).marginLeft;
  return margin && margin !== '0px' ? margin : '40px';
}

/** Walk forward in document order from `start` to the first element matching `test`, stopping at `stop`. */
function firstElementAfter(doc: Document, start: Element, test: (el: Element) => boolean, stop: Element | null): Element | null {
  const walker = doc.createTreeWalker(doc.body ?? doc.documentElement, NodeFilter.SHOW_ELEMENT);
  // Start after the start element's own descendants.
  let node: Node | null = lastDescendant(start);
  walker.currentNode = node;
  while ((node = walker.nextNode())) {
    if (node === stop) return null;
    if (test(node as Element)) return node as Element;
  }
  return null;
}

function lastDescendant(el: Element): Element {
  let last = el;
  while (last.lastElementChild) last = last.lastElementChild;
  return last;
}

/**
 * Quicklist: each row has a checkbox input[name=msid]. The widget goes at the
 * end of the same row's MSID cell, i.e. below the MSID. Depending on the role,
 * the MSID is either a /tracking/view link (staff) or plain text followed by
 * tags such as "AIMR" (ae), so the cell is found by its text, not by a link.
 */
function quicklistSlots(doc: Document): WidgetSlot[] {
  const slots: WidgetSlot[] = [];
  // Filter on .type: the page writes type="CHECKBOX", and attribute selectors
  // are case-sensitive in some DOM implementations (e.g. happy-dom).
  const boxes = [...doc.querySelectorAll<HTMLInputElement>('input[name=msid]')].filter(
    (input) => input.type === 'checkbox' && isMsid(input.value),
  );
  for (const box of boxes) {
    const cell = findMsidCell(box, box.value);
    if (cell) slots.push({ msid: box.value, insert: (host) => cell.append(host) });
  }
  return slots;
}

/**
 * Climb the enclosing rows until one has a direct cell (other than the
 * checkbox's own cell) whose text starts with the MSID.
 */
function findMsidCell(box: Element, msid: string): HTMLTableCellElement | null {
  for (let row = box.closest('tr'); row; row = row.parentElement?.closest('tr') ?? null) {
    const cell = [...row.children].find(
      (td): td is HTMLTableCellElement =>
        td.tagName === 'TD' && !td.contains(box) && (td.textContent ?? '').trim().startsWith(msid),
    );
    if (cell) return cell;
  }
  return null;
}

/**
 * View: one manuscript, identified by the msid URL param and confirmed on the
 * page. Its status lines (`<font><strong>Label:</strong> value</font><br>`)
 * are all in the first <p> after the Jump to / Edit / File Management
 * dropdowns (table.fullMSpulldownMain). The widget is appended to that <p>,
 * so it ends the list whichever lines the manuscript has. Without the <p>, it
 * goes directly after the dropdowns, above "Status:".
 */
function viewSlots(doc: Document, url: URL): WidgetSlot[] {
  const msid = url.searchParams.get('msid');
  if (!msid || !isMsid(msid)) return [];
  const dropdowns = doc.querySelector('table.fullMSpulldownMain');
  if (!dropdowns || !doc.body?.textContent?.includes(msid)) return [];
  const statusBlock = firstElementAfter(doc, dropdowns, (el) => el.tagName === 'P', null);
  if (statusBlock) return [{ msid, insert: (host) => statusBlock.append(host) }];
  return [{ msid, insert: (host) => dropdowns.after(host) }];
}

export function locateSlots(doc: Document, pageType: PageType, url: URL): WidgetSlot[] {
  switch (pageType) {
    case 'queue':
      return queueSlots(doc);
    case 'quicklist':
      return quicklistSlots(doc);
    case 'view':
      return viewSlots(doc, url);
  }
}
