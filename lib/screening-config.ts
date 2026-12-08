// Build-time Screening API configuration (SPEC-screening-api.md → Configuration).
// wxt.config.ts reads the same env vars to build host_permissions.

export const DEFAULT_SCREENING_API_URL = 'https://openrxiv-screening.curvenote.com';

/** API base URL, without a trailing slash. */
export const SCREENING_API_URL = (import.meta.env?.WXT_SCREENING_API_URL || DEFAULT_SCREENING_API_URL).replace(/\/+$/, '');

/** OAuth client id from the Screening admin. Not a secret. Unset means the mock client is used. */
export const SCREENING_CLIENT_ID = import.meta.env?.WXT_SCREENING_CLIENT_ID || '';
