import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { EXTENSION_ID, EXTENSION_PUBLIC_KEY } from '../lib/extension-id';

// Chrome's rule: SHA-256 of the DER public key, first 32 hex digits, 0-f mapped to a-p.
function idFromKey(base64Key: string): string {
  const hex = createHash('sha256').update(Buffer.from(base64Key, 'base64')).digest('hex').slice(0, 32);
  return [...hex].map((c) => String.fromCharCode('a'.charCodeAt(0) + parseInt(c, 16))).join('');
}

describe('extension id', () => {
  it('is the one Chrome derives from the manifest key', () => {
    expect(idFromKey(EXTENSION_PUBLIC_KEY)).toBe(EXTENSION_ID);
  });
});
