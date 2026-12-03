import { describe, expect, it } from 'vitest';
import { buildMatchPatterns, HOSTS } from '../lib/hosts';

describe('hosts', () => {
  it('lists the production and dev hosts for both servers', () => {
    expect([...HOSTS].sort()).toEqual([
      'biorxiv-bp-dev.highwiretest.com',
      'medrxiv-bp-dev.highwiretest.com',
      'submit.biorxiv.org',
      'submit.medrxiv.org',
    ]);
  });

  it('builds exactly the queue and view patterns for each host', () => {
    const patterns = buildMatchPatterns();
    expect(patterns).toHaveLength(8);
    for (const host of HOSTS) {
      expect(patterns).toContain(`https://${host}/tracking/queue*`);
      expect(patterns).toContain(`https://${host}/tracking/view*`);
    }
  });
});
