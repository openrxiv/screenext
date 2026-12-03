import { describe, expect, it } from 'vitest';
import { isMsid } from '../lib/msid';
import { placeWidgets } from '../lib/placement';
import { MSID_ATTRIBUTE, WIDGET_TAG } from '../lib/widget';
import { EXPECTED_COUNTS, fixtureUrl, loadFixture, precedes, type FixturePage, type Server } from './helpers';

const SERVERS: Server[] = ['biorxiv', 'medrxiv'];
const PAGES: FixturePage[] = ['queue', 'quicklist', 'quicklist-ae', 'view'];

function widgets(doc: Document): HTMLElement[] {
  return [...doc.querySelectorAll<HTMLElement>(WIDGET_TAG)];
}

describe.each(SERVERS)('placeWidgets on %s', (server) => {
  describe.each(PAGES)('%s page', (page) => {
    it(`places ${EXPECTED_COUNTS[page]} widgets, one per manuscript`, () => {
      const doc = loadFixture(page, server);
      const placed = placeWidgets(doc, fixtureUrl(page, server));
      expect(placed).toHaveLength(EXPECTED_COUNTS[page]);
      expect(widgets(doc)).toHaveLength(EXPECTED_COUNTS[page]);
      const msids = placed.map((p) => p.msid);
      expect(new Set(msids).size).toBe(msids.length);
      for (const msid of msids) {
        expect(isMsid(msid)).toBe(true);
        expect(msid.startsWith(server.toUpperCase() + '/')).toBe(true);
      }
    });

    it('is idempotent', () => {
      const doc = loadFixture(page, server);
      placeWidgets(doc, fixtureUrl(page, server));
      expect(placeWidgets(doc, fixtureUrl(page, server))).toEqual([]);
      expect(widgets(doc)).toHaveLength(EXPECTED_COUNTS[page]);
    });

    it('renders the placeholder in a shadow root', () => {
      const doc = loadFixture(page, server);
      const [first] = placeWidgets(doc, fixtureUrl(page, server));
      const root = first!.host.shadowRoot!.querySelector('.screenext-widget')!;
      expect(root.getAttribute('data-state')).toBe('placeholder');
      expect(root.textContent).toContain('AI-generated: —');
      // Nothing leaks into the light DOM.
      expect(first!.host.childNodes).toHaveLength(0);
    });
  });

  it('queue: widget sits below the item links and directly above its Status line', () => {
    const doc = loadFixture('queue', server);
    placeWidgets(doc, fixtureUrl('queue', server));
    const anchors = [...doc.querySelectorAll('a[name]')].filter((a) => isMsid(a.getAttribute('name')));
    widgets(doc).forEach((widget, i) => {
      const msid = widget.getAttribute(MSID_ATTRIBUTE);
      expect(anchors[i]!.getAttribute('name')).toBe(msid);
      expect(precedes(anchors[i]!, widget)).toBe(true);
      if (anchors[i + 1]) expect(precedes(widget, anchors[i + 1]!)).toBe(true);
      // The item's view link ([Full MS Info]) is above the widget.
      const viewLink = doc.querySelector(`a[href*="msid=${msid}"]`)!;
      expect(precedes(viewLink, widget)).toBe(true);
      const next = widget.nextElementSibling!;
      expect(next.tagName).toBe('DD');
      expect(next.textContent!.trim()).toMatch(/^Status:/);
    });
  });

  it.each(['quicklist', 'quicklist-ae'] as const)('%s: widget is at the end of the MSID cell, below the MSID', (page) => {
    const doc = loadFixture(page, server);
    placeWidgets(doc, fixtureUrl(page, server));
    expect(widgets(doc)).toHaveLength(EXPECTED_COUNTS[page]);
    for (const widget of widgets(doc)) {
      const msid = widget.getAttribute(MSID_ATTRIBUTE)!;
      const cell = widget.parentElement!;
      expect(cell.tagName).toBe('TD');
      expect(cell.lastElementChild).toBe(widget);
      expect(cell.textContent!.trim().startsWith(msid)).toBe(true);
      // Same row as this manuscript's checkbox, but not the checkbox cell.
      const box = cell.closest('tr')!.querySelector<HTMLInputElement>(`input[name=msid][value="${msid}"]`);
      expect(box).not.toBeNull();
      expect(cell.contains(box)).toBe(false);
    }
  });

  it('quicklist (staff): the MSID cell is the one with the linked MSID', () => {
    const doc = loadFixture('quicklist', server);
    placeWidgets(doc, fixtureUrl('quicklist', server));
    for (const widget of widgets(doc)) {
      const msid = widget.getAttribute(MSID_ATTRIBUTE);
      const link = [...widget.parentElement!.querySelectorAll('a')].find((a) => a.textContent!.trim() === msid);
      expect(link).toBeDefined();
      expect(precedes(link!, widget)).toBe(true);
    }
  });

  it('view: widget sits right after the dropdowns and above Status', () => {
    const doc = loadFixture('view', server);
    placeWidgets(doc, fixtureUrl('view', server));
    const [widget] = widgets(doc);
    expect(widget!.getAttribute(MSID_ATTRIBUTE)).toBe(`${server.toUpperCase()}/2017/008680`);
    expect(widget!.previousElementSibling!.matches('table.fullMSpulldownMain')).toBe(true);
    const status = [...doc.querySelectorAll('strong')].find((s) => s.textContent!.trim() === 'Status:');
    expect(precedes(widget!, status!)).toBe(true);
  });
});

describe('placeWidgets skips what it cannot place', () => {
  it('skips a queue item with no Status line, keeping the rest', () => {
    const doc = loadFixture('queue', 'biorxiv');
    const anchors = [...doc.querySelectorAll('a[name]')].filter((a) => isMsid(a.getAttribute('name')));
    // Remove every <dd> between the first and second items.
    for (const dd of doc.querySelectorAll('dd')) {
      if (precedes(anchors[0]!, dd) && precedes(dd, anchors[1]!)) dd.remove();
    }
    const placed = placeWidgets(doc, fixtureUrl('queue', 'biorxiv'));
    expect(placed).toHaveLength(17);
    expect(placed.map((p) => p.msid)).not.toContain(anchors[0]!.getAttribute('name'));
  });

  it('places nothing on the view page when the msid param is missing, invalid or not on the page', () => {
    for (const msid of [null, 'nonsense', 'BIORXIV/1999/000001']) {
      const doc = loadFixture('view', 'biorxiv');
      const url = fixtureUrl('view', 'biorxiv');
      if (msid === null) url.searchParams.delete('msid');
      else url.searchParams.set('msid', msid);
      expect(placeWidgets(doc, url)).toEqual([]);
    }
  });

  it('places nothing on other URLs', () => {
    const doc = loadFixture('queue', 'biorxiv');
    expect(placeWidgets(doc, new URL('https://biorxiv-bp-dev.highwiretest.com/tracking/notes'))).toEqual([]);
    expect(placeWidgets(doc, new URL('https://example.org/tracking/queue'))).toEqual([]);
    expect(widgets(doc)).toHaveLength(0);
  });
});
