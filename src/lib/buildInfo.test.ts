import { describe, expect, it } from 'vitest';
import { BUILD_INFO } from './buildInfo';

describe('build info', () => {
  it('exposes build branch, commit and author metadata', () => {
    expect(BUILD_INFO.branch).toBeTruthy();
    expect(BUILD_INFO.commit).toMatch(/^[0-9a-f]{7,40}$/i);
    expect(BUILD_INFO.authorName).toBeTruthy();
    expect(BUILD_INFO.authorAvatarUrl).toContain('github.com');
    expect('tag' in BUILD_INFO).toBe(true);
  });
});
