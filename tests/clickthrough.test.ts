import { describe, expect, it } from 'vitest';
import { buildClickThroughUrl, DEFAULT_CLICKTHROUGH_URL_TEMPLATE } from '../lib/clickthrough';

describe('buildClickThroughUrl', () => {
  it('uses the Curvenote screening URL by default, keeping slashes', () => {
    expect(buildClickThroughUrl('BIORXIV/2026/770627')).toBe(
      'https://openrxiv-screening.curvenote.com/screen/BIORXIV/2026/770627',
    );
    expect(buildClickThroughUrl('MEDRXIV/2026/123456', DEFAULT_CLICKTHROUGH_URL_TEMPLATE)).toBe(
      'https://openrxiv-screening.curvenote.com/screen/MEDRXIV/2026/123456',
    );
  });

  it('fills a custom template', () => {
    expect(buildClickThroughUrl('BIORXIV/2026/770627', 'https://x.test/{id}?again={id}')).toBe(
      'https://x.test/BIORXIV/2026/770627?again=BIORXIV/2026/770627',
    );
  });

  it.each(['', 'BIORXIV/2026/770627/../../evil', 'javascript:alert(1)', 'BIORXIV/2026/77062'])(
    'returns null for non-MSID %j',
    (id) => {
      expect(buildClickThroughUrl(id)).toBeNull();
    },
  );
});
