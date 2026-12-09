// A widget is a <screenext-widget> host element with an open shadow root.
// Page CSS can't target the unknown custom tag or reach inside the shadow
// root, and the widget's CSS can't leak out.
import { buildClickThroughUrl } from './clickthrough';
import { UNRETRYABLE_FAILURES, type CheckResult, type Verdict } from './screening-api';

export const WIDGET_TAG = 'screenext-widget';
export const MSID_ATTRIBUTE = 'data-screenext-msid';

export type WidgetState =
  /** Before anything is known. */
  | { kind: 'placeholder' }
  /** A request is taking a while. */
  | { kind: 'loading' }
  /** What Screening says about the check (done, not started, in progress, failed). */
  | { kind: 'result'; result: CheckResult }
  /** The person must sign in to Screening. */
  | { kind: 'signedOut' }
  /** The Run button was clicked; waiting for Screening. */
  | { kind: 'starting' }
  /** 429 daily_limit_reached. */
  | { kind: 'limited'; resetsAt: string | null }
  /** Starting failed. `retryable` brings the Run button back. */
  | { kind: 'startError'; message: string; retryable: boolean }
  /** Polled for POLL_GIVE_UP_MS without finishing. */
  | { kind: 'timedOut' }
  /** The result couldn't be read (network, 5xx, rate limit). */
  | { kind: 'error' };

/** Host style property: the left indent of the AI Check row, matching the page's own lines (e.g. a <dd>). */
export const INDENT_PROPERTY = '--screenext-indent';

// Matches the tracking pages' status lines: <font face="verdana,arial,helvetica" size="-1">
// with a bold label. Custom properties survive `all: initial`, so the indent passes through.
export const WIDGET_CSS = `
:host {
  all: initial;
  display: block;
  font: small verdana, arial, helvetica, sans-serif;
  color: #000;
}
.screenext-row {
  padding-left: var(--screenext-indent, 0px);
  min-height: 1.4em;
}
.screenext-label { font-weight: bold; }
.screenext-muted { color: #666; }
.screenext-button {
  font: inherit;
  color: #1a5fb4;
  background: #fff;
  border: 1px solid #9fb8d8;
  border-radius: 3px;
  padding: 0 6px;
  margin-left: 6px;
  line-height: 1.4;
  cursor: pointer;
}
.screenext-label + .screenext-button { margin-left: 0; }
.screenext-button:hover { background: #eef4fb; }
.screenext-button:disabled { color: #999; border-color: #ccc; cursor: default; background: #fff; }
.screenext-report {
  font: inherit;
  color: #1a5fb4;
  background: none;
  border: 0;
  padding: 0;
  margin-left: 6px;
  text-decoration: underline;
  cursor: pointer;
}
.screenext-report:hover { color: #0b3d75; }
.screenext-report:disabled { color: #666; text-decoration: none; cursor: default; }
.screenext-spinner {
  display: inline-block;
  vertical-align: middle;
  width: 9px;
  height: 9px;
  margin-left: 6px;
  border: 2px solid #ccc;
  border-top-color: #777;
  border-radius: 50%;
  animation: screenext-spin 0.8s linear infinite;
}
.screenext-open {
  display: inline-block;
  margin: 6px 0 8px;
  padding: 6px 14px;
  border-radius: 4px;
  background: #1a5fb4;
  color: #fff;
  font-weight: bold;
  text-decoration: none;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
}
.screenext-open:hover { background: #0b3d75; }
.screenext-open:focus-visible { outline: 2px solid #0b3d75; outline-offset: 2px; }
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

function spinner(doc: Document, label: string): HTMLSpanElement {
  const el = span(doc, 'screenext-spinner', '');
  el.setAttribute('role', 'status');
  el.setAttribute('aria-label', label);
  return el;
}

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`;

/** "12% AI · 21% AI-assisted": the part after the prediction. */
export function formatFractions(v: Verdict): string {
  return `${percent(v.fractionAi)} AI · ${percent(v.fractionAiAssisted)} AI-assisted`;
}

/** The bold label before every state, so nothing shifts when results arrive. */
const LABEL = 'AI Check:';

export interface WidgetActions {
  /** Start the check for this manuscript (Run AI check / Run again / Try again). */
  run(msid: string): void;
  /** Open the Screening sign-in window. */
  signIn(): void;
  /** Open this manuscript's report in a new tab (the background fetches a fresh link). */
  openReport?(msid: string): Promise<'ok' | 'signed_out' | 'unavailable'>;
}

/** How long a "couldn't open" message replaces the View report link. */
export const REPORT_MESSAGE_MS = 4000;
const REPORT_LABEL = 'View report ↗';

export interface RenderOptions {
  clickThroughEnabled: boolean;
  actions?: WidgetActions;
}

export function renderWidget(
  host: HTMLElement,
  state: WidgetState,
  { clickThroughEnabled, actions }: RenderOptions = { clickThroughEnabled: false },
): void {
  const doc = host.ownerDocument;
  const root = widgetRoot(host);
  const msid = host.getAttribute(MSID_ATTRIBUTE) ?? '';
  root.dataset.state = state.kind === 'result' ? state.result.state : state.kind;
  // One row in the page's own "Label: value" style, then the optional Open button below it.
  const row = doc.createElement('div');
  row.className = 'screenext-row';
  const children: Node[] = [span(doc, 'screenext-label', LABEL), doc.createTextNode(' ')];

  const button = (text: string, onClick: () => void) => {
    const el = doc.createElement('button');
    el.type = 'button';
    el.className = 'screenext-button';
    el.textContent = text;
    el.disabled = !actions;
    el.addEventListener('click', (event) => {
      // Don't let the click reach the host page's handlers.
      event.preventDefault();
      event.stopPropagation();
      el.disabled = true; // one click, one request
      onClick();
    });
    return el;
  };
  const runButton = (text: string) => button(text, () => actions?.run(msid));
  // A link-styled button: there is no URL in the page, only a request for one on click.
  const reportButton = () => {
    const el = doc.createElement('button');
    el.type = 'button';
    el.className = 'screenext-report';
    el.textContent = REPORT_LABEL;
    el.disabled = !actions?.openReport;
    el.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (el.disabled || !actions?.openReport) return;
      el.disabled = true; // one click, one request
      el.textContent = 'Opening report…';
      const outcome = await actions.openReport(msid).catch(() => 'unavailable' as const);
      if (outcome === 'ok') {
        el.textContent = REPORT_LABEL;
        el.disabled = false;
        return;
      }
      el.textContent = outcome === 'signed_out' ? 'Sign in to open the report' : 'Report unavailable';
      setTimeout(() => {
        el.textContent = REPORT_LABEL;
        el.disabled = false;
      }, REPORT_MESSAGE_MS);
    });
    return el;
  };
  const muted = (text: string) => span(doc, 'screenext-muted', text);

  switch (state.kind) {
    case 'placeholder':
    case 'loading':
      children.push(muted('—'));
      if (state.kind === 'loading') children.push(spinner(doc, 'Loading'));
      break;
    case 'result': {
      const { result } = state;
      switch (result.state) {
        case 'done': {
          const v = result.verdict!;
          const value = span(doc, 'screenext-value', `${v.prediction} · ${formatFractions(v)}`);
          if (v.headline) value.title = v.headline;
          children.push(value, reportButton());
          break;
        }
        case 'not_started':
          children.push(muted('Not checked'), runButton('Run AI check'));
          break;
        case 'in_progress':
          children.push(muted('Check in progress'), spinner(doc, 'Check in progress'));
          break;
        case 'failed': {
          const failure = result.failure!;
          children.push(muted(failure.message));
          if (!UNRETRYABLE_FAILURES.has(failure.code)) children.push(runButton('Run again'));
          break;
        }
      }
      break;
    }
    case 'signedOut':
      children.push(button('Sign in to Screening', () => actions?.signIn()));
      break;
    case 'starting':
      children.push(muted('Starting check'), spinner(doc, 'Starting check'));
      break;
    case 'limited':
      children.push(muted("Today's limit on new checks has been reached"));
      break;
    case 'startError':
      children.push(muted(state.message));
      if (state.retryable) children.push(runButton('Try again'));
      break;
    case 'timedOut':
      children.push(muted('Taking longer than expected. Reload later to see the result.'));
      break;
    case 'error':
      children.push(muted('Stats unavailable'));
      break;
  }

  row.replaceChildren(...children);
  const rows: Node[] = [row];
  // The link only needs the MSID, so it is offered in every state.
  const url = clickThroughEnabled ? buildClickThroughUrl(msid) : null;
  if (url) {
    const link = doc.createElement('a');
    link.className = 'screenext-link screenext-open';
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Open in Curvenote ↗';
    rows.push(link);
  }
  root.replaceChildren(...rows);
}
