// A widget is a <screenext-widget> host element with an open shadow root.
// Page CSS can't target the unknown custom tag or reach inside the shadow
// root, and the widget's CSS can't leak out.
import { buildClickThroughUrl } from './clickthrough';
import type { ManuscriptStats, Metric } from './stats-api';

export const WIDGET_TAG = 'screenext-widget';
export const MSID_ATTRIBUTE = 'data-screenext-msid';

export type WidgetState =
  | { kind: 'placeholder' }
  | { kind: 'loading' }
  | { kind: 'loaded'; stats: ManuscriptStats }
  | { kind: 'error' };

/** Labels shown (with "—") before stats arrive, so the widget's size never changes. */
export const PLACEHOLDER_LABELS = ['AI-generated'] as const;

export const WIDGET_CSS = `
:host {
  all: initial;
  display: block;
  margin: 4px 0;
  font: 12px/18px verdana, arial, helvetica, sans-serif;
  color: #333;
}
.screenext-widget {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  min-height: 18px;
}
.screenext-brand { font-weight: bold; color: #555; }
.screenext-metric-value { font-weight: bold; }
.screenext-muted { color: #999; }
.screenext-link { color: #1a5fb4; text-decoration: underline; }
.screenext-link:hover { color: #0b3d75; }
.screenext-spinner {
  width: 10px;
  height: 10px;
  border: 2px solid #ccc;
  border-top-color: #777;
  border-radius: 50%;
  animation: screenext-spin 0.8s linear infinite;
}
@keyframes screenext-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .screenext-spinner { animation: none; } }
`;

export function createWidgetHost(doc: Document, msid: string): HTMLElement {
  const host = doc.createElement(WIDGET_TAG);
  host.setAttribute(MSID_ATTRIBUTE, msid);
  // Inline display survives even if the shadow stylesheet hasn't applied yet.
  host.style.display = 'block';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = WIDGET_CSS;
  const root = doc.createElement('div');
  root.className = 'screenext-widget';
  shadow.append(style, root);
  renderWidget(host, { kind: 'placeholder' });
  return host;
}

function widgetRoot(host: HTMLElement): HTMLElement {
  const root = host.shadowRoot?.querySelector<HTMLElement>('.screenext-widget');
  if (!root) throw new Error('screenext: widget host has no shadow root');
  return root;
}

function span(doc: Document, className: string, text: string): HTMLSpanElement {
  const el = doc.createElement('span');
  el.className = className;
  el.textContent = text;
  return el;
}

export function formatMetric(metric: Metric): string {
  switch (metric.format) {
    case 'percent':
      return `${Math.round(metric.value * 100)}%`;
    case 'number':
      return metric.value.toLocaleString('en-US');
    case 'text':
      return String(metric.value);
  }
}

export interface RenderOptions {
  clickThroughEnabled: boolean;
}

export function renderWidget(
  host: HTMLElement,
  state: WidgetState,
  { clickThroughEnabled }: RenderOptions = { clickThroughEnabled: false },
): void {
  const doc = host.ownerDocument;
  const root = widgetRoot(host);
  root.dataset.state = state.kind;
  const children: Node[] = [span(doc, 'screenext-brand', 'Screening')];

  switch (state.kind) {
    case 'placeholder':
    case 'loading':
      // Same labels and "—" as the loaded layout, so nothing shifts.
      for (const label of PLACEHOLDER_LABELS) {
        const metric = span(doc, 'screenext-metric', `${label}: `);
        metric.append(span(doc, 'screenext-metric-value screenext-muted', '—'));
        children.push(metric);
      }
      if (state.kind === 'loading') {
        const spinner = span(doc, 'screenext-spinner', '');
        spinner.setAttribute('role', 'status');
        spinner.setAttribute('aria-label', 'Loading stats');
        children.push(spinner);
      }
      break;
    case 'loaded':
      // Renders whatever metrics the API returns: adding a stat needs no widget change.
      for (const m of state.stats.metrics) {
        const metric = span(doc, 'screenext-metric', `${m.label}: `);
        metric.dataset.key = m.key;
        metric.append(span(doc, 'screenext-metric-value', formatMetric(m)));
        children.push(metric);
      }
      if (state.stats.metrics.length === 0) children.push(span(doc, 'screenext-muted', 'No stats'));
      break;
    case 'error':
      children.push(span(doc, 'screenext-muted', 'Stats unavailable'));
      break;
  }

  // The link only needs the MSID, so it is offered in every state.
  const url = clickThroughEnabled ? buildClickThroughUrl(host.getAttribute(MSID_ATTRIBUTE) ?? '') : null;
  if (url) {
    const link = doc.createElement('a');
    link.className = 'screenext-link';
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Open in Curvenote ↗';
    children.push(link);
  }
  root.replaceChildren(...children);
}
