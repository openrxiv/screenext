// Manuscript IDs look like BIORXIV/2017/008680 or MEDRXIV/2026/123456.
export const MSID_PATTERN = /^(BIORXIV|MEDRXIV)\/\d{4}\/\d{6}$/;

export function isMsid(value: string | null | undefined): boolean {
  return typeof value === 'string' && MSID_PATTERN.test(value);
}
