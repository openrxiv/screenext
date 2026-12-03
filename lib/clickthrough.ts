import { isMsid } from './msid';

export const DEFAULT_CLICKTHROUGH_URL_TEMPLATE =
  'https://openrxiv-screening.curvenote.com/screen/{id}';

export const CLICKTHROUGH_URL_TEMPLATE =
  import.meta.env.WXT_CLICKTHROUGH_URL_TEMPLATE || DEFAULT_CLICKTHROUGH_URL_TEMPLATE;

/**
 * The MSID is inserted as-is (slashes kept, not URL-encoded). That is safe
 * only because it is validated against the MSID pattern first.
 */
export function buildClickThroughUrl(
  msid: string,
  template: string = CLICKTHROUGH_URL_TEMPLATE,
): string | null {
  if (!isMsid(msid)) return null;
  return template.replaceAll('{id}', msid);
}
