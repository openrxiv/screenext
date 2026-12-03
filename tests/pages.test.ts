import { describe, expect, it } from 'vitest';
import { HOSTS } from '../lib/hosts';
import { detectPageType } from '../lib/pages';

describe('detectPageType', () => {
  describe.each(HOSTS)('on %s', (host) => {
    const at = (pathAndQuery: string) => detectPageType(new URL(`https://${host}${pathAndQuery}`));

    it('detects the queue', () => {
      expect(at('/tracking/queue?roleName=staff&queueName=staff_hold')).toBe('queue');
      expect(at('/tracking/queue')).toBe('queue');
      expect(at('/tracking/queue?quickList=false')).toBe('queue');
    });

    it('detects the quicklist', () => {
      expect(at('/tracking/queue?roleName=staff&quickList=true&size=50')).toBe('quicklist');
    });

    it('detects the view page', () => {
      expect(at('/tracking/view?msid=BIORXIV/2017/008680&roleName=staff')).toBe('view');
    });

    it('ignores other tracking pages', () => {
      expect(at('/tracking/notes?msid=BIORXIV/2017/008680')).toBeNull();
      expect(at('/tracking/queueSomething')).toBeNull();
      expect(at('/')).toBeNull();
    });
  });

  it('ignores other hosts and plain http', () => {
    expect(detectPageType(new URL('https://www.biorxiv.org/tracking/queue'))).toBeNull();
    expect(detectPageType(new URL('http://submit.biorxiv.org/tracking/queue'))).toBeNull();
  });
});
