import { defineContentScript } from 'wxt/utils/define-content-script';
import { startScreenext } from '../../lib/app';
import { buildMatchPatterns } from '../../lib/hosts';

export default defineContentScript({
  matches: buildMatchPatterns(),
  async main(ctx) {
    const stop = await startScreenext({ doc: document, url: new URL(location.href) });
    ctx.onInvalidated(stop);
  },
});
