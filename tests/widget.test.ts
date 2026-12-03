import { describe, expect, it } from 'vitest';
import { mockStatsFor } from '../lib/stats-api';
import { createWidgetHost, formatMetric, renderWidget } from '../lib/widget';

const MSID = 'BIORXIV/2017/008680';

function shadowText(host: HTMLElement) {
  return host.shadowRoot!.querySelector('.screenext-widget')!.textContent;
}

describe('widget', () => {
  it('formats metrics', () => {
    expect(formatMetric({ key: 'k', label: 'L', value: 0.874, format: 'percent' })).toBe('87%');
    expect(formatMetric({ key: 'k', label: 'L', value: 12345, format: 'number' })).toBe('12,345');
    expect(formatMetric({ key: 'k', label: 'L', value: 3, format: 'text' })).toBe('3');
  });

  it('renders loaded metrics generically', () => {
    const host = createWidgetHost(document, MSID);
    const stats = {
      msid: MSID,
      metrics: [
        { key: 'ai_generated_confidence', label: 'AI-generated', value: 0.87, format: 'percent' as const },
        { key: 'future', label: 'Something new', value: 4, format: 'number' as const },
      ],
    };
    renderWidget(host, { kind: 'loaded', stats });
    expect(shadowText(host)).toBe('ScreeningAI-generated: 87%Something new: 4');
  });

  it('shows the same layout for placeholder and loading, with a spinner only when loading', () => {
    const host = createWidgetHost(document, MSID);
    expect(shadowText(host)).toBe('ScreeningAI-generated: —');
    expect(host.shadowRoot!.querySelector('.screenext-spinner')).toBeNull();
    renderWidget(host, { kind: 'loading' });
    expect(shadowText(host)).toBe('ScreeningAI-generated: —');
    expect(host.shadowRoot!.querySelector('.screenext-spinner[role=status]')).not.toBeNull();
  });

  it('renders the error state', () => {
    const host = createWidgetHost(document, MSID);
    renderWidget(host, { kind: 'error' });
    expect(shadowText(host)).toBe('ScreeningStats unavailable');
  });

  it('renders mock stats as a percentage', () => {
    const host = createWidgetHost(document, MSID);
    renderWidget(host, { kind: 'loaded', stats: mockStatsFor(MSID) });
    expect(shadowText(host)).toMatch(/^ScreeningAI-generated: \d{1,3}%$/);
  });
});
