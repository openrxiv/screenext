// Page detection and every bioRxiv/medRxiv selector live here. Locators
// depend only on elements and structural attributes, never on visible text
// other than MSIDs, so they work on the scrubbed fixtures as well as the live
// pages. A locator never guesses: an item whose insertion point can't be
// found is skipped.
import { HOSTS } from './hosts';
import { isMsid } from './msid';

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
 * Queue: each item starts at <a name="MSID">. The widget goes immediately
 * before the item's first <dd> (its "Status:" line), i.e. below the
 * [Full MS Info] … [Top of queue] link list.
 */
function queueSlots(doc: Document): WidgetSlot[] {
  const anchors = [...doc.querySelectorAll('a[name]')].filter((a) => isMsid(a.getAttribute('name')));
  const slots: WidgetSlot[] = [];
  anchors.forEach((anchor, i) => {
    const nextAnchor = anchors[i + 1] ?? null;
    const dd = firstElementAfter(doc, anchor, 'DD', nextAnchor);
    if (!dd?.parentNode) return;
    slots.push({ msid: anchor.getAttribute('name')!, insert: (host) => dd.before(host) });
  });
  return slots;
}

/** Walk forward in document order from `start` to the first `tagName`, stopping at `stop`. */
function firstElementAfter(doc: Document, start: Element, tagName: string, stop: Element | null): Element | null {
  const walker = doc.createTreeWalker(doc.body ?? doc.documentElement, NodeFilter.SHOW_ELEMENT);
  // Start after the start element's own descendants.
  let node: Node | null = lastDescendant(start);
  walker.currentNode = node;
  while ((node = walker.nextNode())) {
    if (node === stop) return null;
    if ((node as Element).tagName === tagName) return node as Element;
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
 * page. The widget goes directly after the Jump to / Edit / File Management
 * dropdown table, above the "Status:" line.
 */
function viewSlots(doc: Document, url: URL): WidgetSlot[] {
  const msid = url.searchParams.get('msid');
  if (!msid || !isMsid(msid)) return [];
  const dropdowns = doc.querySelector('table.fullMSpulldownMain');
  if (!dropdowns || !doc.body?.textContent?.includes(msid)) return [];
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
