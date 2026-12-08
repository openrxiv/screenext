import { defineConfig } from 'wxt';
import { EXTENSION_PUBLIC_KEY } from './lib/extension-id';

/** The stats API's origin, if one is configured (see SPEC.md → Configuration). */
function statsApiOrigins(): string[] {
  const url = process.env.WXT_STATS_API_URL;
  return url ? [`${new URL(url).origin}/*`] : [];
}

export default defineConfig({
  // Explicit imports everywhere: easier to read and to test.
  imports: false,
  targetBrowsers: ['chrome'],
  manifest: () => ({
    name: 'screenext',
    description:
      'Shows Curvenote screening stats on bioRxiv and medRxiv tracking pages.',
    // Pins the extension ID across installs (lib/extension-id.ts).
    key: EXTENSION_PUBLIC_KEY,
    permissions: ['storage', 'declarativeContent'],
    host_permissions: statsApiOrigins(),
    // A toolbar icon with no popup, lit only on tracking pages (SPEC-page-icon.md).
    // Clicking it does nothing: the setting stays on the options page only.
    action: {
      default_title: 'screenext',
      default_icon: { 16: 'action/grey-16.png', 32: 'action/grey-32.png' },
    },
  }),
});
