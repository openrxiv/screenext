import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildMatchPatterns } from '../lib/hosts';
import { ACTION_ICON_SIZES, actionIconPath, buildPageUrlFilters } from '../lib/page-icon';

describe('buildPageUrlFilters', () => {
  const filters = buildPageUrlFilters();

  it('covers exactly the content script pages', () => {
    const asPatterns = filters.map((f) => `${f.schemes[0]}://${f.hostEquals}${f.pathPrefix}*`);
    expect(asPatterns.sort()).toEqual(buildMatchPatterns().sort());
  });

  it('matches https only, by exact host and path prefix', () => {
    expect(filters).toHaveLength(8);
    for (const f of filters) {
      expect(f.schemes).toEqual(['https']);
      expect(f.pathPrefix).toMatch(/^\/tracking\/(queue|view)$/);
    }
  });
});

describe('action icons', () => {
  it('ships a green and a grey file for every size', () => {
    for (const size of ACTION_ICON_SIZES) {
      for (const color of ['green', 'grey'] as const) {
        expect(existsSync(join(__dirname, '..', 'public', actionIconPath(color, size)))).toBe(true);
      }
    }
  });
});
