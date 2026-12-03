import { isMsid } from './msid';
import { detectPageType, locateSlots } from './pages';
import { createWidgetHost, MSID_ATTRIBUTE, WIDGET_TAG } from './widget';

export interface PlacedWidget {
  msid: string;
  host: HTMLElement;
}

/**
 * Insert a placeholder widget for every locatable manuscript on the page.
 * Idempotent: manuscripts that already have a widget are skipped, and only
 * newly inserted widgets are returned.
 */
export function placeWidgets(doc: Document, url: URL): PlacedWidget[] {
  const pageType = detectPageType(url);
  if (!pageType) return [];

  const existing = new Set(
    [...doc.querySelectorAll(`${WIDGET_TAG}[${MSID_ATTRIBUTE}]`)].map((el) => el.getAttribute(MSID_ATTRIBUTE)),
  );
  const placed: PlacedWidget[] = [];
  for (const slot of locateSlots(doc, pageType, url)) {
    if (!isMsid(slot.msid) || existing.has(slot.msid)) continue;
    const host = createWidgetHost(doc, slot.msid);
    slot.insert(host);
    existing.add(slot.msid);
    placed.push({ msid: slot.msid, host });
  }
  return placed;
}
