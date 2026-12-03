import { defineConfig } from 'wxt';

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
    permissions: ['storage'],
    host_permissions: statsApiOrigins(),
  }),
});
