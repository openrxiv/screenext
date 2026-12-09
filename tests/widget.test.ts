import { describe, expect, it, vi } from 'vitest';
import type { CheckResult } from '../lib/screening-api';
import { createWidgetHost, formatFractions, renderWidget, type WidgetActions, type WidgetState } from '../lib/widget';

const MSID = 'BIORXIV/2017/008680';
const VERDICT = {
  prediction: 'Mixed',
  headline: 'Some AI-assisted writing detected',
  fractionAi: 0.12,
  fractionAiAssisted: 0.214,
  fractionHuman: 0.666,
  wordsSent: 2000,
};

const root = (host: HTMLElement) => host.shadowRoot!.querySelector<HTMLElement>('.screenext-widget')!;
const text = (host: HTMLElement) => root(host).textContent;
const buttons = (host: HTMLElement) => [...host.shadowRoot!.querySelectorAll('button')];
const result = (r: Omit<CheckResult, 'msid'>): WidgetState => ({ kind: 'result', result: { msid: MSID, ...r } });

function render(state: WidgetState, actions?: WidgetActions) {
  const host = createWidgetHost(document, MSID);
  renderWidget(host, state, { clickThroughEnabled: false, actions });
  return host;
}

describe('widget', () => {
  it('formats the fractions as rounded percentages', () => {
    expect(formatFractions(VERDICT)).toBe('12% AI · 21% AI-assisted');
  });

  it('renders a done verdict with the headline on hover', () => {
    const host = render(result({ state: 'done', verdict: VERDICT }));
    expect(text(host)).toBe('AI Check: Mixed · 12% AI · 21% AI-assisted');
    expect(host.shadowRoot!.querySelector<HTMLElement>('.screenext-value')!.title).toBe('Some AI-assisted writing detected');
    expect(root(host).dataset.state).toBe('done');
  });

  it('keeps the placeholder label, so nothing shifts when results arrive', () => {
    const host = createWidgetHost(document, MSID);
    expect(text(host)).toBe('AI Check: —');
    expect(host.shadowRoot!.querySelector('.screenext-spinner')).toBeNull();
    renderWidget(host, { kind: 'loading' });
    expect(text(host)).toBe('AI Check: —');
    expect(host.shadowRoot!.querySelector('.screenext-spinner[role=status]')).not.toBeNull();
  });

  it.each([
    [result({ state: 'not_started' }), 'AI Check: Not checkedRun AI check', ['Run AI check']],
    [result({ state: 'in_progress' }), 'AI Check: Check in progress', []],
    [result({ state: 'failed', failure: { code: 'check_failed', message: 'The check could not be completed.' } }), 'AI Check: The check could not be completed.Run again', ['Run again']],
    [result({ state: 'failed', failure: { code: 'too_little_text', message: 'Too little text to check.' } }), 'AI Check: Too little text to check.', []],
    [result({ state: 'failed', failure: { code: 'check_not_available', message: 'Not available.' } }), 'AI Check: Not available.', []],
    [{ kind: 'signedOut' }, 'AI Check: Sign in to Screening', ['Sign in to Screening']],
    [{ kind: 'starting' }, 'AI Check: Starting check', []],
    [{ kind: 'limited', resetsAt: null }, "AI Check: Today's limit on new checks has been reached", []],
    [{ kind: 'startError', message: "Couldn't start the check.", retryable: true }, "AI Check: Couldn't start the check.Try again", ['Try again']],
    [{ kind: 'startError', message: 'Not found.', retryable: false }, 'AI Check: Not found.', []],
    [{ kind: 'timedOut' }, 'AI Check: Taking longer than expected. Reload later to see the result.', []],
    [{ kind: 'error' }, 'AI Check: Stats unavailable', []],
  ] as Array<[WidgetState, string, string[]]>)('renders %j', (state, expected, buttonLabels) => {
    const host = render(state, { run: vi.fn(), signIn: vi.fn() });
    expect(text(host)).toBe(expected);
    expect(buttons(host).map((b) => b.textContent)).toEqual(buttonLabels);
  });

  it('runs the check for this manuscript once per click, without the click reaching the page', () => {
    const actions = { run: vi.fn(), signIn: vi.fn() };
    const host = render(result({ state: 'not_started' }), actions);
    document.body.append(host);
    const pageClick = vi.fn();
    document.body.addEventListener('click', pageClick);
    const button = buttons(host)[0]!;
    button.click();
    button.click();
    expect(actions.run).toHaveBeenCalledTimes(1);
    expect(actions.run).toHaveBeenCalledWith(MSID);
    expect(button.disabled).toBe(true);
    expect(pageClick).not.toHaveBeenCalled();
    host.remove();
  });

  it('signs in from the signed-out button', () => {
    const actions = { run: vi.fn(), signIn: vi.fn() };
    buttons(render({ kind: 'signedOut' }, actions))[0]!.click();
    expect(actions.signIn).toHaveBeenCalledTimes(1);
    expect(actions.run).not.toHaveBeenCalled();
  });

  it('puts Open in Curvenote on its own line below the AI Check row, as a button-styled link', () => {
    const host = createWidgetHost(document, MSID);
    renderWidget(host, result({ state: 'done', verdict: VERDICT }), { clickThroughEnabled: true });
    const [row, link] = [...root(host).children];
    expect(row!.className).toBe('screenext-row');
    expect(row!.textContent).toBe('AI Check: Mixed · 12% AI · 21% AI-assisted');
    expect(link!.tagName).toBe('A');
    expect(link!.classList.contains('screenext-open')).toBe(true);
    expect(link!.textContent).toBe('Open in Curvenote ↗');
  });

  it('disables buttons when no actions are wired', () => {
    expect(buttons(render(result({ state: 'not_started' })))[0]!.disabled).toBe(true);
  });
});
