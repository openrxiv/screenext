import { describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { storage } from 'wxt/utils/storage';

describe('test harness', () => {
  it('provides fake browser storage', async () => {
    await storage.setItem('local:probe', 42);
    expect(await storage.getItem('local:probe')).toBe(42);
    fakeBrowser.reset();
    expect(await storage.getItem('local:probe')).toBeNull();
  });
});
