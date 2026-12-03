import { describe, expect, it } from 'vitest';
import { isMsid } from '../lib/msid';

describe('isMsid', () => {
  it.each(['BIORXIV/2017/008680', 'MEDRXIV/2026/123456'])('accepts %s', (id) => {
    expect(isMsid(id)).toBe(true);
  });

  it.each([
    'biorxiv/2017/008680',
    'ARXIV/2017/008680',
    'BIORXIV/17/008680',
    'BIORXIV/2017/8680',
    'BIORXIV/2017/0086801',
    ' BIORXIV/2017/008680',
    'BIORXIV/2017/008680/extra',
    '',
    null,
    undefined,
  ])('rejects %j', (id) => {
    expect(isMsid(id)).toBe(false);
  });
});
