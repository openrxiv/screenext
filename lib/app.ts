// Wires placement, stats loading and the click-through setting together for
// one tracking page. The content script entrypoint is a thin shell around this.
import { sendToBackground } from './messages';
import { detectPageType } from './pages';
import { placeWidgets } from './placement';
import { clickThroughEnabled, signedInAt } from './settings';
import { createStatsLoader, type StatsLoaderDeps } from './stats-loader';
import { renderWidget, WIDGET_TAG, type WidgetActions } from './widget';

/** Coalesce bursts of page mutations into one placement pass. */
export const REPLACE_DEBOUNCE_MS = 100;

export interface AppDeps {
  doc: Document;
  url: URL;
  send?: StatsLoaderDeps['send'];
  createObserver?: StatsLoaderDeps['createObserver'];
}

/** Start the extension on a page. Returns a cleanup function. */
export async function startScreenext({
  doc,
  url,
  send = sendToBackground,
  createObserver,
}: AppDeps): Promise<() => void> {
  const pageType = detectPageType(url);
  if (!pageType) return () => {};

  let linkEnabled = await clickThroughEnabled.getValue();
  // Buttons inside widgets. Each only ever runs from a click.
  const actions: WidgetActions = {
    run: (msid) => void loader.start(msid),
    signIn: () => {
      void send({ type: 'screenext:signIn' })
        .then((res) => {
          if (res.ok) loader.retrySignedOut();
          else loader.rerender(); // re-enable the Sign in buttons
        })
        .catch(() => loader.rerender());
    },
    openReport: async (msid) => {
      const res = await send({ type: 'screenext:openReport', msid });
      return res.ok ? 'ok' : res.error;
    },
  };
  const loader = createStatsLoader({
    send,
    createObserver,
    eager: pageType === 'view',
    render: (host, state) => renderWidget(host, state, { clickThroughEnabled: linkEnabled, actions }),
  });

  const place = () => {
    try {
      const placed = placeWidgets(doc, url);
      if (placed.length > 0) void loader.add(placed);
    } catch (error) {
      // Never let a widget problem break the host page.
      console.warn('[screenext] widget placement failed', error);
    }
  };
  place();

  // Setting changes apply to open tabs without a reload.
  const unwatch = clickThroughEnabled.watch((value) => {
    linkEnabled = value;
    loader.rerender();
  });
  // A sign-in in any tab, or on the options page, fills this tab's signed-out widgets.
  const unwatchSignIn = signedInAt.watch((value) => {
    if (value) loader.retrySignedOut();
  });

  // Re-run placement if the page adds items in place. Our own widget
  // insertions are ignored, and placement is idempotent, so this can't loop.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const mutations = new MutationObserver((records) => {
    const external = records.some((r) =>
      [...r.addedNodes].some((n) => !(n.nodeType === 1 && (n as Element).tagName.toLowerCase() === WIDGET_TAG)),
    );
    if (!external) return;
    clearTimeout(timer);
    timer = setTimeout(place, REPLACE_DEBOUNCE_MS);
  });
  mutations.observe(doc.body, { childList: true, subtree: true });

  return () => {
    unwatch();
    unwatchSignIn();
    mutations.disconnect();
    clearTimeout(timer);
    loader.dispose();
  };
}
